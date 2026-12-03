import { useEffect, useRef, useState, type MutableRefObject } from 'react';
import type { LipSyncFrame, ReaderStatus } from '../core/types';

interface MascotProps {
  status: ReaderStatus;
  lipSyncRef: MutableRefObject<LipSyncFrame>;
  sentencePulse: number;
  width?: number;
  expoundActive?: boolean;
  quizCompleted?: boolean;
}

export type MascotExpression =
  | 'idle'
  | 'listening'
  | 'reading'
  | 'thinking'
  | 'answering'
  | 'paused'
  | 'happy';

function resolveMascotExpression(
  status: ReaderStatus,
  expoundActive: boolean,
  quizCompleted: boolean
): MascotExpression {
  if (status === 'reading') return 'reading';
  if (status === 'searching' || status === 'expounding') return 'thinking';
  if (status === 'finished' || quizCompleted) return 'happy';
  if (status === 'answering') return 'answering';
  if (expoundActive && (status === 'idle' || status === 'listening' || status === 'paused')) {
    return 'thinking';
  }
  if (status === 'listening') return 'listening';
  if (status === 'paused') return 'paused';
  return 'idle';
}

/**
 * Compute SVG mouth path & optional inner tongue path from openness [0..1], spread [-1..1], and expression.
 * Center of mouth is (130, 126).
 */
function computeMouthPaths(
  openness: number,
  spread: number,
  expression: MascotExpression = 'idle'
): {
  mouthD: string;
  closed: boolean;
  tongueD: string | null;
} {
  const o = Math.max(0, Math.min(1, openness));
  if (o < 0.08) {
    if (expression === 'thinking') {
      return {
        mouthD: 'M 118 128 Q 126 123 134 127 Q 140 129 144 124',
        closed: true,
        tongueD: null,
      };
    }
    if (expression === 'happy') {
      return {
        mouthD: 'M 112 120 Q 130 143 148 120 Q 130 124 112 120 Z',
        closed: false,
        tongueD: 'M 122 130 Q 130 125 138 130 Q 130 135 122 130 Z',
      };
    }
    if (expression === 'paused') {
      return {
        mouthD: 'M 117 126 Q 130 128 143 126',
        closed: true,
        tongueD: null,
      };
    }
    return {
      mouthD: 'M 114 124 Q 130 135 146 124',
      closed: true,
      tongueD: null,
    };
  }

  // Spread: +1 (high freq) => wider & flatter; -1 (low freq) => narrower & rounder ("oo")
  const widthFactor = 1 + spread * 0.28;
  const heightFactor = 1 - spread * 0.2;

  let baseRx = 10;
  let baseRy = 6;
  if (o < 0.4) {
    // 0.3 -> small oval
    const t = (o - 0.08) / 0.32;
    baseRx = 8 + t * 6;
    baseRy = 5 + t * 5;
  } else if (o < 0.78) {
    // 0.7 -> wide oval
    const t = (o - 0.4) / 0.38;
    baseRx = 14 + t * 8;
    baseRy = 10 + t * 6;
  } else {
    // 1.0 -> tall oval with tongue
    const t = (o - 0.78) / 0.22;
    baseRx = 22 - t * 3;
    baseRy = 16 + t * 9;
  }

  const rx = Math.max(6, Math.min(26, baseRx * widthFactor));
  const ry = Math.max(4, Math.min(26, baseRy * heightFactor));
  const cx = 130;
  const cy = 126;

  // Symmetric oval path around (cx, cy)
  const mouthD = `M ${cx - rx} ${cy} A ${rx} ${ry} 0 1 0 ${cx + rx} ${cy} A ${rx} ${ry} 0 1 0 ${cx - rx} ${cy} Z`;

  let tongueD: string | null = null;
  if (o >= 0.78) {
    const trx = rx * 0.58;
    const tryY = ry * 0.42;
    const tcy = cy + ry * 0.52;
    tongueD = `M ${cx - trx} ${tcy} Q ${cx} ${tcy - tryY * 1.4} ${cx + trx} ${tcy} A ${rx * 0.72} ${ry * 0.5} 0 0 1 ${cx - trx} ${tcy} Z`;
  }

  return { mouthD, closed: false, tongueD };
}

