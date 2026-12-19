import React from 'react';
import { ArrowRight, ChevronRight, Globe, Play } from 'lucide-react';
import type { LanguageCode, StoryDefinition } from '../shared/catalog';
import type { ConversationDoc } from '../types';
import { StoryCover } from '../components/Artwork';

interface HomeScreenProps {
  stories: StoryDefinition[];
  conversations: ConversationDoc[];
  language: LanguageCode;
  onOpenStory: (storyId: string) => void;
  onOpenLibrary: () => void;
  onOpenLanguage: () => void;
}

function formatRelativeTime(ms: number): string {
  const diff = Math.max(0, Date.now() - ms);
  const mins = Math.floor(diff / 60_000);
  if (mins < 1) return 'Just now';
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  return `${days}d ago`;
}

const HOME_STORY_IDS = new Set(['she-hates-me', 'my-roommate']);

export const HomeScreen: React.FC<HomeScreenProps> = ({
  stories,
  conversations,
  language,
  onOpenStory,
  onOpenLibrary,
  onOpenLanguage,
}) => {
  const homeStories = stories.filter((s) => HOME_STORY_IDS.has(s.id));
  const featured = homeStories.find((s) => s.isFeatured) || homeStories[0];
  const secondary = homeStories.filter((s) => s.id !== featured?.id);
  const featuredConv = featured
    ? conversations.find((c) => c.storyId === featured.id && c.messageCount > featured.openingEn.length)
    : undefined;

  const recentConv = conversations.find((c) => HOME_STORY_IDS.has(c.storyId));
  const recentStory = recentConv ? homeStories.find((s) => s.id === recentConv.storyId) : undefined;

  if (!featured) {
    return (
      <div className="py-20 text-center text-sm text-[#B6ABC9]">
        No active stories are currently available.
      </div>
    );
  }

  return (
    <div className="space-y-12 pb-6 animate-fade-up">
      {/* Dominant Featured Story Anchor */}
      <section aria-label={`Featured story: ${featured.title}`}>
        <div className="relative overflow-hidden rounded-3xl border border-white/[0.08] bg-[#0F0B18] lg:grid lg:grid-cols-12 lg:items-stretch">
          {/* Mobile Full-Bleed Poster + Desktop Left Column */}
          <div className="relative aspect-[3/4] sm:aspect-[4/3] lg:aspect-auto lg:col-span-5 lg:min-h-[540px]">
            <StoryCover story={featured} className="h-full w-full" priority />
            <div
              className="absolute inset-0 bg-gradient-to-t from-[#06050A] via-[#06050A]/50 to-transparent lg:bg-gradient-to-r lg:from-transparent lg:via-transparent lg:to-[#0F0B18]"
              aria-hidden="true"
            />

            {/* Mobile overlaid editorial copy */}
            <div className="absolute inset-x-0 bottom-0 p-6 space-y-3 lg:hidden">
              <p className="text-xs font-medium text-[#E9D5FF]">
                Featured Story <span aria-hidden="true">·</span> {featured.genre}
              </p>
              <h1 className="font-display text-4xl sm:text-5xl font-semibold leading-[1.02] text-[#F6F3FC]">
                {featured.title}
              </h1>
              <p className="text-sm text-[#D6CCE8] leading-relaxed line-clamp-3">
                {featured.subtitle}
              </p>
              <div className="pt-2 flex items-center gap-3">
                <button
                  type="button"
                  onClick={() => onOpenStory(featured.id)}
                  className="glass-btn-primary flex-1 min-h-[48px] px-5 rounded-xl text-white text-sm font-semibold inline-flex items-center justify-center gap-2 whitespace-nowrap"
                >
                  <Play className="w-4 h-4 fill-current" />
                  {featuredConv ? 'Continue Story' : 'Play Story'}
                </button>
                <button
                  type="button"
                  onClick={onOpenLanguage}
                  aria-label="Change story language"
                  className="glass-btn min-h-[48px] px-4 rounded-xl text-[#F6F3FC] text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
                >
                  <Globe className="w-4 h-4 text-[#E9D5FF]" />
                  {language === 'hi' ? 'हिंदी' : 'English'}
                </button>
              </div>
            </div>
          </div>

          {/* Desktop Editorial Right Column */}
          <div
            className="hidden lg:flex lg:col-span-7 flex-col justify-between p-10 xl:p-12"
            style={{
              backgroundImage:
                'radial-gradient(circle at 88% 14%, rgba(168,85,247,0.18), transparent 46%), radial-gradient(circle at 18% 88%, rgba(244,114,182,0.10), transparent 42%)',
            }}
          >
            <div className="flex items-center justify-between gap-4 text-xs text-[#B6ABC9]">
              <span>
                Featured Story <span aria-hidden="true">·</span> {featured.genre}{' '}
                <span aria-hidden="true">·</span> {featured.setting}
              </span>
              <span className="text-[#D8B4FE] font-medium">Free to play</span>
            </div>

            <div className="space-y-5 my-8 max-w-xl">
              <h1
                id="featured-story-heading"
                className="font-display text-6xl xl:text-7xl font-semibold leading-[0.98] text-[#F6F3FC]"
              >
                {featured.title}
              </h1>
              <p className="text-base text-[#D6CCE8] leading-relaxed">{featured.synopsis}</p>
              <p className="text-xs text-[#9E92B6]">
                {featured.chapterLabel} <span aria-hidden="true">·</span> {featured.tone}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-4 pt-6 border-t border-white/[0.08]">
              <button
                type="button"
                onClick={() => onOpenStory(featured.id)}
                className="glass-btn-primary min-h-[48px] px-7 rounded-xl text-white text-sm font-semibold inline-flex items-center gap-2 whitespace-nowrap"
              >
                <Play className="w-4 h-4 fill-current" />
                {featuredConv ? 'Continue Story' : 'Start Story'}
              </button>

              <button
                type="button"
                onClick={onOpenLanguage}
                className="glass-btn min-h-[48px] px-4 rounded-xl text-sm font-medium text-[#E2D9F3] inline-flex items-center gap-2 whitespace-nowrap"
              >
                <Globe className="w-4 h-4 text-[#D8B4FE]" />
                {language === 'hi' ? 'हिंदी · Roman Hindi' : 'English'}
              </button>
            </div>
          </div>
        </div>
      </section>

      {/* Resume Reading Row (only when user has an active session) */}
      {recentConv && recentStory && (
        <section aria-label="Continue reading">
          <button
            type="button"
            onClick={() => onOpenStory(recentStory.id)}
            className="glass-card w-full text-left py-4 px-5 rounded-2xl flex items-center justify-between gap-4 active:scale-[0.99]"
          >
            <div className="flex items-center gap-4 min-w-0">
              <div className="w-14 h-14 rounded-xl overflow-hidden border border-white/15 shrink-0">
                <StoryCover story={recentStory} compact className="w-full h-full" />
              </div>
              <div className="min-w-0">
                <p className="text-sm sm:text-base font-semibold text-[#F6F3FC] truncate">
                  {recentStory.title}{' '}
                  <span className="text-xs font-normal text-[#C8BCDF]">
                    · Continue ·{' '}
                    <span className="tabular-nums">
                      {formatRelativeTime(recentConv.updatedAtMs)}
                    </span>
                  </span>
                </p>
                <p className="mt-0.5 text-xs sm:text-sm text-[#B6ABC9] truncate">
                  {recentConv.lastMessagePreview}
                </p>
              </div>
            </div>
            <ChevronRight className="w-5 h-5 text-[#9E92B6] shrink-0" />
          </button>
        </section>
      )}

      {/* Secondary Stories */}
      {secondary.length > 0 && (
        <section aria-labelledby="more-stories-heading" className="space-y-5">
          <div className="flex items-baseline justify-between gap-4">
            <h2
              id="more-stories-heading"
              className="font-display text-2xl sm:text-3xl font-semibold text-[#F6F3FC]"
            >
              More Stories
            </h2>
            <button
              type="button"
              onClick={onOpenLibrary}
              className="text-xs font-medium text-[#C084FC] hover:text-[#E9D5FF] inline-flex items-center gap-1 transition-colors whitespace-nowrap shrink-0"
            >
              Open library
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            {secondary.map((story) => {
              const saved = conversations.find(
                (c) => c.storyId === story.id && c.messageCount > story.openingEn.length,
              );
              return (
                <article
                  key={story.id}
                  className="glass-card group overflow-hidden rounded-2xl grid grid-cols-12 items-stretch"
                >
                  <div className="col-span-5 min-h-[190px]">
                    <StoryCover story={story} className="h-full w-full" />
                  </div>
                  <div className="col-span-7 p-5 flex flex-col justify-between gap-3">
                    <div className="space-y-1.5">
                      <p className="text-xs text-[#9E92B6]">
                        {story.genre} <span aria-hidden="true">·</span> {story.tone}
                      </p>
                      <h3 className="font-display text-2xl font-semibold text-[#F6F3FC] leading-tight">
                        {story.title}
                      </h3>
                      <p className="text-xs text-[#B6ABC9] leading-relaxed line-clamp-3">
                        {story.subtitle}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => onOpenStory(story.id)}
                      className="self-start min-h-[40px] inline-flex items-center gap-1.5 text-xs font-semibold text-[#D8B4FE] hover:text-white transition-colors"
                    >
                      {saved ? 'Continue Story' : 'Play Story'}
                      <ArrowRight className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </article>
              );
            })}
          </div>
        </section>
      )}
    </div>
  );
};
