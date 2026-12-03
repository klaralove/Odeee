import { useRef, useState } from 'react';
import { Mascot } from './Mascot';

interface OdeeLandingPageProps {
  onSignIn: () => void;
}

export function OdeeLandingPage({ onSignIn }: OdeeLandingPageProps) {
  const lipSyncRef = useRef({ openness: 0, spread: 0 });
  const [buttonHovered, setButtonHovered] = useState(false);
  const [hasHoveredButton, setHasHoveredButton] = useState(false);

  const handleButtonMouseEnter = () => {
    setButtonHovered(true);
    setHasHoveredButton(true);
  };

  const handleButtonMouseLeave = () => {
    setButtonHovered(false);
  };

  const isSad = hasHoveredButton && !buttonHovered;
  const isHappy = !isSad;

  return (
    <div className="max-w-3xl mx-auto px-6 py-6 text-center flex flex-col items-center justify-center min-h-[calc(100vh-65px)]">
      {/* Mascot (default happy with smile and open eyes, wide beaming smile on hover, frown when leaving) */}
      <div className="flex justify-center relative z-10 -mb-[2px] block leading-none">
        <Mascot
          status="idle"
          lipSyncRef={lipSyncRef}
          sentencePulse={0}
          width={240}
          buttonHovered={buttonHovered}
          isSad={isSad}
          isHappy={isHappy}
        />
      </div>

      {/* Badge with black outline, matching button on desktop and responsive on mobile */}
      <div className="relative z-20 inline-flex items-center px-4 sm:px-8 py-2 sm:py-3 rounded-full border-2 border-[#111111] bg-[#FFE600] font-label text-xs sm:text-base text-[#111111] shadow-none -mt-2 max-w-full">
        <span>Meet Odee · Your smart interactive reading partner</span>
      </div>

      {/* Headline: single line on desktop */}
      <h1 className="font-heading text-xl sm:text-3xl md:text-4xl font-bold tracking-tight text-[#111111] leading-tight mt-6 sm:whitespace-nowrap">
        Read, listen, and truly understand with Odee.
      </h1>

      {/* Subtitle: 2 clean lines */}
      <p className="font-body text-sm sm:text-base text-[#111111]/80 leading-relaxed max-w-xl mt-4">
        Listen while you work, understand complex subjects, and turn everything you read into practical knowledge.
      </p>

      {/* Start listening button */}
      <div className="mt-8">
        <button
          type="button"
          onClick={onSignIn}
          onMouseEnter={handleButtonMouseEnter}
          onMouseLeave={handleButtonMouseLeave}
          className="cr-btn-primary px-8 py-3 text-base shadow-[4px_4px_0px_#111111] hover:shadow-[2px_2px_0px_#111111] hover:translate-x-[2px] hover:translate-y-[2px] transition-all cursor-pointer inline-flex items-center"
        >
          Start listening
        </button>
      </div>
    </div>
  );
}
