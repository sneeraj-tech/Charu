import React, { useEffect } from 'react';
import { ArrowRight } from 'lucide-react';
import { CharuMark } from '../components/Artwork';

interface SplashScreenProps {
  onFinish: () => void;
}

export const SplashScreen: React.FC<SplashScreenProps> = ({ onFinish }) => {
  useEffect(() => {
    const timer = window.setTimeout(onFinish, 1400);
    return () => window.clearTimeout(timer);
  }, [onFinish]);

  return (
    <div
      className="fixed inset-0 z-50 flex flex-col items-center justify-between px-6 py-12 bg-[#06050A] overflow-hidden"
      style={{
        backgroundImage:
          'radial-gradient(circle at 50% 42%, rgba(147,51,234,0.22), transparent 52%), radial-gradient(circle at 60% 58%, rgba(244,114,182,0.10), transparent 44%)',
      }}
    >
      <div className="h-8" aria-hidden="true" />

      <div className="flex flex-col items-center text-center animate-splash">
        <CharuMark size={68} />
        <h1 className="mt-6 font-display text-5xl sm:text-6xl font-semibold tracking-[0.22em] text-[#F6F3FC] pl-[0.22em]">
          CHARU
        </h1>
        <p className="mt-3 text-sm text-[#B6ABC9] tracking-wide">
          Interactive stories that remember how you speak.
        </p>
      </div>

      <button
        type="button"
        onClick={onFinish}
        className="min-h-[44px] px-5 inline-flex items-center gap-2 text-xs font-medium text-[#B6ABC9] hover:text-[#F6F3FC] transition-colors"
      >
        Enter
        <ArrowRight className="w-3.5 h-3.5" />
      </button>
    </div>
  );
};
