import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  MONETAG_CONFIG_DEFAULTS,
  ADMIN_EMAIL,
  CHARACTERS,
  DEFAULT_AI_SETTINGS,
  DEFAULT_COIN_PACKAGES,
  DIRECT_UPI_CONFIG,
  INITIAL_HATE,
  LEGACY_STORY_ID_MAP,
  STORIES,
  UPI_UTR_RE,
  buildUpiIntentUri,
  createInitialRelationship,
  createInitialStoryRelationships,
  getStoryInitialStanding,
  normalizeStoryId,
} from '../src/shared/catalog.ts';
import type {
  AiSettings,
  CharacterId,
  CoinPackage,
  RelationshipQuality,
  RelationshipState,
  StoryDefinition,
  StoryRelationships,
} from '../src/shared/catalog.ts';
import type {
  AdRewardRecord,
  AdRewardSettings,
  AdminAdOverview,
  AdminAdUserSummary,
  DirectUpiConfig,
  UserAdStatus,
} from '../src/types.ts';
import {
  getMonetagConfigStatus,
  getMonetagSdkUrl,
  getMonetagZoneId,
} from './monetag.ts';

export interface LedgerUser {
  uid: string;
  email: string;
  displayName: string;
  balance: number;
  totalMessages: number;
  banned: boolean;
  isAdmin: boolean;
  createdAt: string;
  lastActiveAt: string;
}

export type TransactionType =
  | 'welcome_bonus'
  | 'chat_debit'
  | 'credit_upi'
  | 'credit_ad'
  | 'credit_ad_bonus'
  | 'payment_failed'
  | 'admin_adjustment';

export type TransactionStatus = 'completed' | 'failed' | 'pending';

export interface LedgerTransaction {
  id: string;
  uid: string;
  userEmail: string;
  type: TransactionType;
  amount: number;
  balanceAfter: number;
  status: TransactionStatus;
  description: string;
  mode: 'system' | 'upi' | 'upi_intent' | 'monetag';
  orderId?: string;
  gatewayOrderId?: string;
  gatewayPaymentId?: string;
  utr?: string;
  paymentMethod?: string;
  priceInr?: number;
  packageName?: string;
  failureReason?: string;
  createdAt: string;
}

export type OrderStatus = 'pending' | 'successful' | 'failed' | 'cancelled' | 'expired';

export interface PaymentOrder {
  orderId: string;
  uid: string;
  userName?: string;
  userEmail?: string;
  packageId: string;
  packageName: string;
  priceInr: number;
  amountPaise: number;
  currency: 'INR';
  coins: number;
  mode: 'upi' | 'upi_intent';
  provider: 'upi' | 'upi_intent';
  gatewayOrderId?: string;
  gatewayPaymentId?: string;
  utr?: string;
  upiIntentUrl?: string;
  paymentMethod?: string;
  status: OrderStatus;
  failureReason?: string;
  createdAt: string;
  expiresAt: string;
  paidAt?: string;
  failedAt?: string;
}

export interface AdSessionRecord {
  sessionId: string;
  uid: string;
  zoneId: string;
  used: boolean;
  createdAt: string;
  expiresAt: string;
}

export interface StoryOverride {
  title?: string;
  subtitle?: string;
  synopsis?: string;
  genre?: string;
  setting?: string;
  isFeatured?: boolean;
  isActive?: boolean;
  friendMaxLines?: number;
}

export interface QuotaReminder {
  used: number;
  quota: number;
  remaining: number;
  kind: 'countdown' | 'exhausted';
  isFreeQuota: boolean;
}

export interface RelationshipDeltaInput {
  characterId: CharacterId;
  quality: RelationshipQuality;
  loveDelta: number;
  reason: string;
}

export interface RelationshipChangeRecord {
  characterId: CharacterId;
  name: string;
  hate: number;
  love: number;
  loveDelta: number;
  quality: RelationshipQuality;
  reason: string;
}

export interface AdminSecretRecord {
  salt: string;
  hash: string;
  createdAt: string;
  createdBy: string;
}

interface LedgerData {
  schemaVersion: number;
  users: Record<string, LedgerUser>;
  transactions: LedgerTransaction[];
  orders: Record<string, PaymentOrder>;
  packages: CoinPackage[];
  aiSettings: AiSettings;
  adSettings?: AdRewardSettings;
  adRewards?: AdRewardRecord[];
  adSessions?: AdSessionRecord[];
  storyOverrides: Record<string, StoryOverride>;
  adminUids: string[];
  adminSecretHash?: AdminSecretRecord;
  relationships: Record<string, Record<string, StoryRelationships>>;
}

const DATA_DIR = path.resolve(process.cwd(), '.data');
const LEDGER_FILE = path.join(DATA_DIR, 'charu-ledger.json');
const MAX_TRANSACTIONS = 2000;
const MAX_AD_REWARDS = 5000;
const MAX_AD_SESSIONS = 500;
const ORDER_TTL_MS = 30 * 60 * 1000;
const AD_SESSION_TTL_MS = 15 * 60 * 1000;

const CURRENT_SCHEMA_VERSION = 11;

export function createDefaultAdSettings(): AdRewardSettings {
  return {
    enabled: MONETAG_CONFIG_DEFAULTS.defaultEnabled,
    cycleLength: MONETAG_CONFIG_DEFAULTS.defaultCycleLength,
    rewardPerAd: MONETAG_CONFIG_DEFAULTS.defaultRewardPerAd,
    fifthAdBonus: MONETAG_CONFIG_DEFAULTS.defaultFifthAdBonus,
  };
}

function createInitialData(): LedgerData {
  return {
    schemaVersion: CURRENT_SCHEMA_VERSION,
    users: {},
    transactions: [],
    orders: {},
    packages: DEFAULT_COIN_PACKAGES.map((pkg) => ({ ...pkg })),
    aiSettings: { ...DEFAULT_AI_SETTINGS },
    adSettings: createDefaultAdSettings(),
    adRewards: [],
    adSessions: [],
    storyOverrides: {},
    adminUids: [],
    relationships: {},
  };
}

