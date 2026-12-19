import { DIRECT_UPI_CONFIG, MONETAG_CONFIG_DEFAULTS, isSafeUpiIntentUri } from '../shared/catalog';

export const AD_FREE_PASS_KEY = 'charu_adfree_pass';
export const PAYMENT_HISTORY_KEY = 'charu_payment_history';
export const TURN_COUNT_KEY = 'charu_turn_count';

/** Strictly allowlisted Monetag Rewarded Interstitial SDK URL (never Multitag/quge5). */
export const MONETAG_SDK_URL = 'https://libtl.com/sdk.js';
export const AD_DURATION_CAP_SECONDS = 12;

export type AdFreePlanId = '1day' | '7day' | '1month';
export type AdFreePlanName = '1-Day Pass' | '7-Day Pass' | '1-Month Pass';
export type AdFreePlanAmountInr = 29 | 100 | 200;

export interface AdFreePassPlan {
  id: AdFreePlanId;
  name: AdFreePlanName;
  amountInr: AdFreePlanAmountInr;
  durationMs: number;
  durationLabel: string;
  tagline: string;
  buttonLabel: 'Pay ₹29' | 'Pay ₹100' | 'Pay ₹200';
  popular?: boolean;
}

export const AD_FREE_PASS_PLANS: readonly AdFreePassPlan[] = [
  {
    id: '1day',
    name: '1-Day Pass',
    amountInr: 29,
    durationMs: 86_400_000,
    durationLabel: '24 Hours',
    tagline: 'Zero ads for a full day of uninterrupted stories.',
    buttonLabel: 'Pay ₹29',
  },
  {
    id: '7day',
    name: '7-Day Pass',
    amountInr: 100,
    durationMs: 604_800_000,
    durationLabel: '7 Days',
    tagline: 'A whole week of ad-free scenes and instant replies.',
    buttonLabel: 'Pay ₹100',
    popular: true,
  },
  {
    id: '1month',
    name: '1-Month Pass',
    amountInr: 200,
    durationMs: 2_592_000_000,
    durationLabel: '30 Days',
    tagline: 'Best value for daily readers — 30 full days ad-free.',
    buttonLabel: 'Pay ₹200',
  },
] as const;

export interface AdFreePassRecord {
  active: boolean;
  planId: AdFreePlanId;
  planName: AdFreePlanName;
  amountInr: AdFreePlanAmountInr;
  activatedAt: number;
  expiresAt: number;
  upiIdMasked: string;
  transactionRef: string;
}

export interface PaymentHistoryRecord extends AdFreePassRecord {
  id: string;
}

export interface AdFreePassVerification {
  active: boolean;
  pass: AdFreePassRecord | null;
  expired: boolean;
}

const VALID_PLAN_IDS = new Set<AdFreePlanId>(['1day', '7day', '1month']);
const VALID_PLAN_NAMES = new Set<AdFreePlanName>(['1-Day Pass', '7-Day Pass', '1-Month Pass']);
const VALID_AMOUNTS = new Set<AdFreePlanAmountInr>([29, 100, 200]);

function getBrowserStorage(): Storage | null {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      return window.localStorage;
    }
  } catch {
    // Ignore storage access errors in restricted contexts
  }
  return null;
}

export function getAdFreePassPlan(planId: AdFreePlanId): AdFreePassPlan {
  return AD_FREE_PASS_PLANS.find((p) => p.id === planId) ?? AD_FREE_PASS_PLANS[0];
}

export function maskUpiId(upiId?: string): string {
  const cleaned = (upiId ?? '').trim();
  if (!cleaned) return '••••';
  const last4 = cleaned.slice(-4);
  return `••••${last4}`;
}

export function formatIstDateTime(epochMs: number): string {
  if (!Number.isFinite(epochMs)) return '—';
  try {
    return `${new Intl.DateTimeFormat('en-IN', {
      timeZone: 'Asia/Kolkata',
      day: 'numeric',
      month: 'short',
      year: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
      hour12: true,
    }).format(new Date(epochMs))} IST`;
  } catch {
    return new Date(epochMs).toLocaleString();
  }
}

