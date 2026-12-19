import React, { useState } from 'react';
import { getCharacterByName } from '../shared/catalog';
import type { StoryDefinition } from '../shared/catalog';

export const CharuMark: React.FC<{ size?: number; className?: string }> = ({
  size = 28,
  className = '',
}) => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 64 64"
    fill="none"
    aria-hidden="true"
    className={className}
  >
    <defs>
      <linearGradient id="charu-stroke" x1="10" y1="8" x2="54" y2="56" gradientUnits="userSpaceOnUse">
        <stop offset="0%" stopColor="#D8B4FE" />
        <stop offset="60%" stopColor="#A855F7" />
        <stop offset="100%" stopColor="#F472B6" />
      </linearGradient>
    </defs>
    <circle cx="32" cy="32" r="28" stroke="url(#charu-stroke)" strokeOpacity="0.28" strokeWidth="1.25" />
    <path
      d="M42.5 19.5C38.4 15.3 31.6 14.3 25.6 17C17.8 20.5 14.3 29.8 17.3 38.4C20 46.2 28.2 50.6 36.2 48.6C39.6 47.8 41.8 46 43.4 43.8"
      stroke="url(#charu-stroke)"
      strokeWidth="3.6"
      strokeLinecap="round"
    />
    <circle cx="44" cy="32" r="2.2" fill="#F472B6" />
  </svg>
);

export const CharacterAvatar: React.FC<{
  name: string;
  src?: string;
  accentHex?: string;
  sizeClass?: string;
  ring?: boolean;
}> = ({ name, src, accentHex, sizeClass = 'w-10 h-10', ring = false }) => {
  const [failed, setFailed] = useState(false);
  const profile = getCharacterByName(name);
  const imageSrc = src || profile?.avatarUrl || '';
  const initial = (name.trim()[0] || 'C').toUpperCase();
  const color = accentHex || profile?.accentHex || '#A855F7';

  return (
    <div
      className={`${sizeClass} relative shrink-0 overflow-hidden rounded-full bg-[#171126] ${
        ring ? 'ring-1 ring-[#A855F7]/50' : 'border border-white/10'
      }`}
    >
      {imageSrc && !failed ? (
        <img
          src={imageSrc}
          alt={`${name} portrait`}
          referrerPolicy="no-referrer"
          loading="lazy"
          onError={() => setFailed(true)}
          className="h-full w-full object-cover object-top"
        />
      ) : (
        <div
          className="flex h-full w-full items-center justify-center font-display text-lg font-semibold text-white"
          style={{
            background: `radial-gradient(circle at 30% 25%, ${color}55, #120C20 75%)`,
          }}
        >
          {initial}
        </div>
      )}
    </div>
  );
};

export const StoryCover: React.FC<{
  story: StoryDefinition;
  className?: string;
  priority?: boolean;
  compact?: boolean;
}> = ({ story, className = '', priority = false, compact = false }) => {
  const [failed, setFailed] = useState(false);

  if (story.coverVariant === 'photo' && story.coverUrl && !failed) {
    return (
      <div className={`relative overflow-hidden bg-[#120D1F] ${className}`}>
        <img
          src={story.coverUrl}
          alt={`${story.title} cover artwork`}
          referrerPolicy="no-referrer"
          loading={priority ? 'eager' : 'lazy'}
          onError={() => setFailed(true)}
          className="h-full w-full object-cover object-[center_20%]"
        />
      </div>
    );
  }

  if (story.coverVariant === 'rain') {
    return (
      <div
        className={`relative overflow-hidden ${className}`}
        style={{
          background:
            'radial-gradient(circle at 72% 24%, rgba(168,85,247,0.34), transparent 48%), radial-gradient(circle at 22% 82%, rgba(244,114,182,0.20), transparent 52%), linear-gradient(165deg, #130B24 0%, #090611 60%, #1B0F2E 100%)',
        }}
      >
        <svg viewBox="0 0 320 420" className="h-full w-full opacity-60" aria-hidden="true">
          <g stroke="#D8B4FE" strokeOpacity="0.22" strokeWidth="1">
            <line x1="60" y1="0" x2="60" y2="420" />
            <line x1="160" y1="0" x2="160" y2="420" />
            <line x1="260" y1="0" x2="260" y2="420" />
            <line x1="0" y1="140" x2="320" y2="140" />
            <line x1="0" y1="280" x2="320" y2="280" />
          </g>
          <g stroke="#F5D0FE" strokeOpacity="0.45" strokeLinecap="round" strokeWidth="1.4">
            <line x1="48" y1="36" x2="34" y2="96" />
            <line x1="92" y1="70" x2="80" y2="122" />
            <line x1="138" y1="24" x2="124" y2="86" />
            <line x1="210" y1="54" x2="194" y2="124" />
            <line x1="274" y1="20" x2="258" y2="90" />
            <line x1="76" y1="190" x2="62" y2="246" />
            <line x1="184" y1="176" x2="168" y2="242" />
            <line x1="246" y1="208" x2="232" y2="268" />
            <line x1="120" y1="310" x2="108" y2="360" />
            <line x1="226" y1="322" x2="214" y2="372" />
          </g>
          <circle cx="232" cy="102" r="38" fill="#A855F7" fillOpacity="0.14" />
          <circle cx="232" cy="102" r="14" fill="#F472B6" fillOpacity="0.28" />
        </svg>
        {!compact && (
          <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
            <div className="text-center px-6">
              <p className="font-display text-3xl italic text-[#F6F3FC]/85">7:15 PM</p>
              <p className="mt-1 text-xs text-[#C8BCDF]/70">North Block Terrace</p>
            </div>
          </div>
        )}
      </div>
    );
  }

  // Stage / Backstage at Nine atmospheric graphic
  return (
    <div
      className={`relative overflow-hidden ${className}`}
      style={{
        background:
          'radial-gradient(ellipse at 50% 12%, rgba(244,114,182,0.28), transparent 55%), radial-gradient(circle at 80% 80%, rgba(147,51,234,0.32), transparent 50%), linear-gradient(170deg, #160A24 0%, #07050D 62%, #190D29 100%)',
      }}
    >
      <svg viewBox="0 0 320 420" className="h-full w-full opacity-65" aria-hidden="true">
        <polygon points="160,0 50,420 270,420" fill="#A855F7" fillOpacity="0.11" />
        <polygon points="160,0 112,420 208,420" fill="#F472B6" fillOpacity="0.08" />
        <circle cx="160" cy="196" r="78" stroke="#D8B4FE" strokeOpacity="0.22" strokeWidth="1" fill="none" />
        <circle cx="160" cy="196" r="118" stroke="#F472B6" strokeOpacity="0.16" strokeWidth="1" fill="none" />
        <line x1="160" y1="0" x2="160" y2="118" stroke="#F5D0FE" strokeOpacity="0.35" strokeWidth="1" />
        <circle cx="160" cy="196" r="4" fill="#F472B6" />
      </svg>
      {!compact && (
        <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
          <div className="text-center px-6">
            <p className="font-display text-3xl italic text-[#F6F3FC]/85">Cue 12</p>
            <p className="mt-1 text-xs text-[#C8BCDF]/70">Main Auditorium</p>
          </div>
        </div>
      )}
    </div>
  );
};
