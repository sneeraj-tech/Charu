import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  Check,
  CheckCircle2,
  Copy,
  Eye,
  EyeOff,
  Film,
  Lock,
  RefreshCw,
  Shield,
  X,
} from 'lucide-react';
import type { AiSettings, StoryDefinition } from '../shared/catalog';
import type {
  AdRewardSettings,
  AdminAdOverview,
  AdminLockStatus,
  AdminOverview,
  AdminUserSummary,
} from '../types';
import {
  ApiError,
  adminAdjustCoins,
  adminSetUserBanned,
  adminUpdateAdSettings,
  adminUpdateAiSettings,
  adminUpdateStory,
  clearAdminUnlockToken,
  fetchAdminAdsOverview,
  fetchAdminLockStatus,
  fetchAdminOverview,
  lockAdminPanel,
  setupAdminSecret,
  unlockAdminPanel,
} from '../lib/api';

interface AdminScreenProps {
  isAdmin: boolean;
  currentUserUid: string;
  onConfigChanged: () => Promise<void>;
  onWalletChanged: () => Promise<void>;
}

type AdminTab = 'payments' | 'ads' | 'users' | 'stories' | 'packages' | 'ai' | 'transactions';
type PaymentFilter = 'all' | 'successful' | 'pending' | 'failed';

const TABS: { key: AdminTab; label: string }[] = [
  { key: 'payments', label: 'Payments' },
  { key: 'ads', label: 'Ads & Rewards' },
  { key: 'users', label: 'Users' },
  { key: 'stories', label: 'Stories' },
  { key: 'packages', label: 'Packages & UPI' },
  { key: 'ai', label: 'AI Settings' },
  { key: 'transactions', label: 'Transactions' },
];

