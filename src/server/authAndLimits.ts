import type { Request, Response, NextFunction } from 'express';
import fs from 'fs';
import path from 'path';
import { getApp, getApps, initializeApp, type App } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';

export interface AuthenticatedUser {
  uid: string;
  email: string;
}

const CONFIG_PATH = path.resolve(process.cwd(), 'firebase-applet-config.json');

function resolveFirebaseProjectId(): string {
  const fromEnv = process.env.FIREBASE_PROJECT_ID?.trim();
  if (fromEnv && fromEnv !== 'remixed-project-id') {
    return fromEnv;
  }
  try {
    if (fs.existsSync(CONFIG_PATH)) {
      const parsed = JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8')) as { projectId?: string };
      const projectId = parsed.projectId?.trim();
      if (projectId && projectId !== 'remixed-project-id') {
        return projectId;
      }
    }
  } catch {
    // ignore invalid config read
  }
  return '';
}

function getFirebaseAdminApp(): App | null {
  const projectId = resolveFirebaseProjectId();
  if (!projectId) return null;
  return getApps().length ? getApp() : initializeApp({ projectId });
}

export function getPublicFirebaseProjectId(): string {
  return resolveFirebaseProjectId();
}

export function getClientIp(req: Request): string {
  const forwarded = req.headers['x-forwarded-for'];
  if (typeof forwarded === 'string' && forwarded.trim()) {
    return forwarded.split(',')[0].trim();
  }
  return req.socket?.remoteAddress || 'unknown';
}

interface RateBucket {
  count: number;
  resetAt: number;
}

const ipRateBuckets = new Map<string, RateBucket>();
const userRateBuckets = new Map<string, RateBucket>();

function consumeRateWindow(
  store: Map<string, RateBucket>,
  key: string,
  limit: number,
  windowMs: number
): { allowed: boolean; retryAfterMs: number; remaining: number } {
  const now = Date.now();
  if (store.size > 5000) {
    for (const [k, v] of store) {
      if (v.resetAt <= now) store.delete(k);
    }
  }

  const current = store.get(key);
  if (!current || current.resetAt <= now) {
    store.set(key, { count: 1, resetAt: now + windowMs });
    return { allowed: true, retryAfterMs: 0, remaining: Math.max(0, limit - 1) };
  }

  if (current.count >= limit) {
    return {
      allowed: false,
      retryAfterMs: Math.max(250, current.resetAt - now),
      remaining: 0,
    };
  }

  current.count += 1;
  return {
    allowed: true,
    retryAfterMs: 0,
    remaining: Math.max(0, limit - current.count),
  };
}

export function enforceIpRateLimit(
  req: Request,
  res: Response,
  next: NextFunction
): void {
  const isHealth = req.path === '/api/health';
  const ip = getClientIp(req);
  const limit = isHealth ? 60 : 35;
  const bucketKey = `${isHealth ? 'health' : 'api'}:${ip}`;
  const result = consumeRateWindow(ipRateBuckets, bucketKey, limit, 60_000);

  if (!result.allowed) {
    const retrySec = Math.ceil(result.retryAfterMs / 1000);
    res.setHeader('Retry-After', String(retrySec));
    res.status(429).json({
      error: 'Too many requests from your network. Please wait a moment and try again.',
      retryAfterMs: result.retryAfterMs,
      ...(req.path === '/api/tts' ? { fallback: 'browser' } : {}),
    });
    return;
  }

  next();
}

export async function requireFirebaseAuth(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  const isTts = req.path === '/api/tts';
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    res.status(401).json({
      error: 'Please sign in with Google to use AI and cloud voice features.',
      code: 'AUTH_REQUIRED',
      ...(isTts ? { fallback: 'browser' } : {}),
    });
    return;
  }

  const token = authHeader.slice(7).trim();
  if (!token) {
    res.status(401).json({
      error: 'Please sign in with Google to use AI and cloud voice features.',
      code: 'AUTH_REQUIRED',
      ...(isTts ? { fallback: 'browser' } : {}),
    });
    return;
  }

  const adminApp = getFirebaseAdminApp();
  if (!adminApp) {
    res.status(503).json({
      error: 'Authentication service is not configured on the server.',
      code: 'AUTH_UNCONFIGURED',
      ...(isTts ? { fallback: 'browser' } : {}),
    });
    return;
  }

  try {
    const decoded = await getAuth(adminApp).verifyIdToken(token);
    if (!decoded.uid || decoded.firebase?.sign_in_provider === 'anonymous') {
      res.status(403).json({
        error: 'Please sign in with a Google account to access this feature.',
        code: 'AUTH_FORBIDDEN',
        ...(isTts ? { fallback: 'browser' } : {}),
      });
      return;
    }

    if (decoded.email && decoded.email_verified === false) {
      res.status(403).json({
        error: 'Please verify your Google account email before continuing.',
        code: 'EMAIL_UNVERIFIED',
        ...(isTts ? { fallback: 'browser' } : {}),
      });
      return;
    }

    res.locals.authUser = {
      uid: decoded.uid,
      email: decoded.email || '',
    } satisfies AuthenticatedUser;
    next();
  } catch {
    res.status(401).json({
      error: 'Your sign-in session expired. Please sign in with Google again.',
      code: 'AUTH_EXPIRED',
      ...(isTts ? { fallback: 'browser' } : {}),
    });
  }
}

