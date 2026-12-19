import React, { useState } from 'react';
import { Download, Smartphone, WifiOff, X } from 'lucide-react';
import { useOnlineStatus, usePWAInstall } from '../hooks/usePWA';

export const PWAInstallButton: React.FC<{ variant?: 'compact' | 'full' }> = ({
  variant = 'compact',
}) => {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showGuide, setShowGuide] = useState(false);

  if (isInstalled) return null;

  if (isInstallable) {
    return (
      <button
        type="button"
        onClick={() => void install()}
        className={
          variant === 'full'
            ? 'glass-btn-primary w-full min-h-[44px] flex items-center justify-center gap-2 rounded-xl text-white text-sm font-semibold whitespace-nowrap shrink-0'
            : 'glass-btn min-h-[40px] px-3.5 py-2 flex items-center gap-2 rounded-xl text-[#F6F3FC] text-xs font-semibold whitespace-nowrap shrink-0'
        }
      >
        <Download className="w-4 h-4" />
        Install App
      </button>
    );
  }

  if (variant === 'compact' && !isIOS) {
    return null;
  }

  return (
    <>
      <button
        type="button"
        onClick={() => setShowGuide(true)}
        className={
          variant === 'full'
            ? 'glass-btn w-full min-h-[44px] flex items-center justify-center gap-2 rounded-xl text-[#F6F3FC] text-sm font-medium whitespace-nowrap shrink-0'
            : 'glass-btn min-h-[40px] px-3.5 py-2 flex items-center gap-2 rounded-xl text-[#F6F3FC] text-xs font-medium whitespace-nowrap shrink-0'
        }
      >
        <Smartphone className="w-4 h-4 text-[#C084FC]" />
        {isIOS ? 'Install on iOS' : 'How to Install App'}
      </button>

      {showGuide && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/75 backdrop-blur-sm p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="pwa-guide-title"
        >
          <div className="glass-panel w-full max-w-sm rounded-3xl p-6 space-y-4 animate-fade-up">
            <div className="flex items-start justify-between gap-4">
              <h3 id="pwa-guide-title" className="font-display text-2xl font-semibold text-[#F6F3FC]">
                Install CHARU
              </h3>
              <button
                type="button"
                onClick={() => setShowGuide(false)}
                aria-label="Close install instructions"
                className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-full hover:bg-white/10 text-[#B6ABC9]"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            {isIOS ? (
              <ol className="space-y-2.5 text-sm text-[#B6ABC9] leading-relaxed list-decimal list-inside">
                <li>Open CHARU in Safari.</li>
                <li>Tap the Share button in the browser toolbar.</li>
                <li>Scroll down and tap Add to Home Screen.</li>
              </ol>
            ) : (
              <ol className="space-y-2.5 text-sm text-[#B6ABC9] leading-relaxed list-decimal list-inside">
                <li>Open the published CHARU URL directly in Chrome on Android or desktop.</li>
                <li>Tap the browser menu and select Install app or Add to Home screen.</li>
                <li>Launch CHARU full-screen right from your home screen.</li>
              </ol>
            )}
            <button
              type="button"
              onClick={() => setShowGuide(false)}
              className="glass-btn-primary w-full min-h-[44px] rounded-xl text-white text-sm font-semibold"
            >
              Got it
            </button>
          </div>
        </div>
      )}
    </>
  );
};

export const OfflineBanner: React.FC = () => {
  const isOnline = useOnlineStatus();
  if (isOnline) return null;

  return (
    <div
      role="status"
      className="fixed top-14 left-1/2 -translate-x-1/2 z-50 flex items-center gap-2 rounded-xl bg-[#2B1426] border border-[#F472B6]/40 px-4 py-2 text-xs font-medium text-[#FCE7F3] shadow-lg"
    >
      <WifiOff className="w-3.5 h-3.5 text-[#F472B6] shrink-0" />
      <span>You are offline. New AI replies require a connection.</span>
    </div>
  );
};