function loadLedger(): { data: LedgerData; migrated: boolean } {
  try {
    if (!fs.existsSync(LEDGER_FILE)) {
      return { data: createInitialData(), migrated: false };
    }
    const raw = fs.readFileSync(LEDGER_FILE, 'utf8');
    const parsed = JSON.parse(raw) as Partial<LedgerData>;
    const rawVersion = typeof parsed.schemaVersion === 'number' ? parsed.schemaVersion : 1;
    let migrated = false;

    let packages =
      Array.isArray(parsed.packages) && parsed.packages.length > 0
        ? parsed.packages.map((pkg) => ({ ...pkg }))
        : DEFAULT_COIN_PACKAGES.map((pkg) => ({ ...pkg }));

    const aiSettings: AiSettings = {
      ...DEFAULT_AI_SETTINGS,
      ...(parsed.aiSettings && typeof parsed.aiSettings === 'object' ? parsed.aiSettings : {}),
    };

    if (rawVersion < 2) {
      if (aiSettings.costPerMessage === 5) {
        aiSettings.costPerMessage = 3;
      }
      if (!Number.isFinite(aiSettings.freeChatQuota) || aiSettings.freeChatQuota <= 0) {
        aiSettings.freeChatQuota = 20;
      }
      for (const pkg of packages) {
        if (pkg.id === 'starter_180' && pkg.description.includes('36 story replies')) {
          pkg.description = 'Direct UPI recharge · 60 story replies';
        }
      }
      migrated = true;
    }

    const storyOverrides: Record<string, StoryOverride> =
      parsed.storyOverrides && typeof parsed.storyOverrides === 'object'
        ? { ...parsed.storyOverrides }
        : {};

    const relationships: Record<string, Record<string, StoryRelationships>> =
      parsed.relationships && typeof parsed.relationships === 'object'
        ? { ...parsed.relationships }
        : {};

    if (rawVersion < 3) {
      if (aiSettings.model === 'gemini-4-hydrogen') {
        aiSettings.model = 'gemini-3.5-flash-lite';
      }
      if (aiSettings.thinkingLevel === 'low' && aiSettings.model === 'gemini-3.5-flash-lite') {
        aiSettings.thinkingLevel = 'minimal';
      }
      for (const [legacyId, canonicalId] of Object.entries(LEGACY_STORY_ID_MAP)) {
        if (storyOverrides[legacyId]) {
          if (!storyOverrides[canonicalId]) {
            storyOverrides[canonicalId] = storyOverrides[legacyId];
          }
          delete storyOverrides[legacyId];
        }
        for (const uid of Object.keys(relationships)) {
          const byStory = relationships[uid];
          if (byStory && typeof byStory === 'object' && byStory[legacyId]) {
            if (!byStory[canonicalId]) {
              byStory[canonicalId] = byStory[legacyId];
            }
            delete byStory[legacyId];
          }
        }
      }
      migrated = true;
    }

    if (rawVersion < 4) {
      migrated = true;
    }

    // Schema v11 switches rewarded ads to Monetag unlimited 5-ad bonus cycles (2 coins/ad, +1 bonus on every 5th = 11 coins)
    // while strictly preserving every user account, coin balance, and ad reward history.
    const packagesChanged =
      JSON.stringify(packages.map((p) => [p.id, p.priceInr, p.coins, p.description])) !==
      JSON.stringify(DEFAULT_COIN_PACKAGES.map((p) => [p.id, p.priceInr, p.coins, p.description]));
    if (rawVersion < 11 || packagesChanged) {
      packages = DEFAULT_COIN_PACKAGES.map((pkg) => ({ ...pkg }));
      migrated = true;
    }

    const rawTransactions = Array.isArray(parsed.transactions) ? parsed.transactions : [];
    const validTxTypes = new Set<TransactionType>([
      'welcome_bonus',
      'chat_debit',
      'credit_upi',
      'credit_ad',
      'credit_ad_bonus',
      'payment_failed',
      'admin_adjustment',
    ]);
    const validTxStatuses = new Set<TransactionStatus>(['completed', 'failed', 'pending']);
    const validModes = new Set(['system', 'upi', 'upi_intent', 'admob', 'monetag']);

    const transactions: LedgerTransaction[] = rawTransactions
      .filter((tx) => {
        const rec = tx as unknown as Record<string, unknown>;
        return (
          Boolean(rec) &&
          typeof rec.mode === 'string' &&
          validModes.has(rec.mode) &&
          typeof rec.type === 'string' &&
          validTxTypes.has(rec.type as TransactionType) &&
          typeof rec.status === 'string' &&
          validTxStatuses.has(rec.status as TransactionStatus)
        );
      })
      .map((tx) => {
        const rec = tx as unknown as Record<string, unknown>;
        if (rec.mode === 'admob') {
          migrated = true;
          return { ...tx, mode: 'monetag' as const };
        }
        return tx;
      })
      .map((tx) => {
        const rec = tx as unknown as Record<string, unknown>;
        const legacyReason =
          typeof rec.failureReason === 'string'
            ? rec.failureReason
            : typeof rec.reviewNote === 'string'
              ? rec.reviewNote
              : undefined;
        return {
          id: tx.id,
          uid: tx.uid,
          userEmail: tx.userEmail,
          type: tx.type,
          amount: tx.amount,
          balanceAfter: tx.balanceAfter,
          status: tx.status,
          description: tx.description,
          mode: tx.mode,
          ...(tx.orderId ? { orderId: tx.orderId } : {}),
          ...(typeof rec.gatewayOrderId === 'string' && rec.gatewayOrderId
            ? { gatewayOrderId: rec.gatewayOrderId }
            : {}),
          ...(typeof rec.gatewayPaymentId === 'string' && rec.gatewayPaymentId
            ? { gatewayPaymentId: rec.gatewayPaymentId }
            : {}),
          ...(typeof rec.utr === 'string' && rec.utr ? { utr: rec.utr } : {}),
          ...(typeof rec.paymentMethod === 'string' && rec.paymentMethod
            ? { paymentMethod: rec.paymentMethod }
            : {}),
          ...(typeof tx.priceInr === 'number' && Number.isFinite(tx.priceInr)
            ? { priceInr: tx.priceInr }
            : {}),
          ...(tx.packageName ? { packageName: tx.packageName } : {}),
          ...(legacyReason ? { failureReason: legacyReason } : {}),
          createdAt: tx.createdAt,
        };
      });
    if (transactions.length !== rawTransactions.length) {
      migrated = true;
    }

    const rawOrders =
      parsed.orders && typeof parsed.orders === 'object'
        ? (parsed.orders as unknown as Record<string, Record<string, unknown>>)
        : {};
    const rawOrderEntries = Object.entries(rawOrders);
    const orders: Record<string, PaymentOrder> = {};

    for (const [id, rec] of rawOrderEntries) {
      if (!rec || typeof rec !== 'object') continue;
      const modeVal = rec.mode === 'upi' || rec.mode === 'upi_intent' ? rec.mode : null;
      if (!modeVal || typeof rec.orderId !== 'string' || typeof rec.uid !== 'string') continue;

      let mappedStatus: OrderStatus | null = null;
      if (rec.status === 'pending' || rec.status === 'submitted') mappedStatus = 'pending';
      else if (rec.status === 'successful' || rec.status === 'approved') mappedStatus = 'successful';
      else if (rec.status === 'failed' || rec.status === 'rejected') mappedStatus = 'failed';
      else if (rec.status === 'cancelled') mappedStatus = 'cancelled';
      else if (rec.status === 'expired') mappedStatus = 'expired';
      if (!mappedStatus) continue;

      const priceInr = typeof rec.priceInr === 'number' && Number.isFinite(rec.priceInr) ? rec.priceInr : 0;
      const amountPaise =
        typeof rec.amountPaise === 'number' && Number.isInteger(rec.amountPaise)
          ? rec.amountPaise
          : Math.round(priceInr * 100);
      const coins = typeof rec.coins === 'number' && Number.isFinite(rec.coins) ? rec.coins : 0;
      if (priceInr <= 0 || coins <= 0) continue;

      const failureReason =
        typeof rec.failureReason === 'string' && rec.failureReason
          ? rec.failureReason
          : typeof rec.reviewNote === 'string' && rec.reviewNote
            ? rec.reviewNote
            : undefined;
      const paidAt =
        typeof rec.paidAt === 'string' && rec.paidAt
          ? rec.paidAt
          : mappedStatus === 'successful' && typeof rec.verifiedAt === 'string'
            ? rec.verifiedAt
            : undefined;
      const failedAt =
        typeof rec.failedAt === 'string' && rec.failedAt
          ? rec.failedAt
          : mappedStatus === 'failed' && typeof rec.verifiedAt === 'string'
            ? rec.verifiedAt
            : undefined;

      orders[id] = {
        orderId: rec.orderId,
        uid: rec.uid,
        ...(typeof rec.userName === 'string' && rec.userName ? { userName: rec.userName } : {}),
        ...(typeof rec.userEmail === 'string' && rec.userEmail ? { userEmail: rec.userEmail } : {}),
        packageId: typeof rec.packageId === 'string' ? rec.packageId : 'pack_10',
        packageName: typeof rec.packageName === 'string' ? rec.packageName : 'Coin Pack',
        priceInr,
        amountPaise,
        currency: 'INR',
        coins,
        mode: modeVal,
        provider: rec.provider === 'upi_intent' || rec.provider === 'upi' ? rec.provider : modeVal,
        ...(typeof rec.gatewayOrderId === 'string' && rec.gatewayOrderId
          ? { gatewayOrderId: rec.gatewayOrderId }
          : {}),
        ...(typeof rec.gatewayPaymentId === 'string' && rec.gatewayPaymentId
          ? { gatewayPaymentId: rec.gatewayPaymentId }
          : {}),
        ...(typeof rec.utr === 'string' && rec.utr ? { utr: rec.utr } : {}),
        ...(typeof rec.upiIntentUrl === 'string' && rec.upiIntentUrl
          ? { upiIntentUrl: rec.upiIntentUrl }
          : {}),
        ...(typeof rec.paymentMethod === 'string' && rec.paymentMethod
          ? { paymentMethod: rec.paymentMethod }
          : {}),
        status: mappedStatus,
        ...(failureReason ? { failureReason } : {}),
        createdAt: typeof rec.createdAt === 'string' ? rec.createdAt : new Date().toISOString(),
        expiresAt:
          typeof rec.expiresAt === 'string'
            ? rec.expiresAt
            : new Date(Date.now() + ORDER_TTL_MS).toISOString(),
        ...(paidAt ? { paidAt } : {}),
        ...(failedAt ? { failedAt } : {}),
      };
    }
    if (Object.keys(orders).length !== rawOrderEntries.length) {
      migrated = true;
    }

    const rawSecret = parsed.adminSecretHash as Partial<AdminSecretRecord> | undefined;
    const adminSecretHash: AdminSecretRecord | undefined =
      rawSecret &&
      typeof rawSecret.salt === 'string' &&
      rawSecret.salt.length === 32 &&
      typeof rawSecret.hash === 'string' &&
      rawSecret.hash.length === 128 &&
      typeof rawSecret.createdAt === 'string' &&
      typeof rawSecret.createdBy === 'string'
        ? {
            salt: rawSecret.salt,
            hash: rawSecret.hash,
            createdAt: rawSecret.createdAt,
            createdBy: rawSecret.createdBy,
          }
        : undefined;

    const rawAdSettings = parsed.adSettings as Record<string, unknown> | undefined;
    const adSettings: AdRewardSettings = {
      enabled:
        typeof rawAdSettings?.enabled === 'boolean'
          ? rawAdSettings.enabled
          : MONETAG_CONFIG_DEFAULTS.defaultEnabled,
      cycleLength:
        typeof rawAdSettings?.cycleLength === 'number' &&
        Number.isInteger(rawAdSettings.cycleLength) &&
        rawAdSettings.cycleLength >= 2 &&
        rawAdSettings.cycleLength <= 20
          ? rawAdSettings.cycleLength
          : MONETAG_CONFIG_DEFAULTS.defaultCycleLength,
      rewardPerAd:
        typeof rawAdSettings?.rewardPerAd === 'number' &&
        Number.isInteger(rawAdSettings.rewardPerAd) &&
        rawAdSettings.rewardPerAd >= 1 &&
        rawAdSettings.rewardPerAd <= 100
          ? rawAdSettings.rewardPerAd
          : MONETAG_CONFIG_DEFAULTS.defaultRewardPerAd,
      fifthAdBonus:
        typeof rawAdSettings?.fifthAdBonus === 'number' &&
        Number.isInteger(rawAdSettings.fifthAdBonus) &&
        rawAdSettings.fifthAdBonus >= 0 &&
        rawAdSettings.fifthAdBonus <= 100
          ? rawAdSettings.fifthAdBonus
          : MONETAG_CONFIG_DEFAULTS.defaultFifthAdBonus,
    };

    const rawAdRewards = Array.isArray(parsed.adRewards) ? parsed.adRewards : [];
    const adRewards: AdRewardRecord[] = rawAdRewards
      .filter((r) => {
        const rec = r as unknown as Record<string, unknown>;
        return (
          Boolean(rec) &&
          typeof rec.id === 'string' &&
          typeof rec.uid === 'string' &&
          typeof rec.transactionId === 'string' &&
          typeof rec.totalCoins === 'number'
        );
      })
      .map((r, idx) => {
        const rec = r as unknown as Record<string, unknown>;
        const seq =
          typeof rec.sequenceInCycle === 'number' && Number.isInteger(rec.sequenceInCycle)
            ? rec.sequenceInCycle
            : typeof rec.sequenceInDay === 'number' && Number.isInteger(rec.sequenceInDay)
              ? ((rec.sequenceInDay - 1) % adSettings.cycleLength) + 1
              : 1;
        const overall =
          typeof rec.overallSequence === 'number' && Number.isInteger(rec.overallSequence)
            ? rec.overallSequence
            : rawAdRewards.length - idx;
        return {
          id: String(rec.id),
          uid: String(rec.uid),
          userEmail: typeof rec.userEmail === 'string' ? rec.userEmail : '',
          transactionId: String(rec.transactionId),
          sessionId: typeof rec.sessionId === 'string' ? rec.sessionId : '',
          zoneId:
            typeof rec.zoneId === 'string'
              ? rec.zoneId
              : typeof rec.adUnitId === 'string'
                ? rec.adUnitId
                : '',
          sequenceInCycle: seq,
          overallSequence: Math.max(1, overall),
          baseCoins: typeof rec.baseCoins === 'number' ? rec.baseCoins : adSettings.rewardPerAd,
          bonusCoins: typeof rec.bonusCoins === 'number' ? rec.bonusCoins : 0,
          totalCoins: Number(rec.totalCoins),
          eventType: typeof rec.eventType === 'string' ? rec.eventType : 'impression',
          ...(typeof rec.estimatedPrice === 'string' && rec.estimatedPrice
            ? { estimatedPrice: rec.estimatedPrice }
            : {}),
          createdAt: typeof rec.createdAt === 'string' ? rec.createdAt : new Date().toISOString(),
        };
      })
      .slice(0, MAX_AD_REWARDS);

    const adSessions: AdSessionRecord[] = Array.isArray(parsed.adSessions)
      ? parsed.adSessions
          .filter((s) => {
            const rec = s as unknown as Record<string, unknown>;
            return (
              Boolean(rec) &&
              typeof rec.sessionId === 'string' &&
              typeof rec.uid === 'string'
            );
          })
          .map((s) => {
            const rec = s as unknown as Record<string, unknown>;
            return {
              sessionId: String(rec.sessionId),
              uid: String(rec.uid),
              zoneId:
                typeof rec.zoneId === 'string'
                  ? rec.zoneId
                  : typeof rec.adUnitId === 'string'
                    ? rec.adUnitId
                    : '',
              used: Boolean(rec.used),
              createdAt:
                typeof rec.createdAt === 'string' ? rec.createdAt : new Date().toISOString(),
              expiresAt:
                typeof rec.expiresAt === 'string' ? rec.expiresAt : new Date(0).toISOString(),
            };
          })
          .slice(-MAX_AD_SESSIONS)
      : [];

    const data: LedgerData = {
      schemaVersion: CURRENT_SCHEMA_VERSION,
      users: parsed.users && typeof parsed.users === 'object' ? parsed.users : {},
      transactions,
      orders,
      packages,
      aiSettings,
      adSettings,
      adRewards,
      adSessions,
      storyOverrides,
      adminUids: Array.isArray(parsed.adminUids) ? parsed.adminUids : [],
      ...(adminSecretHash ? { adminSecretHash } : {}),
      relationships,
    };

    return { data, migrated };
  } catch (err) {
    console.error('Failed to read ledger file, initializing fresh store:', err);
    return { data: createInitialData(), migrated: false };
  }
}

