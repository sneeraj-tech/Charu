import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { onAuthStateChanged } from 'firebase/auth';
import type { User } from 'firebase/auth';
import { BookOpen, Crown, Home, MessageSquare, Shield, UserRound, X } from 'lucide-react';
import {
  MONETAG_CONFIG_DEFAULTS,
  ADMIN_EMAIL,
  DEFAULT_AI_SETTINGS,
  DEFAULT_COIN_PACKAGES,
  DIRECT_UPI_CONFIG,
  STORIES,
  normalizeStoryId,
} from './shared/catalog';
import type { LanguageCode, StoryRelationships } from './shared/catalog';
import type {
  ConversationDoc,
  PublicConfig,
  ScreenId,
  UserProfileDoc,
  WalletState,
} from './types';
import { auth, isFirestoreOfflineError, signInWithGoogle, signOutUser } from './lib/firebase';
import {
  ensureUserProfile,
  loadUserConversations,
  updateUserPreferences,
} from './lib/firestoreStore';
import { clearAdminUnlockToken, fetchPublicConfig, fetchWallet } from './lib/api';
import { readAndVerifyAdFreePass } from './lib/adFreePass';
import type { AdFreePassRecord } from './lib/adFreePass';
import { CharuMark } from './components/Artwork';
import { OfflineBanner } from './components/PWAInstallButton';
import { SplashScreen } from './screens/SplashScreen';
import { HomeScreen } from './screens/HomeScreen';
import { ChatsScreen } from './screens/ChatsScreen';
import { LibraryScreen } from './screens/LibraryScreen';
import { LanguageScreen } from './screens/LanguageScreen';
import { ChatScreen } from './screens/ChatScreen';
import { ProfileScreen } from './screens/ProfileScreen';
import { ProPassScreen } from './screens/ProPassScreen';
import { AdminScreen } from './screens/AdminScreen';

const LANG_STORAGE_KEY = 'charu_preferred_language';
const SPLASH_SEEN_KEY = 'charu_splash_seen';

function readStoredLanguage(): LanguageCode {
  try {
    const saved = window.localStorage.getItem(LANG_STORAGE_KEY);
    return saved === 'hi' ? 'hi' : 'en';
  } catch {
    return 'en';
  }
}

const DEFAULT_CONFIG: PublicConfig = {
  stories: STORIES.filter((s) => s.isActive),
  packages: DEFAULT_COIN_PACKAGES,
  aiPublic: {
    costPerMessage: DEFAULT_AI_SETTINGS.costPerMessage,
    welcomeBonusCoins: DEFAULT_AI_SETTINGS.welcomeBonusCoins,
    freeChatQuota: DEFAULT_AI_SETTINGS.freeChatQuota,
    friendMaxLines: DEFAULT_AI_SETTINGS.friendMaxLines,
    model: DEFAULT_AI_SETTINGS.model,
  },
  directUpi: {
    enabled: true,
    payeeVpa: DIRECT_UPI_CONFIG.payeeVpa,
    payeeName: DIRECT_UPI_CONFIG.payeeName,
    currency: DIRECT_UPI_CONFIG.currency,
    note: DIRECT_UPI_CONFIG.note,
    autoVerifyAvailable: false,
  },
  monetag: {
    zoneId: MONETAG_CONFIG_DEFAULTS.defaultZoneId,
    zoneConfigured: true,
    sdkUrl: MONETAG_CONFIG_DEFAULTS.defaultSdkUrl,
    postbackUrl: '/api/ads/monetag/postback',
    postbackSecretConfigured: false,
    platformNote:
      'Monetag Rewarded Video SDK loads strictly on-demand when the user explicitly taps "Watch Ad".',
  },
  adSettings: {
    enabled: MONETAG_CONFIG_DEFAULTS.defaultEnabled,
    cycleLength: MONETAG_CONFIG_DEFAULTS.defaultCycleLength,
    rewardPerAd: MONETAG_CONFIG_DEFAULTS.defaultRewardPerAd,
    fifthAdBonus: MONETAG_CONFIG_DEFAULTS.defaultFifthAdBonus,
  },
};

