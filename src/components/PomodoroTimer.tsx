import { Bell, Pause, Play, RotateCcw, Timer } from 'lucide-react';

const PRESET_MINUTES = [5, 15, 25, 45] as const;

export function formatTimerSeconds(totalSeconds: number): string {
  const clamped = Math.max(0, Math.floor(totalSeconds));
  const mins = Math.floor(clamped / 60);
  const secs = clamped % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function playPomodoroChime(volume = 0.8): void {
  if (typeof window === 'undefined') return;
  const AudioCtx =
    window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AudioCtx) return;

  try {
    const ctx = new AudioCtx();
    if (ctx.state === 'suspended') {
      void ctx.resume();
    }

    const gainLevel = Math.max(0.08, Math.min(0.6, volume * 0.45));
    const notes = [523.25, 659.25, 783.99, 1046.5]; // C5, E5, G5, C6
    const startAt = ctx.currentTime + 0.02;

    notes.forEach((freq, idx) => {
      const noteStart = startAt + idx * 0.18;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();

      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, noteStart);

      gain.gain.setValueAtTime(0.0001, noteStart);
      gain.gain.exponentialRampToValueAtTime(gainLevel, noteStart + 0.025);
      gain.gain.exponentialRampToValueAtTime(0.0001, noteStart + 0.55);

      osc.connect(gain);
      gain.connect(ctx.destination);

      osc.start(noteStart);
      osc.stop(noteStart + 0.6);
    });

    setTimeout(() => {
      void ctx.close().catch(() => undefined);
    }, 1800);
  } catch {
    // Ignore audio context restrictions if blocked by browser policy
  }
}

interface PomodoroDrawerProps {
  durationMinutes: number;
  secondsLeft: number;
  running: boolean;
  completed: boolean;
  onSelectDuration: (minutes: number) => void;
  onToggleRun: () => void;
  onReset: () => void;
  onTestChime: () => void;
  onDismissComplete: () => void;
}

export function PomodoroDrawer({
  durationMinutes,
  secondsLeft,
  running,
  completed,
  onSelectDuration,
  onToggleRun,
  onReset,
  onTestChime,
  onDismissComplete,
}: PomodoroDrawerProps) {
  const totalSeconds = Math.max(60, durationMinutes * 60);
  const pct = Math.max(
    0,
    Math.min(100, Math.round(((totalSeconds - secondsLeft) / totalSeconds) * 100))
  );

  return (
    <div className="mx-4 mt-2 p-4 cr-card space-y-3.5 text-sm">
      <div className="flex items-center justify-between gap-2 border-b border-[var(--cr-hairline)] pb-2.5">
        <span className="font-heading font-semibold inline-flex items-center gap-1.5 text-[var(--cr-ink)]">
          <Timer className="w-4 h-4 shrink-0 text-[var(--cr-ink-secondary)]" />
          Focus Timer
        </span>
        <span className="font-heading text-lg font-semibold tabular-nums text-[var(--cr-ink)]">
          {formatTimerSeconds(secondsLeft)}
        </span>
      </div>

      {completed && (
        <div
          role="alert"
          className="p-2.5 rounded-xl bg-[var(--cr-highlight-soft)] border border-[var(--cr-hairline)] flex items-center justify-between gap-2"
        >
          <span className="font-label text-xs text-[var(--cr-ink)] inline-flex items-center gap-1.5">
            <Bell className="w-3.5 h-3.5 shrink-0" />
            Time is up. Session complete.
          </span>
          <button
            type="button"
            onClick={onDismissComplete}
            className="font-label text-[11px] px-2.5 py-0.5 rounded-full bg-[var(--cr-surface)] border border-[var(--cr-hairline)] hover:bg-[var(--cr-wash)] cursor-pointer shrink-0 transition-colors"
          >
            Dismiss
          </button>
        </div>
      )}

      <div className="w-full h-1.5 rounded-full bg-[var(--cr-wash)] overflow-hidden">
        <div
          className="h-full bg-[var(--cr-ink)] rounded-full transition-all duration-300"
          style={{ width: `${pct}%` }}
        />
      </div>

      <div className="space-y-1.5">
        <span className="font-label text-xs block text-[var(--cr-muted)]">Duration (minutes)</span>
        <div className="flex flex-wrap items-center gap-1.5">
          {PRESET_MINUTES.map((mins) => (
            <button
              key={mins}
              type="button"
              onClick={() => onSelectDuration(mins)}
              className={`font-label text-[11px] px-3 py-1 rounded-full border cursor-pointer transition-colors ${
                durationMinutes === mins
                  ? 'bg-[var(--cr-ink)] text-[var(--cr-surface)] border-[var(--cr-ink)]'
                  : 'bg-[var(--cr-surface)] text-[var(--cr-ink-secondary)] border-[var(--cr-hairline)] hover:bg-[var(--cr-wash)] hover:text-[var(--cr-ink)]'
              }`}
            >
              {mins === 5 ? '5m Break' : `${mins}m`}
            </button>
          ))}
          <input
            type="number"
            min={1}
            max={180}
            aria-label="Custom timer minutes"
            value={durationMinutes}
            onChange={(e) => {
              const parsed = Math.floor(Number(e.target.value));
              if (Number.isFinite(parsed) && parsed >= 1) {
                onSelectDuration(Math.min(180, parsed));
              }
            }}
            className="w-16 px-2.5 py-1 rounded-full border border-[var(--cr-hairline)] bg-[var(--cr-surface)] text-xs font-body text-[var(--cr-ink)] tabular-nums text-center focus:outline-none focus:border-[var(--cr-hairline-strong)]"
          />
        </div>
      </div>

      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={onToggleRun}
          className="cr-btn-primary flex-1 !min-h-[40px] text-xs"
        >
          {running ? (
            <>
              <Pause className="w-4 h-4" />
              Pause
            </>
          ) : (
            <>
              <Play className="w-4 h-4" />
              {secondsLeft < totalSeconds && secondsLeft > 0 ? 'Resume' : 'Start'}
            </>
          )}
        </button>

        <button
          type="button"
          onClick={onReset}
          title="Reset timer"
          className="cr-btn-secondary !min-h-[40px] !px-3.5 text-xs"
        >
          <RotateCcw className="w-3.5 h-3.5" />
          Reset
        </button>

        <button
          type="button"
          onClick={onTestChime}
          title="Test audible notification"
          className="cr-btn-secondary !min-h-[40px] !px-3"
        >
          <Bell className="w-3.5 h-3.5" />
        </button>
      </div>
    </div>
  );
}