const loaded = loadLedger();
let state: LedgerData = loaded.data;

function persist(): void {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true, mode: 0o700 });
  }
  const tmpFile = `${LEDGER_FILE}.tmp`;
  fs.writeFileSync(tmpFile, JSON.stringify(state, null, 2), { encoding: 'utf8', mode: 0o600 });
  fs.renameSync(tmpFile, LEDGER_FILE);
}

if (loaded.migrated) {
  persist();
}

const ADMIN_SECRET_MIN_ENV_LEN = 4;
const ADMIN_SECRET_MIN_CLAIM_LEN = 6;
const ADMIN_SECRET_MAX_LEN = 64;

function getEnvAdminSecret(): string | null {
  const raw = process.env.ADMIN_SECRET_CODE?.trim();
  if (raw && raw.length >= ADMIN_SECRET_MIN_ENV_LEN) {
    return raw;
  }
  return null;
}

export function getAdminSecretState(): {
  configured: boolean;
  source: 'env' | 'claimed' | 'unclaimed';
} {
  if (getEnvAdminSecret()) {
    return { configured: true, source: 'env' };
  }
  if (state.adminSecretHash) {
    return { configured: true, source: 'claimed' };
  }
  return { configured: false, source: 'unclaimed' };
}

export function claimAdminSecretCode(
  secretCode: string,
  adminEmail: string,
): { ok: true } | { ok: false; status: number; error: string } {
  if (getEnvAdminSecret() || state.adminSecretHash) {
    return {
      ok: false,
      status: 409,
      error: 'An admin secret code is already configured.',
    };
  }
  const trimmed = secretCode.trim();
  if (trimmed.length < ADMIN_SECRET_MIN_CLAIM_LEN || trimmed.length > ADMIN_SECRET_MAX_LEN) {
    return {
      ok: false,
      status: 400,
      error: `Secret code must be between ${ADMIN_SECRET_MIN_CLAIM_LEN} and ${ADMIN_SECRET_MAX_LEN} characters.`,
    };
  }
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto
    .scryptSync(trimmed, salt, 64, { N: 16384, r: 8, p: 1 })
    .toString('hex');
  state.adminSecretHash = {
    salt,
    hash,
    createdAt: new Date().toISOString(),
    createdBy: adminEmail.slice(0, 160),
  };
  persist();
  return { ok: true };
}

