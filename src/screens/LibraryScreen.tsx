import React, { useMemo, useState } from 'react';
import { Play } from 'lucide-react';
import type { StoryDefinition } from '../shared/catalog';
import type { ConversationDoc } from '../types';
import { StoryCover } from '../components/Artwork';

interface LibraryScreenProps {
  stories: StoryDefinition[];
  conversations: ConversationDoc[];
  onOpenStory: (storyId: string) => void;
}

type FilterKey = 'all' | 'featured' | 'group' | 'solo';

const FILTERS: { key: FilterKey; label: string }[] = [
  { key: 'all', label: 'All Stories' },
  { key: 'featured', label: 'Featured' },
  { key: 'group', label: 'With Friends' },
  { key: 'solo', label: 'Solo' },
];

export const LibraryScreen: React.FC<LibraryScreenProps> = ({
  stories,
  conversations,
  onOpenStory,
}) => {
  const [filter, setFilter] = useState<FilterKey>('all');

  const filtered = useMemo(() => {
    switch (filter) {
      case 'featured':
        return stories.filter((s) => s.isFeatured);
      case 'group':
        return stories.filter((s) => s.castIds.length > 1);
      case 'solo':
        return stories.filter((s) => s.castIds.length === 1);
      default:
        return stories;
    }
  }, [stories, filter]);

  return (
    <div className="space-y-8 pb-6 animate-fade-up">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div className="space-y-1.5">
          <h1 className="font-display text-4xl sm:text-5xl font-semibold text-[#F6F3FC]">
            Story Library
          </h1>
          <p className="text-sm text-[#B6ABC9]">
            Every chapter adapts to your words and stays private to your account.
          </p>
        </div>

        <div
          className="glass-card inline-flex items-center gap-1 p-1 rounded-2xl overflow-x-auto no-scrollbar max-w-full"
          role="tablist"
          aria-label="Filter stories"
        >
          {FILTERS.map((item) => {
            const active = filter === item.key;
            return (
              <button
                key={item.key}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setFilter(item.key)}
                className={`min-h-[38px] px-3.5 rounded-xl text-xs font-semibold transition-all whitespace-nowrap shrink-0 ${
                  active
                    ? 'glass-btn-primary text-white'
                    : 'text-[#B6ABC9] hover:text-white'
                }`}
              >
                {item.label}
              </button>
            );
          })}
        </div>
      </div>

      {filtered.length === 0 ? (
        <div className="glass-card py-16 text-center rounded-2xl">
          <p className="text-sm text-[#B6ABC9]">No stories match that filter right now.</p>
          <button
            type="button"
            onClick={() => setFilter('all')}
            className="glass-btn mt-3 min-h-[38px] px-4 rounded-xl text-xs font-semibold text-[#E9D5FF]"
          >
            Show all stories
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
          {filtered.map((story) => {
            const saved = conversations.find(
              (c) => c.storyId === story.id && c.messageCount > story.openingEn.length,
            );
            return (
              <article
                key={story.id}
                className="glass-card flex flex-col overflow-hidden rounded-3xl"
              >
                <div className="relative aspect-[4/5]">
                  <StoryCover story={story} className="h-full w-full" />
                  <div
                    className="absolute inset-x-0 bottom-0 h-28 bg-gradient-to-t from-[#0F0B18] to-transparent"
                    aria-hidden="true"
                  />
                </div>

                <div className="flex flex-1 flex-col justify-between p-6 pt-3 gap-5">
                  <div className="space-y-2.5">
                    <p className="text-xs text-[#9E92B6]">
                      {story.isFeatured && (
                        <>
                          <span className="text-[#F472B6] font-medium">Featured</span>{' '}
                          <span aria-hidden="true">·</span>{' '}
                        </>
                      )}
                      {story.genre} <span aria-hidden="true">·</span> {story.tone}
                    </p>
                    <h2 className="font-display text-3xl font-semibold text-[#F6F3FC] leading-tight">
                      {story.title}
                    </h2>
                    <p className="text-sm text-[#B6ABC9] leading-relaxed">{story.synopsis}</p>
                    <p className="pt-1 text-xs text-[#8C80A4]">
                      {story.setting}
                      {story.friendMaxLines > 0
                        ? ` · Group scene up to ${story.friendMaxLines} lines`
                        : ' · One-on-one'}
                    </p>
                  </div>

                  <div className="flex items-center justify-between gap-3 pt-4 border-t border-white/[0.08]">
                    <span className="text-xs text-[#C8BCDF] tabular-nums inline-flex items-center gap-1.5">
                      {saved ? `${saved.messageCount} messages saved` : 'Free to play'}
                    </span>
                    <button
                      type="button"
                      onClick={() => onOpenStory(story.id)}
                      className="glass-btn-primary min-h-[44px] px-5 rounded-xl text-white text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
                    >
                      <Play className="w-3.5 h-3.5 fill-current" />
                      {saved ? 'Continue' : 'Play Story'}
                    </button>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
};
