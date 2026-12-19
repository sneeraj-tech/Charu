import React, { useEffect, useRef, useState } from 'react';
import { Clock, Crown, Loader2 } from 'lucide-react';
import {
  AD_DURATION_CAP_SECONDS,
  loadMonetagRewardedSdk,
  readAndVerifyAdFreePass,
} from '../lib/adFreePass';

interface AdInterstitialOverlayProps {
  zoneId: string;
  onComplete: (outcome: 'completed' | 'unavailable' | 'bypassed') => void;
  onOpenProPass: () => void;
}

/**
 * Enforces a strict 12-second (10–15s cap) Monetag Rewarded Interstitial break
 * using ONLY https://libtl.com/sdk.js. Never blocks the user if SDK fails or times out.
 */
export const AdInterstitialOverlay: React.FC<AdInterstitialOverlayProps> = ({
  zoneId,
  onComplete,
  onOpenProPass,
}) => {
  const [secondsLeft, setSecondsLeft] = useState<number>(AD_DURATION_CAP_SECONDS);
  const [statusText, setStatusText] = useState<string>('Loading quick ad break...');
  const [adActive, setAdActive] = useState<boolean>(false);
  const finishedRef = useRef(false);
  const onCompleteRef = useRef(onComplete);
  onCompleteRef.current = onComplete;

  useEffect(() => {
    const finish = (outcome: 'completed' | 'unavailable' | 'bypassed') => {
      if (finishedRef.current) return;
      finishedRef.current = true;
      onCompleteRef.current(outcome);
    };

    // Double-check pass right before attempting to show an ad
    if (readAndVerifyAdFreePass().active) {
      finish('bypassed');
      return;
    }

    let cancelled = false;

    const countdownInterval = window.setInterval(() => {
      setSecondsLeft((prev) => {
        if (prev <= 1) {
          window.clearInterval(countdownInterval);
          finish('completed');
          return 0;
        }
        return prev - 1;
      });
    }, 1000);

    // Hard safety cap so the overlay never stays open beyond 12s + 1s buffer
    const hardCapTimer = window.setTimeout(() => {
      finish('completed');
    }, (AD_DURATION_CAP_SECONDS + 1) * 1000);

    void (async () => {
      try {
        const showFn = await loadMonetagRewardedSdk(zoneId, 5000);
        if (cancelled || finishedRef.current) return;
        if (!showFn) {
          finish('unavailable');
          return;
        }

        // Verify again immediately before invocation
        if (readAndVerifyAdFreePass().active) {
          finish('bypassed');
          return;
        }

        setAdActive(true);
        setStatusText('Short ad break · Story resumes automatically');

        const adResult = await Promise.race([
          Promise.resolve().then(() => showFn()),
          new Promise<'timeout'>((resolve) =>
            window.setTimeout(() => resolve('timeout'), AD_DURATION_CAP_SECONDS * 1000),
          ),
        ]);

        if (cancelled || finishedRef.current) return;
        if (adResult === 'timeout') {
          finish('completed');
        } else {
          finish('completed');
        }
      } catch {
        if (!cancelled && !finishedRef.current) {
          finish('unavailable');
        }
      }
    })();

    return () => {
      cancelled = true;
      window.clearInterval(countdownInterval);
      window.clearTimeout(hardCapTimer);
    };
  }, [zoneId]);

  const progressPct = Math.min(
    100,
    Math.max(0, ((AD_DURATION_CAP_SECONDS - secondsLeft) / AD_DURATION_CAP_SECONDS) * 100),
  );

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Short ad break"
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#06050A]/92 backdrop-blur-md p-4"
    >
      <div className="glass-panel w-full max-w-sm rounded-3xl p-6 space-y-5 text-center border border-white/[0.12] animate-fade-up">
        <div className="flex items-center justify-between text-xs text-[#C8BCDF]">
          <span className="inline-flex items-center gap-1.5 font-semibold text-[#E9D5FF]">
            <Clock className="w-3.5 h-3.5" />
            Ad Break
          </span>
          <span className="font-semibold tabular-nums text-white bg-white/10 px-2.5 py-1 rounded-full">
            {secondsLeft}s
          </span>
        </div>

        <div className="py-4 space-y-3">
          <div className="w-14 h-14 mx-auto rounded-2xl bg-[#1C1332] border border-[#A855F7]/35 flex items-center justify-center">
            <Loader2 className="w-6 h-6 text-[#D8B4FE] animate-spin" />
          </div>
          <div className="space-y-1">
            <h2 className="font-display text-2xl font-semibold text-[#F6F3FC]">
              {adActive ? 'Sponsored Moment' : 'Preparing Story Break'}
            </h2>
            <p className="text-xs text-[#B6ABC9] leading-relaxed">{statusText}</p>
          </div>
        </div>

        {/* Countdown Progress Bar */}
        <div className="w-full h-1.5 rounded-full bg-white/10 overflow-hidden">
          <div
            className="h-full bg-gradient-to-r from-[#A855F7] to-[#F472B6] transition-all duration-1000 ease-linear"
            style={{ width: `${progressPct}%` }}
          />
        </div>

        <div className="pt-2 border-t border-white/[0.08] space-y-2.5">
          <p className="text-[11px] text-[#9E92B6]">
            Want zero ads? Unlock an Ad-Free Pass starting at ₹29.
          </p>
          <button
            type="button"
            onClick={() => {
              finishedRef.current = true;
              onOpenProPass();
            }}
            className="glass-btn w-full min-h-[40px] rounded-xl text-xs font-semibold text-[#E9D5FF] inline-flex items-center justify-center gap-1.5"
          >
            <Crown className="w-3.5 h-3.5 text-[#FDE047]" />
            Go Ad-Free
          </button>
        </div>
      </div>
    </div>
  );
};