export function verifyAdminSecretCode(secretCode: string): boolean {
  const trimmed = secretCode.trim();
  if (!trimmed || trimmed.length > ADMIN_SECRET_MAX_LEN) return false;

  // A configured ADMIN_SECRET_CODE environment variable always overrides any claimed fallback hash.
  const envSecret = getEnvAdminSecret();
  if (envSecret) {
    const providedDigest = crypto.createHash('sha256').update(trimmed, 'utf8').digest();
    const expectedDigest = crypto.createHash('sha256').update(envSecret, 'utf8').digest();
    return crypto.timingSafeEqual(providedDigest, expectedDigest);
  }

  const stored = state.adminSecretHash;
  if (!stored) return false;

  const derived = crypto.scryptSync(trimmed, stored.salt, 64, { N: 16384, r: 8, p: 1 });
  const expected = Buffer.from(stored.hash, 'hex');
  if (derived.length !== expected.length) return false;
  return crypto.timingSafeEqual(derived, expected);
}

// Per-user async mutex to prevent concurrent balance race conditions
const userLocks = new Map<string, Promise<unknown>>();

export async function withUserLock<T>(uid: string, fn: () => Promise<T>): Promise<T> {
  const prev = userLocks.get(uid) ?? Promise.resolve();
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const queued = prev.then(() => gate);
  userLocks.set(uid, queued);
  await prev;
  try {
    return await fn();
  } finally {
    release();
    if (userLocks.get(uid) === queued) {
      userLocks.delete(uid);
    }
  }
}

function appendTransaction(tx: LedgerTransaction): void {
  state.transactions.unshift(tx);
  if (state.transactions.length > MAX_TRANSACTIONS) {
    state.transactions.length = MAX_TRANSACTIONS;
  }
}

export function isUserAdmin(uid: string, email: string | undefined, emailVerified: boolean): boolean {
  if (!emailVerified) return false;
  if (email && email.toLowerCase() === ADMIN_EMAIL.toLowerCase()) return true;
  return state.adminUids.includes(uid);
}

export function ensureUser(
  uid: string,
  email: string,
  displayName: string,
  emailVerified: boolean,
): LedgerUser {
  const now = new Date().toISOString();
  const safeName = (displayName || email.split('@')[0] || 'Reader').slice(0, 60);
  const adminFlag = isUserAdmin(uid, email, emailVerified);
  const existing = state.users[uid];

  if (!existing) {
    const bonus = Math.max(0, Math.floor(state.aiSettings.welcomeBonusCoins));
    const created: LedgerUser = {
      uid,
      email: email.slice(0, 160),
      displayName: safeName,
      balance: bonus,
      totalMessages: 0,
      banned: false,
      isAdmin: adminFlag,
      createdAt: now,
      lastActiveAt: now,
    };
    state.users[uid] = created;
    if (bonus > 0) {
      appendTransaction({
        id: `tx_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`,
        uid,
        userEmail: created.email,
        type: 'welcome_bonus',
        amount: bonus,
        balanceAfter: bonus,
        status: 'completed',
        description: 'Welcome starter coins',
        mode: 'system',
        createdAt: now,
      });
    }
    persist();
    return { ...created };
  }

  let changed = false;
  if (existing.displayName !== safeName && safeName.length > 0) {
    existing.displayName = safeName;
    changed = true;
  }
  if (existing.email !== email && email.length > 0) {
    existing.email = email.slice(0, 160);
    changed = true;
  }
  if (existing.isAdmin !== adminFlag) {
    existing.isAdmin = adminFlag;
    changed = true;
  }
  const lastMs = Date.parse(existing.lastActiveAt);
  if (Number.isNaN(lastMs) || Date.now() - lastMs > 60_000) {
    existing.lastActiveAt = now;
    changed = true;
  }
  if (changed) {
    persist();
  }
  return { ...existing };
}

export function getUser(uid: string): LedgerUser | null {
  const user = state.users[uid];
  return user ? { ...user } : null;
}

export function getUserTransactions(uid: string, limitCount = 50): LedgerTransaction[] {
  return state.transactions.filter((tx) => tx.uid === uid).slice(0, limitCount);
}

export function getUserPaymentHistory(uid: string, limitCount = 50) {
  return Object.values(state.orders)
    .filter(
      (o) =>
        o.uid === uid &&
        (o.status === 'pending' || o.status === 'successful' || o.status === 'failed'),
    )
    .sort((a, b) =>
      (b.paidAt || b.failedAt || b.createdAt).localeCompare(a.paidAt || a.failedAt || a.createdAt),
    )
    .slice(0, limitCount)
    .map((o) => ({
      orderId: o.orderId,
      packageId: o.packageId,
      packageName: o.packageName,
      priceInr: o.priceInr,
      coins: o.coins,
      currency: o.currency,
      provider: o.provider,
      status: o.status as 'pending' | 'successful' | 'failed',
      gatewayOrderId: o.gatewayOrderId || '',
      gatewayPaymentId: o.gatewayPaymentId || '',
      ...(o.utr ? { utr: o.utr } : {}),
      ...(o.upiIntentUrl ? { upiIntentUrl: o.upiIntentUrl } : {}),
      paymentMethod: o.paymentMethod || '',
      failureReason: o.failureReason || '',
      createdAt: o.createdAt,
      paidAt: o.paidAt || '',
      failedAt: o.failedAt || '',
    }));
}

export function hasUserRecharged(uid: string): boolean {
  return state.transactions.some(
    (tx) =>
      tx.uid === uid &&
      ((tx.type === 'credit_upi' && tx.status === 'completed' && tx.amount > 0) ||
        (tx.type === 'admin_adjustment' && tx.amount > 0)),
  );
}

export function computeQuotaReminder(
  balance: number,
  totalMessages: number,
  hasRecharged: boolean,
  settings: AiSettings,
): QuotaReminder | null {
  const cost = Math.max(0, Math.floor(settings.costPerMessage));
  const quota = Math.max(1, Math.floor(settings.freeChatQuota || 20));
  if (cost === 0) return null;

  const remaining = Math.floor(Math.max(0, balance) / cost);

  if (balance < cost) {
    return {
      used: totalMessages,
      quota,
      remaining: 0,
      kind: 'exhausted',
      isFreeQuota: !hasRecharged,
    };
  }

  if (!hasRecharged) {
    const warnStart = Math.max(1, quota - 3);
    if (totalMessages >= warnStart && totalMessages < quota) {
      return {
        used: totalMessages,
        quota,
        remaining: Math.min(remaining, quota - totalMessages),
        kind: 'countdown',
        isFreeQuota: true,
      };
    }
    if (remaining >= 1 && remaining <= 3) {
      return {
        used: totalMessages,
        quota,
        remaining,
        kind: 'countdown',
        isFreeQuota: false,
      };
    }
    return null;
  }

  if (remaining >= 1 && remaining <= 3) {
    return {
      used: totalMessages,
      quota,
      remaining,
      kind: 'countdown',
      isFreeQuota: false,
    };
  }

  return null;
}

