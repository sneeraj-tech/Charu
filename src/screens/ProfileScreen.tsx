import React, { useEffect, useState } from 'react';
import {
  ChevronRight,
  Crown,
  Globe,
  LogOut,
  Shield,
} from 'lucide-react';
import type { User } from 'firebase/auth';
import type { LanguageCode, StoryDefinition } from '../shared/catalog';
import type { ConversationDoc, UserProfileDoc } from '../types';
import { formatIstDateTime } from '../lib/adFreePass';
import type { AdFreePassRecord } from '../lib/adFreePass';
import { StoryCover } from '../components/Artwork';
import { PWAInstallButton } from '../components/PWAInstallButton';

interface ProfileScreenProps {
  user: User | null;
  profile: UserProfileDoc | null;
  totalMessages: number;
  adFreePass: AdFreePassRecord | null;
  language: LanguageCode;
  conversations: ConversationDoc[];
  stories: StoryDefinition[];
  isAdmin: boolean;
  onSignIn: () => void;
  onSignOut: () => void;
  onUpdateReaderName: (name: string) => Promise<void>;
  onOpenLanguage: () => void;
  onOpenProPass: () => void;
  onOpenStory: (storyId: string) => void;
  onOpenAdmin: () => void;
}

export const ProfileScreen: React.FC<ProfileScreenProps> = ({
  user,
  profile,
  totalMessages,
  adFreePass,
  language,
  conversations,
  stories,
  isAdmin,
  onSignIn,
  onSignOut,
  onUpdateReaderName,
  onOpenLanguage,
  onOpenProPass,
  onOpenStory,
  onOpenAdmin,
}) => {
  const [readerName, setReaderName] = useState(profile?.readerName ?? '');
  const [saving, setSaving] = useState(false);
  const [savedMsg, setSavedMsg] = useState('');

  useEffect(() => {
    setReaderName(profile?.readerName ?? user?.displayName?.split(/\s+/)[0] ?? '');
  }, [profile?.readerName, user?.displayName]);

  const handleSaveName = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = readerName.trim();
    if (!cleaned || saving) return;
    setSaving(true);
    setSavedMsg('');
    try {
      await onUpdateReaderName(cleaned);
      setSavedMsg('Saved.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="max-w-3xl mx-auto space-y-10 pb-6 animate-fade-up">
      <div className="space-y-1.5">
        <h1 className="font-display text-4xl sm:text-5xl font-semibold text-[#F6F3FC]">
          Profile & Settings
        </h1>
        <p className="text-sm text-[#B6ABC9]">
          Manage your account, reading name, language, and saved stories.
        </p>
      </div>

      {/* Account Block */}
      <section className="glass-card rounded-3xl p-6 sm:p-8 space-y-6">
        {user ? (
          <>
            <div className="flex items-center gap-4">
              {user.photoURL ? (
                <img
                  src={user.photoURL}
                  alt={user.displayName || 'Your avatar'}
                  referrerPolicy="no-referrer"
                  className="w-14 h-14 rounded-full object-cover border border-white/15 shrink-0"
                />
              ) : (
                <div className="w-14 h-14 rounded-full bg-[#1C1332] border border-[#A855F7]/40 flex items-center justify-center font-display text-2xl font-semibold text-[#E9D5FF] shrink-0">
                  {(user.displayName || user.email || 'R')[0].toUpperCase()}
                </div>
              )}
              <div className="min-w-0">
                <p className="text-lg font-semibold text-[#F6F3FC] truncate">
                  {profile?.displayName || user.displayName || 'Reader'}
                </p>
                <p className="text-xs text-[#9E92B6] truncate">{user.email}</p>
                <p className="text-xs text-[#C8BCDF] mt-0.5 tabular-nums">
                  {totalMessages} replies sent ·{' '}
                  <span className={adFreePass ? 'text-emerald-300 font-medium' : 'text-[#D8B4FE]'}>
                    {adFreePass ? `${adFreePass.planName} active` : 'Free tier'}
                  </span>
                </p>
              </div>
            </div>

            <form
              onSubmit={(e) => void handleSaveName(e)}
              className="pt-5 border-t border-white/[0.08] space-y-2.5"
            >
              <label htmlFor="reader-name-input" className="block text-xs font-medium text-[#B6ABC9]">
                Name Charu calls you in stories
              </label>
              <div className="flex gap-2.5">
                <input
                  id="reader-name-input"
                  type="text"
                  maxLength={40}
                  value={readerName}
                  onChange={(e) => {
                    setReaderName(e.target.value);
                    setSavedMsg('');
                  }}
                  placeholder="Your first name or alias"
                  className="flex-1 min-h-[44px] rounded-xl bg-[#06050A] border border-white/10 focus:border-[#A855F7] px-3.5 text-sm text-[#F6F3FC] placeholder:text-[#7E7296] focus:outline-none"
                />
                <button
                  type="submit"
                  disabled={saving || readerName.trim().length === 0}
                  className="glass-btn-primary min-h-[44px] px-5 rounded-xl disabled:opacity-50 text-white text-xs font-semibold whitespace-nowrap"
                >
                  {saving ? 'Saving...' : 'Save'}
                </button>
              </div>
              {savedMsg && <p className="text-xs text-[#D8B4FE]">{savedMsg}</p>}
            </form>
          </>
        ) : (
          <div className="space-y-4">
            <div className="space-y-1.5">
              <h2 className="font-display text-2xl font-semibold text-[#F6F3FC]">
                Sign in to save your story
              </h2>
              <p className="text-sm text-[#B6ABC9] leading-relaxed">
                Use your Google account to keep private conversations and language preferences
                synced across devices. Every story is completely free to play.
              </p>
            </div>
            <button
              type="button"
              onClick={onSignIn}
              className="glass-btn-primary min-h-[48px] px-6 rounded-xl text-white text-sm font-semibold whitespace-nowrap"
            >
              Sign in with Google
            </button>
          </div>
        )}
      </section>

      {/* Preferences & Actions List */}
      <section className="glass-card rounded-3xl divide-y divide-white/[0.08] overflow-hidden">
        <button
          type="button"
          onClick={onOpenLanguage}
          className="w-full min-h-[60px] px-6 flex items-center justify-between gap-4 text-left hover:bg-white/[0.04] transition-colors"
        >
          <div className="flex items-center gap-3.5 min-w-0">
            <Globe className="w-5 h-5 text-[#C084FC] shrink-0" />
            <div className="min-w-0">
              <p className="text-sm font-medium text-[#F6F3FC]">Story Language</p>
              <p className="text-xs text-[#9E92B6]">
                {language === 'hi' ? 'हिंदी · Roman Hindi (English letters)' : 'English'}
              </p>
            </div>
          </div>
          <ChevronRight className="w-4 h-4 text-[#8C80A4] shrink-0" />
        </button>

        <button
          type="button"
          onClick={onOpenProPass}
          className="w-full min-h-[60px] px-6 flex items-center justify-between gap-4 text-left hover:bg-white/[0.04] transition-colors"
        >
          <div className="flex items-center gap-3.5 min-w-0">
            <Crown className={`w-5 h-5 shrink-0 ${adFreePass ? 'text-emerald-300' : 'text-[#FDE047]'}`} />
            <div className="min-w-0">
              <p className="text-sm font-medium text-[#F6F3FC]">Pro / Pass</p>
              <p className="text-xs text-[#9E92B6] tabular-nums truncate">
                {adFreePass
                  ? `${adFreePass.planName} · Expires ${formatIstDateTime(adFreePass.expiresAt)}`
                  : 'Ad-Free from ₹29 · Direct UPI'}
              </p>
            </div>
          </div>
          <ChevronRight className="w-4 h-4 text-[#8C80A4] shrink-0" />
        </button>

        {user && isAdmin && (
          <button
            type="button"
            onClick={onOpenAdmin}
            className="w-full min-h-[60px] px-6 flex items-center justify-between gap-4 text-left hover:bg-white/[0.03] transition-colors"
          >
            <div className="flex items-center gap-3.5 min-w-0">
              <Shield className="w-5 h-5 text-[#D8B4FE] shrink-0" />
              <div className="min-w-0">
                <p className="text-sm font-medium text-[#F6F3FC]">Admin Dashboard</p>
                <p className="text-xs text-[#9E92B6]">
                  Secret-code locked · Manage UPI logs, ads &amp; settings
                </p>
              </div>
            </div>
            <ChevronRight className="w-4 h-4 text-[#8C80A4] shrink-0" />
          </button>
        )}

        <div className="px-6 py-4">
          <PWAInstallButton variant="full" />
        </div>

        {user && (
          <button
            type="button"
            onClick={onSignOut}
            className="w-full min-h-[56px] px-6 flex items-center gap-3.5 text-left text-sm font-medium text-[#F472B6] hover:bg-white/[0.03] transition-colors"
          >
            <LogOut className="w-4 h-4 shrink-0" />
            Sign Out
          </button>
        )}
      </section>

      {/* Saved Conversations */}
      {user && conversations.length > 0 && (
        <section className="space-y-4">
          <h2 className="font-display text-2xl font-semibold text-[#F6F3FC]">Saved Stories</h2>
          <div className="glass-card rounded-3xl divide-y divide-white/[0.08] overflow-hidden">
            {conversations.map((conv) => {
              const story = stories.find((s) => s.id === conv.storyId);
              if (!story) return null;
              return (
                <button
                  key={conv.id}
                  type="button"
                  onClick={() => onOpenStory(story.id)}
                  className="w-full px-5 py-4 flex items-center justify-between gap-4 text-left hover:bg-white/[0.04] transition-colors"
                >
                  <div className="flex items-center gap-3.5 min-w-0">
                    <div className="w-12 h-12 rounded-xl overflow-hidden border border-white/15 shrink-0">
                      <StoryCover story={story} compact className="w-full h-full" />
                    </div>
                    <div className="min-w-0 space-y-0.5">
                      <p className="text-sm font-semibold text-[#F6F3FC] truncate">
                        {story.title}{' '}
                        <span className="text-xs font-normal text-[#9E92B6]">
                          · {conv.language === 'hi' ? 'Roman Hindi' : 'English'} ·{' '}
                          <span className="tabular-nums">{conv.messageCount} msgs</span>
                        </span>
                      </p>
                      <p className="text-xs text-[#B6ABC9] truncate">{conv.lastMessagePreview}</p>
                    </div>
                  </div>
                  <ChevronRight className="w-4 h-4 text-[#8C80A4] shrink-0" />
                </button>
              );
            })}
          </div>
        </section>
      )}

      {/* Safety & Privacy Note */}
      <section className="space-y-2 text-xs text-[#8C80A4] leading-relaxed px-1">
        <h2 className="text-xs font-semibold text-[#B6ABC9]">Safety & Privacy</h2>
        <p>
          All CHARU characters are adult college students (21). Stories are moderated to remain
          age-appropriate and free from explicit sexual content or exploitative interactions. Your
          conversations are stored privately under your account and are never shared with other users.
        </p>
      </section>
    </div>
  );
};