export default function App() {
  const [showSplash, setShowSplash] = useState<boolean>(() => {
    try {
      return window.sessionStorage.getItem(SPLASH_SEEN_KEY) !== '1';
    } catch {
      return true;
    }
  });

  const [screen, setScreen] = useState<ScreenId>('home');
  const [returnScreen, setReturnScreen] = useState<ScreenId>('home');
  const [activeStoryId, setActiveStoryId] = useState<string>('she-hates-me');

  const [language, setLanguage] = useState<LanguageCode>(readStoredLanguage);
  const [config, setConfig] = useState<PublicConfig>(DEFAULT_CONFIG);

  const [user, setUser] = useState<User | null>(null);
  const [profile, setProfile] = useState<UserProfileDoc | null>(null);
  const [wallet, setWallet] = useState<WalletState | null>(null);
  const [adFreePass, setAdFreePass] = useState<AdFreePassRecord | null>(() => {
    const check = readAndVerifyAdFreePass();
    return check.active ? check.pass : null;
  });
  const [conversations, setConversations] = useState<ConversationDoc[]>([]);
  const [authToast, setAuthToast] = useState('');

  const syncAdFreePass = useCallback(() => {
    const check = readAndVerifyAdFreePass();
    setAdFreePass(check.active ? check.pass : null);
  }, []);

  const dismissSplash = useCallback(() => {
    setShowSplash(false);
    try {
      window.sessionStorage.setItem(SPLASH_SEEN_KEY, '1');
    } catch {
      // Ignore storage restrictions
    }
  }, []);

  const refreshConfig = useCallback(async () => {
    try {
      const next = await fetchPublicConfig();
      if (next && Array.isArray(next.stories) && next.stories.length > 0) {
        setConfig(next);
      }
    } catch (err) {
      console.error('Failed to refresh public config:', err);
    }
  }, []);

  const activeUidRef = useRef<string | null>(null);
  const walletInFlightRef = useRef<{ uid: string; promise: Promise<void> } | null>(null);

  const refreshWallet = useCallback(async () => {
    const requestUid = auth.currentUser?.uid;
    if (!requestUid) return;
    if (walletInFlightRef.current?.uid === requestUid) {
      return walletInFlightRef.current.promise;
    }

    const task = (async () => {
      try {
        const next = await fetchWallet();
        if (activeUidRef.current === requestUid && auth.currentUser?.uid === requestUid) {
          setWallet(next);
        }
      } catch (err) {
        const isTransientNetworkError =
          err instanceof TypeError || (typeof navigator !== 'undefined' && !navigator.onLine);
        if (isTransientNetworkError) {
          console.warn('Account sync delayed due to network interruption; will retry automatically.');
        } else {
          console.error('Failed to refresh account state:', err);
        }
      } finally {
        if (walletInFlightRef.current?.uid === requestUid) {
          walletInFlightRef.current = null;
        }
      }
    })();

    walletInFlightRef.current = { uid: requestUid, promise: task };
    return task;
  }, []);

  const refreshConversations = useCallback(async () => {
    const uid = auth.currentUser?.uid;
    if (!uid) return;
    try {
      const list = await loadUserConversations(uid);
      setConversations(list);
    } catch (err) {
      console.error('Failed to load conversations:', err);
    }
  }, []);

  useEffect(() => {
    void refreshConfig();
  }, [refreshConfig]);

  const profileSyncedRef = useRef(false);

  const syncUserProfile = useCallback(async (targetUser: User) => {
    const storedLang = readStoredLanguage();
    try {
      const prof = await ensureUserProfile(targetUser, storedLang);
      profileSyncedRef.current = true;
      setProfile(prof);
      setLanguage(prof.preferredLanguage);
      try {
        window.localStorage.setItem(LANG_STORAGE_KEY, prof.preferredLanguage);
      } catch {
        // Ignore
      }
    } catch (err) {
      if (isFirestoreOfflineError(err)) {
        const displayName = (targetUser.displayName || targetUser.email?.split('@')[0] || 'Reader').slice(0, 60);
        const now = Date.now();
        setProfile((prev) =>
          prev && prev.uid === targetUser.uid
            ? prev
            : {
                uid: targetUser.uid,
                displayName,
                email: targetUser.email || '',
                photoURL: targetUser.photoURL || '',
                preferredLanguage: storedLang,
                readerName: (displayName.split(/\s+/)[0] || displayName).slice(0, 40),
                role: 'user',
                createdAtMs: now,
                updatedAtMs: now,
              },
        );
        return;
      }
      console.error('Failed to initialize user profile:', err);
    }
  }, []);

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, async (nextUser) => {
      activeUidRef.current = nextUser?.uid ?? null;
      setUser(nextUser);
      profileSyncedRef.current = false;
      if (!nextUser) {
        clearAdminUnlockToken();
        setProfile(null);
        setWallet(null);
        setConversations([]);
        return;
      }

      // Reset displayed wallet only until fresh authoritative server balance loads for this uid
      setWallet(null);
      await Promise.all([syncUserProfile(nextUser), refreshWallet(), refreshConversations()]);
    });

    return unsubscribe;
  }, [syncUserProfile, refreshWallet, refreshConversations]);

  useEffect(() => {
    const handleSync = () => {
      syncAdFreePass();
      const current = auth.currentUser;
      if (!current) return;
      if (!profileSyncedRef.current) {
        void syncUserProfile(current);
      }
      void Promise.all([refreshWallet(), refreshConversations()]);
    };
    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        handleSync();
      }
    };
    window.addEventListener('online', handleSync);
    window.addEventListener('focus', handleSync);
    document.addEventListener('visibilitychange', handleVisibility);
    return () => {
      window.removeEventListener('online', handleSync);
      window.removeEventListener('focus', handleSync);
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, [syncAdFreePass, syncUserProfile, refreshWallet, refreshConversations]);

  const handleSignIn = useCallback(async () => {
    setAuthToast('');
    try {
      await signInWithGoogle();
    } catch (err) {
      const code = (err as { code?: string })?.code ?? '';
      if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
        return;
      }
      setAuthToast('Could not complete Google sign-in. Please allow popups and try again.');
    }
  }, []);

  const handleSignOut = useCallback(async () => {
    clearAdminUnlockToken();
    await signOutUser();
    setScreen('home');
  }, []);

  const handleChangeLanguage = useCallback(
    async (nextLang: LanguageCode) => {
      setLanguage(nextLang);
      try {
        window.localStorage.setItem(LANG_STORAGE_KEY, nextLang);
      } catch {
        // Ignore
      }
      if (user) {
        try {
          await updateUserPreferences(user.uid, { preferredLanguage: nextLang });
          setProfile((prev) => (prev ? { ...prev, preferredLanguage: nextLang } : prev));
        } catch (err) {
          console.error('Failed to save language preference:', err);
        }
      }
    },
    [user],
  );

  const handleUpdateReaderName = useCallback(
    async (name: string) => {
      if (!user) return;
      await updateUserPreferences(user.uid, { readerName: name });
      setProfile((prev) => (prev ? { ...prev, readerName: name } : prev));
    },
    [user],
  );

  const navigateTo = useCallback(
    (next: ScreenId) => {
      if (next === 'language' || next === 'chat') {
        setReturnScreen(screen === 'chat' || screen === 'language' ? 'home' : screen);
      }
      setScreen(next);
      syncAdFreePass();
      if (next === 'profile' && auth.currentUser) {
        void refreshWallet();
      }
      window.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior });
    },
    [screen, syncAdFreePass, refreshWallet],
  );

  const openStory = useCallback(
    (storyId: string) => {
      setActiveStoryId(normalizeStoryId(storyId));
      setReturnScreen(screen === 'chat' ? 'home' : screen);
      setScreen('chat');
    },
    [screen],
  );

  const isAdmin = useMemo(() => {
    if (wallet?.isAdmin) return true;
    return Boolean(
      user?.emailVerified && user.email?.toLowerCase() === ADMIN_EMAIL.toLowerCase(),
    );
  }, [wallet?.isAdmin, user]);

  const activeStory = useMemo(
    () =>
      config.stories.find((s) => s.id === activeStoryId) ||
      STORIES.find((s) => s.id === activeStoryId) ||
      config.stories[0] ||
      STORIES[0],
    [config.stories, activeStoryId],
  );

  const featuredStory = useMemo(
    () => config.stories.find((s) => s.isFeatured) || config.stories[0] || STORIES[0],
    [config.stories],
  );

  const readerName =
    profile?.readerName || user?.displayName?.split(/\s+/)[0] || 'You';
  const totalMessages = wallet?.totalMessages ?? 0;
  const allRelationships = wallet?.relationships ?? {};

  const handleRelationshipsChange = useCallback(
    (storyId: string, next: StoryRelationships) => {
      setWallet((prev) =>
        prev
          ? {
              ...prev,
              relationships: {
                ...prev.relationships,
                [storyId]: next,
              },
            }
          : prev,
      );
    },
    [],
  );

  const isFullScreenChat = screen === 'chat';

  const desktopNavItems: { id: ScreenId; label: string }[] = [
    { id: 'home', label: 'Home' },
    { id: 'chats', label: 'Chats' },
    { id: 'library', label: 'Library' },
    { id: 'pro', label: 'Pro / Pass' },
    { id: 'profile', label: 'Profile' },
  ];

  const mobileNavItems: { id: ScreenId; label: string; icon: typeof Home }[] = [
    { id: 'home', label: 'Home', icon: Home },
    { id: 'chats', label: 'Chats', icon: MessageSquare },
    { id: 'library', label: 'Library', icon: BookOpen },
    { id: 'pro', label: 'Pro / Pass', icon: Crown },
    { id: 'profile', label: 'Profile', icon: UserRound },
  ];

  return (
    <div className="min-h-screen bg-[#06050A] text-[#F6F3FC] flex flex-col">
      {showSplash && <SplashScreen onFinish={dismissSplash} />}
      <OfflineBanner />

      {/* Top Header (hidden during full-screen chat) */}
      {!isFullScreenChat && (
        <header className="sticky top-0 z-30 glass-nav border-b border-white/[0.08] pt-safe">
          <div className="max-w-6xl mx-auto h-12 lg:h-16 px-4 sm:px-6 lg:px-8 flex items-center justify-between gap-8">
            {/* Zone 1: Brand wordmark */}
            <button
              type="button"
              onClick={() => navigateTo('home')}
              className="inline-flex items-center gap-2.5 text-[#F6F3FC] whitespace-nowrap shrink-0"
            >
              <CharuMark size={24} />
              <span className="font-display text-xl lg:text-2xl font-semibold tracking-[0.18em]">
                CHARU
              </span>
            </button>

            {/* Zone 2: Desktop concise text nav links */}
            <nav
              aria-label="Primary"
              className="hidden lg:flex items-center gap-7 text-sm font-medium"
            >
              {desktopNavItems.map((item) => {
                const active = screen === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => navigateTo(item.id)}
                    className={`py-1 transition-colors whitespace-nowrap shrink-0 border-b ${
                      active
                        ? 'text-[#F6F3FC] border-[#C084FC]'
                        : 'text-[#B6ABC9] border-transparent hover:text-[#F6F3FC]'
                    }`}
                  >
                    {item.label}
                  </button>
                );
              })}
              {isAdmin && (
                <button
                  type="button"
                  onClick={() => navigateTo('admin')}
                  className={`py-1 inline-flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 border-b ${
                    screen === 'admin'
                      ? 'text-[#F6F3FC] border-[#F472B6]'
                      : 'text-[#B6ABC9] border-transparent hover:text-[#F6F3FC]'
                  }`}
                >
                  <Shield className="w-3.5 h-3.5" />
                  Admin
                </button>
              )}
            </nav>

            {/* Zone 3: Single primary action */}
            <div className="shrink-0">
              {adFreePass ? (
                <button
                  type="button"
                  onClick={() => navigateTo('pro')}
                  className="min-h-[36px] lg:min-h-[40px] px-3.5 rounded-xl text-xs font-semibold bg-emerald-500/20 border border-emerald-400/35 text-emerald-200 inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
                >
                  <Crown className="w-3.5 h-3.5 text-emerald-300" />
                  <span>Ad-Free</span>
                </button>
              ) : user ? (
                <button
                  type="button"
                  onClick={() => navigateTo('pro')}
                  className="glass-btn min-h-[36px] lg:min-h-[40px] px-3.5 rounded-xl text-xs font-semibold text-[#E9D5FF] inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
                >
                  <Crown className="w-3.5 h-3.5 text-[#FDE047]" />
                  <span>Pro / Pass</span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => void handleSignIn()}
                  className="glass-btn-primary min-h-[36px] lg:min-h-[40px] px-4 rounded-xl text-white text-xs font-semibold whitespace-nowrap shrink-0"
                >
                  Sign In
                </button>
              )}
            </div>
          </div>
        </header>
      )}

      {/* Auth Toast */}
      {authToast && !isFullScreenChat && (
        <div className="max-w-6xl mx-auto w-full px-4 sm:px-6 lg:px-8 pt-4">
          <div
            role="alert"
            className="flex items-center justify-between gap-3 rounded-2xl bg-[#2A1322] border border-[#F472B6]/40 px-4 py-3 text-xs text-[#FCE7F3]"
          >
            <span>{authToast}</span>
            <button
              type="button"
              onClick={() => setAuthToast('')}
              aria-label="Dismiss message"
              className="p-1 text-[#FCE7F3]/80 hover:text-white"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}

      {/* Main Content */}
      {isFullScreenChat && activeStory ? (
        <ChatScreen
          story={activeStory}
          user={user}
          readerName={readerName}
          language={language}
          monetagZoneId={config.monetag.zoneId || MONETAG_CONFIG_DEFAULTS.defaultZoneId}
          adFreeActive={Boolean(adFreePass)}
          storyRelationships={allRelationships[activeStory.id]}
          maxFriendLinesGlobal={config.aiPublic.friendMaxLines}
          onBack={() => navigateTo(returnScreen === 'chat' ? 'chats' : returnScreen)}
          onSignIn={() => void handleSignIn()}
          onOpenProPass={() => navigateTo('pro')}
          onRelationshipsChange={(next, targetStoryId) =>
            handleRelationshipsChange(targetStoryId ?? activeStory.id, next)
          }
          onConversationUpdated={() => void refreshConversations()}
          onLanguageChange={handleChangeLanguage}
        />
      ) : (
        <main className="flex-1 w-full max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 pt-6 pb-20 lg:pb-12">
          {screen === 'home' && (
            <HomeScreen
              stories={config.stories}
              conversations={conversations}
              language={language}
              onOpenStory={openStory}
              onOpenLibrary={() => navigateTo('library')}
              onOpenLanguage={() => navigateTo('language')}
            />
          )}

          {screen === 'chats' && (
            <ChatsScreen
              stories={config.stories}
              conversations={conversations}
              relationships={allRelationships}
              user={user}
              adFreeActive={Boolean(adFreePass)}
              onOpenStory={openStory}
              onOpenProPass={() => navigateTo('pro')}
              onSignIn={() => void handleSignIn()}
            />
          )}

          {screen === 'library' && (
            <LibraryScreen
              stories={config.stories}
              conversations={conversations}
              onOpenStory={openStory}
            />
          )}

          {screen === 'language' && (
            <LanguageScreen
              language={language}
              onChangeLanguage={handleChangeLanguage}
              onBack={() => navigateTo(returnScreen === 'language' ? 'home' : returnScreen)}
            />
          )}

          {screen === 'pro' && (
            <ProPassScreen onPassChanged={(next) => setAdFreePass(next)} />
          )}

          {screen === 'profile' && (
            <ProfileScreen
              user={user}
              profile={profile}
              totalMessages={totalMessages}
              adFreePass={adFreePass}
              language={language}
              conversations={conversations}
              stories={config.stories}
              isAdmin={isAdmin}
              onSignIn={() => void handleSignIn()}
              onSignOut={() => void handleSignOut()}
              onUpdateReaderName={handleUpdateReaderName}
              onOpenLanguage={() => navigateTo('language')}
              onOpenProPass={() => navigateTo('pro')}
              onOpenStory={openStory}
              onOpenAdmin={() => navigateTo('admin')}
            />
          )}

          {screen === 'admin' && (
            <AdminScreen
              isAdmin={isAdmin}
              currentUserUid={user?.uid ?? ''}
              onConfigChanged={refreshConfig}
              onWalletChanged={refreshWallet}
            />
          )}
        </main>
      )}

      {/* Desktop Quiet Footer */}
      {!isFullScreenChat && (
        <footer className="hidden lg:block border-t border-white/[0.06] py-6">
          <div className="max-w-6xl mx-auto px-8 flex items-center justify-between text-xs text-[#8C80A4]">
            <span>CHARU · Interactive Fiction</span>
            <div className="flex items-center gap-6">
              <button
                type="button"
                onClick={() => openStory(featuredStory.id)}
                className="hover:text-[#F6F3FC] transition-colors"
              >
                {featuredStory.title}
              </button>
              <button
                type="button"
                onClick={() => navigateTo('language')}
                className="hover:text-[#F6F3FC] transition-colors"
              >
                {language === 'hi' ? 'हिंदी · Roman Hindi' : 'English'}
              </button>
              <button
                type="button"
                onClick={() => navigateTo('profile')}
                className="hover:text-[#F6F3FC] transition-colors"
              >
                Privacy & Safety
              </button>
            </div>
          </div>
        </footer>
      )}

      {/* Mobile Fixed Bottom Tab Bar (56px height; 48+56=104px <= 15% mobile sticky cap) */}
      {!isFullScreenChat && (
        <nav
          aria-label="Mobile navigation"
          className="lg:hidden fixed bottom-0 inset-x-0 z-30 glass-nav border-t border-white/[0.08] pb-safe"
        >
          <div className="grid grid-cols-5 h-14 items-center">
            {mobileNavItems.map((item) => {
              const Icon = item.icon;
              const active = screen === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => navigateTo(item.id)}
                  aria-current={active ? 'page' : undefined}
                  className={`h-full flex flex-col items-center justify-center gap-0.5 transition-colors ${
                    active ? 'text-[#E9D5FF]' : 'text-[#8C80A4] hover:text-[#D6CCE8]'
                  }`}
                >
                  <Icon className="w-[20px] h-[20px]" strokeWidth={active ? 2.2 : 1.75} />
                  <span className="text-[10px] font-medium leading-none">{item.label}</span>
                </button>
              );
            })}
          </div>
        </nav>
      )}
    </div>
  );
}
