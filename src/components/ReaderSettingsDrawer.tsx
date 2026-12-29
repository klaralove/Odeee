import { Headphones, LogOut, Moon, Sun } from 'lucide-react';
import { fetchServerHealth } from '../core/apiClient';
import {
  audioController,
  resolveBrowserVoice,
  type RankedBrowserVoice,
} from '../core/audioController';
import type { User } from '../core/firebase';
import { clampVolume } from '../core/storage';
import type { ReaderSettings, ServerHealth } from '../core/types';

export interface ReaderSettingsDrawerProps {
  settings: ReaderSettings;
  voiceBadgeText: string;
  selectedGeminiVoice: string;
  geminiVoices: ReadonlyArray<{ id: string; label: string }>;
  previewingVoice: boolean;
  previewSourceNotice: string | null;
  serverHealth: ServerHealth | null;
  rankedBrowserVoices: RankedBrowserVoice[];
  isExtension: boolean;
  authUser: User | null;
  authBusy: boolean;
  updateSettings: (patch: Partial<ReaderSettings>) => void;
  onVoiceChange: (voice: string) => void;
  onDeviceVoiceChange: (voiceName: string) => void;
  onPreviewVoice: (kind: 'gemini' | 'fish' | 'device') => void;
  onProviderSideEffects: (
    val: ReaderSettings['ttsProvider'],
    health: ServerHealth | null
  ) => void;
  onServerHealthChange: (health: ServerHealth | null, clearError?: boolean) => void;
  onClearPreviewNotice: () => void;
  onCheckServer: () => void;
  onSignIn: () => void;
  onSignOut: () => void;
  getCurrentDeviceVoice: () => string;
  getCurrentVoice: () => string;
}

