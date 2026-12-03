import { useMemo } from 'react';
import { getTodayDateKey } from '../core/storage';
import type { StudyLog } from '../core/types';

interface StudyCalendarProps {
  studyLog: StudyLog;
}

const WEEKDAYS = ['M', 'T', 'W', 'T', 'F', 'S', 'S'];

function MiniMascotFace({ minutes }: { minutes: number }) {
  // 0 = gray flat face (#F2F2EE), <15 = yellow smile (#FFE600), >=15 = yellow open mouth + star
  if (minutes <= 0) {
    return (
      <svg viewBox="0 0 40 40" className="w-8 h-8" aria-hidden="true">
        <rect
          x="3"
          y="6"
          width="34"
          height="31"
          rx="14"
          fill="var(--cr-divider)"
          stroke="var(--cr-outline)"
          strokeWidth="2"
        />
        <circle cx="14.5" cy="19" r="2" fill="var(--cr-black)" />
        <circle cx="25.5" cy="19" r="2" fill="var(--cr-black)" />
        <line
          x1="14"
          y1="26.5"
          x2="26"
          y2="26.5"
          stroke="var(--cr-black)"
          strokeWidth="2"
          strokeLinecap="round"
        />
      </svg>
    );
  }

  if (minutes < 15) {
    return (
      <svg viewBox="0 0 40 40" className="w-8 h-8" aria-hidden="true">
        <rect
          x="3"
          y="6"
          width="34"
          height="31"
          rx="14"
          fill="#FFE600"
          stroke="#111111"
          strokeWidth="2"
        />
        <circle cx="14.5" cy="19" r="2.1" fill="#111111" />
        <circle cx="25.5" cy="19" r="2.1" fill="#111111" />
        <path
          d="M 14 25.5 Q 20 30.5 26 25.5"
          fill="none"
          stroke="#111111"
          strokeWidth="2"
          strokeLinecap="round"
        />
      </svg>
    );
  }

  return (
    <svg viewBox="0 0 40 40" className="w-8 h-8" aria-hidden="true">
      <rect
        x="3"
        y="6"
        width="34"
        height="31"
        rx="14"
        fill="#FFE600"
        stroke="#111111"
        strokeWidth="2"
      />
      <circle cx="14.5" cy="18.5" r="2.1" fill="#111111" />
      <circle cx="25.5" cy="18.5" r="2.1" fill="#111111" />
      <ellipse cx="20" cy="26.5" rx="4.5" ry="4" fill="#111111" />
      {/* Star badge at top-right */}
      <path
        d="M 32 2 L 33.8 6.2 L 38.4 6.6 L 34.9 9.6 L 36 14 L 32 11.6 L 28 14 L 29.1 9.6 L 25.6 6.6 L 30.2 6.2 Z"
        fill="#FFE600"
        stroke="#111111"
        strokeWidth="1.5"
        strokeLinejoin="round"
      />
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
    // Monday-first offset: 0 (Mon) .. 6 (Sun)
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
      <div className="cr-card p-4 space-y-3">
        <div className="flex items-center justify-between border-b border-[#F2F2EE] pb-2.5">
          <h3 className="font-heading text-lg font-bold text-[#111111]">Study calendar</h3>
          <span className="font-label text-[#111111]">{monthLabel}</span>
        </div>

        <div className="grid grid-cols-7 gap-1.5 text-center">
          {WEEKDAYS.map((w, idx) => (
            <div key={idx} className="font-label text-[#111111] pb-1">
              {w}
            </div>
          ))}

          {cells.map((cell, idx) => {
            if (cell.day === null) {
              return <div key={`empty_${idx}`} className="h-12" />;
            }
            const isToday = cell.dateKey === todayKey;
            return (
              <div
                key={cell.dateKey}
                title={`${cell.dateKey}: ${Math.round(cell.minutes)} min studied`}
                className={`flex flex-col items-center justify-center py-1 rounded-[14px] ${
                  isToday ? 'bg-[#FFF6A8] border-2 border-[#111111]' : ''
                }`}
              >
                <MiniMascotFace minutes={cell.minutes} />
                <span className="font-heading text-[11px] font-bold tabular-nums text-[#111111] leading-none mt-0.5">
                  {cell.day}
                </span>
              </div>
            );
          })}
        </div>

        <div className="pt-2 border-t border-[#F2F2EE] flex items-center justify-between text-xs text-[#111111]">
          <span>0 min: resting</span>
          <span>1–14 min: smile</span>
          <span>15+ min: star</span>
        </div>
      </div>

      <div className="cr-card-soft p-4 flex items-center justify-between gap-3">
        <div>
          <div className="font-label text-[#111111]">Monthly progress</div>
          <p className="font-body text-[#111111] mt-0.5">
            You studied for{' '}
            <span className="font-heading font-bold tabular-nums">{daysStudiedCount}</span>{' '}
            {daysStudiedCount === 1 ? 'day' : 'days'}
          </p>
        </div>
        <div className="font-heading text-3xl font-bold tabular-nums text-[#111111]">
          {daysStudiedCount}
        </div>
      </div>
    </div>
  );
}
