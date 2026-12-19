import React from 'react';
import { Heart, HeartCrack } from 'lucide-react';
import { INITIAL_HATE, INITIAL_LOVE, getRelationshipLabel } from '../shared/catalog';
import type { RelationshipQuality, RelationshipState } from '../shared/catalog';

interface HateLoveMeterProps {
  relationship?: RelationshipState;
  characterName?: string;
  storyId?: string;
  variant?: 'compact' | 'full';
  showReason?: boolean;
  className?: string;
}

export function formatDeltaText(
  loveDelta: number,
  quality?: RelationshipQuality,
  hate?: number,
): { text: string; toneClass: string } | null {
  if (loveDelta > 0) {
    return {
      text: `-${loveDelta} Hate · +${loveDelta} Love`,
      toneClass: 'text-[#F9A8D4]',
    };
  }
  if (loveDelta < 0) {
    const abs = Math.abs(loveDelta);
    return {
      text: `+${abs} Hate · -${abs} Love`,
      toneClass: 'text-[#FDA4AF]',
    };
  }
  if ((quality === 'poor' || quality === 'terrible') && (hate ?? INITIAL_HATE) >= 100) {
    return {
      text: 'Hate held at 100',
      toneClass: 'text-[#FDA4AF]',
    };
  }
  return null;
}

export const HateLoveMeter: React.FC<HateLoveMeterProps> = ({
  relationship,
  characterName,
  storyId,
  variant = 'full',
  showReason = false,
  className = '',
}) => {
  const love = Math.max(0, Math.min(100, Math.round(relationship?.love ?? INITIAL_LOVE)));
  const hate = Math.max(0, Math.min(100, INITIAL_HATE - love));
  const label = getRelationshipLabel(love, storyId);
  const statusTone =
    love >= 70
      ? 'text-[#F9A8D4]'
      : love >= 45
        ? 'text-[#D8B4FE]'
        : love >= 20
          ? 'text-[#C8BCDF]'
          : 'text-[#FDA4AF]';

  if (variant === 'compact') {
    return (
      <div
        className={`w-full space-y-1 ${className}`}
        role="meter"
        aria-label={`${characterName ? `${characterName} ` : ''}relationship meter: ${hate} Hate, ${love} Love, ${label}`}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={love}
      >
        <div className="flex items-center justify-between gap-2 text-[11px] leading-none">
          <span className="inline-flex items-center gap-1 text-[#FDA4AF] font-semibold tabular-nums">
            <HeartCrack className="w-3 h-3 text-[#FB7185] shrink-0" />
            {hate} Hate
          </span>
          <span className={`font-medium truncate ${statusTone}`}>
            {characterName ? `${characterName} · ` : ''}
            {label}
          </span>
          <span className="inline-flex items-center gap-1 text-[#F9A8D4] font-semibold tabular-nums">
            {love} Love
            <Heart className="w-3 h-3 text-[#F472B6] fill-[#F472B6]/40 shrink-0" />
          </span>
        </div>
        <div className="glass-meter-track relative h-1.5 w-full rounded-full overflow-hidden flex">
          <div
            className="h-full bg-gradient-to-r from-[#9F1239] via-[#E11D48] to-[#FB7185] transition-all duration-500 ease-out"
            style={{ width: `${hate}%` }}
          />
          <div
            className="h-full bg-gradient-to-r from-[#C084FC] via-[#EC4899] to-[#F472B6] transition-all duration-500 ease-out"
            style={{ width: `${love}%` }}
          />
          {hate > 0 && love > 0 && (
            <span
              aria-hidden="true"
              className="absolute top-0 bottom-0 w-0.5 bg-white/95 shadow-[0_0_6px_rgba(255,255,255,0.9)] transition-all duration-500 ease-out"
              style={{ left: `calc(${hate}% - 1px)` }}
            />
          )}
        </div>
      </div>
    );
  }

  return (
    <div
      className={`w-full space-y-2 ${className}`}
      role="meter"
      aria-label={`${characterName ? `${characterName} ` : ''}relationship meter: ${hate} Hate, ${love} Love, ${label}`}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={love}
    >
      <div className="flex items-center justify-between gap-2 text-xs">
        <span className="inline-flex items-center gap-1.5 font-semibold text-[#FDA4AF] tabular-nums">
          <HeartCrack className="w-3.5 h-3.5 text-[#FB7185] shrink-0" />
          {hate} Hate
        </span>
        <span className={`font-semibold ${statusTone}`}>{label}</span>
        <span className="inline-flex items-center gap-1.5 font-semibold text-[#F9A8D4] tabular-nums">
          {love} Love
          <Heart className="w-3.5 h-3.5 text-[#F472B6] fill-[#F472B6]/45 shrink-0" />
        </span>
      </div>
      <div className="glass-meter-track relative h-2.5 w-full rounded-full overflow-hidden flex">
        <div
          className="h-full bg-gradient-to-r from-[#881337] via-[#E11D48] to-[#FB7185] transition-all duration-500 ease-out"
          style={{ width: `${hate}%` }}
        />
        <div
          className="h-full bg-gradient-to-r from-[#A855F7] via-[#EC4899] to-[#F9A8D4] transition-all duration-500 ease-out"
          style={{ width: `${love}%` }}
        />
        {hate > 0 && love > 0 && (
          <span
            aria-hidden="true"
            className="absolute top-0 bottom-0 w-[2.5px] bg-white shadow-[0_0_8px_rgba(255,255,255,0.95)] transition-all duration-500 ease-out"
            style={{ left: `calc(${hate}% - 1px)` }}
          />
        )}
      </div>
      {showReason && relationship?.lastReason && (
        <p className="text-[11px] text-[#B6ABC9] leading-snug">
          Latest shift: {relationship.lastReason}
        </p>
      )}
    </div>
  );
};