export function getUserRelationships(uid: string): Record<string, StoryRelationships> {
  const byStory = state.relationships[uid] ?? {};
  const result: Record<string, StoryRelationships> = {};
  for (const [rawStoryId, chars] of Object.entries(byStory)) {
    const storyId = normalizeStoryId(rawStoryId);
    if (result[storyId]) continue;
    const copy: StoryRelationships = {};
    for (const [charId, rel] of Object.entries(chars)) {
      if (rel) {
        copy[charId as CharacterId] = { ...rel };
      }
    }
    result[storyId] = copy;
  }
  return result;
}

export function getStoryRelationships(
  uid: string,
  storyId: string,
  castIds: CharacterId[],
): StoryRelationships {
  const canonicalId = normalizeStoryId(storyId);
  const initial = getStoryInitialStanding(canonicalId);
  const existing = state.relationships[uid]?.[canonicalId] ?? state.relationships[uid]?.[storyId] ?? {};
  const result: StoryRelationships = {};
  for (const id of castIds) {
    const saved = existing[id];
    if (saved) {
      const love = Math.max(0, Math.min(100, Math.round(saved.love)));
      result[id] = {
        ...saved,
        love,
        hate: 100 - love,
      };
    } else {
      result[id] = createInitialRelationship('', initial.love);
    }
  }
  return result;
}

export function applyStoryRelationshipUpdates(
  uid: string,
  storyId: string,
  castIds: CharacterId[],
  updates: RelationshipDeltaInput[],
  options?: { skipPersist?: boolean; maxAbsDelta?: number },
): { relationships: StoryRelationships; changes: RelationshipChangeRecord[] } {
  const canonicalId = normalizeStoryId(storyId);
  const current = getStoryRelationships(uid, canonicalId, castIds);
  if (updates.length === 0) {
    return { relationships: current, changes: [] };
  }
  if (!state.relationships[uid]) {
    state.relationships[uid] = {};
  }
  const now = new Date().toISOString();
  const maxAbs = Math.max(1, Math.min(10, Math.round(options?.maxAbsDelta ?? 10)));
  const changes: RelationshipChangeRecord[] = [];
  const updateMap = new Map<CharacterId, RelationshipDeltaInput>();
  for (const u of updates) {
    if (castIds.includes(u.characterId)) {
      updateMap.set(u.characterId, u);
    }
  }

  const initial = getStoryInitialStanding(canonicalId);
  for (const id of castIds) {
    const prev: RelationshipState = current[id] ?? createInitialRelationship('', initial.love);
    const upd = updateMap.get(id);
    if (!upd) {
      current[id] = prev;
      continue;
    }

    const clampedDelta = Math.max(-maxAbs, Math.min(maxAbs, Math.round(upd.loveDelta)));
    const nextLove = Math.max(0, Math.min(100, prev.love + clampedDelta));
    const nextHate = Math.max(0, Math.min(100, INITIAL_HATE - nextLove));
    const actualDelta = nextLove - prev.love;

    const nextState: RelationshipState = {
      hate: nextHate,
      love: nextLove,
      lastDelta: actualDelta,
      lastQuality: upd.quality,
      lastReason: upd.reason.trim().slice(0, 100),
      updatedAt: now,
    };
    current[id] = nextState;

    const isPoorAtMaxHate =
      (upd.quality === 'poor' || upd.quality === 'terrible') && prev.hate === INITIAL_HATE;
    if (actualDelta !== 0 || isPoorAtMaxHate) {
      const charName = CHARACTERS.find((c) => c.id === id)?.name ?? id;
      changes.push({
        characterId: id,
        name: charName,
        hate: nextHate,
        love: nextLove,
        loveDelta: actualDelta,
        quality: upd.quality,
        reason: nextState.lastReason,
      });
    }
  }

  state.relationships[uid][canonicalId] = current;
  if (!options?.skipPersist) {
    persist();
  }
  return {
    relationships: getStoryRelationships(uid, canonicalId, castIds),
    changes,
  };
}

export function resetStoryRelationshipsInLedger(
  uid: string,
  storyId: string,
  castIds: CharacterId[],
): StoryRelationships {
  const canonicalId = normalizeStoryId(storyId);
  const fresh = createInitialStoryRelationships(castIds, new Date().toISOString(), canonicalId);
  if (!state.relationships[uid]) {
    state.relationships[uid] = {};
  }
  state.relationships[uid][canonicalId] = fresh;
  persist();
  return getStoryRelationships(uid, canonicalId, castIds);
}

export function deductForChat(
  uid: string,
  amount: number,
  storyTitle: string,
  options?: { skipPersist?: boolean },
):
  | { ok: true; balance: number; totalMessages: number; transaction?: LedgerTransaction }
  | { ok: false; balance: number; totalMessages: number } {
  const user = state.users[uid];
  if (!user) return { ok: false, balance: 0, totalMessages: 0 };
  const cost = Math.max(0, Math.floor(amount));
  if (cost === 0) {
    user.totalMessages += 1;
    user.lastActiveAt = new Date().toISOString();
    if (!options?.skipPersist) {
      persist();
    }
    return { ok: true, balance: user.balance, totalMessages: user.totalMessages };
  }
  if (user.balance < cost) {
    return { ok: false, balance: user.balance, totalMessages: user.totalMessages };
  }
  user.balance -= cost;
  user.totalMessages += 1;
  user.lastActiveAt = new Date().toISOString();

  const tx: LedgerTransaction = {
    id: `tx_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`,
    uid,
    userEmail: user.email,
    type: 'chat_debit',
    amount: -cost,
    balanceAfter: user.balance,
    status: 'completed',
    description: `Story reply · ${storyTitle}`.slice(0, 200),
    mode: 'system',
    createdAt: user.lastActiveAt,
  };
  appendTransaction(tx);
  if (!options?.skipPersist) {
    persist();
  }
  return { ok: true, balance: user.balance, totalMessages: user.totalMessages, transaction: tx };
}

/**
 * Atomically deducts coins and applies any per-story Hate-Love updates in a
 * single ledger write so chat turns are fast and never half-committed.
 */
export function commitChatTurn(params: {
  uid: string;
  cost: number;
  storyId: string;
  storyTitle: string;
  castIds: CharacterId[];
  updates: RelationshipDeltaInput[];
  maxAbsDelta?: number;
}):
  | {
      ok: true;
      balance: number;
      totalMessages: number;
      relationships: StoryRelationships;
      changes: RelationshipChangeRecord[];
    }
  | { ok: false; balance: number; totalMessages: number } {
  const deduction = deductForChat(params.uid, params.cost, params.storyTitle, { skipPersist: true });
  if (!deduction.ok) {
    return deduction;
  }
  const { relationships, changes } = applyStoryRelationshipUpdates(
    params.uid,
    params.storyId,
    params.castIds,
    params.updates,
    { skipPersist: true, maxAbsDelta: params.maxAbsDelta },
  );
  persist();
  return {
    ok: true,
    balance: deduction.balance,
    totalMessages: deduction.totalMessages,
    relationships,
    changes,
  };
}

export function getPublicDirectUpiConfig(): DirectUpiConfig {
  return {
    enabled: true,
    payeeVpa: DIRECT_UPI_CONFIG.payeeVpa,
    payeeName: DIRECT_UPI_CONFIG.payeeName,
    currency: DIRECT_UPI_CONFIG.currency,
    note: DIRECT_UPI_CONFIG.note,
    autoVerifyAvailable: false,
  };
}

// --- Direct UPI Intent Orders (Safe Pending Verification; ZERO fake auto-credit) ---

