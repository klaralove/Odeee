import { useEffect, useState } from 'react';
import {
  Check,
  Copy,
  Headphones,
  LogOut,
  Mic,
  Monitor,
  RefreshCw,
  User as UserIcon,
  Volume2,
} from 'lucide-react';
import { audioController } from '../core/audioController';
import { useToast } from './ToastProvider';
import { fetchServerHealth } from '../core/apiClient';
import { scheduleSettingsSync, syncAllFromCloud } from '../core/cloudSync';
import { DEFAULT_SETTINGS, loadSettings, saveSettings } from '../core/storage';
import type { ReaderSettings, ServerHealth } from '../core/types';
import type { User } from '../core/firebase';

interface ProfileViewProps {
  authUser: User | null;
  onSignIn: () => void;
  onSignOut: () => void;
  onBackToHome: () => void;
}

const GEMINI_VOICES = [
  { id: 'Kore', label: 'Kore (Warm & Calm)' },
  { id: 'Puck', label: 'Puck (Upbeat & Friendly)' },
  { id: 'Charon', label: 'Charon (Deep & Steady)' },
  { id: 'Fenrir', label: 'Fenrir (Direct & Clear)' },
  { id: 'Zephyr', label: 'Zephyr (Soft & Reflective)' },
];

export function ProfileView({
  authUser,
  onSignIn,
  onSignOut,
  onBackToHome,
}: ProfileViewProps) {
  const { showToast } = useToast();
  const [settings, setSettings] = useState<ReaderSettings>(DEFAULT_SETTINGS);
  const [serverHealth, setServerHealth] = useState<ServerHealth | null>(null);
  const [savedSuccess, setSavedSuccess] = useState(false);
  const [previewingVoice, setPreviewingVoice] = useState(false);
  const [copiedOrigin, setCopiedOrigin] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [syncLabel, setSyncLabel] = useState<string | null>(null);

  const handleSyncNow = async () => {
    if (!authUser || syncing) return;
    setSyncing(true);
    setSyncLabel(null);
    try {
      await syncAllFromCloud(authUser);
      const fresh = await loadSettings();
      setSettings(fresh);
      setSyncLabel('Synced');
      showToast({ message: 'Synced across devices', variant: 'success' });
      setTimeout(() => setSyncLabel(null), 2400);
    } catch {
      setSyncLabel('Could not sync right now');
      showToast({ message: 'Could not sync right now. Try again shortly.', variant: 'error' });
      setTimeout(() => setSyncLabel(null), 3000);
    } finally {
      setSyncing(false);
    }
  };

  const handleCopyOrigin = () => {
    const origin =
      typeof window !== 'undefined' ? window.location.origin : 'http://localhost:3000';
    navigator.clipboard
      ?.writeText(origin)
      .then(() => {
        showToast({ message: 'Copied Odee server URL', variant: 'success' });
      })
      .catch(() => {
        showToast({ message: 'Could not copy URL automatically.', variant: 'error' });
      });
    setCopiedOrigin(true);
    setTimeout(() => setCopiedOrigin(false), 1800);
  };

  useEffect(() => {
    void loadSettings().then(setSettings);
  }, []);

  useEffect(() => {
    let active = true;
    void fetchServerHealth(settings.serverBaseUrl)
      .then((h) => {
        if (active) setServerHealth(h);
      })
      .catch(() => {
        if (active) setServerHealth(null);
      });
    return () => {
      active = false;
    };
  }, [settings.serverBaseUrl]);

  const updateSetting = <K extends keyof ReaderSettings>(key: K, val: ReaderSettings[K]) => {
    const next = { ...settings, [key]: val };
    setSettings(next);
    void saveSettings(next);
    scheduleSettingsSync(next);
    setSavedSuccess(true);
    setTimeout(() => setSavedSuccess(false), 2000);
  };

  const handleTestVoice = async () => {
    if (previewingVoice) {
      audioController.stop();
      setPreviewingVoice(false);
      return;
    }
    setPreviewingVoice(true);
    try {
      await audioController.speakOneShot(
        'Welcome back to Odee. Keep learning, even when life gets busy.',
        {
          baseUrl: settings.serverBaseUrl,
          getVoice: () => settings.voice,
          getFishVoiceId: () => settings.fishVoiceId,
          getDeviceVoice: () => settings.deviceVoice,
          getStyle: () => 'Read the following in a calm, warm, friendly tone.',
          getSpeed: () => settings.speed,
          getVolume: () => settings.volume,
          provider: settings.ttsProvider,
          geminiAvailable: Boolean(serverHealth?.geminiConfigured),
          fishAvailable: Boolean(serverHealth?.fishAudioConfigured),
        }
      );
    } finally {
      setPreviewingVoice(false);
    }
  };

  return (
    <main
      id="main-content"
      className="flex-1 w-full max-w-[680px] mx-auto px-5 sm:px-6 pt-6 sm:pt-8 pb-24 space-y-8"
    >
      {/* Minimal Header */}
      <header className="flex items-center justify-between gap-4">
        <div>
          <h1 className="font-heading text-2xl sm:text-[28px] font-semibold tracking-tight text-[var(--cr-ink)]">
            Settings
          </h1>
          <p className="font-body text-sm text-[var(--cr-muted)]">
            Account, voice, playback, and overlay preferences.
          </p>
        </div>
        <button
          type="button"
          onClick={onBackToHome}
          className="cr-btn-secondary !min-h-[36px] !px-4 text-xs shrink-0"
        >
          Done
        </button>
      </header>

      {/* Account Section */}
      <section className="space-y-3">
        <h2 className="font-heading text-sm font-semibold text-[var(--cr-ink)]">Account</h2>
        {authUser ? (
          <div className="cr-card p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="flex items-center gap-3 min-w-0">
              <div className="w-10 h-10 rounded-full bg-[var(--cr-ink)] text-[var(--cr-surface)] flex items-center justify-center font-heading font-semibold text-sm shrink-0">
                {(authUser.displayName?.[0] || authUser.email?.[0] || 'U').toUpperCase()}
              </div>
              <div className="min-w-0">
                <span className="font-heading text-sm font-semibold text-[var(--cr-ink)] truncate block">
                  {authUser.displayName || 'Google Account'}
                </span>
                <span className="font-body text-xs text-[var(--cr-muted)] truncate block">
                  {authUser.email}
                </span>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 self-start sm:self-center shrink-0">
              <button
                type="button"
                disabled={syncing}
                onClick={() => void handleSyncNow()}
                className="cr-btn-secondary !min-h-[36px] !px-3.5 text-xs inline-flex items-center gap-1.5 disabled:opacity-60"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${syncing ? 'animate-spin' : ''}`} />
                <span>{syncing ? 'Syncing...' : syncLabel || 'Sync now'}</span>
              </button>
              <button
                type="button"
                onClick={onSignOut}
                className="cr-btn-secondary !min-h-[36px] !px-3.5 text-xs inline-flex items-center gap-1.5"
              >
                <LogOut className="w-3.5 h-3.5" />
                <span>Sign out</span>
              </button>
            </div>
          </div>
        ) : (
          <div className="cr-card p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="space-y-1 min-w-0">
              <h3 className="font-heading text-sm font-semibold text-[var(--cr-ink)]">
                Listening as guest
              </h3>
              <p className="font-body text-xs text-[var(--cr-muted)] max-w-md leading-relaxed">
                Sign in with Google to sync your library, progress, and notes across devices.
              </p>
            </div>

            <button
              type="button"
              onClick={onSignIn}
              className="cr-btn-primary !min-h-[38px] !px-4 text-xs inline-flex items-center justify-center gap-1.5 shrink-0"
            >
              <UserIcon className="w-3.5 h-3.5" />
              <span>Sign in with Google</span>
            </button>
          </div>
        )}
      </section>

      {/* Voice & Speech Preferences */}
      <section className="space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="font-heading text-sm font-semibold text-[var(--cr-ink)]">
            Voice &amp; playback
          </h2>
          {savedSuccess && (
            <span className="text-xs font-label text-[var(--cr-muted)] flex items-center gap-1">
              <Check className="w-3.5 h-3.5 text-[var(--cr-ink)]" /> Saved
            </span>
          )}
        </div>

        <div className="cr-card p-5 space-y-5">
          <div className="space-y-1.5">
            <label className="font-label text-xs text-[var(--cr-ink-secondary)] block">
              Cloud Voice
            </label>
            <div className="flex items-center gap-2">
              <select
                value={settings.voice}
                onChange={(e) => updateSetting('voice', e.target.value)}
                className="cr-input text-sm flex-1 min-w-0"
              >
                {GEMINI_VOICES.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.label}
                  </option>
                ))}
              </select>
              <button
                type="button"
                onClick={() => void handleTestVoice()}
                className="cr-btn-secondary !min-h-[40px] !px-4 text-xs inline-flex items-center gap-1.5 shrink-0"
              >
                <Volume2 className="w-3.5 h-3.5" />
                <span>{previewingVoice ? 'Stop' : 'Preview'}</span>
              </button>
            </div>
          </div>

          <div className="space-y-1.5">
            <div className="flex items-center justify-between font-label text-xs">
              <span className="text-[var(--cr-ink-secondary)]">Reading speed</span>
              <span className="tabular-nums text-[var(--cr-ink)] font-semibold">
                {settings.speed.toFixed(2)}x
              </span>
            </div>
            <input
              type="range"
              min="0.75"
              max="2.0"
              step="0.05"
              value={settings.speed}
              onChange={(e) => updateSetting('speed', parseFloat(e.target.value))}
              className="w-full accent-[var(--cr-ink)]"
            />
            <div className="flex justify-between text-[11px] font-body text-[var(--cr-muted)]">
              <span>0.75x Calm</span>
              <span>1.00x Natural</span>
              <span>2.00x Fast</span>
            </div>
          </div>

          <div className="pt-4 border-t border-[var(--cr-hairline)]">
            <label className="flex items-start gap-3 cursor-pointer">
              <input
                type="checkbox"
                checked={settings.useAiCleaning}
                onChange={(e) => updateSetting('useAiCleaning', e.target.checked)}
                className="w-4 h-4 mt-0.5 accent-[var(--cr-ink)]"
              />
              <div className="font-body text-sm text-[var(--cr-ink)]">
                <span className="font-medium block">Smart pronunciation</span>
                <span className="text-[var(--cr-muted)] block text-xs mt-0.5">
                  Read formulas, symbols, and abbreviations naturally out loud.
                </span>
              </div>
            </label>
          </div>
        </div>
      </section>

      {/* Browser Overlay (Loom-style Extension) */}
      <section className="space-y-3">
        <h2 className="font-heading text-sm font-semibold text-[var(--cr-ink)] flex items-center gap-2">
          <Monitor className="w-4 h-4 shrink-0 text-[var(--cr-ink-secondary)]" />
          <span>Browser overlay</span>
        </h2>
        <div className="cr-card p-5 space-y-3.5">
          <p className="font-body text-sm text-[var(--cr-ink-secondary)] leading-relaxed">
            Float Odee over any website, course, or doc—press{' '}
            <kbd className="font-label text-xs px-1.5 py-0.5 rounded bg-[var(--cr-wash)] text-[var(--cr-ink)]">
              Alt+O
            </kbd>{' '}
            (or{' '}
            <kbd className="font-label text-xs px-1.5 py-0.5 rounded bg-[var(--cr-wash)] text-[var(--cr-ink)]">
              ⌘+Shift+O
            </kbd>
            ) to listen and ask questions without switching tabs.
          </p>
          <ol className="list-decimal list-inside space-y-1.5 font-body text-xs text-[var(--cr-muted)]">
            <li>
              Open <code className="font-mono text-[11px] text-[var(--cr-ink)]">chrome://extensions</code> and turn on{' '}
              <strong className="text-[var(--cr-ink)]">Developer mode</strong>
            </li>
            <li>
              Click <strong className="text-[var(--cr-ink)]">Load unpacked</strong> and select your local{' '}
              <code className="font-mono text-[11px] text-[var(--cr-ink)]">extension/</code> folder
            </li>
            <li>Paste your Odee link below if prompted inside the overlay</li>
          </ol>
          <div className="pt-1">
            <button
              type="button"
              onClick={handleCopyOrigin}
              className="cr-btn-secondary !min-h-[36px] !px-4 text-xs inline-flex items-center gap-1.5"
            >
              {copiedOrigin ? (
                <>
                  <Check className="w-3.5 h-3.5" />
                  <span>Copied link</span>
                </>
              ) : (
                <>
                  <Copy className="w-3.5 h-3.5" />
                  <span>Copy Odee link</span>
                </>
              )}
            </button>
          </div>
        </div>
      </section>

      {/* Voice Commands, Headset & Keyboard Shortcuts */}
      <section className="space-y-3">
        <h2 className="font-heading text-sm font-semibold text-[var(--cr-ink)] flex items-center gap-2">
          <Headphones className="w-4 h-4 shrink-0 text-[var(--cr-ink-secondary)]" />
          <span>Voice, headset &amp; shortcuts</span>
        </h2>
        <div className="cr-card p-5 space-y-4">
          <p className="font-body text-xs text-[var(--cr-muted)] flex items-center gap-1.5">
            <Mic className="w-3.5 h-3.5 shrink-0" />
            <span>Speak naturally anytime while headphones are plugged in:</span>
          </p>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-2.5 text-xs font-body text-[var(--cr-ink-secondary)]">
            <div className="py-1.5 border-b border-[var(--cr-hairline)]">
              <strong className="text-[var(--cr-ink)]">&ldquo;I zoned out&rdquo; / &ldquo;recap&rdquo;</strong> — 3-point catch-up
            </div>
            <div className="py-1.5 border-b border-[var(--cr-hairline)]">
              <strong className="text-[var(--cr-ink)]">&ldquo;stop&rdquo; / &ldquo;pause&rdquo;</strong> — Halts speech immediately
            </div>
            <div className="py-1.5 border-b border-[var(--cr-hairline)]">
              <strong className="text-[var(--cr-ink)]">&ldquo;explain that&rdquo;</strong> — Plain breakdown
            </div>
            <div className="py-1.5 border-b border-[var(--cr-hairline)]">
              <strong className="text-[var(--cr-ink)]">&ldquo;repeat&rdquo; / &ldquo;go back&rdquo;</strong> — Replays sentence
            </div>
            <div className="py-1.5 border-b border-[var(--cr-hairline)]">
              <strong className="text-[var(--cr-ink)]">&ldquo;continue&rdquo; / &ldquo;resume&rdquo;</strong> — Picks up reading
            </div>
            <div className="py-1.5 border-b border-[var(--cr-hairline)]">
              <strong className="text-[var(--cr-ink)]">&ldquo;note this&rdquo; / &ldquo;quiz me&rdquo;</strong> — Capture or test yourself
            </div>
          </div>
          <div className="flex flex-wrap gap-x-4 gap-y-1.5 text-xs font-body text-[var(--cr-muted)] pt-1">
            <span><kbd className="font-label text-[11px] text-[var(--cr-ink)]">Space</kbd> Play / pause</span>
            <span><kbd className="font-label text-[11px] text-[var(--cr-ink)]">[</kbd> Back</span>
            <span><kbd className="font-label text-[11px] text-[var(--cr-ink)]">]</kbd> Next</span>
            <span><kbd className="font-label text-[11px] text-[var(--cr-ink)]">R</kbd> Recap</span>
            <span><kbd className="font-label text-[11px] text-[var(--cr-ink)]">N</kbd> Save note</span>
            <span>Headset buttons supported</span>
          </div>
        </div>
      </section>

      {/* About Footer */}
      <footer className="text-center pt-4 pb-2 space-y-1">
        <div className="font-heading font-semibold text-sm text-[var(--cr-ink)]">
          Odee — Your Smart Interactive Reading Partner
        </div>
        <p className="font-body text-xs text-[var(--cr-muted)]">
          Keep your mind sharp while you work.
        </p>
      </footer>
    </main>
  );
}
