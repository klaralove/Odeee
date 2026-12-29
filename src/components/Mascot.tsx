import { useEffect, useId, useRef, useState, type MutableRefObject } from 'react';
import type { LipSyncFrame, ReaderStatus } from '../core/types';

interface MascotProps {
  status: ReaderStatus;
  lipSyncRef: MutableRefObject<LipSyncFrame>;
  sentencePulse: number;
  width?: number;
  expoundActive?: boolean;
  quizCompleted?: boolean;
  buttonHovered?: boolean;
  isSad?: boolean;
  isHappy?: boolean;
}

export type MascotExpression =
  | 'idle'
  | 'listening'
  | 'reading'
  | 'thinking'
  | 'answering'
  | 'paused'
  | 'happy'
  | 'sad';

const INK_COLOR = '#1C1B18';

function resolveMascotExpression(
  status: ReaderStatus,
  expoundActive: boolean,
  quizCompleted: boolean,
  isSad: boolean,
  isHappy: boolean
): MascotExpression {
  if (isSad) return 'sad';
  if (isHappy) return 'happy';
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

function computeMouthPaths(
  openness: number,
  spread: number,
  expression: MascotExpression = 'idle',
  buttonHovered: boolean = false
): {
  mouthD: string;
  closed: boolean;
  tongueD: string | null;
} {
  const o = Math.max(0, Math.min(1, openness));
  if (o < 0.08) {
    if (expression === 'sad') {
      return {
        mouthD: 'M 118 134 Q 130 123 142 134',
        closed: true,
        tongueD: null,
      };
    }
    if (buttonHovered || expression === 'happy') {
      return {
        mouthD: 'M 110 122 Q 130 140 150 122',
        closed: true,
        tongueD: null,
      };
    }
    if (expression === 'thinking') {
      return {
        mouthD: 'M 121 128 Q 127 125 133 128 Q 138 130 141 126',
        closed: true,
        tongueD: null,
      };
    }
    if (expression === 'listening') {
      return {
        mouthD: 'M 122 126 Q 130 131 138 126',
        closed: true,
        tongueD: null,
      };
    }
    // Calm, understated resting smile
    return {
      mouthD: 'M 116 124 Q 130 135 144 124',
      closed: true,
      tongueD: null,
    };
  }

  const widthFactor = 1 + spread * 0.24;
  const heightFactor = 1 - spread * 0.18;

  let baseRx = 8;
  let baseRy = 5;
  if (o < 0.4) {
    const t = (o - 0.08) / 0.32;
    baseRx = 7 + t * 5;
    baseRy = 4.5 + t * 4.5;
  } else if (o < 0.78) {
    const t = (o - 0.4) / 0.38;
    baseRx = 12 + t * 6;
    baseRy = 9 + t * 5;
  } else {
    const t = (o - 0.78) / 0.22;
    baseRx = 18 - t * 2.5;
    baseRy = 14 + t * 7;
  }

  const rx = Math.max(5.5, Math.min(22, baseRx * widthFactor));
  const ry = Math.max(4, Math.min(21, baseRy * heightFactor));
  const cx = 130;
  const cy = 127;

  const mouthD = `M ${cx - rx} ${cy} A ${rx} ${ry} 0 1 0 ${cx + rx} ${cy} A ${rx} ${ry} 0 1 0 ${cx - rx} ${cy} Z`;

  let tongueD: string | null = null;
  if (o >= 0.78) {
    const trx = rx * 0.56;
    const tryY = ry * 0.4;
    const tcy = cy + ry * 0.5;
    tongueD = `M ${cx - trx} ${tcy} Q ${cx} ${tcy - tryY * 1.3} ${cx + trx} ${tcy} A ${rx * 0.7} ${ry * 0.46} 0 0 1 ${cx - trx} ${tcy} Z`;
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
  buttonHovered = false,
  isSad = false,
  isHappy = false,
}: MascotProps) {
  const uid = useId().replace(/:/g, '');
  const gradId = `odee-grad-${uid}`;
  const sheenId = `odee-sheen-${uid}`;

  const bodyGroupRef = useRef<SVGGElement | null>(null);
  const mouthPathRef = useRef<SVGPathElement | null>(null);
  const tonguePathRef = useRef<SVGPathElement | null>(null);
  const leftEyeGroupRef = useRef<SVGGElement | null>(null);
  const rightEyeGroupRef = useRef<SVGGElement | null>(null);

  const [reducedMotion, setReducedMotion] = useState(false);
  const mouseOffsetRef = useRef({ x: 0, y: 0 });
  const bobStartRef = useRef(0);
  const nextBlinkAtRef = useRef(performance.now() + 3600);
  const blinkEndAtRef = useRef(0);

  const expression = resolveMascotExpression(status, expoundActive, quizCompleted, isSad, isHappy);
  const showFineDetails = width >= 64;
  const isActiveHalo = status === 'listening' || status === 'reading' || status === 'answering';

  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return;
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    setReducedMotion(mq.matches);
    const handler = (e: MediaQueryListEvent) => setReducedMotion(e.matches);
    mq.addEventListener?.('change', handler);
    return () => mq.removeEventListener?.('change', handler);
  }, []);

  useEffect(() => {
    const handleMouseMove = (e: MouseEvent) => {
      const cx = window.innerWidth / 2;
      const cy = window.innerHeight / 2;
      mouseOffsetRef.current = {
        x: Math.max(-2.6, Math.min(2.6, (e.clientX - cx) * 0.01)),
        y: Math.max(-1.8, Math.min(1.8, (e.clientY - cy) * 0.01)),
      };
    };
    window.addEventListener('mousemove', handleMouseMove);
    return () => window.removeEventListener('mousemove', handleMouseMove);
  }, []);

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

      // 1. Mouth update
      const effectiveOpenness = status === 'paused' ? 0 : frame.openness;
      const { mouthD, closed, tongueD } = computeMouthPaths(
        effectiveOpenness,
        frame.spread,
        expression,
        buttonHovered
      );
      if (mouthPathRef.current) {
        mouthPathRef.current.setAttribute('d', mouthD);
        mouthPathRef.current.setAttribute('fill', closed ? 'none' : INK_COLOR);
      }
      if (tonguePathRef.current) {
        if (tongueD) {
          tonguePathRef.current.setAttribute('d', tongueD);
          tonguePathRef.current.style.display = 'block';
        } else {
          tonguePathRef.current.style.display = 'none';
        }
      }

      // 2. Calm eye tracking + randomized natural blinking
      if (!reducedMotion) {
        if (now >= nextBlinkAtRef.current) {
          blinkEndAtRef.current = now + 120;
          const isDoubleBlink = Math.random() < 0.14;
          nextBlinkAtRef.current = isDoubleBlink
            ? now + 230
            : now + 3000 + Math.random() * 3400;
        }
        const isBlinking = now < blinkEndAtRef.current;
        const eyeScaleY = isBlinking ? 0.1 : 1;
        const eyeTransform = `translate(${mouseOffsetRef.current.x.toFixed(2)}px, ${mouseOffsetRef.current.y.toFixed(2)}px) scaleY(${eyeScaleY})`;

        if (leftEyeGroupRef.current) leftEyeGroupRef.current.style.transform = eyeTransform;
        if (rightEyeGroupRef.current) rightEyeGroupRef.current.style.transform = eyeTransform;
      }

      // 3. Subtle breathing + gentle posture shift
      if (bodyGroupRef.current && !reducedMotion) {
        let scaleX = 1;
        let scaleY = 1;
        let translateY = 0;
        let rotateDeg = 0;

        if (status === 'idle' || status === 'paused') {
          const breath = (Math.sin((now / 3600) * Math.PI * 2) + 1) * 0.5;
          translateY = -1.6 * breath;
          scaleX = 1 + breath * 0.008;
          scaleY = 1 - breath * 0.006;
        } else {
          scaleY = 1 + 0.022 * effectiveOpenness;
          scaleX = 1 - 0.015 * effectiveOpenness;
        }

        if (status === 'listening') {
          rotateDeg = 3;
        } else if (expression === 'thinking') {
          rotateDeg = -2.5;
        }

        if (activeSpeaking && bobStartRef.current > 0) {
          const elapsed = now - bobStartRef.current;
          if (elapsed < 260) {
            translateY += -3 * Math.sin((elapsed / 260) * Math.PI);
          }
        }

        bodyGroupRef.current.style.transform = `translateY(${translateY.toFixed(2)}px) rotate(${rotateDeg}deg) scale(${scaleX.toFixed(4)}, ${scaleY.toFixed(4)})`;
      }

      rafId = requestAnimationFrame(animate);
    };

    rafId = requestAnimationFrame(animate);
    return () => cancelAnimationFrame(rafId);
  }, [expression, lipSyncRef, reducedMotion, status, buttonHovered]);

  return (
    <div
      className="cr-mascot-container relative flex flex-col items-center justify-end select-none"
      style={{ width: `${width}px` }}
      data-sentence-pulse={sentencePulse}
      data-expression={expression}
      aria-label={`Mascot status: ${status}, expression: ${expression}`}
    >
      <svg
        viewBox="0 0 260 208"
        className="w-full h-auto overflow-visible block"
        role="img"
        aria-hidden="true"
      >
        <defs>
          <linearGradient id={gradId} x1="0%" y1="0%" x2="0%" y2="100%">
            <stop offset="0%" stopColor="#F7DC76" />
            <stop offset="55%" stopColor="#F2C94C" />
            <stop offset="100%" stopColor="#E4B331" />
          </linearGradient>
          <radialGradient id={sheenId} cx="42%" cy="28%" r="48%">
            <stop offset="0%" stopColor="#FFFFFF" stopOpacity="0.34" />
            <stop offset="100%" stopColor="#FFFFFF" stopOpacity="0" />
          </radialGradient>
        </defs>

        {/* Grounded ambient contact shadow */}
        {showFineDetails && (
          <ellipse cx="130" cy="193" rx="54" ry="7" fill="#1C1B18" opacity="0.1" />
        )}

        {/* Soft halo ring only when actively listening or speaking */}
        {isActiveHalo && (
          <ellipse
            cx="130"
            cy="118"
            rx="84"
            ry="76"
            fill="none"
            stroke="#F2C94C"
            strokeWidth={showFineDetails ? '3' : '5'}
            opacity="0.32"
          />
        )}

        <g ref={bodyGroupRef} style={{ transformOrigin: '130px 180px' }}>
          {/* Smooth organic rounded pebble silhouette */}
          <path
            d="M 130 40
               C 168 40, 200 69, 204 114
               C 208 156, 184 186, 130 186
               C 76 186, 52 156, 56 114
               C 60 69, 92 40, 130 40 Z"
            fill={`url(#${gradId})`}
          />

          {/* Subtle warm top sheen for quiet sculptural depth */}
          <path
            d="M 130 40
               C 168 40, 200 69, 204 114
               C 208 156, 184 186, 130 186
               C 76 186, 52 156, 56 114
               C 60 69, 92 40, 130 40 Z"
            fill={`url(#${sheenId})`}
          />

          {/* Soft understated rosy cheeks on larger sizes */}
          {showFineDetails && expression !== 'sad' && (
            <g opacity="0.24">
              <ellipse cx="83" cy="117" rx="8" ry="4.5" fill="#DF7D54" />
              <ellipse cx="177" cy="117" rx="8" ry="4.5" fill="#DF7D54" />
            </g>
          )}

          {/* Subtle eyebrows for sad / thinking states */}
          {expression === 'sad' && (
            <g fill="none" stroke={INK_COLOR} strokeWidth="2.4" strokeLinecap="round">
              <path d="M 94 84 Q 102 88 110 83" />
              <path d="M 150 83 Q 158 88 166 84" />
            </g>
          )}
          {expression === 'thinking' && showFineDetails && (
            <g fill="none" stroke={INK_COLOR} strokeWidth="2.2" strokeLinecap="round" opacity="0.72">
              <path d="M 94 85 Q 102 82 110 84" />
              <path d="M 150 81 Q 158 78 166 82" />
            </g>
          )}

          {/* Calm, wider-set espresso eyes */}
          <g>
            <g ref={leftEyeGroupRef} style={{ transformOrigin: '102px 101px' }}>
              <ellipse cx="102" cy="101" rx="6.2" ry="8.8" fill={INK_COLOR} />
              {showFineDetails && (
                <circle cx="104" cy="97.8" r="2" fill="#FFFFFF" opacity="0.9" />
              )}
            </g>
            <g ref={rightEyeGroupRef} style={{ transformOrigin: '158px 101px' }}>
              <ellipse cx="158" cy="101" rx="6.2" ry="8.8" fill={INK_COLOR} />
              {showFineDetails && (
                <circle cx="160" cy="97.8" r="2" fill="#FFFFFF" opacity="0.9" />
              )}
            </g>
          </g>

          {/* Refined mouth curve */}
          <path
            ref={mouthPathRef}
            d="M 116 124 Q 130 135 144 124"
            fill="none"
            stroke={INK_COLOR}
            strokeWidth="2.5"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <path
            ref={tonguePathRef}
            d=""
            fill="#F9E59A"
            style={{ display: 'none' }}
          />
        </g>
      </svg>
    </div>
  );
}