export function createDirectUpiIntentOrder(
  uid: string,
  userEmail: string,
  packageId: string,
): { ok: true; order: PaymentOrder; upiIntentUrl: string } | { ok: false; error: string; status: number } {
  const user = state.users[uid];
  if (!user) {
    return { ok: false, error: 'Account wallet not found.', status: 404 };
  }
  if (user.banned) {
    return { ok: false, error: 'This account is currently restricted.', status: 403 };
  }

  const pkg = DEFAULT_COIN_PACKAGES.find((p) => p.id === packageId && p.isActive);
  if (!pkg) {
    return { ok: false, error: 'Selected coin package is not available.', status: 404 };
  }

  const now = Date.now();
  const orderId = `UPI${crypto.randomBytes(6).toString('hex').toUpperCase()}`;
  const upiIntentUrl = buildUpiIntentUri({
    orderId,
    amountInr: pkg.priceInr,
    note: `${DIRECT_UPI_CONFIG.note} ${pkg.name} ${orderId}`,
  });

  const order: PaymentOrder = {
    orderId,
    uid,
    userName: user.displayName,
    userEmail: userEmail || user.email,
    packageId: pkg.id,
    packageName: pkg.name,
    priceInr: pkg.priceInr,
    amountPaise: pkg.priceInr * 100,
    currency: 'INR',
    coins: pkg.coins,
    mode: 'upi_intent',
    provider: 'upi_intent',
    upiIntentUrl,
    paymentMethod: 'upi_intent',
    status: 'pending',
    createdAt: new Date(now).toISOString(),
    expiresAt: new Date(now + ORDER_TTL_MS).toISOString(),
  };

  state.orders[orderId] = order;
  persist();
  return { ok: true, order: { ...order }, upiIntentUrl };
}

export function submitDirectUpiReference(
  uid: string,
  orderId: string,
  rawUtr: string,
):
  | { ok: true; order: PaymentOrder; status: 'pending'; coinsCredited: 0; message: string }
  | { ok: false; error: string; status: number } {
  const order = state.orders[orderId];
  if (!order || order.uid !== uid) {
    return { ok: false, error: 'UPI payment order not found for this account.', status: 404 };
  }
  if (order.provider !== 'upi_intent') {
    return { ok: false, error: 'UTR submission is only supported for Direct UPI Intent orders.', status: 400 };
  }
  if (order.status === 'successful') {
    return { ok: false, error: 'This payment order is already completed.', status: 409 };
  }

  const utr = rawUtr.trim();
  if (!UPI_UTR_RE.test(utr)) {
    return { ok: false, error: 'Enter a valid 12-digit UPI UTR / reference number.', status: 400 };
  }

  // Block duplicate UTR across all orders to prevent replay
  const duplicate = Object.values(state.orders).find(
    (o) => o.orderId !== order.orderId && o.utr === utr,
  );
  if (duplicate) {
    return {
      ok: false,
      error: 'This 12-digit UTR has already been submitted for another order.',
      status: 409,
    };
  }

  const user = state.users[uid];
  const balance = user?.balance ?? 0;
  const now = new Date().toISOString();

  order.utr = utr;
  order.status = 'pending';
  order.paymentMethod = 'upi_intent';
  order.failureReason = 'Pending bank/PSP payment verification. Coins are not credited automatically.';

  const existingTx = state.transactions.find(
    (t) => t.orderId === order.orderId && t.uid === uid && t.mode === 'upi_intent',
  );
  const description = `UPI Intent Pending · ${order.packageName} · ₹${order.priceInr} (UTR ${utr})`.slice(0, 200);
  if (existingTx) {
    existingTx.utr = utr;
    existingTx.status = 'pending';
    existingTx.amount = 0;
    existingTx.balanceAfter = balance;
    existingTx.description = description;
    existingTx.createdAt = now;
  } else {
    appendTransaction({
      id: `tx_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`,
      uid,
      userEmail: user?.email || order.userEmail || '',
      type: 'credit_upi',
      amount: 0,
      balanceAfter: balance,
      status: 'pending',
      description,
      mode: 'upi_intent',
      orderId: order.orderId,
      utr,
      paymentMethod: 'upi_intent',
      priceInr: order.priceInr,
      packageName: order.packageName,
      createdAt: now,
    });
  }

  persist();
  return {
    ok: true,
    order: { ...order },
    status: 'pending',
    coinsCredited: 0,
    message:
      'UTR saved safely with status Pending Verification. Coins cannot be credited automatically from UPI Intent alone without verified bank/PSP confirmation.',
  };
}

// --- Monetag Rewarded Video Ads Ledger (Unlimited · 2 coins/ad, +1 bonus on every 5th = 11 coins/cycle) ---

export function getAdSettings(): AdRewardSettings {
  if (!state.adSettings) {
    state.adSettings = createDefaultAdSettings();
  }
  return { ...state.adSettings };
}

export function updateAdSettings(patch: Partial<AdRewardSettings>): AdRewardSettings {
  const current = getAdSettings();
  const next: AdRewardSettings = {
    enabled: typeof patch.enabled === 'boolean' ? patch.enabled : current.enabled,
    cycleLength:
      typeof patch.cycleLength === 'number' && Number.isInteger(patch.cycleLength)
        ? Math.max(2, Math.min(20, patch.cycleLength))
        : current.cycleLength,
    rewardPerAd:
      typeof patch.rewardPerAd === 'number' && Number.isInteger(patch.rewardPerAd)
        ? Math.max(1, Math.min(100, patch.rewardPerAd))
        : current.rewardPerAd,
    fifthAdBonus:
      typeof patch.fifthAdBonus === 'number' && Number.isInteger(patch.fifthAdBonus)
        ? Math.max(0, Math.min(100, patch.fifthAdBonus))
        : current.fifthAdBonus,
  };
  state.adSettings = next;
  persist();
  return { ...next };
}

export function getUserAdStatus(uid: string): UserAdStatus {
  const settings = getAdSettings();
  const rewards = state.adRewards ?? [];
  const userRewards = rewards.filter((r) => r.uid === uid);
  const totalAdsWatched = userRewards.length;
  const totalCoinsEarnedFromAds = userRewards.reduce((sum, r) => sum + r.totalCoins, 0);
  const cycleLength = Math.max(2, settings.cycleLength);
  const cycleProgress = totalAdsWatched % cycleLength;
  const remainingInCycle = cycleLength - cycleProgress;
  const totalCyclesCompleted = Math.floor(totalAdsWatched / cycleLength);
  const cycleTotalCoins = settings.rewardPerAd * cycleLength + settings.fifthAdBonus;
  const isNextBonusAd = cycleProgress + 1 === cycleLength && settings.fifthAdBonus > 0;
  const nextAdRewardCoins = settings.rewardPerAd + (isNextBonusAd ? settings.fifthAdBonus : 0);

  return {
    enabled: settings.enabled,
    cycleLength,
    cycleProgress,
    remainingInCycle,
    rewardPerAd: settings.rewardPerAd,
    fifthAdBonus: settings.fifthAdBonus,
    cycleTotalCoins,
    totalAdsWatched,
    totalCyclesCompleted,
    totalCoinsEarnedFromAds,
    nextAdRewardCoins,
    unlimited: true,
  };
}

export function getAdSessionByYmid(ymid: string): AdSessionRecord | null {
  const session = (state.adSessions ?? []).find((s) => s.sessionId === ymid);
  return session ? { ...session } : null;
}

export function createAdRewardSession(
  uid: string,
  nowMs: number = Date.now(),
):
  | {
      ok: true;
      sessionId: string;
      ymid: string;
      userId: string;
      zoneId: string;
      sdkUrl: string;
      rewardPerAd: number;
      cycleLength: number;
      fifthAdBonus: number;
      cycleProgress: number;
      expiresAt: string;
    }
  | { ok: false; status: number; error: string } {
  const user = state.users[uid];
  if (!user) {
    return { ok: false, status: 404, error: 'Account wallet not found.' };
  }
  if (user.banned) {
    return { ok: false, status: 403, error: 'This account is currently restricted.' };
  }

  const status = getUserAdStatus(uid);
  if (!status.enabled) {
    return { ok: false, status: 403, error: 'Rewarded ads are currently paused by admin.' };
  }

  const zoneId = getMonetagZoneId();
  const sdkUrl = getMonetagSdkUrl();
  const sessionId = `mtg_${crypto.randomBytes(12).toString('hex')}`;
  const createdAt = new Date(nowMs).toISOString();
  const expiresAt = new Date(nowMs + AD_SESSION_TTL_MS).toISOString();

  if (!state.adSessions) {
    state.adSessions = [];
  }
  state.adSessions.push({
    sessionId,
    uid,
    zoneId,
    used: false,
    createdAt,
    expiresAt,
  });
  if (state.adSessions.length > MAX_AD_SESSIONS) {
    state.adSessions.splice(0, state.adSessions.length - MAX_AD_SESSIONS);
  }
  persist();

  return {
    ok: true,
    sessionId,
    ymid: sessionId,
    userId: uid,
    zoneId,
    sdkUrl,
    rewardPerAd: status.rewardPerAd,
    cycleLength: status.cycleLength,
    fifthAdBonus: status.fifthAdBonus,
    cycleProgress: status.cycleProgress,
    expiresAt,
  };
}

