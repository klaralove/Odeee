import { useMemo } from 'react';
import { getTodayDateKey } from '../core/storage';
import type { StudyLog } from '../core/types';

interface StudyCalendarProps {
  studyLog: StudyLog;
}

const WEEKDAYS = ['M', 'T', 'W', 'T', 'F', 'S', 'S'];

function MiniMascotFace({ minutes }: { minutes: number }) {
  if (minutes <= 0) {
    return (
      <svg viewBox="0 0 40 40" className="w-7 h-7" aria-hidden="true">
        <path
          d="M 20 7 C 28 7, 35 12.5, 35.5 21 C 36 28.5, 30.5 34.5, 20 34.5 C 9.5 34.5, 4 28.5, 4.5 21 C 5 12.5, 12 7, 20 7 Z"
          fill="var(--cr-wash)"
          stroke="var(--cr-hairline-strong)"
          strokeWidth="1.2"
        />
        <circle cx="15" cy="20" r="1.4" fill="var(--cr-muted)" />
        <circle cx="25" cy="20" r="1.4" fill="var(--cr-muted)" />
        <line
          x1="16"
          y1="25.5"
          x2="24"
          y2="25.5"
          stroke="var(--cr-muted)"
          strokeWidth="1.3"
          strokeLinecap="round"
        />
      </svg>
    );
  }

  if (minutes < 15) {
    return (
      <svg viewBox="0 0 40 40" className="w-7 h-7" aria-hidden="true">
        <path
          d="M 20 7 C 28 7, 35 12.5, 35.5 21 C 36 28.5, 30.5 34.5, 20 34.5 C 9.5 34.5, 4 28.5, 4.5 21 C 5 12.5, 12 7, 20 7 Z"
          fill="#F2C94C"
        />
        <circle cx="15" cy="19.5" r="1.6" fill="#1C1B18" />
        <circle cx="25" cy="19.5" r="1.6" fill="#1C1B18" />
        <path
          d="M 15.5 24.8 Q 20 28.5 24.5 24.8"
          fill="none"
          stroke="#1C1B18"
          strokeWidth="1.5"
          strokeLinecap="round"
        />
      </svg>
    );
  }

  return (
    <svg viewBox="0 0 40 40" className="w-7 h-7" aria-hidden="true">
      <path
        d="M 20 7 C 28 7, 35 12.5, 35.5 21 C 36 28.5, 30.5 34.5, 20 34.5 C 9.5 34.5, 4 28.5, 4.5 21 C 5 12.5, 12 7, 20 7 Z"
        fill="#F2C94C"
      />
      <circle cx="15" cy="19.5" r="1.6" fill="#1C1B18" />
      <circle cx="25" cy="19.5" r="1.6" fill="#1C1B18" />
      <path
        d="M 14.5 24 Q 20 29.5 25.5 24"
        fill="none"
        stroke="#1C1B18"
        strokeWidth="1.6"
        strokeLinecap="round"
      />
      <circle cx="33" cy="8.5" r="2.6" fill="#1C1B18" />
    </svg>
  );
}

export function StudyCalendar({ studyLog }: StudyCalendarProps) {
  const now = new Date();
  const year = now.getFullYear();
  const month = now.getMonth();
  const monthLabel = now.toLocaleString('en-US', { month: 'long', year: 'numeric' });
  const todayKey = getTodayDateKey(now);

  const { cells, daysStudiedCount } = useMemo(() => {
    const firstDay = new Date(year, month, 1);
    const totalDays = new Date(year, month + 1, 0).getDate();
    const startOffset = (firstDay.getDay() + 6) % 7;

    const grid: Array<{ day: number | null; dateKey?: string; minutes: number }> = [];
    for (let i = 0; i < startOffset; i++) {
      grid.push({ day: null, minutes: 0 });
    }

    let studied = 0;
    for (let d = 1; d <= totalDays; d++) {
      const dateKey = `${year}-${String(month + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
      const minutes = studyLog[dateKey] || 0;
      if (minutes > 0) studied++;
      grid.push({ day: d, dateKey, minutes });
    }

    return { cells: grid, daysStudiedCount: studied };
  }, [month, studyLog, year]);

  return (
    <div className="space-y-4">
      <div className="cr-card p-5 space-y-3.5">
        <div className="flex items-center justify-between border-b border-[var(--cr-hairline)] pb-3">
          <h3 className="font-heading text-sm font-semibold text-[var(--cr-ink)]">
            Listening calendar
          </h3>
          <span className="font-label text-xs text-[var(--cr-muted)]">{monthLabel}</span>
        </div>

        <div className="grid grid-cols-7 gap-1 text-center">
          {WEEKDAYS.map((w, idx) => (
            <div key={idx} className="font-label text-[11px] text-[var(--cr-muted)] pb-1">
              {w}
            </div>
          ))}

          {cells.map((cell, idx) => {
            if (cell.day === null) {
              return <div key={`empty_${idx}`} className="h-11" />;
            }
            const isToday = cell.dateKey === todayKey;
            return (
              <div
                key={cell.dateKey}
                title={`${cell.dateKey}: ${Math.round(cell.minutes)} min listened`}
                className={`flex flex-col items-center justify-center py-1 rounded-lg ${
                  isToday ? 'bg-[var(--cr-wash)] ring-1 ring-[var(--cr-hairline-strong)]' : ''
                }`}
              >
                <MiniMascotFace minutes={cell.minutes} />
                <span className="font-label text-[10px] tabular-nums text-[var(--cr-muted)] leading-none mt-1">
                  {cell.day}
                </span>
              </div>
            );
          })}
        </div>

        <div className="pt-2.5 border-t border-[var(--cr-hairline)] flex items-center justify-between text-[11px] font-body text-[var(--cr-muted)]">
          <span>0 min: resting</span>
          <span>1–14 min: active</span>
          <span>15+ min: goal day</span>
        </div>
      </div>

      <div className="flex items-center justify-between gap-3 px-1 py-2 border-b border-[var(--cr-hairline)]">
        <p className="font-body text-sm text-[var(--cr-ink-secondary)]">
          You stayed consistent for{' '}
          <span className="font-heading font-semibold tabular-nums text-[var(--cr-ink)]">
            {daysStudiedCount}
          </span>{' '}
          {daysStudiedCount === 1 ? 'day' : 'days'} this month
        </p>
        <span className="font-heading text-xl font-semibold tabular-nums text-[var(--cr-ink)]">
          {daysStudiedCount}
        </span>
      </div>
    </div>
  );
}