export function Mascot({
  status,
  lipSyncRef,
  sentencePulse,
  width = 260,
  expoundActive = false,
  quizCompleted = false,
}: MascotProps) {
  const bodyGroupRef = useRef<SVGGElement | null>(null);
  const mouthPathRef = useRef<SVGPathElement | null>(null);
  const tonguePathRef = useRef<SVGPathElement | null>(null);
  const squiggleRef = useRef<SVGGElement | null>(null);
  const leftEyeGroupRef = useRef<SVGGElement | null>(null);
  const rightEyeGroupRef = useRef<SVGGElement | null>(null);

  const [reducedMotion, setReducedMotion] = useState(false);
  const [isHovered, setIsHovered] = useState(false);
  const bobStartRef = useRef(0);
  const nextBlinkAtRef = useRef(performance.now() + 3400);
  const blinkEndAtRef = useRef(0);

  const expression = resolveMascotExpression(status, expoundActive, quizCompleted);

  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return;
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    setReducedMotion(mq.matches);
    const handler = (e: MediaQueryListEvent) => setReducedMotion(e.matches);
    mq.addEventListener?.('change', handler);
    return () => mq.removeEventListener?.('change', handler);
  }, []);

  // Trigger 4px sentence start bob
  useEffect(() => {
    if (status === 'reading' || status === 'answering') {
      bobStartRef.current = performance.now();
    }
  }, [sentencePulse, status]);

  useEffect(() => {
    let rafId = 0;

    const animate = (now: number) => {
      const activeSpeaking = status === 'reading' || status === 'answering';
      const frame = activeSpeaking ? lipSyncRef.current : { openness: 0, spread: 0 };

      // Respect prefers-reduced-motion: still face + simple open/close mouth
      if (reducedMotion) {
        const simpleOpen = frame.openness > 0.25 ? 0.55 : 0;
        const { mouthD, closed, tongueD } = computeMouthPaths(simpleOpen, 0, expression);
        if (mouthPathRef.current) {
          mouthPathRef.current.setAttribute('d', mouthD);
          mouthPathRef.current.setAttribute('fill', closed ? 'none' : '#111111');
        }
        if (tonguePathRef.current) {
          tonguePathRef.current.setAttribute('d', tongueD || '');
          tonguePathRef.current.style.display = tongueD ? 'block' : 'none';
        }
        if (bodyGroupRef.current) {
          bodyGroupRef.current.style.transform = status === 'listening' ? 'rotate(6deg)' : 'none';
        }
        rafId = requestAnimationFrame(animate);
        return;
      }

      // 1. Update mouth path from RMS openness + low/high frequency spread + expression
      const effectiveOpenness = status === 'paused' ? 0 : frame.openness;
      const { mouthD, closed, tongueD } = computeMouthPaths(
        effectiveOpenness,
        frame.spread,
        expression
      );
      if (mouthPathRef.current) {
        mouthPathRef.current.setAttribute('d', mouthD);
        mouthPathRef.current.setAttribute('fill', closed ? 'none' : '#111111');
      }
      if (tonguePathRef.current) {
        if (tongueD) {
          tonguePathRef.current.setAttribute('d', tongueD);
          tonguePathRef.current.style.display = 'block';
        } else {
          tonguePathRef.current.style.display = 'none';
        }
      }

      // 2. Blinking every 3 to 5 seconds during reading / answering / listening (keep open on hover)
      if (!isHovered && (status === 'reading' || status === 'answering' || status === 'listening')) {
        if (now >= nextBlinkAtRef.current) {
          blinkEndAtRef.current = now + 130;
          nextBlinkAtRef.current = now + 3000 + Math.random() * 2000;
        }
        const isBlinking = now < blinkEndAtRef.current;
        const eyeScaleY = isBlinking ? 'scaleY(0.1)' : 'scaleY(1)';
        if (leftEyeGroupRef.current) leftEyeGroupRef.current.style.transform = eyeScaleY;
        if (rightEyeGroupRef.current) rightEyeGroupRef.current.style.transform = eyeScaleY;
      } else {
        if (leftEyeGroupRef.current) leftEyeGroupRef.current.style.transform = 'scaleY(1)';
        if (rightEyeGroupRef.current) rightEyeGroupRef.current.style.transform = 'scaleY(1)';
      }

      // 3. Body squash & stretch + idle breathing + sentence bob + listening/thinking head tilt
      if (bodyGroupRef.current) {
        let scaleX = 1;
        let scaleY = 1;
        let translateY = 0;
        let rotateDeg = 0;

        if (status === 'idle') {
          // Scale 1.00 to 1.02 and back every 3 seconds
          const breath = (Math.sin((now / 3000) * Math.PI * 2) + 1) * 0.5;
          const s = 1 + breath * 0.02;
          scaleX = s;
          scaleY = s;
        } else {
          // Squash & stretch with mouth openness: 3% taller, 2% narrower at max openness
          scaleY = 1 + 0.03 * effectiveOpenness;
          scaleX = 1 - 0.02 * effectiveOpenness;
        }

        if (status === 'listening') {
          rotateDeg = 6;
        } else if (expression === 'thinking') {
          rotateDeg = -4;
        }

        if (activeSpeaking && bobStartRef.current > 0) {
          const elapsed = now - bobStartRef.current;
          if (elapsed < 260) {
            // Smooth 4px bob curve on each sentence start
            translateY = -4 * Math.sin((elapsed / 260) * Math.PI);
          }
        }

        bodyGroupRef.current.style.transform = `translateY(${translateY.toFixed(2)}px) rotate(${rotateDeg}deg) scale(${scaleX.toFixed(4)}, ${scaleY.toFixed(4)})`;
      }

      // 4. Searching / expounding squiggle rotation
      if (squiggleRef.current && (status === 'searching' || status === 'expounding')) {
        const angle = ((now % 1600) / 1600) * 360;
        squiggleRef.current.style.transform = `rotate(${angle.toFixed(1)}deg)`;
      }

      rafId = requestAnimationFrame(animate);
    };

    rafId = requestAnimationFrame(animate);
    return () => cancelAnimationFrame(rafId);
  }, [expression, isHovered, lipSyncRef, reducedMotion, status]);

  const isReadingOrAnswering = status === 'reading' || status === 'answering';
  const breathingClass =
    isReadingOrAnswering && !reducedMotion
      ? sentencePulse % 2 === 0
        ? 'cr-mascot-breathing-a'
        : 'cr-mascot-breathing-b'
      : '';

  const showSparkles = expression === 'answering' || expression === 'happy';
  const isActivelySearching = status === 'searching' || status === 'expounding';

  return (
    <div
      className={`cr-mascot-container relative flex flex-col items-center justify-end select-none ${breathingClass}`}
      style={{ width: `${width}px` }}
      data-sentence-pulse={sentencePulse}
      data-expression={expression}
      aria-label={`Mascot status: ${status}, expression: ${expression}`}
      onMouseEnter={() => setIsHovered(true)}
      onMouseLeave={() => setIsHovered(false)}
    >
      {expression === 'happy' && (
        <div className="mb-1 px-3 py-1 rounded-full border-2 border-[#111111] bg-[#FFE600] text-[#111111] font-heading text-base font-bold">
          {status === 'finished' ? 'Section done!' : 'Quiz done!'}
        </div>
      )}

      <svg
        viewBox="0 0 260 205"
        className="w-full h-auto overflow-visible"
        role="img"
        aria-hidden="true"
      >
        <g
          ref={bodyGroupRef}
          style={{ transformOrigin: '130px 180px' }}
        >
          {/* Searching / Expounding state: rotating curly black squiggle above head */}
          {isActivelySearching && (
            <g ref={squiggleRef} style={{ transformOrigin: '130px 22px' }}>
              <path
                d="M 116 26 C 116 14, 126 14, 126 24 C 126 32, 134 32, 134 22 C 134 12, 144 12, 144 24"
                fill="none"
                stroke="var(--cr-black)"
                strokeWidth="3.5"
                strokeLinecap="round"
              />
            </g>
          )}

          {/* Expound resting state: subtle thought dots above right brow */}
          {expression === 'thinking' && !isActivelySearching && (
            <g>
              <circle cx="196" cy="52" r="3" fill="var(--cr-black)" />
              <circle cx="207" cy="40" r="4.5" fill="var(--cr-black)" />
              <circle cx="221" cy="27" r="6" fill="var(--cr-black)" />
            </g>
          )}

          {/* Answering / Happy states: crisp yellow sparkle shapes */}
          {showSparkles && (
            <g>
              <path
                d="M 38 72 L 42 82 L 52 86 L 42 90 L 38 100 L 34 90 L 24 86 L 34 82 Z"
                fill="#FFE600"
                stroke="none"
              />
              <path
                d="M 222 64 L 225 72 L 233 75 L 225 78 L 222 86 L 219 78 L 211 75 L 219 72 Z"
                fill="#FFE600"
                stroke="none"
              />
              {expression === 'happy' && (
                <path
                  d="M 130 10 L 134 20 L 144 24 L 134 28 L 130 38 L 126 28 L 116 24 L 126 20 Z"
                  fill="#FFE600"
                  stroke="none"
                />
              )}
            </g>
          )}

          {/* Listening state: small black dot + ear wave icon beside head */}
          {status === 'listening' && expression !== 'happy' && (
            <g transform="translate(208, 72)">
              <circle cx="6" cy="18" r="4" fill="var(--cr-black)" />
              <path
                d="M 14 10 Q 22 18 14 26"
                fill="none"
                stroke="var(--cr-black)"
                strokeWidth="3"
                strokeLinecap="round"
              />
              <path
                d="M 21 4 Q 33 18 21 32"
                fill="none"
                stroke="var(--cr-black)"
                strokeWidth="3"
                strokeLinecap="round"
              />
            </g>
          )}

          {/* Main Yellow Blob Body: rounded lower body, flat top with 3 tuft points */}
          <path
            d="M 60 198
               C 50 165, 50 112, 66 84
               C 76 66, 90 56, 102 54
               L 111 36
               L 122 52
               L 131 32
               L 140 52
               L 150 37
               L 158 54
               C 172 56, 185 66, 194 84
               C 210 112, 210 165, 200 198
               Z"
            fill="#FFE600"
            stroke="none"
          />

          {/* Soft rosy cheeks when happy */}
          {expression === 'happy' && (
            <g>
              <ellipse cx="86" cy="115" rx="8" ry="4.5" fill="#FF9E6D" opacity="0.55" />
              <ellipse cx="174" cy="115" rx="8" ry="4.5" fill="#FF9E6D" opacity="0.55" />
            </g>
          )}

          {/* Expressive eyebrows for thinking & answering */}
          {expression === 'thinking' && (
            <g>
              <path
                d="M 95 79 Q 106 72 117 78"
                fill="none"
                stroke="#111111"
                strokeWidth="2.8"
                strokeLinecap="round"
              />
              <path
                d="M 143 81 Q 154 78 165 74"
                fill="none"
                stroke="#111111"
                strokeWidth="2.8"
                strokeLinecap="round"
              />
            </g>
          )}
          {expression === 'answering' && (
            <g>
              <path
                d="M 97 80 Q 106 75 115 80"
                fill="none"
                stroke="#111111"
                strokeWidth="2.5"
                strokeLinecap="round"
              />
              <path
                d="M 145 80 Q 154 75 163 80"
                fill="none"
                stroke="#111111"
                strokeWidth="2.5"
                strokeLinecap="round"
              />
            </g>
          )}

          {/* Eyes (separate elements for independent expressions & blinking; open on hover when idle) */}
          {expression === 'idle' && !isHovered ? (
            <g>
              {/* Closed relaxed curve eyes */}
              <path
                d="M 96 98 Q 106 105 116 98"
                fill="none"
                stroke="#111111"
                strokeWidth="3"
                strokeLinecap="round"
              />
              <path
                d="M 144 98 Q 154 105 164 98"
                fill="none"
                stroke="#111111"
                strokeWidth="3"
                strokeLinecap="round"
              />
            </g>
          ) : expression === 'happy' && status === 'finished' ? (
            <g>
              {/* Heart eyes for Section finished */}
              <path
                d="M 106 106 C 106 106 94 98 94 90 C 94 85 98 83 102 85 C 104 86 106 89 106 89 C 106 89 108 86 110 85 C 114 83 118 85 118 90 C 118 98 106 106 106 106 Z"
                fill="#111111"
              />
              <path
                d="M 154 106 C 154 106 142 98 142 90 C 142 85 146 83 150 85 C 152 86 154 89 154 89 C 154 89 156 86 158 85 C 162 83 166 85 166 90 C 166 98 154 106 154 106 Z"
                fill="#111111"
              />
            </g>
          ) : expression === 'happy' ? (
            <g>
              {/* Joyful upturned crescent eyes when quiz is completed */}
              <path
                d="M 95 101 Q 106 87 117 101"
                fill="none"
                stroke="#111111"
                strokeWidth="3.5"
                strokeLinecap="round"
              />
              <path
                d="M 143 101 Q 154 87 165 101"
                fill="none"
                stroke="#111111"
                strokeWidth="3.5"
                strokeLinecap="round"
              />
            </g>
          ) : expression === 'thinking' ? (
            <g>
              {/* Oval eyes looking up and to the right */}
              <ellipse cx="106" cy="96" rx="8" ry="11" fill="#FFFFFF" stroke="#111111" strokeWidth="2.2" />
              <circle cx="109" cy="91" r="4.5" fill="#111111" />
              <ellipse cx="154" cy="96" rx="8" ry="11" fill="#FFFFFF" stroke="#111111" strokeWidth="2.2" />
              <circle cx="157" cy="91" r="4.5" fill="#111111" />
            </g>
          ) : (
            <g
              className={
                expression === 'idle' && isHovered && !reducedMotion
                  ? 'cr-mascot-eyes-open'
                  : undefined
              }
            >
              {/* Open oval eyes (wider when listening or hovered, blinking when reading/answering/listening) */}
              <g ref={leftEyeGroupRef} style={{ transformOrigin: '106px 97px' }}>
                <ellipse
                  cx="106"
                  cy="97"
                  rx={expression === 'listening' ? 8.5 : isHovered ? 8 : 7}
                  ry={expression === 'listening' ? 12 : isHovered ? 11 : 10}
                  fill="#111111"
                />
                <circle
                  cx={isReadingOrAnswering ? 108.5 : 108}
                  cy="93"
                  r="2.4"
                  fill="#FFFFFF"
                />
              </g>
              <g ref={rightEyeGroupRef} style={{ transformOrigin: '154px 97px' }}>
                <ellipse
                  cx="154"
                  cy="97"
                  rx={expression === 'listening' ? 8.5 : isHovered ? 8 : 7}
                  ry={expression === 'listening' ? 12 : isHovered ? 11 : 10}
                  fill="#111111"
                />
                <circle
                  cx={isReadingOrAnswering ? 156.5 : 156}
                  cy="93"
                  r="2.4"
                  fill="#FFFFFF"
                />
              </g>
            </g>
          )}

          {/* Mouth (no nose!) */}
          <path
            ref={mouthPathRef}
            d="M 114 124 Q 130 135 146 124"
            fill="none"
            stroke="#111111"
            strokeWidth="3"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <path
            ref={tonguePathRef}
            d=""
            fill="#FFF6A8"
            style={{ display: 'none' }}
          />

          {/* Paused state: one hand raised in a stop gesture */}
          {status === 'paused' && expression !== 'happy' && (
            <g transform="translate(182, 108)">
              <path
                d="M 8 36 L 8 14 C 8 10 13 10 13 14 L 13 24 L 14 7 C 14 3 19 3 19 7 L 19 23 L 21 5 C 21 1 26 1 26 5 L 26 23 L 28 9 C 28 5 33 5 33 9 L 33 27 L 36 22 C 39 19 43 22 40 26 L 32 42 C 29 48 12 48 8 36 Z"
                fill="#FFE600"
                stroke="#E5CC00"
                strokeWidth="1.5"
                strokeLinejoin="round"
              />
            </g>
          )}
        </g>
      </svg>
    </div>
  );
}