export function processVerifiedAdReward(params: {
  transactionId: string;
  uid: string;
  sessionId: string;
  zoneId: string;
  eventType?: string;
  estimatedPrice?: string;
  nowMs?: number;
}): {
  ok: boolean;
  status: number;
  alreadyProcessed?: boolean;
  coinsCredited: number;
  baseCoins: number;
  bonusCoins: number;
  balance: number;
  cycleProgress: number;
  cycleLength: number;
  totalCyclesCompleted: number;
  totalAdsWatched: number;
  message: string;
} {
  const nowMs = params.nowMs ?? Date.now();
  if (!state.adRewards) state.adRewards = [];
  if (!state.adSessions) state.adSessions = [];

  const settings = getAdSettings();
  const cycleLength = Math.max(2, settings.cycleLength);
  const user = state.users[params.uid];
  if (!user) {
    return {
      ok: false,
      status: 404,
      coinsCredited: 0,
      baseCoins: 0,
      bonusCoins: 0,
      balance: 0,
      cycleProgress: 0,
      cycleLength,
      totalCyclesCompleted: 0,
      totalAdsWatched: 0,
      message: 'User wallet not found.',
    };
  }

  // Deduplicate globally by transaction/event ID
  const existingReward = state.adRewards.find((r) => r.transactionId === params.transactionId);
  if (existingReward) {
    const adStatus = getUserAdStatus(params.uid);
    return {
      ok: true,
      status: 200,
      alreadyProcessed: true,
      coinsCredited: 0,
      baseCoins: 0,
      bonusCoins: 0,
      balance: user.balance,
      cycleProgress: adStatus.cycleProgress,
      cycleLength: adStatus.cycleLength,
      totalCyclesCompleted: adStatus.totalCyclesCompleted,
      totalAdsWatched: adStatus.totalAdsWatched,
      message: 'Ad reward transaction already processed.',
    };
  }

  if (!settings.enabled) {
    const adStatus = getUserAdStatus(params.uid);
    return {
      ok: false,
      status: 403,
      coinsCredited: 0,
      baseCoins: 0,
      bonusCoins: 0,
      balance: user.balance,
      cycleProgress: adStatus.cycleProgress,
      cycleLength: adStatus.cycleLength,
      totalCyclesCompleted: adStatus.totalCyclesCompleted,
      totalAdsWatched: adStatus.totalAdsWatched,
      message: 'Rewarded ads are currently disabled.',
    };
  }

  // Require a server-issued, unused session belonging strictly to this user
  const session = state.adSessions.find(
    (s) => s.sessionId === params.sessionId && s.uid === params.uid,
  );
  if (!session) {
    const adStatus = getUserAdStatus(params.uid);
    return {
      ok: false,
      status: 403,
      coinsCredited: 0,
      baseCoins: 0,
      bonusCoins: 0,
      balance: user.balance,
      cycleProgress: adStatus.cycleProgress,
      cycleLength: adStatus.cycleLength,
      totalCyclesCompleted: adStatus.totalCyclesCompleted,
      totalAdsWatched: adStatus.totalAdsWatched,
      message: 'Invalid or unknown ad session.',
    };
  }
  if (session.used) {
    const adStatus = getUserAdStatus(params.uid);
    return {
      ok: true,
      status: 200,
      alreadyProcessed: true,
      coinsCredited: 0,
      baseCoins: 0,
      bonusCoins: 0,
      balance: user.balance,
      cycleProgress: adStatus.cycleProgress,
      cycleLength: adStatus.cycleLength,
      totalCyclesCompleted: adStatus.totalCyclesCompleted,
      totalAdsWatched: adStatus.totalAdsWatched,
      message: 'Ad session already redeemed.',
    };
  }
  if (Date.parse(session.expiresAt) < nowMs) {
    const adStatus = getUserAdStatus(params.uid);
    return {
      ok: false,
      status: 400,
      coinsCredited: 0,
      baseCoins: 0,
      bonusCoins: 0,
      balance: user.balance,
      cycleProgress: adStatus.cycleProgress,
      cycleLength: adStatus.cycleLength,
      totalCyclesCompleted: adStatus.totalCyclesCompleted,
      totalAdsWatched: adStatus.totalAdsWatched,
      message: 'Ad session expired before verification.',
    };
  }

  // Unlimited continuous cycle: 1..5, then resets cleanly to 1..5 forever with zero daily cap.
  const priorCount = state.adRewards.filter((r) => r.uid === params.uid).length;
  const overallSequence = priorCount + 1;
  const sequenceInCycle = (priorCount % cycleLength) + 1;
  const baseCoins = settings.rewardPerAd;
  const bonusCoins = sequenceInCycle === cycleLength ? settings.fifthAdBonus : 0;
  const totalCoins = baseCoins + bonusCoins;

  const nowIso = new Date(nowMs).toISOString();
  session.used = true;

  // Credit base ad reward
  user.balance += baseCoins;
  user.lastActiveAt = nowIso;
  appendTransaction({
    id: `tx_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`,
    uid: user.uid,
    userEmail: user.email,
    type: 'credit_ad',
    amount: baseCoins,
    balanceAfter: user.balance,
    status: 'completed',
    description: `Monetag Rewarded Video (${sequenceInCycle}/${cycleLength}) · +${baseCoins} coins`,
    mode: 'monetag',
    gatewayPaymentId: params.transactionId,
    createdAt: nowIso,
  });

  // Credit bonus on every 5th ad (separate transaction entry)
  if (bonusCoins > 0) {
    user.balance += bonusCoins;
    appendTransaction({
      id: `tx_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`,
      uid: user.uid,
      userEmail: user.email,
      type: 'credit_ad_bonus',
      amount: bonusCoins,
      balanceAfter: user.balance,
      status: 'completed',
      description: `${cycleLength}-Ad Cycle Bonus · +${bonusCoins} coin`,
      mode: 'monetag',
      gatewayPaymentId: `${params.transactionId}_bonus`,
      createdAt: nowIso,
    });
  }

  const record: AdRewardRecord = {
    id: `adr_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`,
    uid: user.uid,
    userEmail: user.email,
    transactionId: params.transactionId,
    sessionId: session.sessionId,
    zoneId: params.zoneId,
    sequenceInCycle,
    overallSequence,
    baseCoins,
    bonusCoins,
    totalCoins,
    eventType: params.eventType || 'impression',
    ...(params.estimatedPrice ? { estimatedPrice: params.estimatedPrice } : {}),
    createdAt: nowIso,
  };
  state.adRewards.unshift(record);
  if (state.adRewards.length > MAX_AD_REWARDS) {
    state.adRewards.length = MAX_AD_REWARDS;
  }

  persist();

  const cycleProgress = overallSequence % cycleLength;
  const totalCyclesCompleted = Math.floor(overallSequence / cycleLength);
  const cycleTotalCoins = settings.rewardPerAd * cycleLength + settings.fifthAdBonus;

  return {
    ok: true,
    status: 200,
    alreadyProcessed: false,
    coinsCredited: totalCoins,
    baseCoins,
    bonusCoins,
    balance: user.balance,
    cycleProgress,
    cycleLength,
    totalCyclesCompleted,
    totalAdsWatched: overallSequence,
    message:
      bonusCoins > 0
        ? `Cycle complete! +${baseCoins} coins and +${bonusCoins} bonus coin credited (${cycleTotalCoins} coins for ${cycleLength} ads).`
        : `Ad verified! +${baseCoins} coins credited (${cycleProgress}/${cycleLength} toward next bonus).`,
  };
}