export function ReaderSettingsDrawer({
  settings,
  voiceBadgeText,
  selectedGeminiVoice,
  geminiVoices,
  previewingVoice,
  previewSourceNotice,
  serverHealth,
  rankedBrowserVoices,
  isExtension,
  authUser,
  authBusy,
  updateSettings,
  onVoiceChange,
  onDeviceVoiceChange,
  onPreviewVoice,
  onProviderSideEffects,
  onServerHealthChange,
  onClearPreviewNotice,
  onCheckServer,
  onSignIn,
  onSignOut,
}: ReaderSettingsDrawerProps) {
  return (
    <div className="mx-4 mt-2 p-4 cr-card space-y-3.5 text-sm">
      <div className="flex items-center justify-between gap-2 border-b border-[var(--cr-hairline)] pb-2.5">
        <span className="font-heading font-semibold text-[var(--cr-ink)]">Voice, Speed &amp; Volume</span>
        <span className="font-label text-xs text-[var(--cr-muted)] truncate">{voiceBadgeText}</span>
      </div>

      <div className="flex items-center justify-between gap-3 border-b border-[var(--cr-hairline)] pb-3">
        <div className="flex items-center gap-2.5 min-w-0">
          {settings.darkMode ? (
            <Moon className="w-4 h-4 text-[var(--cr-ink-secondary)] shrink-0" />
          ) : (
            <Sun className="w-4 h-4 text-[var(--cr-ink-secondary)] shrink-0" />
          )}
          <div className="min-w-0">
            <span className="font-label text-xs text-[var(--cr-ink)] block">Dark mode</span>
            <span className="font-body text-xs text-[var(--cr-muted)] block">
              {settings.darkMode ? 'Dark palette active' : 'Light palette active'}
            </span>
          </div>
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={settings.darkMode}
          aria-label="Dark mode"
          onClick={() => updateSettings({ darkMode: !settings.darkMode })}
          className={`relative inline-flex items-center w-11 h-6 rounded-full border transition-colors cursor-pointer shrink-0 ${
            settings.darkMode
              ? 'bg-[var(--cr-ink)] border-[var(--cr-ink)]'
              : 'bg-[var(--cr-wash)] border-[var(--cr-hairline-strong)]'
          }`}
        >
          <span
            className={`inline-block w-4 h-4 rounded-full bg-[var(--cr-surface)] transition-transform ${
              settings.darkMode ? 'translate-x-6' : 'translate-x-1'
            }`}
          />
        </button>
      </div>

      <label className="block space-y-1.5">
        <span className="font-label text-xs text-[var(--cr-ink-secondary)]">
          Speed · <span className="tabular-nums text-[var(--cr-ink)]">{settings.speed.toFixed(2)}x</span>
        </span>
        <input
          type="range"
          aria-label="Speed"
          min="0.75"
          max="2.0"
          step="0.05"
          value={settings.speed}
          onChange={(e) => updateSettings({ speed: Number(e.target.value) })}
          className="w-full accent-[var(--cr-ink)]"
        />
      </label>

      <label className="block space-y-1.5">
        <span className="font-label text-xs text-[var(--cr-ink-secondary)]">
          Volume · <span className="tabular-nums text-[var(--cr-ink)]">{Math.round(clampVolume(settings.volume) * 100)}%</span>
        </span>
        <input
          type="range"
          aria-label="Volume"
          min="0"
          max="1"
          step="0.05"
          value={clampVolume(settings.volume)}
          onChange={(e) => updateSettings({ volume: Number(e.target.value) })}
          className="w-full accent-[var(--cr-ink)]"
        />
      </label>

      <div className="space-y-1.5">
        <span className="font-label text-xs text-[var(--cr-ink-secondary)] block">Cloud Voice</span>
        <div className="flex items-center gap-2">
          <select
            aria-label="Cloud voice"
            value={selectedGeminiVoice}
            onChange={(e) => onVoiceChange(e.target.value)}
            className="cr-input flex-1 min-w-0 !py-2 !rounded-xl text-xs font-body"
          >
            {geminiVoices.map((v) => (
              <option key={v.id} value={v.id}>
                {v.label}
              </option>
            ))}
          </select>
          <button
            type="button"
            onClick={() => onPreviewVoice('gemini')}
            disabled={previewingVoice}
            className="cr-btn-secondary !min-h-[36px] !px-3.5 text-xs shrink-0"
          >
            {previewingVoice ? 'Speaking...' : 'Preview'}
          </button>
        </div>
        {previewSourceNotice && (
          <p className="font-body text-xs text-[var(--cr-ink-secondary)] bg-[var(--cr-bg)] px-3 py-1.5 rounded-xl border border-[var(--cr-hairline)] break-words">
            {previewSourceNotice}
          </p>
        )}
      </div>

      <div className="grid grid-cols-1 gap-2.5">
        <label className="space-y-1.5">
          <span className="font-label text-xs text-[var(--cr-ink-secondary)] block">Voice Engine</span>
          <select
            value={settings.ttsProvider}
            onChange={(e) => {
              const val = e.target.value as ReaderSettings['ttsProvider'];
              audioController.clearPreloaded();
              onClearPreviewNotice();
              updateSettings({ ttsProvider: val });
              onProviderSideEffects(val, serverHealth);
            }}
            className="cr-input w-full !py-2 !rounded-xl text-xs font-body"
          >
            <option value="auto">Auto (Cloud voice → Device backup)</option>
            <option value="fish">Primary cloud voice (with backup)</option>
            <option value="gemini">Expressive cloud voice (with backup)</option>
            <option value="browser">Device voice (Always free · Offline)</option>
          </select>
        </label>

        {(settings.ttsProvider === 'fish' ||
          (settings.ttsProvider === 'auto' && serverHealth?.fishAudioConfigured)) && (
          <div className="space-y-1.5">
            <span className="font-label text-xs text-[var(--cr-ink-secondary)] block">
              Custom Cloud Voice ID (Optional)
            </span>
            <div className="flex items-center gap-2">
              <input
                type="text"
                aria-label="Custom cloud voice ID"
                value={settings.fishVoiceId}
                onChange={(e) => updateSettings({ fishVoiceId: e.target.value })}
                placeholder="Leave blank for default voice"
                className="cr-input flex-1 min-w-0 !py-2 !rounded-xl text-xs font-body"
              />
              <button
                type="button"
                onClick={() => onPreviewVoice('fish')}
                disabled={previewingVoice}
                className="cr-btn-secondary !min-h-[36px] !px-3.5 text-xs shrink-0"
              >
                {previewingVoice ? 'Speaking...' : 'Preview'}
              </button>
            </div>
            <p className="font-body text-xs text-[var(--cr-muted)]">
              If your cloud voice is unavailable, playback switches smoothly to your device voice below.
            </p>
          </div>
        )}

        {rankedBrowserVoices.length > 0 && (
          <div className="space-y-1.5">
            <span className="font-label text-xs text-[var(--cr-ink-secondary)] block">
              Free Device Voice (Fallback / Offline)
            </span>
            <div className="flex items-center gap-2">
              <select
                aria-label="Free device voice"
                value={settings.deviceVoice || 'auto'}
                onChange={(e) => onDeviceVoiceChange(e.target.value)}
                className="cr-input flex-1 min-w-0 !py-2 !rounded-xl text-xs font-body"
              >
                <option value="auto">
                  Auto · Best free ({rankedBrowserVoices[0]?.voice.name || 'System default'})
                </option>
                {rankedBrowserVoices.map((rv, idx) => (
                  <option
                    key={`${rv.voice.voiceURI}::${rv.voice.name}::${rv.voice.lang}::${idx}`}
                    value={rv.voice.name}
                  >
                    {rv.voice.name} ({rv.tierLabel} · {rv.voice.lang})
                  </option>
                ))}
              </select>
              <button
                type="button"
                onClick={() => onPreviewVoice('device')}
                disabled={previewingVoice}
                className="cr-btn-secondary !min-h-[36px] !px-3.5 text-xs shrink-0"
              >
                {previewingVoice ? 'Speaking...' : 'Preview'}
              </button>
            </div>
          </div>
        )}
      </div>

      <label className="flex items-center gap-2.5 font-body text-xs text-[var(--cr-ink-secondary)] cursor-pointer pt-0.5">
        <input
          type="checkbox"
          checked={settings.useAiCleaning}
          onChange={(e) => updateSettings({ useAiCleaning: e.target.checked })}
          className="w-4 h-4 accent-[var(--cr-ink)]"
        />
        Read formulas, symbols &amp; abbreviations naturally
      </label>

      {isExtension && (
        <div className="space-y-1.5">
          <span className="font-label text-xs text-[var(--cr-ink-secondary)] block">Odee Server URL</span>
          <div className="flex items-center gap-2">
            <input
              type="url"
              aria-label="Odee Server URL"
              value={settings.serverBaseUrl}
              placeholder="https://your-odee-url.com"
              onChange={(e) => {
                const nextUrl = e.target.value;
                updateSettings({ serverBaseUrl: nextUrl });
                const trimmed = nextUrl.trim();
                if (!trimmed) return;
                try {
                  const parsed = new URL(trimmed);
                  if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
                    void fetchServerHealth(trimmed)
                      .then((health) => onServerHealthChange(health))
                      .catch(() => onServerHealthChange(null));
                  }
                } catch {
                  // Wait until a valid http(s) URL is entered
                }
              }}
              className="cr-input flex-1 min-w-0 !py-1.5 !rounded-xl text-xs"
            />
            <button
              type="button"
              onClick={onCheckServer}
              className="cr-btn-secondary !min-h-[34px] !px-3 text-xs shrink-0"
            >
              Check
            </button>
          </div>
        </div>
      )}

      {authUser ? (
        <div className="flex items-center justify-between gap-2 pt-3 border-t border-[var(--cr-hairline)]">
          <div className="min-w-0">
            <span className="font-label text-[11px] text-[var(--cr-muted)] block">Signed in as</span>
            <span className="font-body text-xs text-[var(--cr-ink)] truncate block">
              {authUser.displayName || authUser.email || 'Google Account'}
            </span>
          </div>
          <button
            type="button"
            onClick={onSignOut}
            className="cr-btn-secondary !min-h-[34px] !px-3 text-xs inline-flex items-center gap-1.5 shrink-0"
          >
            <LogOut className="w-3.5 h-3.5" />
            Sign out
          </button>
        </div>
      ) : (
        <div className="flex items-center justify-between gap-2 pt-3 border-t border-[var(--cr-hairline)]">
          <div className="min-w-0">
            <span className="font-label text-xs text-[var(--cr-ink)] block">Listening as Guest</span>
            <span className="font-body text-xs text-[var(--cr-muted)] truncate block">
              Sign in to sync across devices
            </span>
          </div>
          <button
            type="button"
            onClick={onSignIn}
            disabled={authBusy}
            className="cr-btn-primary !min-h-[34px] !px-3.5 text-xs shrink-0 disabled:opacity-50"
          >
            {authBusy ? 'Signing in...' : 'Sign in'}
          </button>
        </div>
      )}

      <div className="flex items-center gap-2 text-xs text-[var(--cr-muted)] pt-1">
        <Headphones className="w-3.5 h-3.5 shrink-0" />
        <span>Use headphones so voice commands do not hear playback.</span>
      </div>
    </div>
  );
}

// Re-export helper so callers stay clean if needed
export { resolveBrowserVoice };