export function enforceUserRateLimit(scope: 'ai' | 'tts') {
  const limit = scope === 'tts' ? 25 : 15;
  return (req: Request, res: Response, next: NextFunction): void => {
    const user = res.locals.authUser as AuthenticatedUser | undefined;
    if (!user?.uid) {
      res.status(401).json({
        error: 'Authentication required.',
        code: 'AUTH_REQUIRED',
        ...(scope === 'tts' ? { fallback: 'browser' } : {}),
      });
      return;
    }

    const result = consumeRateWindow(userRateBuckets, `${scope}:${user.uid}`, limit, 60_000);
    if (!result.allowed) {
      const retrySec = Math.ceil(result.retryAfterMs / 1000);
      res.setHeader('Retry-After', String(retrySec));
      res.status(429).json({
        error: 'Rate limit reached — please pause briefly before making more requests.',
        retryAfterMs: result.retryAfterMs,
        ...(scope === 'tts' ? { fallback: 'browser' } : {}),
      });
      return;
    }

    next();
  };
}

interface DailyUsageRecord {
  dateKey: string;
  aiCount: number;
  ttsCount: number;
  ttsChars: number;
}

const userDailyUsage = new Map<string, DailyUsageRecord>();
let globalDailyUsage: DailyUsageRecord = {
  dateKey: '',
  aiCount: 0,
  ttsCount: 0,
  ttsChars: 0,
};

function todayUtcKey(): string {
  return new Date().toISOString().slice(0, 10);
}

function positiveEnvInt(name: string, fallback: number): number {
  const raw = Number(process.env[name]);
  return Number.isFinite(raw) && raw > 0 ? Math.floor(raw) : fallback;
}

function getOrCreateUserDaily(uid: string, dateKey: string): DailyUsageRecord {
  if (userDailyUsage.size > 5000) {
    for (const [k, rec] of userDailyUsage) {
      if (rec.dateKey !== dateKey) userDailyUsage.delete(k);
    }
  }
  const existing = userDailyUsage.get(uid);
  if (!existing || existing.dateKey !== dateKey) {
    const fresh: DailyUsageRecord = { dateKey, aiCount: 0, ttsCount: 0, ttsChars: 0 };
    userDailyUsage.set(uid, fresh);
    return fresh;
  }
  return existing;
}

function getGlobalDaily(dateKey: string): DailyUsageRecord {
  if (globalDailyUsage.dateKey !== dateKey) {
    globalDailyUsage = { dateKey, aiCount: 0, ttsCount: 0, ttsChars: 0 };
  }
  return globalDailyUsage;
}

export function enforceDailyAiQuota(
  _req: Request,
  res: Response,
  next: NextFunction
): void {
  const user = res.locals.authUser as AuthenticatedUser | undefined;
  if (!user?.uid) {
    res.status(401).json({ error: 'Authentication required.', code: 'AUTH_REQUIRED' });
    return;
  }

  const dateKey = todayUtcKey();
  const userRec = getOrCreateUserDaily(user.uid, dateKey);
  const globalRec = getGlobalDaily(dateKey);

  const userLimit = positiveEnvInt('DAILY_AI_USER_LIMIT', 60);
  const globalLimit = positiveEnvInt('DAILY_GLOBAL_AI_LIMIT', 500);

  if (userRec.aiCount >= userLimit) {
    res.status(429).json({
      quotaExceeded: true,
      retryAfterMs: 0,
      error:
        'You reached today’s AI allowance. Free reading with your device voice still works normally, and your AI allowance resets tomorrow.',
    });
    return;
  }

  if (globalRec.aiCount >= globalLimit) {
    res.status(429).json({
      quotaExceeded: true,
      retryAfterMs: 0,
      error:
        'Daily shared AI allowance reached for today. Please continue with your free device voice or try again tomorrow.',
    });
    return;
  }

  userRec.aiCount += 1;
  globalRec.aiCount += 1;
  next();
}

export function consumeDailyTtsQuota(uid: string, charCount: number): {
  allowed: boolean;
  error?: string;
} {
  const dateKey = todayUtcKey();
  const userRec = getOrCreateUserDaily(uid, dateKey);
  const globalRec = getGlobalDaily(dateKey);

  const userReqLimit = positiveEnvInt('DAILY_TTS_USER_LIMIT', 80);
  const userCharLimit = positiveEnvInt('DAILY_TTS_USER_CHAR_LIMIT', 30000);
  const globalCharLimit = positiveEnvInt('DAILY_GLOBAL_TTS_CHAR_LIMIT', 250000);

  if (userRec.ttsCount >= userReqLimit || userRec.ttsChars + charCount > userCharLimit) {
    return {
      allowed: false,
      error: 'Daily cloud voice allowance reached — switched to your free device voice.',
    };
  }

  if (globalRec.ttsChars + charCount > globalCharLimit) {
    return {
      allowed: false,
      error: 'Shared daily cloud voice limit reached — switched to your free device voice.',
    };
  }

  userRec.ttsCount += 1;
  userRec.ttsChars += charCount;
  globalRec.ttsChars += charCount;
  return { allowed: true };
}

export function getUserUsageSnapshot(uid: string) {
  const dateKey = todayUtcKey();
  const userRec = getOrCreateUserDaily(uid, dateKey);
  return {
    dateKey,
    aiUsed: userRec.aiCount,
    aiLimit: positiveEnvInt('DAILY_AI_USER_LIMIT', 60),
    ttsRequestsUsed: userRec.ttsCount,
    ttsRequestsLimit: positiveEnvInt('DAILY_TTS_USER_LIMIT', 80),
    ttsCharsUsed: userRec.ttsChars,
    ttsCharsLimit: positiveEnvInt('DAILY_TTS_USER_CHAR_LIMIT', 30000),
  };
}