export function getAdminAdOverview(): AdminAdOverview {
  const settings = getAdSettings();
  const cycleLength = Math.max(2, settings.cycleLength);
  const rewards = state.adRewards ?? [];

  const totalAdsCompleted = rewards.length;
  const totalCoinsDistributed = rewards.reduce((sum, r) => sum + r.totalCoins, 0);
  const totalBonusCoinsDistributed = rewards.reduce((sum, r) => sum + r.bonusCoins, 0);

  const userMap = new Map<string, AdminAdUserSummary>();
  for (const r of rewards) {
    let entry = userMap.get(r.uid);
    if (!entry) {
      const u = state.users[r.uid];
      entry = {
        uid: r.uid,
        displayName: u?.displayName || r.userEmail || r.uid,
        email: u?.email || r.userEmail || '',
        cycleProgress: 0,
        totalCyclesCompleted: 0,
        totalAdsWatched: 0,
        totalCoinsEarnedFromAds: 0,
        lastAdAt: r.createdAt,
      };
      userMap.set(r.uid, entry);
    }
    entry.totalAdsWatched += 1;
    entry.totalCoinsEarnedFromAds += r.totalCoins;
    if (r.createdAt > entry.lastAdAt) {
      entry.lastAdAt = r.createdAt;
    }
  }

  let totalCyclesCompleted = 0;
  for (const entry of userMap.values()) {
    entry.cycleProgress = entry.totalAdsWatched % cycleLength;
    entry.totalCyclesCompleted = Math.floor(entry.totalAdsWatched / cycleLength);
    totalCyclesCompleted += entry.totalCyclesCompleted;
  }

  const users = Array.from(userMap.values()).sort((a, b) =>
    b.lastAdAt.localeCompare(a.lastAdAt),
  );

  return {
    settings,
    monetag: getMonetagConfigStatus(),
    stats: {
      totalAdsCompleted,
      totalCyclesCompleted,
      totalCoinsDistributed,
      totalBonusCoinsDistributed,
      uniqueAdUsers: users.length,
    },
    users,
    rewards: rewards.slice(0, 200),
  };
}

export function getPaymentOrderById(orderId: string): PaymentOrder | null {
  const order = state.orders[orderId];
  return order ? { ...order } : null;
}

// --- Catalog & Settings ---

export function getPackages(includeInactive = false): CoinPackage[] {
  const list = includeInactive ? state.packages : state.packages.filter((p) => p.isActive);
  return [...list].sort((a, b) => a.sortOrder - b.sortOrder);
}

export function upsertPackage(pkg: CoinPackage): CoinPackage {
  const idx = state.packages.findIndex((p) => p.id === pkg.id);
  if (idx >= 0) {
    state.packages[idx] = { ...pkg };
  } else {
    state.packages.push({ ...pkg });
  }
  persist();
  return { ...pkg };
}

export function deletePackage(id: string): boolean {
  const before = state.packages.length;
  state.packages = state.packages.filter((p) => p.id !== id);
  if (state.packages.length !== before) {
    persist();
    return true;
  }
  return false;
}

export function getMergedStories(includeInactive = false): StoryDefinition[] {
  const merged = STORIES.map((base) => {
    const override = state.storyOverrides[base.id];
    return override ? { ...base, ...override } : { ...base };
  });
  return includeInactive ? merged : merged.filter((s) => s.isActive);
}

export function updateStoryOverride(storyId: string, patch: StoryOverride): StoryDefinition | null {
  const canonicalId = normalizeStoryId(storyId);
  const base = STORIES.find((s) => s.id === canonicalId);
  if (!base) return null;
  if (patch.isFeatured === true) {
    for (const s of STORIES) {
      if (s.id !== canonicalId) {
        state.storyOverrides[s.id] = { ...(state.storyOverrides[s.id] ?? {}), isFeatured: false };
      }
    }
  }
  state.storyOverrides[canonicalId] = {
    ...(state.storyOverrides[canonicalId] ?? {}),
    ...patch,
  };
  persist();
  return { ...base, ...state.storyOverrides[canonicalId] };
}

export function getAiSettings(): AiSettings {
  return { ...state.aiSettings };
}

export function updateAiSettings(patch: Partial<AiSettings>): AiSettings {
  state.aiSettings = {
    ...state.aiSettings,
    ...patch,
  };
  persist();
  return { ...state.aiSettings };
}

// --- Admin Operations ---

export function adjustUserCoins(
  targetUid: string,
  delta: number,
  reason: string,
  adminEmail: string,
): { user: LedgerUser; transaction: LedgerTransaction } | null {
  const user = state.users[targetUid];
  if (!user) return null;
  const intDelta = Math.trunc(delta);
  if (intDelta === 0) return null;
  const nextBalance = Math.max(0, user.balance + intDelta);
  const actualDelta = nextBalance - user.balance;
  user.balance = nextBalance;
  const now = new Date().toISOString();

  const tx: LedgerTransaction = {
    id: `tx_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`,
    uid: targetUid,
    userEmail: user.email,
    type: 'admin_adjustment',
    amount: actualDelta,
    balanceAfter: user.balance,
    status: 'completed',
    description: `Admin (${adminEmail}): ${reason}`.slice(0, 200),
    mode: 'system',
    createdAt: now,
  };
  appendTransaction(tx);
  persist();
  return { user: { ...user }, transaction: tx };
}

export function setUserBanned(targetUid: string, banned: boolean): LedgerUser | null {
  const user = state.users[targetUid];
  if (!user) return null;
  if (user.isAdmin && banned) return null;
  user.banned = banned;
  persist();
  return { ...user };
}

export function getAdminOverview() {
  const users = Object.values(state.users).sort((a, b) =>
    b.lastActiveAt.localeCompare(a.lastActiveAt),
  );
  const totalCoinsInCirculation = users.reduce((sum, u) => sum + u.balance, 0);
  const totalMessages = users.reduce((sum, u) => sum + u.totalMessages, 0);

  const visibleOrders = Object.values(state.orders)
    .filter((o) => o.status === 'pending' || o.status === 'successful' || o.status === 'failed')
    .sort((a, b) =>
      (b.paidAt || b.failedAt || b.createdAt).localeCompare(a.paidAt || a.failedAt || a.createdAt),
    );

  const successfulList = visibleOrders.filter((o) => o.status === 'successful');
  const pendingList = visibleOrders.filter((o) => o.status === 'pending');
  const failedList = visibleOrders.filter((o) => o.status === 'failed');

  const totalRevenueInr = successfulList.reduce((sum, o) => sum + o.priceInr, 0);
  const totalCoinsCredited = successfulList.reduce((sum, o) => sum + o.coins, 0);

  const paymentOrders = visibleOrders.slice(0, 200).map((o) => ({
    orderId: o.orderId,
    uid: o.uid,
    userName: o.userName || state.users[o.uid]?.displayName || '',
    userEmail: o.userEmail || state.users[o.uid]?.email || '',
    packageId: o.packageId,
    packageName: o.packageName,
    priceInr: o.priceInr,
    coins: o.coins,
    currency: o.currency,
    provider: o.provider,
    gatewayOrderId: o.gatewayOrderId || '',
    gatewayPaymentId: o.gatewayPaymentId || '',
    ...(o.utr ? { utr: o.utr } : {}),
    paymentMethod: o.paymentMethod || '',
    status: o.status as 'pending' | 'successful' | 'failed',
    failureReason: o.failureReason || '',
    createdAt: o.createdAt,
    paidAt: o.paidAt || '',
    failedAt: o.failedAt || '',
  }));

  return {
    stats: {
      totalUsers: users.length,
      totalMessages,
      totalCoinsInCirculation,
      successfulPayments: successfulList.length,
      totalRevenueInr,
      totalCoinsCredited,
      pendingPayments: pendingList.length,
      failedPayments: failedList.length,
    },
    users,
    paymentOrders,
    transactions: state.transactions.slice(0, 200),
    packages: getPackages(true),
    stories: getMergedStories(true),
    aiSettings: getAiSettings(),
    directUpi: getPublicDirectUpiConfig(),
  };
}
