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
  const isHappy = !hasHoveredButton || buttonHovered;

  return (
    <div className="max-w-3xl mx-auto px-6 py-6 text-center flex flex-col items-center justify-center min-h-[calc(100vh-65px)]">
      {/* Mascot (default happy, happy on hover, sad when leaving) */}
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

      {/* Badge with black outline, matching button text size (text-base) */}
      <div className="relative z-20 inline-flex items-center px-8 py-3 rounded-full border-2 border-[#111111] bg-[#FFE600] font-label text-base text-[#111111] shadow-none -mt-2">
        <span>Meet Odee · Your smart interactive reading partner</span>
      </div>

      {/* Headline: single line */}
      <h1 className="font-heading text-2xl sm:text-3xl md:text-4xl font-bold tracking-tight text-[#111111] leading-tight mt-6 whitespace-nowrap">
        Read, listen, and truly understand with Odee.
      </h1>

      {/* Subtitle: 2 lines instead of 3 */}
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