export const AdminScreen: React.FC<AdminScreenProps> = ({
  isAdmin,
  currentUserUid: _currentUserUid,
  onConfigChanged,
  onWalletChanged,
}) => {
  const [lockStatus, setLockStatus] = useState<AdminLockStatus | null>(null);
  const [lockLoading, setLockLoading] = useState(true);
  const [secretInput, setSecretInput] = useState('');
  const [confirmSecretInput, setConfirmSecretInput] = useState('');
  const [showSecret, setShowSecret] = useState(false);
  const [unlockBusy, setUnlockBusy] = useState(false);
  const [lockError, setLockError] = useState('');

  const [tab, setTab] = useState<AdminTab>('payments');
  const [paymentFilter, setPaymentFilter] = useState<PaymentFilter>('all');
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [data, setData] = useState<AdminOverview | null>(null);
  const [loading, setLoading] = useState(false);
  const [notice, setNotice] = useState<{ kind: 'success' | 'error'; text: string } | null>(null);
  const [txFilter, setTxFilter] = useState<string>('all');

  // Coin adjustment dialog state
  const [adjustTarget, setAdjustTarget] = useState<AdminUserSummary | null>(null);
  const [adjustDelta, setAdjustDelta] = useState('100');
  const [adjustReason, setAdjustReason] = useState('');
  const [submitting, setSubmitting] = useState(false);

  // Ads & Rewards state
  const [adsOverview, setAdsOverview] = useState<AdminAdOverview | null>(null);
  const [adDraft, setAdDraft] = useState<AdRewardSettings | null>(null);
  const [savingAds, setSavingAds] = useState(false);

  // AI settings draft
  const [aiDraft, setAiDraft] = useState<AiSettings | null>(null);

  const handleLockedResponse = useCallback((err: unknown): boolean => {
    if (err instanceof ApiError && err.status === 423) {
      clearAdminUnlockToken();
      setData(null);
      setNotice(null);
      setLockError(err.message || 'Admin session expired. Enter your secret code to unlock.');
      setLockStatus((prev) =>
        prev ? { ...prev, unlocked: false } : { configured: true, source: 'env', unlocked: false },
      );
      return true;
    }
    return false;
  }, []);

  const loadOverview = useCallback(async () => {
    setLoading(true);
    try {
      const [overview, ads] = await Promise.all([fetchAdminOverview(), fetchAdminAdsOverview()]);
      setData(overview);
      setAdsOverview(ads);
      setAdDraft(ads.settings);
      setAiDraft(overview.aiSettings);
    } catch (err) {
      if (handleLockedResponse(err)) return;
      setNotice({
        kind: 'error',
        text: err instanceof ApiError ? err.message : 'Failed to load admin dashboard.',
      });
    } finally {
      setLoading(false);
    }
  }, [handleLockedResponse]);

  const checkLockStatus = useCallback(async () => {
    setLockLoading(true);
    setLockError('');
    try {
      const status = await fetchAdminLockStatus();
      setLockStatus(status);
      if (status.unlocked) {
        await loadOverview();
      } else {
        setData(null);
      }
    } catch (err) {
      setLockStatus(null);
      setLockError(err instanceof ApiError ? err.message : 'Could not verify admin lock status.');
    } finally {
      setLockLoading(false);
    }
  }, [loadOverview]);

  useEffect(() => {
    if (isAdmin) {
      void checkLockStatus();
    } else {
      clearAdminUnlockToken();
      setLockStatus(null);
      setData(null);
      setLockLoading(false);
    }
  }, [isAdmin, checkLockStatus]);

  const filteredPayments = useMemo(() => {
    if (!data) return [];
    if (paymentFilter === 'all') return data.paymentOrders;
    return data.paymentOrders.filter((o) => o.status === paymentFilter);
  }, [data, paymentFilter]);

  const filteredTransactions = useMemo(() => {
    if (!data) return [];
    if (txFilter === 'all') return data.transactions;
    if (txFilter === 'ads') {
      return data.transactions.filter(
        (t) => t.type === 'credit_ad' || t.type === 'credit_ad_bonus',
      );
    }
    return data.transactions.filter((t) => t.type === txFilter);
  }, [data, txFilter]);

  if (!isAdmin) {
    return (
      <div className="max-w-lg mx-auto py-16 text-center space-y-3">
        <h1 className="font-display text-3xl font-semibold text-[#F6F3FC]">Access Restricted</h1>
        <p className="text-sm text-[#B6ABC9]">
          This dashboard is restricted to verified administrator accounts.
        </p>
      </div>
    );
  }

  const handleSetupSecret = async (e: React.FormEvent) => {
    e.preventDefault();
    if (unlockBusy) return;
    const code = secretInput.trim();
    const confirm = confirmSecretInput.trim();
    if (code.length < 6 || code.length > 64) {
      setLockError('Secret code must be between 6 and 64 characters.');
      return;
    }
    if (code !== confirm) {
      setLockError('Secret codes do not match.');
      return;
    }
    setUnlockBusy(true);
    setLockError('');
    try {
      const status = await setupAdminSecret(code);
      setSecretInput('');
      setConfirmSecretInput('');
      setShowSecret(false);
      setLockStatus(status);
      setTab('payments');
      setPaymentFilter('all');
      await loadOverview();
      setNotice({ kind: 'success', text: 'Admin secret code saved and panel unlocked.' });
    } catch (err) {
      setLockError(err instanceof ApiError ? err.message : 'Could not save secret code.');
    } finally {
      setUnlockBusy(false);
    }
  };

  const handleUnlock = async (e: React.FormEvent) => {
    e.preventDefault();
    if (unlockBusy) return;
    const code = secretInput.trim();
    if (!code) {
      setLockError('Enter your admin secret code.');
      return;
    }
    setUnlockBusy(true);
    setLockError('');
    try {
      const status = await unlockAdminPanel(code);
      setSecretInput('');
      setShowSecret(false);
      setLockStatus(status);
      setTab('payments');
      setPaymentFilter('all');
      await loadOverview();
    } catch (err) {
      setLockError(err instanceof ApiError ? err.message : 'Incorrect secret code.');
    } finally {
      setUnlockBusy(false);
    }
  };

  const handleLock = async () => {
    await lockAdminPanel();
    setData(null);
    setNotice(null);
    setSecretInput('');
    setConfirmSecretInput('');
    setLockError('');
    setLockStatus((prev) =>
      prev ? { ...prev, unlocked: false } : { configured: true, source: 'env', unlocked: false },
    );
  };

  const handleCopyValue = async (value: string, key: string, label: string) => {
    if (!value) return;
    try {
      await navigator.clipboard.writeText(value);
      setCopiedKey(key);
      window.setTimeout(() => {
        setCopiedKey((prev) => (prev === key ? null : prev));
      }, 1800);
    } catch {
      setNotice({ kind: 'error', text: `Could not copy automatically. ${label}: ${value}` });
    }
  };

  if (lockLoading) {
    return (
      <div className="max-w-md mx-auto py-20 text-center text-sm text-[#9E92B6]">
        Checking admin security...
      </div>
    );
  }

  if (!lockStatus) {
    return (
      <div className="max-w-md mx-auto py-16 space-y-4 text-center">
        <h1 className="font-display text-3xl font-semibold text-[#F6F3FC]">Admin Panel</h1>
        <p className="text-xs text-[#FCE7F3] bg-[#2A1322] border border-[#F472B6]/40 rounded-2xl px-4 py-3">
          {lockError || 'Unable to verify admin access right now.'}
        </p>
        <button
          type="button"
          onClick={() => void checkLockStatus()}
          className="glass-btn-primary min-h-[44px] px-5 rounded-xl text-xs font-semibold text-white"
        >
          Retry
        </button>
      </div>
    );
  }

  if (!lockStatus.configured) {
    return (
      <div className="max-w-md mx-auto py-10 sm:py-16 animate-fade-up">
        <form
          onSubmit={(e) => void handleSetupSecret(e)}
          className="glass-panel rounded-3xl p-6 sm:p-8 space-y-6 border border-[#A855F7]/30"
        >
          <div className="space-y-2 text-center">
            <div className="w-12 h-12 rounded-2xl bg-[#1F1436] border border-[#C084FC]/30 flex items-center justify-center mx-auto text-[#D8B4FE]">
              <Shield className="w-6 h-6" />
            </div>
            <h1 className="font-display text-3xl font-semibold text-[#F6F3FC]">
              Set Admin Secret Code
            </h1>
            <p className="text-xs text-[#B6ABC9] leading-relaxed">
              Protect payment records, package pricing, and rewarded ad rules with a private secret
              code (6–64 characters). Only your verified admin account can unlock this panel.
            </p>
          </div>

          <div className="space-y-3.5 text-xs">
            <label className="block space-y-1.5">
              <span className="text-[#D6CCE8] font-medium">New Secret Code</span>
              <div className="relative">
                <input
                  type={showSecret ? 'text' : 'password'}
                  autoComplete="new-password"
                  required
                  minLength={6}
                  maxLength={64}
                  value={secretInput}
                  onChange={(e) => {
                    setSecretInput(e.target.value);
                    if (lockError) setLockError('');
                  }}
                  placeholder="Enter at least 6 characters"
                  className="w-full min-h-[46px] rounded-xl bg-[#06050A] border border-white/15 pl-3.5 pr-11 text-sm text-[#F6F3FC] placeholder:text-[#7E7296] focus:outline-none focus:border-[#C084FC]"
                />
                <button
                  type="button"
                  onClick={() => setShowSecret((v) => !v)}
                  aria-label={showSecret ? 'Hide secret code' : 'Show secret code'}
                  className="absolute right-2 top-1/2 -translate-y-1/2 min-h-[34px] min-w-[34px] flex items-center justify-center rounded-lg text-[#9E92B6] hover:text-white"
                >
                  {showSecret ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </label>

            <label className="block space-y-1.5">
              <span className="text-[#D6CCE8] font-medium">Confirm Secret Code</span>
              <input
                type={showSecret ? 'text' : 'password'}
                autoComplete="new-password"
                required
                minLength={6}
                maxLength={64}
                value={confirmSecretInput}
                onChange={(e) => {
                  setConfirmSecretInput(e.target.value);
                  if (lockError) setLockError('');
                }}
                placeholder="Re-enter your secret code"
                className="w-full min-h-[46px] rounded-xl bg-[#06050A] border border-white/15 px-3.5 text-sm text-[#F6F3FC] placeholder:text-[#7E7296] focus:outline-none focus:border-[#C084FC]"
              />
            </label>
          </div>

          {lockError && (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-xl bg-[#2A1322] border border-[#F472B6]/40 px-3.5 py-2.5 text-xs text-[#FCE7F3]"
            >
              <AlertCircle className="w-4 h-4 text-[#F472B6] shrink-0 mt-0.5" />
              <span>{lockError}</span>
            </div>
          )}

          <button
            type="submit"
            disabled={unlockBusy}
            className="glass-btn-primary w-full min-h-[48px] rounded-xl text-white text-sm font-semibold disabled:opacity-50 inline-flex items-center justify-center gap-2"
          >
            <Lock className="w-4 h-4" />
            {unlockBusy ? 'Saving...' : 'Save Secret Code & Unlock'}
          </button>

          <p className="text-[11px] text-[#8C80A4] text-center leading-relaxed">
            You can also set <span className="font-mono text-[#B6ABC9]">ADMIN_SECRET_CODE</span> in
            Settings → Secrets at any time to override this code.
          </p>
        </form>
      </div>
    );
  }

  if (!lockStatus.unlocked) {
    return (
      <div className="max-w-md mx-auto py-10 sm:py-16 animate-fade-up">
        <form
          onSubmit={(e) => void handleUnlock(e)}
          className="glass-panel rounded-3xl p-6 sm:p-8 space-y-6 border border-[#A855F7]/30"
        >
          <div className="space-y-2 text-center">
            <div className="w-12 h-12 rounded-2xl bg-[#1F1436] border border-[#C084FC]/30 flex items-center justify-center mx-auto text-[#D8B4FE]">
              <Lock className="w-6 h-6" />
            </div>
            <h1 className="font-display text-3xl font-semibold text-[#F6F3FC]">
              Admin Panel Locked
            </h1>
            <p className="text-xs text-[#B6ABC9] leading-relaxed">
              Enter your secret code to view payment records, manage rewarded ad rules, and adjust
              story settings.
            </p>
          </div>

          <label className="block space-y-1.5 text-xs">
            <span className="text-[#D6CCE8] font-medium">Secret Code</span>
            <div className="relative">
              <input
                type={showSecret ? 'text' : 'password'}
                autoComplete="current-password"
                autoFocus
                required
                maxLength={64}
                value={secretInput}
                onChange={(e) => {
                  setSecretInput(e.target.value);
                  if (lockError) setLockError('');
                }}
                placeholder="Enter your secret code"
                className="w-full min-h-[46px] rounded-xl bg-[#06050A] border border-white/15 pl-3.5 pr-11 text-sm text-[#F6F3FC] placeholder:text-[#7E7296] focus:outline-none focus:border-[#C084FC]"
              />
              <button
                type="button"
                onClick={() => setShowSecret((v) => !v)}
                aria-label={showSecret ? 'Hide secret code' : 'Show secret code'}
                className="absolute right-2 top-1/2 -translate-y-1/2 min-h-[34px] min-w-[34px] flex items-center justify-center rounded-lg text-[#9E92B6] hover:text-white"
              >
                {showSecret ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
          </label>

          {lockError && (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-xl bg-[#2A1322] border border-[#F472B6]/40 px-3.5 py-2.5 text-xs text-[#FCE7F3]"
            >
              <AlertCircle className="w-4 h-4 text-[#F472B6] shrink-0 mt-0.5" />
              <span>{lockError}</span>
            </div>
          )}

          <button
            type="submit"
            disabled={unlockBusy}
            className="glass-btn-primary w-full min-h-[48px] rounded-xl text-white text-sm font-semibold disabled:opacity-50 inline-flex items-center justify-center gap-2"
          >
            <Lock className="w-4 h-4" />
            {unlockBusy ? 'Verifying...' : 'Unlock Admin Panel'}
          </button>
        </form>
      </div>
    );
  }

  const handleAdjustCoins = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!adjustTarget || submitting) return;
    const delta = Number.parseInt(adjustDelta, 10);
    if (!Number.isFinite(delta) || delta === 0) {
      setNotice({ kind: 'error', text: 'Enter a non-zero integer coin adjustment.' });
      return;
    }
    setSubmitting(true);
    setNotice(null);
    try {
      await adminAdjustCoins(adjustTarget.uid, delta, adjustReason.trim() || 'Manual adjustment');
      setAdjustTarget(null);
      setAdjustDelta('100');
      setAdjustReason('');
      setNotice({ kind: 'success', text: `Updated balance for ${adjustTarget.email}.` });
      await Promise.all([loadOverview(), onWalletChanged()]);
    } catch (err) {
      if (handleLockedResponse(err)) return;
      setNotice({
        kind: 'error',
        text: err instanceof ApiError ? err.message : 'Failed to adjust coins.',
      });
    } finally {
      setSubmitting(false);
    }
  };

  const handleToggleBan = async (u: AdminUserSummary) => {
    setNotice(null);
    try {
      await adminSetUserBanned(u.uid, !u.banned);
      setNotice({
        kind: 'success',
        text: !u.banned ? `Restricted ${u.email}.` : `Restored ${u.email}.`,
      });
      await loadOverview();
    } catch (err) {
      if (handleLockedResponse(err)) return;
      setNotice({
        kind: 'error',
        text: err instanceof ApiError ? err.message : 'Could not update user status.',
      });
    }
  };

  const handleSaveStory = async (story: StoryDefinition, patch: Partial<StoryDefinition>) => {
    setNotice(null);
    try {
      await adminUpdateStory(story.id, {
        title: patch.title ?? story.title,
        subtitle: patch.subtitle ?? story.subtitle,
        genre: patch.genre ?? story.genre,
        setting: patch.setting ?? story.setting,
        isFeatured: patch.isFeatured ?? story.isFeatured,
        isActive: patch.isActive ?? story.isActive,
        friendMaxLines: patch.friendMaxLines ?? story.friendMaxLines,
      });
      setNotice({ kind: 'success', text: `Updated "${story.title}".` });
      await Promise.all([loadOverview(), onConfigChanged()]);
    } catch (err) {
      if (handleLockedResponse(err)) return;
      setNotice({
        kind: 'error',
        text: err instanceof ApiError ? err.message : 'Could not update story.',
      });
    }
  };

  const handleSaveAdSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!adDraft || savingAds) return;
    setSavingAds(true);
    setNotice(null);
    try {
      const res = await adminUpdateAdSettings({
        enabled: adDraft.enabled,
        cycleLength: Math.max(2, Math.min(20, Math.trunc(Number(adDraft.cycleLength) || 5))),
        rewardPerAd: Math.max(1, Math.min(100, Math.trunc(Number(adDraft.rewardPerAd) || 2))),
        fifthAdBonus: Math.max(0, Math.min(100, Math.trunc(Number(adDraft.fifthAdBonus) || 0))),
      });
      setAdsOverview(res.overview);
      setAdDraft(res.settings);
      setNotice({ kind: 'success', text: 'Rewarded ad settings updated.' });
      await Promise.all([onConfigChanged(), onWalletChanged()]);
    } catch (err) {
      if (handleLockedResponse(err)) return;
      setNotice({
        kind: 'error',
        text: err instanceof ApiError ? err.message : 'Could not update ad settings.',
      });
    } finally {
      setSavingAds(false);
    }
  };

  const handleSaveAiSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!aiDraft) return;
    setNotice(null);
    try {
      await adminUpdateAiSettings({
        model: aiDraft.model,
        thinkingLevel: aiDraft.thinkingLevel,
        costPerMessage: Math.max(0, Math.trunc(Number(aiDraft.costPerMessage) || 0)),
        welcomeBonusCoins: Math.max(0, Math.trunc(Number(aiDraft.welcomeBonusCoins) || 0)),
        freeChatQuota: Math.max(1, Math.min(500, Math.trunc(Number(aiDraft.freeChatQuota) || 20))),
        friendMaxLines: Math.max(0, Math.min(30, Math.trunc(Number(aiDraft.friendMaxLines) || 15))),
        customSystemNote: aiDraft.customSystemNote,
      });
      setNotice({ kind: 'success', text: 'AI and coin settings updated.' });
      await Promise.all([loadOverview(), onConfigChanged(), onWalletChanged()]);
    } catch (err) {
      if (handleLockedResponse(err)) return;
      setNotice({
        kind: 'error',
        text: err instanceof ApiError ? err.message : 'Could not save AI settings.',
      });
    }
  };

  return (
    <div className="space-y-8 pb-6 animate-fade-up">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="space-y-1">
          <h1 className="font-display text-4xl sm:text-5xl font-semibold text-[#F6F3FC]">
            Admin Dashboard
          </h1>
          <p className="text-sm text-[#B6ABC9]">
            Direct UPI Intent (<span className="font-mono text-[#E9D5FF]">{data?.directUpi.payeeVpa ?? '8094410265@fam'}</span>) · Monetag Rewarded Ads
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => void loadOverview()}
            disabled={loading}
            className="glass-btn min-h-[42px] px-4 rounded-xl text-xs font-medium text-[#E2D9F3] inline-flex items-center gap-2"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
          <button
            type="button"
            onClick={() => void handleLock()}
            className="glass-btn min-h-[42px] px-4 rounded-xl text-xs font-medium text-[#F472B6] inline-flex items-center gap-2"
          >
            <Lock className="w-3.5 h-3.5" />
            Lock
          </button>
        </div>
      </div>

      {notice && (
        <div
          role="status"
          className={`flex items-center gap-2.5 rounded-2xl px-4 py-3 text-xs border ${
            notice.kind === 'success'
              ? 'bg-[#17112B] border-[#A855F7]/45 text-[#E9D5FF]'
              : 'bg-[#2A1322] border-[#F472B6]/40 text-[#FCE7F3]'
          }`}
        >
          {notice.kind === 'success' ? (
            <CheckCircle2 className="w-4 h-4 text-[#C084FC] shrink-0" />
          ) : (
            <AlertCircle className="w-4 h-4 text-[#F472B6] shrink-0" />
          )}
          <span>{notice.text}</span>
        </div>
      )}

      {/* KPI Summary Row */}
      {data && (
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-px rounded-2xl overflow-hidden border border-white/[0.08] bg-white/[0.08]">
          {[
            {
              label: 'Successful Payments',
              value: data.stats.successfulPayments,
              sub: `₹${data.stats.totalRevenueInr.toLocaleString('en-IN')} revenue`,
            },
            {
              label: 'Coins Credited',
              value: data.stats.totalCoinsCredited.toLocaleString('en-IN'),
              sub: `${data.stats.pendingPayments} pending · ${data.stats.failedPayments} failed`,
            },
            {
              label: 'Users',
              value: data.stats.totalUsers,
              sub: `${data.stats.totalMessages.toLocaleString('en-IN')} replies sent`,
            },
            {
              label: 'Coins Held',
              value: data.stats.totalCoinsInCirculation.toLocaleString('en-IN'),
              sub: 'Across all wallets',
            },
          ].map((stat) => (
            <div key={stat.label} className="bg-[#0F0B18] p-5 space-y-1">
              <p className="text-xs text-[#9E92B6]">{stat.label}</p>
              <p className="font-display text-3xl sm:text-4xl font-semibold text-[#F6F3FC] tabular-nums">
                {stat.value}
              </p>
              {stat.sub && <p className="text-[11px] text-[#8C80A4] tabular-nums">{stat.sub}</p>}
            </div>
          ))}
        </div>
      )}

      {/* Tab Bar */}
      <div
        className="inline-flex items-center gap-1 p-1 rounded-xl bg-[#0F0B18] border border-white/[0.08] overflow-x-auto no-scrollbar max-w-full"
        role="tablist"
      >
        {TABS.map((t) => {
          const count = t.key === 'payments' ? data?.stats.pendingPayments ?? 0 : 0;
          return (
            <button
              key={t.key}
              type="button"
              role="tab"
              aria-selected={tab === t.key}
              onClick={() => setTab(t.key)}
              className={`min-h-[40px] px-4 rounded-lg text-xs font-semibold transition-all whitespace-nowrap shrink-0 ${
                tab === t.key ? 'glass-btn-primary text-white' : 'text-[#B6ABC9] hover:text-white'
              }`}
            >
              {count > 0 ? `${t.label} (${count} pending)` : t.label}
            </button>
          );
        })}
      </div>

      {loading && !data ? (
        <div className="py-16 text-center text-sm text-[#9E92B6]">Loading dashboard...</div>
      ) : !data ? null : (
        <>
          {/* USERS TAB */}
          {tab === 'users' && (
            <div className="rounded-2xl border border-white/[0.08] bg-[#0F0B18] overflow-x-auto">
              <table className="w-full text-left text-xs min-w-[680px]">
                <thead className="border-b border-white/[0.08] text-[#9E92B6]">
                  <tr>
                    <th className="py-3.5 px-5 font-medium">User</th>
                    <th className="py-3.5 px-4 font-medium">Balance</th>
                    <th className="py-3.5 px-4 font-medium">Replies</th>
                    <th className="py-3.5 px-4 font-medium">Status</th>
                    <th className="py-3.5 px-5 font-medium text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/[0.06]">
                  {data.users.map((u) => (
                    <tr key={u.uid} className="hover:bg-white/[0.02]">
                      <td className="py-4 px-5">
                        <p className="font-semibold text-[#F6F3FC]">{u.displayName}</p>
                        <p className="text-[#9E92B6]">{u.email}</p>
                      </td>
                      <td className="py-4 px-4 font-semibold text-[#FEF08A] tabular-nums">
                        <span className="inline-flex items-center gap-1.5">{u.balance}</span>
                      </td>
                      <td className="py-4 px-4 text-[#D6CCE8] tabular-nums">{u.totalMessages}</td>
                      <td className="py-4 px-4">
                        <span
                          className={
                            u.banned
                              ? 'text-[#F472B6] font-medium'
                              : u.isAdmin
                                ? 'text-[#C084FC] font-medium'
                                : 'text-[#B6ABC9]'
                          }
                        >
                          {u.banned ? 'Restricted' : u.isAdmin ? 'Admin' : 'Active'}
                        </span>
                      </td>
                      <td className="py-4 px-5 text-right space-x-2 whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => {
                            setAdjustTarget(u);
                            setAdjustDelta('100');
                            setAdjustReason('');
                          }}
                          className="min-h-[36px] px-3 rounded-lg border border-white/15 text-[#F6F3FC] hover:bg-white/[0.08] font-medium transition-colors"
                        >
                          Adjust coins
                        </button>
                        {!u.isAdmin && (
                          <button
                            type="button"
                            onClick={() => void handleToggleBan(u)}
                            className="min-h-[36px] px-3 rounded-lg border border-white/15 text-[#F472B6] hover:bg-[#2A1322] font-medium transition-colors"
                          >
                            {u.banned ? 'Restore' : 'Restrict'}
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                  {data.users.length === 0 && (
                    <tr>
                      <td colSpan={5} className="py-10 text-center text-[#9E92B6]">
                        No users recorded yet.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          )}

          {/* AUTOMATED & DIRECT UPI PAYMENTS TAB */}
          {tab === 'payments' && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="inline-flex items-center gap-1 p-1 rounded-xl bg-[#0F0B18] border border-white/[0.08] overflow-x-auto no-scrollbar max-w-full">
                  {(
                    [
                      { key: 'all', label: `All (${data.paymentOrders.length})` },
                      { key: 'successful', label: `Successful (${data.stats.successfulPayments})` },
                      { key: 'pending', label: `Pending (${data.stats.pendingPayments})` },
                      { key: 'failed', label: `Failed (${data.stats.failedPayments})` },
                    ] as { key: PaymentFilter; label: string }[]
                  ).map((f) => (
                    <button
                      key={f.key}
                      type="button"
                      onClick={() => setPaymentFilter(f.key)}
                      className={`min-h-[36px] px-3 rounded-lg text-xs font-medium whitespace-nowrap ${
                        paymentFilter === f.key
                          ? 'bg-white/12 text-white'
                          : 'text-[#9E92B6] hover:text-white'
                      }`}
                    >
                      {f.label}
                    </button>
                  ))}
                </div>
                <p className="text-xs text-[#9E92B6]">
                  Read-only payment log. Direct UPI Intent orders stay Pending until bank/PSP verification.
                </p>
              </div>

              <div className="rounded-2xl border border-white/[0.08] bg-[#0F0B18] overflow-x-auto">
                <table className="w-full text-left text-xs min-w-[920px]">
                  <thead className="border-b border-white/[0.08] text-[#9E92B6]">
                    <tr>
                      <th className="py-3.5 px-5 font-medium">Order / Package</th>
                      <th className="py-3.5 px-4 font-medium">User</th>
                      <th className="py-3.5 px-4 font-medium">Transaction ID / UTR</th>
                      <th className="py-3.5 px-4 font-medium">Amount / Coins</th>
                      <th className="py-3.5 px-4 font-medium">Method</th>
                      <th className="py-3.5 px-4 font-medium">Status</th>
                      <th className="py-3.5 px-5 font-medium text-right">Date &amp; Time</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/[0.06]">
                    {filteredPayments.map((order) => {
                      const ts = order.paidAt || order.failedAt || order.createdAt;
                      const statusClass =
                        order.status === 'successful'
                          ? 'text-emerald-300 bg-emerald-500/10 border-emerald-400/30'
                          : order.status === 'failed'
                            ? 'text-rose-300 bg-rose-500/10 border-rose-400/30'
                            : 'text-amber-300 bg-amber-500/10 border-amber-400/30';
                      const statusLabel =
                        order.status === 'successful'
                          ? 'Successful'
                          : order.status === 'failed'
                            ? 'Failed'
                            : 'Pending';
                      const refValue = order.utr || order.gatewayPaymentId;
                      return (
                        <tr key={order.orderId} className="hover:bg-white/[0.02] align-top">
                          <td className="py-4 px-5 whitespace-nowrap">
                            <p className="font-mono text-[#F6F3FC] tabular-nums">{order.orderId}</p>
                            <p className="text-[11px] text-[#C8BCDF] mt-0.5">
                              {order.packageName || order.packageId}
                            </p>
                          </td>
                          <td className="py-4 px-4">
                            <p className="font-semibold text-[#F6F3FC]">
                              {order.userName || 'Reader'}
                            </p>
                            {order.userEmail && (
                              <p className="text-[11px] text-[#B6ABC9]">{order.userEmail}</p>
                            )}
                            <button
                              type="button"
                              onClick={() =>
                                void handleCopyValue(order.uid, `uid:${order.orderId}`, 'User ID')
                              }
                              title={`Copy user ID: ${order.uid}`}
                              className="mt-0.5 font-mono text-[10px] text-[#8C80A4] hover:text-[#D6CCE8] inline-flex items-center gap-1"
                            >
                              <span>
                                ID:{' '}
                                {order.uid.length > 14
                                  ? `${order.uid.slice(0, 14)}…`
                                  : order.uid}
                              </span>
                              {copiedKey === `uid:${order.orderId}` ? (
                                <Check className="w-3 h-3 text-[#C084FC]" />
                              ) : (
                                <Copy className="w-3 h-3" />
                              )}
                            </button>
                          </td>
                          <td className="py-4 px-4 whitespace-nowrap">
                            {refValue ? (
                              <button
                                type="button"
                                onClick={() =>
                                  void handleCopyValue(
                                    refValue,
                                    `pay:${order.orderId}`,
                                    order.utr ? 'UTR' : 'Payment ID',
                                  )
                                }
                                className="font-mono text-[#FEF9C3] tabular-nums inline-flex items-center gap-1.5 hover:text-white"
                                title={order.utr ? 'Copy UTR number' : 'Copy gateway payment ID'}
                              >
                                <span>{order.utr ? `UTR: ${order.utr}` : order.gatewayPaymentId}</span>
                                {copiedKey === `pay:${order.orderId}` ? (
                                  <Check className="w-3.5 h-3.5 text-[#C084FC]" />
                                ) : (
                                  <Copy className="w-3.5 h-3.5 text-[#9E92B6]" />
                                )}
                              </button>
                            ) : (
                              <span className="text-[#8C80A4]">—</span>
                            )}
                            {order.gatewayOrderId && (
                              <p className="text-[10px] font-mono text-[#8C80A4] mt-0.5">
                                {order.gatewayOrderId}
                              </p>
                            )}
                          </td>
                          <td className="py-4 px-4 tabular-nums whitespace-nowrap">
                            <p className="text-[#F6F3FC] font-semibold">₹{order.priceInr}</p>
                            <p className="text-[#C8BCDF] font-medium mt-0.5">
                              {order.coins}
                            </p>
                          </td>
                          <td className="py-4 px-4 text-[#D6CCE8] uppercase whitespace-nowrap">
                            {order.provider === 'upi_intent'
                              ? 'UPI INTENT'
                              : order.paymentMethod || order.provider || '—'}
                          </td>
                          <td className="py-4 px-4">
                            <span
                              className={`inline-flex items-center px-2 py-0.5 rounded-md border text-[11px] font-medium whitespace-nowrap ${statusClass}`}
                            >
                              {statusLabel}
                            </span>
                            {order.failureReason && (
                              <p className="text-[11px] text-[#B6ABC9] mt-1 max-w-[210px] leading-snug">
                                {order.failureReason}
                              </p>
                            )}
                          </td>
                          <td className="py-4 px-5 text-right text-[#9E92B6] tabular-nums whitespace-nowrap">
                            {ts
                              ? new Date(ts).toLocaleString([], {
                                  month: 'short',
                                  day: 'numeric',
                                  year: 'numeric',
                                  hour: '2-digit',
                                  minute: '2-digit',
                                })
                              : '—'}
                          </td>
                        </tr>
                      );
                    })}
                    {filteredPayments.length === 0 && (
                      <tr>
                        <td colSpan={7} className="py-10 text-center text-[#9E92B6]">
                          No payment transactions match this filter yet.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* ADVERTISING MANAGEMENT TAB (Monetag Rewarded Videos — Manual-only, Unlimited 5-ad cycles) */}
          {tab === 'ads' && adsOverview && adDraft && (
            <div className="space-y-6">
              {/* Ad Stats KPI Row */}
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-px rounded-2xl overflow-hidden border border-white/[0.08] bg-white/[0.08]">
                {[
                  {
                    label: 'Total Ads Completed',
                    value: adsOverview.stats.totalAdsCompleted,
                    sub: `${adsOverview.stats.totalCyclesCompleted} bonus cycles`,
                  },
                  {
                    label: 'Coins Distributed',
                    value: adsOverview.stats.totalCoinsDistributed,
                    sub: `${adsOverview.stats.totalBonusCoinsDistributed} bonus coins`,
                  },
                  {
                    label: 'Active Ad Users',
                    value: adsOverview.stats.uniqueAdUsers,
                    sub: 'Postback-verified accounts',
                  },
                  {
                    label: 'Coins / Cycle',
                    value: adDraft.rewardPerAd * adDraft.cycleLength + adDraft.fifthAdBonus,
                    sub: `${adDraft.cycleLength} ads (+${adDraft.fifthAdBonus} bonus) · Unlimited`,
                  },
                ].map((stat) => (
                  <div key={stat.label} className="bg-[#0F0B18] p-5 space-y-1">
                    <p className="text-xs text-[#9E92B6]">{stat.label}</p>
                    <p className="font-display text-3xl font-semibold text-[#F6F3FC] tabular-nums">
                      {stat.value}
                    </p>
                    <p className="text-[11px] text-[#8C80A4] tabular-nums">{stat.sub}</p>
                  </div>
                ))}
              </div>

              {/* Monetag SDK & S2S Postback Readiness Card */}
              <div className="rounded-2xl border border-white/[0.08] bg-[#0F0B18] p-6 space-y-4">
                <div className="space-y-1">
                  <h2 className="font-display text-2xl font-semibold text-[#F6F3FC] flex items-center gap-2">
                    <Film className="w-5 h-5 text-[#FDE047]" />
                    Monetag SDK &amp; Postback Readiness
                  </h2>
                  <p className="text-xs text-[#9E92B6] leading-relaxed max-w-2xl">
                    {adsOverview.monetag.platformNote}
                  </p>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                  <div className="rounded-xl border border-white/[0.08] bg-[#06050A] p-4 flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <p className="text-[#9E92B6]">Postback Secret (MONETAG_POSTBACK_SECRET)</p>
                      <p className="text-[11px] font-mono text-[#8C80A4] mt-0.5">
                        Minimum 16-character secret token
                      </p>
                    </div>
                    <span
                      className={
                        adsOverview.monetag.postbackSecretConfigured
                          ? 'text-emerald-300 font-semibold'
                          : 'text-amber-300 font-semibold'
                      }
                    >
                      {adsOverview.monetag.postbackSecretConfigured ? 'Configured' : 'Missing'}
                    </span>
                  </div>

                  <div className="rounded-xl border border-white/[0.08] bg-[#06050A] p-4 flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <p className="text-[#9E92B6]">Monetag Zone ID (MONETAG_ZONE_ID)</p>
                      <p className="text-[11px] font-mono text-[#E9D5FF] mt-0.5 truncate">
                        {adsOverview.monetag.zoneId || 'Not set'}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() =>
                        void handleCopyValue(
                          adsOverview.monetag.zoneId,
                          'zoneId',
                          'Monetag Zone ID',
                        )
                      }
                      className="glass-btn min-h-[34px] px-2.5 rounded-lg text-[11px] text-[#F6F3FC] shrink-0"
                    >
                      {copiedKey === 'zoneId' ? 'Copied' : 'Copy Zone'}
                    </button>
                  </div>
                </div>

                <div className="rounded-xl border border-white/[0.08] bg-[#06050A] p-4 flex flex-wrap items-center justify-between gap-3 text-xs">
                  <div className="min-w-0">
                    <p className="text-[#9E92B6]">S2S Postback URL (paste into Monetag SSP)</p>
                    <p className="font-mono text-[#E9D5FF] mt-0.5 break-all">
                      {`${adsOverview.monetag.postbackUrl}?secret=YOUR_SECRET&ymid={ymid}&zone_id={zone_id}&event_type={event_type}&reward_event_type={reward_event_type}&estimated_price={estimated_price}`}
                    </p>
                    <p className="text-[11px] text-[#8C80A4] mt-1">
                      SDK URL: <span className="font-mono">{adsOverview.monetag.sdkUrl}</span>
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      void handleCopyValue(
                        `${adsOverview.monetag.postbackUrl}?secret=YOUR_SECRET&ymid={ymid}&zone_id={zone_id}&event_type={event_type}&reward_event_type={reward_event_type}&estimated_price={estimated_price}`,
                        'postbackUrl',
                        'Monetag Postback URL',
                      )
                    }
                    className="glass-btn min-h-[38px] px-3.5 rounded-lg text-xs text-[#F6F3FC] inline-flex items-center gap-1.5 shrink-0"
                  >
                    {copiedKey === 'postbackUrl' ? (
                      <>
                        <Check className="w-3.5 h-3.5 text-[#C084FC]" />
                        Copied
                      </>
                    ) : (
                      <>
                        <Copy className="w-3.5 h-3.5" />
                        Copy URL
                      </>
                    )}
                  </button>
                </div>
              </div>

              {/* Editable Reward Rules */}
              <form
                onSubmit={(e) => void handleSaveAdSettings(e)}
                className="rounded-2xl border border-white/[0.08] bg-[#0F0B18] p-6 space-y-5 text-xs"
              >
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <h2 className="font-display text-2xl font-semibold text-[#F6F3FC]">
                    Reward Rules
                  </h2>
                  <label className="inline-flex items-center gap-2 text-[#E2D9F3] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={adDraft.enabled}
                      onChange={(e) => setAdDraft({ ...adDraft, enabled: e.target.checked })}
                      className="accent-[#9333EA] w-4 h-4"
                    />
                    Rewarded Ads Enabled
                  </label>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <label className="space-y-1">
                    <span className="text-[#9E92B6]">Coins per Ad</span>
                    <input
                      type="number"
                      min={1}
                      max={100}
                      value={adDraft.rewardPerAd}
                      onChange={(e) =>
                        setAdDraft({ ...adDraft, rewardPerAd: Number(e.target.value) })
                      }
                      className="w-full min-h-[40px] rounded-xl bg-[#06050A] border border-white/10 px-3 text-[#F6F3FC] tabular-nums"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="text-[#9E92B6]">Ads per Bonus Cycle</span>
                    <input
                      type="number"
                      min={2}
                      max={20}
                      value={adDraft.cycleLength}
                      onChange={(e) =>
                        setAdDraft({ ...adDraft, cycleLength: Number(e.target.value) })
                      }
                      className="w-full min-h-[40px] rounded-xl bg-[#06050A] border border-white/10 px-3 text-[#F6F3FC] tabular-nums"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="text-[#9E92B6]">Cycle Bonus Coins</span>
                    <input
                      type="number"
                      min={0}
                      max={100}
                      value={adDraft.fifthAdBonus}
                      onChange={(e) =>
                        setAdDraft({ ...adDraft, fifthAdBonus: Number(e.target.value) })
                      }
                      className="w-full min-h-[40px] rounded-xl bg-[#06050A] border border-white/10 px-3 text-[#F6F3FC] tabular-nums"
                    />
                  </label>
                </div>

                <p className="text-[11px] text-[#B6ABC9]">
                  Every {adDraft.cycleLength} verified ads award{' '}
                  <strong className="text-[#FEF9C3]">
                    {adDraft.rewardPerAd * adDraft.cycleLength + adDraft.fifthAdBonus} coins total
                  </strong>{' '}
                  (including +{adDraft.fifthAdBonus} bonus coin on every {adDraft.cycleLength}th
                  ad). Unlimited continuous cycles — no daily cap or midnight reset.
                </p>

                <button
                  type="submit"
                  disabled={savingAds}
                  className="glass-btn-primary min-h-[42px] px-5 rounded-xl text-white font-semibold disabled:opacity-50"
                >
                  {savingAds ? 'Saving...' : 'Save Ad Settings'}
                </button>
              </form>

              {/* Per-User Completed Ads */}
              <div className="rounded-2xl border border-white/[0.08] bg-[#0F0B18] overflow-x-auto">
                <div className="px-5 py-4 border-b border-white/[0.08]">
                  <h3 className="text-sm font-semibold text-[#F6F3FC]">Per-User Ad Progress</h3>
                </div>
                <table className="w-full text-left text-xs min-w-[640px]">
                  <thead className="border-b border-white/[0.08] text-[#9E92B6]">
                    <tr>
                      <th className="py-3 px-5 font-medium">User</th>
                      <th className="py-3 px-4 font-medium">Cycle Progress</th>
                      <th className="py-3 px-4 font-medium">Cycles Completed</th>
                      <th className="py-3 px-4 font-medium">Total Ads</th>
                      <th className="py-3 px-5 font-medium text-right">Coins Earned</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/[0.06]">
                    {adsOverview.users.map((u) => (
                      <tr key={u.uid}>
                        <td className="py-3.5 px-5">
                          <p className="font-semibold text-[#F6F3FC]">{u.displayName}</p>
                          <p className="text-[11px] text-[#9E92B6]">{u.email}</p>
                        </td>
                        <td className="py-3.5 px-4 tabular-nums text-[#E2D9F3]">
                          {u.cycleProgress}/{adsOverview.settings.cycleLength}
                        </td>
                        <td className="py-3.5 px-4 tabular-nums text-emerald-300 font-medium">
                          {u.totalCyclesCompleted}
                        </td>
                        <td className="py-3.5 px-4 tabular-nums text-[#D6CCE8]">
                          {u.totalAdsWatched}
                        </td>
                        <td className="py-3.5 px-5 text-right font-semibold tabular-nums text-[#FEF08A]">
                          +{u.totalCoinsEarnedFromAds}
                        </td>
                      </tr>
                    ))}
                    {adsOverview.users.length === 0 && (
                      <tr>
                        <td colSpan={5} className="py-10 text-center text-[#9E92B6]">
                          No verified Monetag rewarded video completions yet.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>

              {/* Ad Reward History */}
              <div className="rounded-2xl border border-white/[0.08] bg-[#0F0B18] overflow-x-auto">
                <div className="px-5 py-4 border-b border-white/[0.08]">
                  <h3 className="text-sm font-semibold text-[#F6F3FC]">
                    Reward Transaction History
                  </h3>
                </div>
                <table className="w-full text-left text-xs min-w-[700px]">
                  <thead className="border-b border-white/[0.08] text-[#9E92B6]">
                    <tr>
                      <th className="py-3 px-5 font-medium">Time</th>
                      <th className="py-3 px-4 font-medium">User</th>
                      <th className="py-3 px-4 font-medium">Transaction ID</th>
                      <th className="py-3 px-4 font-medium">Cycle Step</th>
                      <th className="py-3 px-5 font-medium text-right">Coins</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/[0.06]">
                    {adsOverview.rewards.map((r) => (
                      <tr key={r.id}>
                        <td className="py-3 px-5 text-[#9E92B6] tabular-nums whitespace-nowrap">
                          {new Date(r.createdAt).toLocaleString([], {
                            month: 'short',
                            day: 'numeric',
                            hour: '2-digit',
                            minute: '2-digit',
                          })}
                        </td>
                        <td className="py-3 px-4 text-[#D6CCE8]">{r.userEmail || r.uid}</td>
                        <td className="py-3 px-4 font-mono text-[#C8BCDF]">{r.transactionId}</td>
                        <td className="py-3 px-4 tabular-nums text-[#9E92B6]">
                          {r.sequenceInCycle}/{adsOverview.settings.cycleLength}
                        </td>
                        <td className="py-3 px-5 text-right font-semibold tabular-nums text-[#FEF08A]">
                          +{r.totalCoins}
                          {r.bonusCoins > 0 ? ` (+${r.bonusCoins} bonus)` : ''}
                        </td>
                      </tr>
                    ))}
                    {adsOverview.rewards.length === 0 && (
                      <tr>
                        <td colSpan={5} className="py-10 text-center text-[#9E92B6]">
                          No ad reward transactions recorded yet.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* STORIES TAB */}
          {tab === 'stories' && (
            <div className="space-y-4">
              {data.stories.map((story) => (
                <div
                  key={story.id}
                  className="rounded-2xl border border-white/[0.08] bg-[#0F0B18] p-5 sm:p-6 space-y-4"
                >
                  <div className="flex flex-wrap items-start justify-between gap-4">
                    <div className="space-y-1">
                      <h2 className="font-display text-2xl font-semibold text-[#F6F3FC]">
                        {story.title}
                      </h2>
                      <p className="text-xs text-[#9E92B6]">
                        {story.id} <span aria-hidden="true">·</span> {story.genre}{' '}
                        <span aria-hidden="true">·</span> {story.setting}{' '}
                        <span aria-hidden="true">·</span> Isolated AI engine
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() =>
                          void handleSaveStory(story, { isFeatured: !story.isFeatured })
                        }
                        className={`min-h-[38px] px-3.5 rounded-lg border text-xs font-semibold transition-colors ${
                          story.isFeatured
                            ? 'border-[#F472B6]/50 bg-[#2A1322] text-[#FCE7F3]'
                            : 'border-white/15 text-[#B6ABC9] hover:text-white'
                        }`}
                      >
                        {story.isFeatured ? 'Featured' : 'Set Featured'}
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleSaveStory(story, { isActive: !story.isActive })}
                        className={`min-h-[38px] px-3.5 rounded-lg border text-xs font-semibold transition-colors ${
                          story.isActive
                            ? 'border-[#A855F7]/50 bg-[#1B1230] text-[#E9D5FF]'
                            : 'border-white/15 text-[#8C80A4] hover:text-white'
                        }`}
                      >
                        {story.isActive ? 'Active' : 'Hidden'}
                      </button>
                    </div>
                  </div>
                  <p className="text-xs text-[#B6ABC9] leading-relaxed">{story.subtitle}</p>
                  <div className="flex items-center gap-3 text-xs text-[#9E92B6] pt-2 border-t border-white/[0.06]">
                    <label htmlFor={`fl-${story.id}`}>Max friend dialogue lines:</label>
                    <input
                      id={`fl-${story.id}`}
                      type="number"
                      min={0}
                      max={30}
                      defaultValue={story.friendMaxLines}
                      onBlur={(e) => {
                        const next = Number.parseInt(e.target.value, 10);
                        if (Number.isFinite(next) && next !== story.friendMaxLines) {
                          void handleSaveStory(story, { friendMaxLines: Math.max(0, Math.min(30, next)) });
                        }
                      }}
                      className="w-20 min-h-[36px] rounded-lg bg-[#06050A] border border-white/10 px-2.5 text-[#F6F3FC] tabular-nums"
                    />
                  </div>
                </div>
              ))}
            </div>
          )}

          {/* PACKAGES & UPI SETTINGS TAB */}
          {tab === 'packages' && (
            <div className="space-y-6">
              {/* Read-Only Fixed & Locked Recharge Packages */}
              <div className="rounded-2xl border border-white/[0.08] bg-[#0F0B18] p-6 space-y-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="space-y-1">
                    <h2 className="font-display text-2xl font-semibold text-[#F6F3FC] flex items-center gap-2">
                      <Lock className="w-5 h-5 text-[#FDE047]" />
                      Fixed Recharge Packages (Locked)
                    </h2>
                    <p className="text-xs text-[#9E92B6] leading-relaxed">
                      Package prices and coin quantities are locked in backend configuration and
                      cannot be edited, added, or deleted from the Admin Panel.
                    </p>
                  </div>
                  <span className="inline-flex items-center gap-1.5 rounded-lg border border-amber-400/35 bg-amber-500/10 px-3 py-1 text-[11px] font-semibold text-amber-200">
                    <Lock className="w-3 h-3" />
                    Read-Only
                  </span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                  {data.packages.map((pkg) => (
                    <div
                      key={pkg.id}
                      className="rounded-xl border border-white/[0.08] bg-[#06050A] p-4 space-y-1.5"
                    >
                      <p className="text-sm font-semibold text-[#F6F3FC]">{pkg.name}</p>
                      <p className="font-display text-2xl font-semibold text-[#F6F3FC] tabular-nums">
                        ₹{pkg.priceInr}
                      </p>
                      <p className="text-xs text-[#C8BCDF] tabular-nums">
                        {pkg.coins.toLocaleString('en-IN')} legacy
                      </p>
                      <p className="text-[11px] font-mono text-[#8C80A4]">{pkg.id}</p>
                    </div>
                  ))}
                </div>

                <div className="rounded-xl border border-white/[0.08] bg-[#06050A] p-4 flex flex-wrap items-center justify-between gap-3 text-xs">
                  <div>
                    <p className="text-[#9E92B6]">Direct UPI Intent Payee ID (Server-Locked)</p>
                    <p className="font-mono text-[#E9D5FF] text-sm mt-0.5">
                      {data.directUpi.payeeVpa}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      void handleCopyValue(data.directUpi.payeeVpa, 'directUpiVpa', 'UPI ID')
                    }
                    className="glass-btn min-h-[36px] px-3 rounded-lg text-xs text-[#F6F3FC] inline-flex items-center gap-1.5"
                  >
                    {copiedKey === 'directUpiVpa' ? (
                      <>
                        <Check className="w-3.5 h-3.5 text-[#C084FC]" />
                        Copied
                      </>
                    ) : (
                      <>
                        <Copy className="w-3.5 h-3.5" />
                        Copy UPI ID
                      </>
                    )}
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* AI SETTINGS TAB */}
          {tab === 'ai' && aiDraft && (
            <form
              onSubmit={(e) => void handleSaveAiSettings(e)}
              className="max-w-2xl rounded-2xl border border-white/[0.08] bg-[#0F0B18] p-6 space-y-5 text-xs"
            >
              <h2 className="font-display text-2xl font-semibold text-[#F6F3FC]">
                AI & Coin Economy Settings
              </h2>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <label className="space-y-1.5">
                  <span className="text-[#9E92B6]">Gemini Model</span>
                  <select
                    value={aiDraft.model}
                    onChange={(e) => {
                      const nextModel = e.target.value as AiSettings['model'];
                      setAiDraft({
                        ...aiDraft,
                        model: nextModel,
                        thinkingLevel:
                          nextModel === 'gemini-3.5-flash-lite'
                            ? 'minimal'
                            : aiDraft.thinkingLevel === 'minimal'
                              ? 'low'
                              : aiDraft.thinkingLevel,
                      });
                    }}
                    className="w-full min-h-[42px] rounded-xl bg-[#06050A] border border-white/10 px-3 text-[#F6F3FC]"
                  >
                    <option value="gemini-3.5-flash-lite">
                      gemini-3.5-flash-lite (Recommended · Fast Flash)
                    </option>
                    <option value="gemini-4-hydrogen">
                      gemini-4-hydrogen (Slower · Deep reasoning)
                    </option>
                  </select>
                </label>

                <label className="space-y-1.5">
                  <span className="text-[#9E92B6]">Reasoning Depth</span>
                  <select
                    value={aiDraft.thinkingLevel}
                    onChange={(e) =>
                      setAiDraft({
                        ...aiDraft,
                        thinkingLevel: e.target.value as AiSettings['thinkingLevel'],
                      })
                    }
                    className="w-full min-h-[42px] rounded-xl bg-[#06050A] border border-white/10 px-3 text-[#F6F3FC]"
                  >
                    {aiDraft.model === 'gemini-3.5-flash-lite' && (
                      <option value="minimal">Minimal (Fastest · No thinking)</option>
                    )}
                    <option value="low">Low (Fast)</option>
                    <option value="medium">Medium (Balanced)</option>
                    <option value="high">High (Deepest context)</option>
                  </select>
                </label>

                <label className="space-y-1.5">
                  <span className="text-[#9E92B6]">Coins per AI reply</span>
                  <input
                    type="number"
                    min={0}
                    max={500}
                    value={aiDraft.costPerMessage}
                    onChange={(e) =>
                      setAiDraft({ ...aiDraft, costPerMessage: Number(e.target.value) })
                    }
                    className="w-full min-h-[42px] rounded-xl bg-[#06050A] border border-white/10 px-3 text-[#F6F3FC] tabular-nums"
                  />
                </label>

                <label className="space-y-1.5">
                  <span className="text-[#9E92B6]">Welcome bonus coins (new users)</span>
                  <input
                    type="number"
                    min={0}
                    max={10000}
                    value={aiDraft.welcomeBonusCoins}
                    onChange={(e) =>
                      setAiDraft({ ...aiDraft, welcomeBonusCoins: Number(e.target.value) })
                    }
                    className="w-full min-h-[42px] rounded-xl bg-[#06050A] border border-white/10 px-3 text-[#F6F3FC] tabular-nums"
                  />
                </label>

                <label className="space-y-1.5">
                  <span className="text-[#9E92B6]">Free chat quota (before recharge)</span>
                  <input
                    type="number"
                    min={1}
                    max={500}
                    value={aiDraft.freeChatQuota ?? 20}
                    onChange={(e) =>
                      setAiDraft({ ...aiDraft, freeChatQuota: Number(e.target.value) })
                    }
                    className="w-full min-h-[42px] rounded-xl bg-[#06050A] border border-white/10 px-3 text-[#F6F3FC] tabular-nums"
                  />
                </label>

                <label className="space-y-1.5">
                  <span className="text-[#9E92B6]">Global friend dialogue cap (lines)</span>
                  <input
                    type="number"
                    min={0}
                    max={30}
                    value={aiDraft.friendMaxLines}
                    onChange={(e) =>
                      setAiDraft({ ...aiDraft, friendMaxLines: Number(e.target.value) })
                    }
                    className="w-full min-h-[42px] rounded-xl bg-[#06050A] border border-white/10 px-3 text-[#F6F3FC] tabular-nums"
                  />
                </label>
              </div>

              <label className="block space-y-1.5">
                <span className="text-[#9E92B6]">Additional tone direction (optional, max 600 chars)</span>
                <textarea
                  rows={3}
                  maxLength={600}
                  value={aiDraft.customSystemNote}
                  onChange={(e) => setAiDraft({ ...aiDraft, customSystemNote: e.target.value })}
                  placeholder="Optional global pacing or character direction note..."
                  className="w-full rounded-xl bg-[#06050A] border border-white/10 p-3 text-[#F6F3FC] leading-relaxed"
                />
              </label>

              <button
                type="submit"
                className="glass-btn-primary min-h-[44px] px-6 rounded-xl text-white text-xs font-semibold"
              >
                Save AI Settings
              </button>
            </form>
          )}

          {/* TRANSACTIONS TAB */}
          {tab === 'transactions' && (
            <div className="space-y-4">
              <div className="inline-flex items-center gap-1 p-1 rounded-xl bg-[#0F0B18] border border-white/[0.08] overflow-x-auto no-scrollbar max-w-full">
                {[
                  { key: 'all', label: 'All' },
                  { key: 'credit_upi', label: 'UPI Orders' },
                  { key: 'ads', label: 'Ad Rewards' },
                  { key: 'payment_failed', label: 'Failed' },
                  { key: 'chat_debit', label: 'Chat Debits' },
                  { key: 'admin_adjustment', label: 'Admin' },
                ].map((f) => (
                  <button
                    key={f.key}
                    type="button"
                    onClick={() => setTxFilter(f.key)}
                    className={`min-h-[36px] px-3 rounded-lg text-xs font-medium whitespace-nowrap ${
                      txFilter === f.key ? 'bg-white/12 text-white' : 'text-[#9E92B6] hover:text-white'
                    }`}
                  >
                    {f.label}
                  </button>
                ))}
              </div>

              <div className="rounded-2xl border border-white/[0.08] bg-[#0F0B18] overflow-x-auto">
                <table className="w-full text-left text-xs min-w-[720px]">
                  <thead className="border-b border-white/[0.08] text-[#9E92B6]">
                    <tr>
                      <th className="py-3 px-5 font-medium">Time</th>
                      <th className="py-3 px-4 font-medium">User</th>
                      <th className="py-3 px-4 font-medium">Description</th>
                      <th className="py-3 px-4 font-medium">Status</th>
                      <th className="py-3 px-5 font-medium text-right">Amount</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/[0.06]">
                    {filteredTransactions.map((tx) => (
                      <tr key={tx.id}>
                        <td className="py-3.5 px-5 text-[#9E92B6] tabular-nums whitespace-nowrap">
                          {new Date(tx.createdAt).toLocaleString([], {
                            month: 'short',
                            day: 'numeric',
                            hour: '2-digit',
                            minute: '2-digit',
                          })}
                        </td>
                        <td className="py-3.5 px-4 text-[#D6CCE8]">{tx.userEmail || tx.uid}</td>
                        <td className="py-3.5 px-4 text-[#F6F3FC]">
                          <p>{tx.description}</p>
                          {tx.gatewayPaymentId && (
                            <p className="text-[11px] font-mono text-[#9E92B6] tabular-nums">
                              {tx.gatewayPaymentId}
                            </p>
                          )}
                          {tx.failureReason && (
                            <p className="text-[11px] text-rose-300/90 mt-0.5">{tx.failureReason}</p>
                          )}
                        </td>
                        <td className="py-3.5 px-4">
                          <span
                            className={
                              tx.status === 'pending'
                                ? 'text-amber-300 font-medium'
                                : tx.status === 'failed'
                                  ? 'text-rose-300 font-medium'
                                  : tx.status === 'completed'
                                    ? 'text-emerald-300'
                                    : 'text-[#B6ABC9]'
                            }
                          >
                            {tx.status === 'failed'
                              ? 'failed'
                              : tx.status === 'pending'
                                ? 'pending'
                                : 'completed'}
                          </span>
                        </td>
                        <td className="py-3.5 px-5 text-right font-semibold tabular-nums text-[#FEF08A]">
                          <span className="inline-flex items-center justify-end gap-1">
                            {tx.amount > 0 ? `+${tx.amount}` : tx.amount}
                          </span>
                        </td>
                      </tr>
                    ))}
                    {filteredTransactions.length === 0 && (
                      <tr>
                        <td colSpan={5} className="py-10 text-center text-[#9E92B6]">
                          No transactions match this filter.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </>
      )}

      {/* Adjust Coins Modal */}
      {adjustTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-4"
          role="dialog"
          aria-modal="true"
        >
          <form
            onSubmit={(e) => void handleAdjustCoins(e)}
            className="glass-panel w-full max-w-sm rounded-3xl p-6 space-y-4 text-xs animate-fade-up"
          >
            <div className="flex items-start justify-between gap-4">
              <div>
                <h2 className="font-display text-2xl font-semibold text-[#F6F3FC]">Adjust Coins</h2>
                <p className="text-[#9E92B6] mt-0.5">{adjustTarget.email}</p>
              </div>
              <button
                type="button"
                onClick={() => setAdjustTarget(null)}
                aria-label="Close adjust dialog"
                className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-full hover:bg-white/10 text-[#B6ABC9]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <label className="block space-y-1">
              <span className="text-[#9E92B6]">Delta (use negative to subtract)</span>
              <input
                type="number"
                required
                value={adjustDelta}
                onChange={(e) => setAdjustDelta(e.target.value)}
                className="w-full min-h-[42px] rounded-xl bg-[#06050A] border border-white/10 px-3 text-[#F6F3FC] tabular-nums"
              />
            </label>
            <label className="block space-y-1">
              <span className="text-[#9E92B6]">Audit reason</span>
              <input
                type="text"
                required
                minLength={3}
                maxLength={140}
                value={adjustReason}
                onChange={(e) => setAdjustReason(e.target.value)}
                placeholder="e.g. Support refund or bonus"
                className="w-full min-h-[42px] rounded-xl bg-[#06050A] border border-white/10 px-3 text-[#F6F3FC]"
              />
            </label>
            <button
              type="submit"
              disabled={submitting}
              className="glass-btn-primary w-full min-h-[44px] rounded-xl disabled:opacity-50 text-white font-semibold"
            >
              {submitting ? 'Updating...' : 'Apply Adjustment'}
            </button>
          </form>
        </div>
      )}
    </div>
  );
};
