import type { AiSettings, CoinPackage, LanguageCode, StoryRelationships } from '../shared/catalog';
import type {
  AdRewardSettings,
  AdSessionResponse,
  MonetagConfigStatus,
  AdminAdOverview,
  AdminLockStatus,
  AdminOverview,
  DirectUpiOrderResponse,
  PublicConfig,
  QuotaReminder,
  RelationshipChange,
  UserAdStatus,
  WalletState,
} from '../types';
import { auth } from './firebase';

export class ApiError extends Error {
  status: number;
  code?: string;
  balance?: number;
  required?: number;
  totalMessages?: number;
  hasRecharged?: boolean;

  constructor(
    message: string,
    status: number,
    extra?: {
      code?: string;
      balance?: number;
      required?: number;
      totalMessages?: number;
      hasRecharged?: boolean;
    },
  ) {
    super(message);
    this.status = status;
    this.code = extra?.code;
    this.balance = extra?.balance;
    this.required = extra?.required;
    this.totalMessages = extra?.totalMessages;
    this.hasRecharged = extra?.hasRecharged;
  }
}

// Held strictly in JS memory (never persisted to localStorage or sessionStorage).
let adminUnlockToken: string | null = null;

export function clearAdminUnlockToken(): void {
  adminUnlockToken = null;
}

