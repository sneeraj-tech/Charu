import crypto from 'node:crypto';
import { MONETAG_CONFIG_DEFAULTS } from '../src/shared/catalog.ts';
import type { MonetagConfigStatus } from '../src/types.ts';

export const MONETAG_ZONE_ID_RE = /^\d{4,12}$/;
export const MONETAG_SESSION_ID_RE = /^[A-Za-z0-9_\-]{6,80}$/;

const ALLOWED_MONETAG_SDK_URL = 'https://libtl.com/sdk.js';

function isAllowedMonetagSdkUrl(value: string): boolean {
  try {
    const parsed = new URL(value);
    return (
      parsed.protocol === 'https:' &&
      parsed.hostname.toLowerCase() === 'libtl.com' &&
      parsed.pathname === '/sdk.js'
    );
  } catch {
    return false;
  }
}

export function getMonetagZoneId(): string {
  const fromEnv = process.env.MONETAG_ZONE_ID?.trim() ?? '';
  if (fromEnv && MONETAG_ZONE_ID_RE.test(fromEnv)) {
    return fromEnv;
  }
  return MONETAG_CONFIG_DEFAULTS.defaultZoneId;
}

export function isMonetagZoneConfigured(): boolean {
  const zoneId = getMonetagZoneId();
  return MONETAG_ZONE_ID_RE.test(zoneId);
}

export function getMonetagSdkUrl(): string {
  const fromEnv = process.env.MONETAG_SDK_URL?.trim() ?? '';
  if (fromEnv && isAllowedMonetagSdkUrl(fromEnv)) {
    return ALLOWED_MONETAG_SDK_URL;
  }
  return MONETAG_CONFIG_DEFAULTS.defaultSdkUrl;
}

export function getMonetagPostbackUrl(): string {
  const rawAppUrl = process.env.APP_URL?.trim();
  if (rawAppUrl && rawAppUrl !== 'MY_APP_URL') {
    try {
      const u = new URL(rawAppUrl);
      if (u.protocol === 'https:' || u.protocol === 'http:') {
        return `${u.origin}/api/ads/monetag/postback`;
      }
    } catch {
      // Fallback to relative path
    }
  }
  return '/api/ads/monetag/postback';
}

function getConfiguredPostbackSecret(): string {
  return process.env.MONETAG_POSTBACK_SECRET?.trim() ?? '';
}

export function isMonetagPostbackSecretConfigured(): boolean {
  return getConfiguredPostbackSecret().length >= 16;
}

export function verifyMonetagPostbackSecret(providedSecret: string): boolean {
  const expected = getConfiguredPostbackSecret();
  if (expected.length < 16 || !providedSecret) return false;
  const expectedHash = crypto.createHash('sha256').update(expected, 'utf8').digest();
  const providedHash = crypto.createHash('sha256').update(providedSecret, 'utf8').digest();
  return crypto.timingSafeEqual(expectedHash, providedHash);
}

export function getMonetagConfigStatus(): MonetagConfigStatus {
  const zoneId = getMonetagZoneId();
  const zoneConfigured = MONETAG_ZONE_ID_RE.test(zoneId);
  const postbackSecretConfigured = isMonetagPostbackSecretConfigured();

  return {
    zoneId,
    zoneConfigured,
    sdkUrl: getMonetagSdkUrl(),
    postbackUrl: getMonetagPostbackUrl(),
    postbackSecretConfigured,
    platformNote:
      'Monetag Rewarded Video SDK loads strictly on-demand when the user explicitly taps "Watch Ad". No ads ever load or play automatically on launch or navigation. Coins credit only after the signed S2S postback confirms a valued completion.',
  };
}

export interface VerifiedMonetagPostback {
  ok: true;
  ignored: false;
  ymid: string;
  transactionId: string;
  zoneId: string;
  eventType: string;
  estimatedPrice?: string;
}

export interface IgnoredMonetagPostback {
  ok: true;
  ignored: true;
  reason: string;
}

export interface FailedMonetagPostback {
  ok: false;
  status: number;
  error: string;
}

export function verifyMonetagPostback(
  query: Record<string, unknown>,
): VerifiedMonetagPostback | IgnoredMonetagPostback | FailedMonetagPostback {
  const readParam = (name: string): string => {
    const val = query[name];
    if (typeof val === 'string') return val.trim();
    if (Array.isArray(val) && typeof val[0] === 'string') return val[0].trim();
    return '';
  };

  if (!isMonetagPostbackSecretConfigured()) {
    return {
      ok: false,
      status: 503,
      error: 'MONETAG_POSTBACK_SECRET is not configured on the server.',
    };
  }

  const secret = readParam('secret');
  if (!verifyMonetagPostbackSecret(secret)) {
    return { ok: false, status: 403, error: 'Invalid Monetag postback secret.' };
  }

  const ymid = readParam('ymid');
  if (!ymid || !MONETAG_SESSION_ID_RE.test(ymid)) {
    return { ok: false, status: 400, error: 'Missing or invalid ymid session identifier.' };
  }

  const rewardEventType = readParam('reward_event_type').toLowerCase();
  if (rewardEventType !== 'valued') {
    // Respond 200 OK for non-valued events so Monetag stops retrying them.
    return {
      ok: true,
      ignored: true,
      reason: `Event ignored because reward_event_type is "${rewardEventType || 'missing'}".`,
    };
  }

  const configuredZoneId = getMonetagZoneId();
  const zoneId = readParam('zone_id') || configuredZoneId;
  if (zoneId !== configuredZoneId) {
    return { ok: false, status: 403, error: 'Zone ID mismatch.' };
  }

  const eventTypeRaw = readParam('event_type').toLowerCase();
  const eventType = eventTypeRaw && /^[a-z0-9_\-]{1,32}$/.test(eventTypeRaw)
    ? eventTypeRaw
    : 'impression';

  const rawTxId = readParam('event_id') || readParam('transaction_id');
  const transactionId =
    rawTxId && /^[A-Za-z0-9_\-:.]{6,160}$/.test(rawTxId) ? rawTxId : `monetag_${ymid}`;

  const rawPrice = readParam('estimated_price');
  const estimatedPrice =
    rawPrice && /^\d{1,8}(\.\d{1,8})?$/.test(rawPrice) ? rawPrice : undefined;

  return {
    ok: true,
    ignored: false,
    ymid,
    transactionId,
    zoneId,
    eventType,
    estimatedPrice,
  };
}
