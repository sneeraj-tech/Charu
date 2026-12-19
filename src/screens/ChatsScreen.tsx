import React, { useMemo, useState } from 'react';
import { ChevronRight, Crown, MessageSquarePlus } from 'lucide-react';
import type { User } from 'firebase/auth';
import {
  getRelationshipLabel,
  getStoryInitialStanding,
} from '../shared/catalog';
import type { StoryDefinition, StoryRelationships } from '../shared/catalog';
import type { ConversationDoc } from '../types';
import { StoryCover } from '../components/Artwork';

interface ChatsScreenProps {
  stories: StoryDefinition[];
  conversations: ConversationDoc[];
  relationships: Record<string, StoryRelationships>;
  user: User | null;
  adFreeActive: boolean;
  onOpenStory: (storyId: string) => void;
  onOpenProPass: () => void;
  onSignIn: () => void;
}

type ChatFilter = 'all' | 'active';

function formatRelativeTime(ms: number): string {
  const diff = Math.max(0, Date.now() - ms);
  const mins = Math.floor(diff / 60_000);
  if (mins < 1) return 'Just now';
  if (mins < 60) return `${mins}m`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h`;
  const days = Math.floor(hours / 24);
  if (days < 7) return `${days}d`;
  return new Date(ms).toLocaleDateString([], { month: 'short', day: 'numeric' });
}

export const ChatsScreen: React.FC<ChatsScreenProps> = ({
  stories,
  conversations,
  relationships,
  user,
  adFreeActive,
  onOpenStory,
  onOpenProPass,
  onSignIn,
}) => {
  const [filter, setFilter] = useState<ChatFilter>('all');

  const convByStory = useMemo(() => {
    const map = new Map<string, ConversationDoc>();
    for (const c of conversations) {
      map.set(c.storyId, c);
    }
    return map;
  }, [conversations]);

  const sortedStories = useMemo(() => {
    return [...stories].sort((a, b) => {
      const ca = convByStory.get(a.id);
      const cb = convByStory.get(b.id);
      const aStarted = Boolean(ca && ca.messageCount > a.openingEn.length);
      const bStarted = Boolean(cb && cb.messageCount > b.openingEn.length);
      if (aStarted && bStarted && ca && cb) {
        return cb.updatedAtMs - ca.updatedAtMs;
      }
      if (aStarted !== bStarted) return aStarted ? -1 : 1;
      if (ca && cb) return cb.updatedAtMs - ca.updatedAtMs;
      if (ca || cb) return ca ? -1 : 1;
      if (a.isFeatured !== b.isFeatured) return a.isFeatured ? -1 : 1;
      return a.title.localeCompare(b.title);
    });
  }, [stories, convByStory]);

  const activeCount = useMemo(
    () =>
      stories.filter((s) => {
        const c = convByStory.get(s.id);
        return Boolean(c && c.messageCount > s.openingEn.length);
      }).length,
    [stories, convByStory],
  );

  const visibleStories = useMemo(() => {
    if (filter === 'active') {
      return sortedStories.filter((s) => {
        const c = convByStory.get(s.id);
        return Boolean(c && c.messageCount > s.openingEn.length);
      });
    }
    return sortedStories;
  }, [sortedStories, filter, convByStory]);

  return (
    <div className="max-w-3xl mx-auto space-y-6 pb-6 animate-fade-up">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div className="space-y-1">
          <h1 className="font-display text-4xl sm:text-5xl font-semibold text-[#F6F3FC]">
            Chats
          </h1>
          <p className="text-sm text-[#B6ABC9]">
            Pick a story to jump straight back into the scene.
          </p>
        </div>

        <div className="flex items-center gap-2.5 flex-wrap">
          <button
            type="button"
            onClick={onOpenProPass}
            className={`min-h-[40px] px-3.5 rounded-xl text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap ${
              adFreeActive
                ? 'bg-emerald-500/20 border border-emerald-400/35 text-emerald-200'
                : 'glass-btn text-[#E9D5FF]'
            }`}
          >
            <Crown className={`w-3.5 h-3.5 ${adFreeActive ? 'text-emerald-300' : 'text-[#FDE047]'}`} />
            <span>{adFreeActive ? 'Ad-Free Active' : 'Go Ad-Free'}</span>
          </button>
        </div>
      </div>

      {/* Segmented Filter */}
      <div
        className="inline-flex items-center gap-1 p-1 rounded-2xl glass-card"
        role="tablist"
        aria-label="Filter story chats"
      >
        <button
          type="button"
          role="tab"
          aria-selected={filter === 'all'}
          onClick={() => setFilter('all')}
          className={`min-h-[38px] px-4 rounded-xl text-xs font-semibold transition-all whitespace-nowrap ${
            filter === 'all'
              ? 'glass-btn-primary text-white'
              : 'text-[#B6ABC9] hover:text-white'
          }`}
        >
          All Stories
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={filter === 'active'}
          onClick={() => setFilter('active')}
          className={`min-h-[38px] px-4 rounded-xl text-xs font-semibold transition-all whitespace-nowrap tabular-nums ${
            filter === 'active'
              ? 'glass-btn-primary text-white'
              : 'text-[#B6ABC9] hover:text-white'
          }`}
        >
          In Progress{activeCount > 0 ? ` · ${activeCount}` : ''}
        </button>
      </div>

      {/* Story Chat List */}
      {visibleStories.length === 0 ? (
        <div className="glass-card rounded-3xl p-10 text-center space-y-4">
          <MessageSquarePlus className="w-7 h-7 text-[#C084FC] mx-auto" />
          <div className="space-y-1">
            <p className="text-sm font-semibold text-[#F6F3FC]">No stories in progress yet</p>
            <p className="text-xs text-[#B6ABC9]">
              {user
                ? 'Open any story to begin your first conversation.'
                : 'Sign in and send a reply to keep your story chats synced here.'}
            </p>
          </div>
          <div className="flex items-center justify-center gap-3">
            <button
              type="button"
              onClick={() => setFilter('all')}
              className="glass-btn min-h-[42px] px-4 rounded-xl text-xs font-semibold text-[#F6F3FC]"
            >
              Browse All Stories
            </button>
            {!user && (
              <button
                type="button"
                onClick={onSignIn}
                className="glass-btn-primary min-h-[42px] px-4 rounded-xl text-xs font-semibold text-white"
              >
                Sign In
              </button>
            )}
          </div>
        </div>
      ) : (
        <div className="space-y-3">
          {visibleStories.map((story) => {
            const conv = convByStory.get(story.id);
            const isStarted = Boolean(conv && conv.messageCount > story.openingEn.length);
            const leadRel = relationships[story.id]?.charu;
            const initial = getStoryInitialStanding(story.id);
            const love = leadRel ? leadRel.love : initial.love;
            const hate = leadRel ? leadRel.hate : initial.hate;

            return (
              <button
                key={story.id}
                type="button"
                onClick={() => onOpenStory(story.id)}
                className="glass-card group w-full rounded-2xl p-3.5 sm:p-4 flex items-center gap-4 text-left active:scale-[0.99]"
              >
                <div className="w-16 h-16 sm:w-[70px] sm:h-[70px] rounded-xl overflow-hidden border border-white/15 shrink-0">
                  <StoryCover story={story} compact className="w-full h-full" />
                </div>

                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex items-baseline justify-between gap-3">
                    <h2 className="text-base sm:text-lg font-semibold text-[#F6F3FC] group-hover:text-white truncate font-sans">
                      {story.title}
                    </h2>
                    <span
                      className={`text-[11px] shrink-0 tabular-nums font-medium ${
                        isStarted ? 'text-[#C8BCDF]' : 'text-[#D8B4FE]'
                      }`}
                    >
                      {conv && isStarted ? formatRelativeTime(conv.updatedAtMs) : 'New'}
                    </span>
                  </div>

                  <p className="text-xs sm:text-[13px] text-[#B6ABC9] truncate leading-snug">
                    {conv && isStarted ? conv.lastMessagePreview : story.subtitle}
                  </p>

                  <div className="flex items-center justify-between gap-3 pt-0.5 text-[11px] text-[#9E92B6]">
                    <span className="truncate">
                      {conv && isStarted ? (
                        <>
                          {conv.language === 'hi' ? 'Roman Hindi' : 'English'}{' '}
                          <span aria-hidden="true">·</span>{' '}
                          <span className="tabular-nums">{conv.messageCount} messages</span>
                        </>
                      ) : (
                        <>
                          {story.genre} <span aria-hidden="true">·</span> Ready to start
                        </>
                      )}
                    </span>
                    <span className="shrink-0 tabular-nums text-[#E2D9F3]/85">
                      {hate}H / {love}L · {getRelationshipLabel(love, story.id)}
                    </span>
                  </div>
                </div>

                <ChevronRight className="w-4 h-4 text-[#8C80A4] group-hover:text-[#F6F3FC] transition-colors shrink-0" />
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
};