export function formatRemainingTime(expiresAt: number, nowMs: number = Date.now()): string {
  const diff = Math.max(0, expiresAt - nowMs);
  if (diff === 0) return 'Expired';
  const totalSeconds = Math.floor(diff / 1000);
  const days = Math.floor(totalSeconds / 86_400);
  const hours = Math.floor((totalSeconds % 86_400) / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;

  if (days > 0) {
    return `${days}d ${hours}h ${minutes}m`;
  }
  if (hours > 0) {
    return `${hours}h ${minutes}m ${seconds}s`;
  }
  if (minutes > 0) {
    return `${minutes}m ${seconds}s`;
  }
  return `${seconds}s`;
}

function isValidPassShape(value: unknown): value is AdFreePassRecord {
  if (!value || typeof value !== 'object') return false;
  const v = value as Record<string, unknown>;
  return (
    typeof v.active === 'boolean' &&
    typeof v.planId === 'string' &&
    VALID_PLAN_IDS.has(v.planId as AdFreePlanId) &&
    typeof v.planName === 'string' &&
    VALID_PLAN_NAMES.has(v.planName as AdFreePlanName) &&
    typeof v.amountInr === 'number' &&
    VALID_AMOUNTS.has(v.amountInr as AdFreePlanAmountInr) &&
    typeof v.activatedAt === 'number' &&
    Number.isFinite(v.activatedAt) &&
    typeof v.expiresAt === 'number' &&
    Number.isFinite(v.expiresAt) &&
    typeof v.upiIdMasked === 'string' &&
    typeof v.transactionRef === 'string'
  );
}

/**
 * Verifies 'charu_adfree_pass' before every ad check and UI render.
 * Automatically flips active=false if Date.now() >= expiresAt.
 */
export function readAndVerifyAdFreePass(
  nowMs: number = Date.now(),
  storage: Storage | null = getBrowserStorage(),
): AdFreePassVerification {
  if (!storage) {
    return { active: false, pass: null, expired: false };
  }
  let raw: string | null = null;
  try {
    raw = storage.getItem(AD_FREE_PASS_KEY);
  } catch {
    return { active: false, pass: null, expired: false };
  }
  if (!raw) {
    return { active: false, pass: null, expired: false };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { active: false, pass: null, expired: false };
  }

  if (!isValidPassShape(parsed)) {
    return { active: false, pass: null, expired: false };
  }

  if (parsed.active === true && nowMs < parsed.expiresAt) {
    return { active: true, pass: parsed, expired: false };
  }

  if (parsed.active === true && nowMs >= parsed.expiresAt) {
    const expiredPass: AdFreePassRecord = { ...parsed, active: false };
    try {
      storage.setItem(AD_FREE_PASS_KEY, JSON.stringify(expiredPass));
    } catch {
      // Ignore write failures
    }
    return { active: false, pass: expiredPass, expired: true };
  }

  return {
    active: false,
    pass: parsed,
    expired: nowMs >= parsed.expiresAt,
  };
}

export function readPaymentHistory(
  storage: Storage | null = getBrowserStorage(),
): PaymentHistoryRecord[] {
  if (!storage) return [];
  try {
    const raw = storage.getItem(PAYMENT_HISTORY_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (entry): entry is PaymentHistoryRecord =>
        isValidPassShape(entry) && typeof (entry as { id?: unknown }).id === 'string',
    );
  } catch {
    return [];
  }
}

export function activateAdFreePass(
  planId: AdFreePlanId,
  transactionRef: string,
  rawUpiId?: string,
  nowMs: number = Date.now(),
  storage: Storage | null = getBrowserStorage(),
): AdFreePassRecord {
  const plan = getAdFreePassPlan(planId);
  const cleanedRef = transactionRef.trim().slice(0, 80);
  const record: AdFreePassRecord = {
    active: true,
    planId: plan.id,
    planName: plan.name,
    amountInr: plan.amountInr,
    activatedAt: nowMs,
    expiresAt: nowMs + plan.durationMs,
    upiIdMasked: maskUpiId(rawUpiId),
    transactionRef: cleanedRef,
  };

  const historyEntry: PaymentHistoryRecord = {
    id: `pass_${nowMs}_${Math.random().toString(36).slice(2, 8)}`,
    ...record,
  };

  if (storage) {
    try {
      storage.setItem(AD_FREE_PASS_KEY, JSON.stringify(record));
    } catch {
      // Ignore storage write error
    }
    try {
      const existing = readPaymentHistory(storage);
      storage.setItem(PAYMENT_HISTORY_KEY, JSON.stringify([historyEntry, ...existing].slice(0, 50)));
    } catch {
      // Ignore storage write error
    }
  }

  return record;
}

export function getTurnCount(storage: Storage | null = getBrowserStorage()): number {
  if (!storage) return 0;
  try {
    const raw = storage.getItem(TURN_COUNT_KEY);
    const num = Number(raw);
    return Number.isInteger(num) && num >= 0 ? num : 0;
  } catch {
    return 0;
  }
}

export function incrementTurnCount(storage: Storage | null = getBrowserStorage()): number {
  const next = getTurnCount(storage) + 1;
  if (storage) {
    try {
      storage.setItem(TURN_COUNT_KEY, String(next));
    } catch {
      // Ignore storage write error
    }
  }
  return next;
}

export function shouldTriggerAdAfterTurn(
  turnCount: number,
  nowMs: number = Date.now(),
  storage: Storage | null = getBrowserStorage(),
): boolean {
  const status = readAndVerifyAdFreePass(nowMs, storage);
  if (status.active) return false;
  return turnCount > 0 && turnCount % 2 === 0;
}

export function buildPassUpiUri(plan: AdFreePassPlan): string {
  const query = new URLSearchParams({
    pa: DIRECT_UPI_CONFIG.payeeVpa,
    pn: DIRECT_UPI_CONFIG.payeeName,
    am: String(plan.amountInr),
    cu: DIRECT_UPI_CONFIG.currency,
    tn: plan.name,
  });
  const uri = `upi://pay?${query.toString()}`;
  if (!isSafeUpiIntentUri(uri, plan.amountInr)) {
    throw new Error('Unsafe UPI intent URL blocked.');
  }
  return uri;
}

export function sanitizeMonetagSdkUrl(candidate?: string): string {
  const raw = (candidate ?? '').trim();
  if (!raw || raw.toLowerCase().includes('quge5.com')) {
    return MONETAG_SDK_URL;
  }
  try {
    const parsed = new URL(raw);
    if (
      parsed.protocol === 'https:' &&
      parsed.hostname.toLowerCase() === 'libtl.com' &&
      parsed.pathname === '/sdk.js'
    ) {
      return MONETAG_SDK_URL;
    }
  } catch {
    // Fall back to canonical SDK URL
  }
  return MONETAG_SDK_URL;
}

export type MonetagShowFn = () => Promise<unknown>;

declare global {
  interface Window {
    [key: string]: unknown;
  }
}

let sdkLoadPromise: Promise<void> | null = null;

/**
 * Loads ONLY https://libtl.com/sdk.js strictly on demand for Rewarded Interstitial ads.
 * Rejects on network error, ad blocker, or timeout so callers fail gracefully.
 */
export function loadMonetagRewardedSdk(
  zoneId: string,
  timeoutMs: number = 6000,
): Promise<MonetagShowFn | null> {
  const safeZone = (zoneId || MONETAG_CONFIG_DEFAULTS.defaultZoneId).replace(/[^0-9]/g, '');
  if (!safeZone || typeof window === 'undefined' || typeof document === 'undefined') {
    return Promise.resolve(null);
  }
  const fnName = `show_${safeZone}`;
  const existingFn = window[fnName];
  if (typeof existingFn === 'function') {
    return Promise.resolve(existingFn as MonetagShowFn);
  }

  if (!sdkLoadPromise) {
    sdkLoadPromise = new Promise<void>((resolve, reject) => {
      const existingScript = document.querySelector<HTMLScriptElement>(
        `script[src="${MONETAG_SDK_URL}"][data-zone="${safeZone}"]`,
      );
      if (existingScript) {
        if (typeof window[fnName] === 'function') {
          resolve();
          return;
        }
        existingScript.addEventListener('load', () => resolve(), { once: true });
        existingScript.addEventListener('error', () => reject(new Error('SDK failed to load')), {
          once: true,
        });
        return;
      }

      const script = document.createElement('script');
      script.src = MONETAG_SDK_URL;
      script.async = true;
      script.setAttribute('data-zone', safeZone);
      script.setAttribute('data-sdk', fnName);
      script.setAttribute('data-cfasync', 'false');
      script.onload = () => resolve();
      script.onerror = () => reject(new Error('SDK failed to load'));
      document.head.appendChild(script);
    }).catch((err) => {
      sdkLoadPromise = null;
      throw err;
    });
  }

  return new Promise<MonetagShowFn | null>((resolve) => {
    let settled = false;
    const finish = (fn: MonetagShowFn | null) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      resolve(fn);
    };

    const timer = window.setTimeout(() => finish(null), timeoutMs);

    sdkLoadPromise!
      .then(() => {
        const fn = window[fnName];
        if (typeof fn === 'function') {
          finish(fn as MonetagShowFn);
        } else {
          // Wait briefly for SDK global registration
          window.setTimeout(() => {
            const retryFn = window[fnName];
            finish(typeof retryFn === 'function' ? (retryFn as MonetagShowFn) : null);
          }, 250);
        }
      })
      .catch(() => finish(null));
  });
}
