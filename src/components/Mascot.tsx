import { useEffect, useRef, useState, type MutableRefObject } from 'react';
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
        mouthD: 'M 114 135 Q 130 120 146 135',
        closed: true,
        tongueD: null,
      };
    }
    if (buttonHovered) {
      // Warm, wider smile when cursor is over the button
      return {
        mouthD: 'M 104 120 Q 130 146 156 120',
        closed: true,
        tongueD: null,
      };
    }
    if (expression === 'thinking') {
      return {
        mouthD: 'M 118 128 Q 126 123 134 127 Q 140 129 144 124',
        closed: true,
        tongueD: null,
      };
    }
    // Default pleasant smile (not dramatic, clean curve)
    return {
      mouthD: 'M 112 122 Q 130 138 148 122',
      closed: true,
      tongueD: null,
    };
  }

  const widthFactor = 1 + spread * 0.28;
  const heightFactor = 1 - spread * 0.2;

  let baseRx = 10;
  let baseRy = 6;
  if (o < 0.4) {
    const t = (o - 0.08) / 0.32;
    baseRx = 8 + t * 6;
    baseRy = 5 + t * 5;
  } else if (o < 0.78) {
    const t = (o - 0.4) / 0.38;
    baseRx = 14 + t * 8;
    baseRy = 10 + t * 6;
  } else {
    const t = (o - 0.78) / 0.22;
    baseRx = 22 - t * 3;
    baseRy = 16 + t * 9;
  }

  const rx = Math.max(6, Math.min(26, baseRx * widthFactor));
  const ry = Math.max(4, Math.min(26, baseRy * heightFactor));
  const cx = 130;
  const cy = 126;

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
  buttonHovered = false,
  isSad = false,
  isHappy = false,
}: MascotProps) {
  const bodyGroupRef = useRef<SVGGElement | null>(null);
  const mouthPathRef = useRef<SVGPathElement | null>(null);
  const tonguePathRef = useRef<SVGPathElement | null>(null);
  const leftEyeGroupRef = useRef<SVGGElement | null>(null);
  const rightEyeGroupRef = useRef<SVGGElement | null>(null);

  const [reducedMotion, setReducedMotion] = useState(false);
  const mouseOffsetRef = useRef({ x: 0, y: 0 });
  const bobStartRef = useRef(0);
  const nextBlinkAtRef = useRef(performance.now() + 3800);
  const blinkEndAtRef = useRef(0);

  const expression = resolveMascotExpression(status, expoundActive, quizCompleted, isSad, isHappy);

  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return;
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    setReducedMotion(mq.matches);
    const handler = (e: MediaQueryListEvent) => setReducedMotion(e.matches);
    mq.addEventListener?.('change', handler);
    return () => mq.removeEventListener?.('change', handler);
  }, []);

  // Track cursor movement in ref to eliminate React re-render glitching
  useEffect(() => {
    const handleMouseMove = (e: MouseEvent) => {
      const cx = window.innerWidth / 2;
      const cy = window.innerHeight / 2;
      mouseOffsetRef.current = {
        x: Math.max(-3, Math.min(3, (e.clientX - cx) * 0.012)),
        y: Math.max(-2, Math.min(2, (e.clientY - cy) * 0.012)),
      };
    };
    window.addEventListener('mousemove', handleMouseMove);
    return () => window.removeEventListener('mousemove', handleMouseMove);
  }, []);

  // Trigger 4px sentence start bob
  useEffect(() => {
    if (status === 'reading' || status === 'answering') {
      bobStartRef.current = performance.now();
    }
  }, [sentencePulse, status]);

  // Main 60fps animation loop: handles mouth, idle breath, eye pupil tracking, and 4-second blinks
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

      // 2. Eye pupil tracking + unified 4-second blinking
      if (!reducedMotion) {
        if (now >= nextBlinkAtRef.current) {
          blinkEndAtRef.current = now + 130;
          nextBlinkAtRef.current = now + 4000;
        }
        const isBlinking = now < blinkEndAtRef.current;
        const eyeScaleY = isBlinking ? 0.1 : 1;
        const eyeTransform = `translate(${mouseOffsetRef.current.x.toFixed(2)}px, ${mouseOffsetRef.current.y.toFixed(2)}px) scaleY(${eyeScaleY})`;

        if (leftEyeGroupRef.current) leftEyeGroupRef.current.style.transform = eyeTransform;
        if (rightEyeGroupRef.current) rightEyeGroupRef.current.style.transform = eyeTransform;
      }

      // 3. Body squash & stretch + idle breath
      if (bodyGroupRef.current && !reducedMotion) {
        let scaleX = 1;
        let scaleY = 1;
        let translateY = 0;
        let rotateDeg = 0;

        if (status === 'idle') {
          const breath = (Math.sin((now / 3000) * Math.PI * 2) + 1) * 0.5;
          const s = 1 + breath * 0.015;
          scaleX = s;
          scaleY = s;
        } else {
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
            translateY = -4 * Math.sin((elapsed / 260) * Math.PI);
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
        viewBox="0 0 260 198"
        className="w-full h-auto overflow-visible block"
        role="img"
        aria-hidden="true"
      >
        <g ref={bodyGroupRef} style={{ transformOrigin: '130px 180px' }}>
          {/* Main Yellow Blob Body */}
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

          {/* Subtle friendly rosy cheeks when smiling */}
          {expression !== 'sad' && (
            <g>
              <ellipse cx="86" cy="115" rx="7.5" ry="4" fill="#FF9E6D" opacity="0.45" />
              <ellipse cx="174" cy="115" rx="7.5" ry="4" fill="#FF9E6D" opacity="0.45" />
            </g>
          )}

          {/* Subtle sad eyebrows when moving away */}
          {expression === 'sad' && (
            <g>
              <path
                d="M 97 81 Q 107 86 117 81"
                fill="none"
                stroke="#111111"
                strokeWidth="2.5"
                strokeLinecap="round"
              />
              <path
                d="M 143 81 Q 153 86 163 81"
                fill="none"
                stroke="#111111"
                strokeWidth="2.5"
                strokeLinecap="round"
              />
            </g>
          )}

          {/* Clean, calm open eyes with white specular highlight */}
          <g>
            <g ref={leftEyeGroupRef} style={{ transformOrigin: '106px 97px' }}>
              <ellipse cx="106" cy="97" rx="7.5" ry="11" fill="#111111" />
              <circle cx="108.5" cy="93" r="2.4" fill="#FFFFFF" />
            </g>
            <g ref={rightEyeGroupRef} style={{ transformOrigin: '154px 97px' }}>
              <ellipse cx="154" cy="97" rx="7.5" ry="11" fill="#111111" />
              <circle cx="156.5" cy="93" r="2.4" fill="#FFFFFF" />
            </g>
          </g>

          {/* Simple mouth line */}
          <path
            ref={mouthPathRef}
            d="M 112 122 Q 130 138 148 122"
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
        </g>
      </svg>
    </div>
  );
}