async function getAuthHeaders(): Promise<Record<string, string>> {
  const user = auth.currentUser;
  if (!user) {
    throw new ApiError('Please sign in to continue.', 401);
  }
  const token = await user.getIdToken();
  return {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${token}`,
  };
}

async function getAdminHeaders(): Promise<Record<string, string>> {
  const headers = await getAuthHeaders();
  if (adminUnlockToken) {
    headers['X-Admin-Unlock'] = adminUnlockToken;
  }
  return headers;
}

async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  const method = (init?.method ?? 'GET').toUpperCase();
  const isRetryableGet = method === 'GET' || method === 'HEAD';
  const maxAttempts = isRetryableGet ? 3 : 1;

  let response: Response | null = null;
  let lastError: unknown;

  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    try {
      response = await fetch(url, init);
      break;
    } catch (err) {
      lastError = err;
      const aborted = init?.signal?.aborted === true;
      const isNetworkTypeError = err instanceof TypeError;
      if (aborted || !isRetryableGet || !isNetworkTypeError || attempt === maxAttempts - 1) {
        throw err;
      }
      await new Promise((resolve) => window.setTimeout(resolve, 600 * (attempt + 1)));
    }
  }

  if (!response) {
    throw lastError instanceof Error ? lastError : new Error('Network request failed.');
  }

  const text = await response.text();
  let data: Record<string, unknown> = {};
  try {
    data = text ? (JSON.parse(text) as Record<string, unknown>) : {};
  } catch {
    data = { error: 'Unexpected server response.' };
  }
  if (!response.ok) {
    throw new ApiError(
      typeof data.error === 'string'
        ? data.error
        : typeof data.message === 'string'
          ? data.message
          : 'Request failed.',
      response.status,
      {
        code: typeof data.code === 'string' ? data.code : undefined,
        balance: typeof data.balance === 'number' ? data.balance : undefined,
        required: typeof data.required === 'number' ? data.required : undefined,
        totalMessages: typeof data.totalMessages === 'number' ? data.totalMessages : undefined,
        hasRecharged: typeof data.hasRecharged === 'boolean' ? data.hasRecharged : undefined,
      },
    );
  }
  return data as T;
}

export function fetchPublicConfig(): Promise<PublicConfig> {
  return requestJson<PublicConfig>('/api/config', { cache: 'no-store' });
}

export async function fetchWallet(): Promise<WalletState> {
  const headers = await getAuthHeaders();
  return requestJson<WalletState>('/api/wallet', { headers, cache: 'no-store' });
}

export interface ChatTurnResponse {
  storyId?: string;
  narration: string;
  messages: { speaker: string; text: string }[];
  mood: string;
  sceneLocation: string;
  friendLinesAdded: number;
  balance: number;
  deducted: number;
  totalMessages: number;
  hasRecharged: boolean;
  freeChatQuota: number;
  quotaReminder: QuotaReminder | null;
  relationships: StoryRelationships;
  relationshipChanges: RelationshipChange[];
}

export interface ChatTurnPayload {
  storyId: string;
  language: LanguageCode;
  message: string;
  readerName?: string;
  friendLinesUsed: number;
  currentMood?: string;
  currentLocation?: string;
  history: { role: 'user' | 'character' | 'narration'; speaker: string; text: string }[];
}

export type ChatStreamEvent =
  | { type: 'start'; storyId: string }
  | { type: 'reset' }
  | { type: 'narration_delta'; index: number; delta: string }
  | { type: 'narration_end'; index: number }
  | { type: 'message_start'; index: number; speaker: string }
  | { type: 'message_delta'; index: number; delta: string }
  | { type: 'message_end'; index: number };

export async function sendChatTurn(payload: ChatTurnPayload): Promise<ChatTurnResponse> {
  const headers = await getAuthHeaders();
  return requestJson<ChatTurnResponse>('/api/chat', {
    method: 'POST',
    headers,
    body: JSON.stringify(payload),
  });
}

function buildApiErrorFromRecord(data: Record<string, unknown>, fallbackStatus: number): ApiError {
  return new ApiError(
    typeof data.error === 'string'
      ? data.error
      : typeof data.message === 'string'
        ? data.message
        : 'Request failed.',
    typeof data.status === 'number' ? data.status : fallbackStatus,
    {
      code: typeof data.code === 'string' ? data.code : undefined,
      balance: typeof data.balance === 'number' ? data.balance : undefined,
      required: typeof data.required === 'number' ? data.required : undefined,
      totalMessages: typeof data.totalMessages === 'number' ? data.totalMessages : undefined,
      hasRecharged: typeof data.hasRecharged === 'boolean' ? data.hasRecharged : undefined,
    },
  );
}

export async function streamChatTurn(
  payload: ChatTurnPayload,
  onEvent: (event: ChatStreamEvent) => void,
  externalSignal?: AbortSignal,
): Promise<ChatTurnResponse> {
  const headers = await getAuthHeaders();
  const controller = new AbortController();
  let timedOut = false;

  const onExternalAbort = () => controller.abort();
  if (externalSignal) {
    if (externalSignal.aborted) {
      controller.abort();
      const err = new Error('Request cancelled.');
      err.name = 'AbortError';
      throw err;
    }
    externalSignal.addEventListener('abort', onExternalAbort, { once: true });
  }

  let idleTimer: number | null = window.setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, 22_000);

  const resetIdleTimer = () => {
    if (idleTimer !== null) {
      window.clearTimeout(idleTimer);
    }
    idleTimer = window.setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, 22_000);
  };

  try {
    const response = await fetch('/api/chat/stream', {
      method: 'POST',
      headers: {
        ...headers,
        Accept: 'text/event-stream',
      },
      body: JSON.stringify(payload),
      signal: controller.signal,
    });

    if (!response.ok) {
      const text = await response.text();
      let data: Record<string, unknown> = {};
      try {
        data = text ? (JSON.parse(text) as Record<string, unknown>) : {};
      } catch {
        data = { error: 'Unexpected server response.' };
      }
      throw buildApiErrorFromRecord(data, response.status);
    }

    if (!response.body) {
      // Fallback if browser environment omits ReadableStream
      return await sendChatTurn(payload);
    }

    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    let finalResponse: ChatTurnResponse | null = null;

    const processFrame = (rawFrame: string) => {
      const frame = rawFrame.replace(/\r/g, '').trim();
      if (!frame) return;
      let eventName = 'message';
      const dataLines: string[] = [];
      for (const line of frame.split('\n')) {
        if (line.startsWith(':')) continue;
        if (line.startsWith('event:')) {
          eventName = line.slice(6).trim();
        } else if (line.startsWith('data:')) {
          dataLines.push(line.slice(5).trimStart());
        }
      }
      if (dataLines.length === 0) return;
      let parsed: Record<string, unknown> = {};
      try {
        parsed = JSON.parse(dataLines.join('\n')) as Record<string, unknown>;
      } catch {
        return;
      }

      if (eventName === 'error') {
        throw buildApiErrorFromRecord(parsed, 502);
      }
      if (eventName === 'done') {
        finalResponse = parsed as unknown as ChatTurnResponse;
        return;
      }
      if (
        eventName === 'start' ||
        eventName === 'reset' ||
        eventName === 'narration_delta' ||
        eventName === 'narration_end' ||
        eventName === 'message_start' ||
        eventName === 'message_delta' ||
        eventName === 'message_end'
      ) {
        onEvent({ ...parsed, type: eventName } as unknown as ChatStreamEvent);
      }
    };

    try {
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        resetIdleTimer();
        buffer += decoder.decode(value, { stream: true });
        let sepIdx = buffer.indexOf('\n\n');
        while (sepIdx !== -1) {
          const frame = buffer.slice(0, sepIdx);
          buffer = buffer.slice(sepIdx + 2);
          processFrame(frame);
          sepIdx = buffer.indexOf('\n\n');
        }
      }
      buffer += decoder.decode();
      if (buffer.trim().length > 0) {
        processFrame(buffer);
      }
    } finally {
      reader.releaseLock();
    }

    if (!finalResponse) {
      throw new ApiError(
        'Connection ended before the reply finished. No coins were deducted.',
        502,
      );
    }

    return finalResponse;
  } catch (err) {
    if (timedOut) {
      throw new ApiError(
        'The reply took too long and timed out. No coins were deducted. Please try again.',
        504,
        { code: 'TIMEOUT' },
      );
    }
    throw err;
  } finally {
    if (idleTimer !== null) {
      window.clearTimeout(idleTimer);
    }
    if (externalSignal) {
      externalSignal.removeEventListener('abort', onExternalAbort);
    }
  }
}

export async function resetStoryRelationships(
  storyId: string,
): Promise<{ relationships: StoryRelationships }> {
  const headers = await getAuthHeaders();
  return requestJson<{ relationships: StoryRelationships }>(
    `/api/stories/${encodeURIComponent(storyId)}/reset-relationships`,
    {
      method: 'POST',
      headers,
    },
  );
}

export async function fetchPaymentOrderStatus(orderId: string): Promise<{
  orderId: string;
  status: 'pending' | 'successful' | 'failed' | 'cancelled' | 'expired';
  coins: number;
  priceInr: number;
  gatewayPaymentId: string;
  paidAt: string;
  failedAt: string;
  failureReason: string;
}> {
  const headers = await getAuthHeaders();
  return requestJson(`/api/payments/orders/${encodeURIComponent(orderId)}`, {
    headers,
    cache: 'no-store',
  });
}

export async function createDirectUpiIntent(packageId: string): Promise<DirectUpiOrderResponse> {
  const headers = await getAuthHeaders();
  return requestJson<DirectUpiOrderResponse>('/api/payments/upi-intent/create', {
    method: 'POST',
    headers,
    body: JSON.stringify({ packageId }),
  });
}

export async function submitDirectUpiReference(
  orderId: string,
  utr: string,
): Promise<{
  ok: boolean;
  orderId: string;
  utr: string;
  status: 'pending';
  coinsCredited: 0;
  message: string;
}> {
  const headers = await getAuthHeaders();
  return requestJson('/api/payments/upi-intent/submit-reference', {
    method: 'POST',
    headers,
    body: JSON.stringify({ orderId, utr }),
  });
}

export async function fetchAdStatus(): Promise<{
  adStatus: UserAdStatus;
  monetag: MonetagConfigStatus;
}> {
  const headers = await getAuthHeaders();
  return requestJson('/api/ads/status', { headers, cache: 'no-store' });
}

export async function createAdSession(): Promise<AdSessionResponse> {
  const headers = await getAuthHeaders();
  return requestJson<AdSessionResponse>('/api/ads/create-session', {
    method: 'POST',
    headers,
  });
}

// --- Admin Lock & Dashboard APIs ---

export async function fetchAdminLockStatus(): Promise<AdminLockStatus> {
  const headers = await getAdminHeaders();
  const status = await requestJson<AdminLockStatus>('/api/admin/lock-status', { headers });
  if (!status.unlocked) {
    clearAdminUnlockToken();
  }
  return status;
}

export async function setupAdminSecret(secretCode: string): Promise<AdminLockStatus> {
  const headers = await getAuthHeaders();
  const res = await requestJson<{
    ok: boolean;
    unlocked: boolean;
    unlockToken: string;
    source: 'claimed';
  }>('/api/admin/setup-secret', {
    method: 'POST',
    headers,
    body: JSON.stringify({ secretCode }),
  });
  adminUnlockToken = res.unlockToken;
  return { configured: true, source: res.source, unlocked: true };
}

export async function unlockAdminPanel(secretCode: string): Promise<AdminLockStatus> {
  const headers = await getAuthHeaders();
  const res = await requestJson<{
    ok: boolean;
    unlocked: boolean;
    unlockToken: string;
    source: 'env' | 'claimed';
  }>('/api/admin/unlock', {
    method: 'POST',
    headers,
    body: JSON.stringify({ secretCode }),
  });
  adminUnlockToken = res.unlockToken;
  return { configured: true, source: res.source, unlocked: true };
}

export async function lockAdminPanel(): Promise<void> {
  try {
    if (auth.currentUser) {
      const headers = await getAdminHeaders();
      await requestJson('/api/admin/lock', { method: 'POST', headers });
    }
  } finally {
    clearAdminUnlockToken();
  }
}

async function requestAdminJson<T>(url: string, init?: Omit<RequestInit, 'headers'>): Promise<T> {
  const headers = await getAdminHeaders();
  try {
    return await requestJson<T>(url, { ...init, headers });
  } catch (err) {
    if (err instanceof ApiError && err.status === 423) {
      clearAdminUnlockToken();
    }
    throw err;
  }
}

export function fetchAdminOverview(): Promise<AdminOverview> {
  return requestAdminJson<AdminOverview>('/api/admin/overview');
}

export function adminAdjustCoins(uid: string, delta: number, reason: string) {
  return requestAdminJson(`/api/admin/users/${encodeURIComponent(uid)}/adjust-coins`, {
    method: 'POST',
    body: JSON.stringify({ delta, reason }),
  });
}

export function adminSetUserBanned(uid: string, banned: boolean) {
  return requestAdminJson(`/api/admin/users/${encodeURIComponent(uid)}`, {
    method: 'PATCH',
    body: JSON.stringify({ banned }),
  });
}

export function adminUpsertPackage(pkg: CoinPackage) {
  return requestAdminJson('/api/admin/packages', {
    method: 'POST',
    body: JSON.stringify(pkg),
  });
}

export function adminDeletePackage(id: string) {
  return requestAdminJson(`/api/admin/packages/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  });
}

export function adminUpdateStory(
  id: string,
  patch: Partial<{
    title: string;
    subtitle: string;
    synopsis: string;
    genre: string;
    setting: string;
    isFeatured: boolean;
    isActive: boolean;
    friendMaxLines: number;
  }>,
) {
  return requestAdminJson(`/api/admin/stories/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: JSON.stringify(patch),
  });
}

export function adminUpdateAiSettings(patch: Partial<AiSettings>) {
  return requestAdminJson('/api/admin/ai-settings', {
    method: 'PATCH',
    body: JSON.stringify(patch),
  });
}

export function fetchAdminAdsOverview(): Promise<AdminAdOverview> {
  return requestAdminJson<AdminAdOverview>('/api/admin/ads');
}

export function adminUpdateAdSettings(
  patch: Partial<AdRewardSettings>,
): Promise<{ settings: AdRewardSettings; overview: AdminAdOverview }> {
  return requestAdminJson('/api/admin/ads/settings', {
    method: 'PATCH',
    body: JSON.stringify(patch),
  });
}
