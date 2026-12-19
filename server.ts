import 'dotenv/config';
import express from 'express';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { getApp, getApps, initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { z } from 'zod';
import { StoryTimeoutError, generateStoryReply } from './server/gemini.ts';
import type { StoryStreamEvent } from './server/gemini.ts';
import {
  getMonetagConfigStatus,
  verifyMonetagPostback,
} from './server/monetag.ts';
import {
  adjustUserCoins,
  claimAdminSecretCode,
  commitChatTurn,
  createAdRewardSession,
  createDirectUpiIntentOrder,
  ensureUser,
  getAdSessionByYmid,
  getAdSettings,
  getAdminAdOverview,
  getAdminOverview,
  getAdminSecretState,
  getAiSettings,
  getMergedStories,
  getPackages,
  getPaymentOrderById,
  getPublicDirectUpiConfig,
  getStoryRelationships,
  getUser,
  getUserAdStatus,
  getUserPaymentHistory,
  getUserRelationships,
  getUserTransactions,
  hasUserRecharged,
  isUserAdmin,
  processVerifiedAdReward,
  resetStoryRelationshipsInLedger,
  setUserBanned,
  submitDirectUpiReference,
  updateAdSettings,
  updateAiSettings,
  updateStoryOverride,
  verifyAdminSecretCode,
  withUserLock,
} from './server/ledger.ts';
import { clearStoryEngineCache, resolveStoryEngine } from './server/storyEngines/registry.ts';
import { UPI_UTR_RE, normalizeStoryId } from './src/shared/catalog.ts';
import type { NextFunction, Request, Response } from 'express';

// Load Firebase projectId solely for verifying ID tokens (no IAM required).
const firebaseConfigPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
const firebaseConfig = JSON.parse(fs.readFileSync(firebaseConfigPath, 'utf8')) as {
  projectId: string;
};

if (!firebaseConfig.projectId || firebaseConfig.projectId === 'remixed-project-id') {
  throw new Error('Firebase is not configured. Missing valid projectId in firebase-applet-config.json.');
}

const adminApp = getApps().length
  ? getApp()
  : initializeApp({ projectId: firebaseConfig.projectId });
const adminAuth = getAuth(adminApp);

interface AuthenticatedUser {
  uid: string;
  email: string;
  displayName: string;
  emailVerified: boolean;
  isAdmin: boolean;
}

interface AuthedRequest extends Request {
  user?: AuthenticatedUser;
}

// Simple per-key sliding window rate limiter
function createRateLimiter(maxRequests: number, windowMs: number) {
  const hits = new Map<string, number[]>();
  return (key: string): boolean => {
    const now = Date.now();
    const recent = (hits.get(key) ?? []).filter((t) => now - t < windowMs);
    if (recent.length >= maxRequests) {
      hits.set(key, recent);
      return false;
    }
    recent.push(now);
    hits.set(key, recent);
    return true;
  };
}

const chatLimiter = createRateLimiter(25, 60_000);
const paymentLimiter = createRateLimiter(15, 60_000);
const adSessionLimiter = createRateLimiter(15, 60_000);
const adminLimiter = createRateLimiter(120, 60_000);
const adminUnlockLimiter = createRateLimiter(8, 5 * 60_000);

const ADMIN_UNLOCK_TTL_MS = 30 * 60_000;
const adminUnlockSessions = new Map<string, { uid: string; email: string; expiresAt: number }>();

function hashUnlockToken(token: string): string {
  return crypto.createHash('sha256').update(token, 'utf8').digest('hex');
}

function pruneExpiredAdminSessions(): void {
  const now = Date.now();
  for (const [key, session] of adminUnlockSessions.entries()) {
    if (session.expiresAt <= now) {
      adminUnlockSessions.delete(key);
    }
  }
}

function issueAdminUnlockToken(uid: string, email: string): { token: string; expiresAt: string } {
  pruneExpiredAdminSessions();
  // Limit active sessions per admin account
  for (const [key, session] of adminUnlockSessions.entries()) {
    if (session.uid === uid) {
      adminUnlockSessions.delete(key);
    }
  }
  const token = crypto.randomBytes(32).toString('hex');
  const expiresAtMs = Date.now() + ADMIN_UNLOCK_TTL_MS;
  adminUnlockSessions.set(hashUnlockToken(token), { uid, email, expiresAt: expiresAtMs });
  return { token, expiresAt: new Date(expiresAtMs).toISOString() };
}

function readAdminUnlockHeader(req: Request): string | null {
  const raw = req.headers['x-admin-unlock'];
  const value = Array.isArray(raw) ? raw[0] : raw;
  if (!value) return null;
  const trimmed = value.trim();
  if (!/^[a-f0-9]{64}$/.test(trimmed)) return null;
  return trimmed;
}

function hasValidAdminUnlock(req: AuthedRequest): boolean {
  if (!req.user) return false;
  const token = readAdminUnlockHeader(req);
  if (!token) return false;
  const hashed = hashUnlockToken(token);
  const session = adminUnlockSessions.get(hashed);
  if (!session) return false;
  if (session.expiresAt <= Date.now()) {
    adminUnlockSessions.delete(hashed);
    return false;
  }
  return session.uid === req.user.uid;
}

async function requireAuth(req: AuthedRequest, res: Response, next: NextFunction): Promise<void> {
  try {
    const header = req.headers.authorization;
    if (!header || !header.startsWith('Bearer ')) {
      res.status(401).json({ error: 'Authentication required. Please sign in.' });
      return;
    }
    const token = header.slice('Bearer '.length).trim();
    if (!token || token.length > 8192) {
      res.status(401).json({ error: 'Invalid authentication token.' });
      return;
    }

    const decoded = await adminAuth.verifyIdToken(token);
    const email = decoded.email ?? '';
    const emailVerified = decoded.email_verified === true;
    if (!emailVerified) {
      res.status(403).json({ error: 'Verified email address is required.' });
      return;
    }

    const displayName = typeof decoded.name === 'string' ? decoded.name : email.split('@')[0] || 'Reader';
    const ledgerUser = ensureUser(decoded.uid, email, displayName, emailVerified);

    req.user = {
      uid: decoded.uid,
      email,
      displayName: ledgerUser.displayName,
      emailVerified,
      isAdmin: isUserAdmin(decoded.uid, email, emailVerified),
    };
    next();
  } catch (err) {
    console.error('Token verification failed:', err instanceof Error ? err.message : err);
    res.status(401).json({ error: 'Session expired or invalid. Please sign in again.' });
  }
}

function requireAdmin(req: AuthedRequest, res: Response, next: NextFunction): void {
  res.setHeader('Cache-Control', 'no-store');
  if (!req.user || !req.user.isAdmin) {
    res.status(403).json({ error: 'Admin access required.' });
    return;
  }
  if (!adminLimiter(req.user.uid)) {
    res.status(429).json({ error: 'Too many admin requests. Please slow down.' });
    return;
  }
  next();
}

function requireAdminUnlock(req: AuthedRequest, res: Response, next: NextFunction): void {
  if (!hasValidAdminUnlock(req)) {
    res.status(423).json({
      error: 'Admin panel is locked. Enter your secret code to continue.',
      code: 'ADMIN_LOCKED',
    });
    return;
  }
  next();
}

const idSchema = z.string().min(1).max(64).regex(/^[a-zA-Z0-9_\-]+$/);

const chatRequestSchema = z.object({
  storyId: idSchema,
  language: z.enum(['hi', 'en']),
  message: z.string().trim().min(1).max(600),
  readerName: z.string().trim().min(1).max(40).optional(),
  friendLinesUsed: z.number().int().min(0).max(50),
  currentMood: z.string().trim().max(32).optional(),
  currentLocation: z.string().trim().max(80).optional(),
  history: z
    .array(
      z.object({
        role: z.enum(['user', 'character', 'narration']),
        speaker: z.string().min(1).max(32),
        text: z.string().min(1).max(1600),
      }),
    )
    .max(40),
});

const createUpiOrderSchema = z
  .object({
    packageId: idSchema,
  })
  .strict();

const adminSetupSecretSchema = z.object({
  secretCode: z
    .string()
    .trim()
    .min(6, 'Secret code must be at least 6 characters.')
    .max(64, 'Secret code must be 64 characters or fewer.'),
});

const adminUnlockSchema = z.object({
  secretCode: z.string().trim().min(1, 'Enter your admin secret code.').max(64),
});

const adjustCoinsSchema = z.object({
  delta: z.number().int().min(-100000).max(100000).refine((v) => v !== 0, 'Delta must be non-zero'),
  reason: z.string().trim().min(3).max(140),
});

const banUserSchema = z.object({
  banned: z.boolean(),
});

const submitUpiReferenceSchema = z
  .object({
    orderId: z.string().min(6).max(64).regex(/^[A-Za-z0-9_\-]+$/),
    utr: z.string().trim().regex(UPI_UTR_RE, 'Enter a valid 12-digit UPI UTR / reference number.'),
  })
  .strict();

const adSettingsPatchSchema = z
  .object({
    enabled: z.boolean().optional(),
    cycleLength: z.number().int().min(2).max(20).optional(),
    rewardPerAd: z.number().int().min(1).max(100).optional(),
    fifthAdBonus: z.number().int().min(0).max(100).optional(),
  })
  .strict();

const storyPatchSchema = z.object({
  title: z.string().trim().min(1).max(80).optional(),
  subtitle: z.string().trim().max(140).optional(),
  synopsis: z.string().trim().max(800).optional(),
  genre: z.string().trim().max(40).optional(),
  setting: z.string().trim().max(80).optional(),
  isFeatured: z.boolean().optional(),
  isActive: z.boolean().optional(),
  friendMaxLines: z.number().int().min(0).max(30).optional(),
});

const aiSettingsPatchSchema = z.object({
  model: z.enum(['gemini-4-hydrogen', 'gemini-3.5-flash-lite']).optional(),
  thinkingLevel: z.enum(['minimal', 'low', 'medium', 'high']).optional(),
  costPerMessage: z.number().int().min(0).max(500).optional(),
  welcomeBonusCoins: z.number().int().min(0).max(10000).optional(),
  freeChatQuota: z.number().int().min(1).max(500).optional(),
  friendMaxLines: z.number().int().min(0).max(30).optional(),
  customSystemNote: z.string().trim().max(600).optional(),
});

function mapGeminiError(
  err: unknown,
  balance: number,
): { status: number; body: Record<string, unknown> } {
  const rawMessage = err instanceof Error ? err.message : 'Story generation failed.';
  const status = (err as { status?: number })?.status;
  if (rawMessage.includes('GEMINI_API_KEY')) {
    return {
      status: 503,
      body: {
        error: 'AI service is not configured yet. No coins were deducted.',
        deducted: false,
        balance,
      },
    };
  }
  if (err instanceof StoryTimeoutError) {
    return {
      status: 504,
      body: {
        error: 'The reply took too long and timed out. No coins were deducted. Please try again.',
        code: 'TIMEOUT',
        deducted: false,
        balance,
      },
    };
  }
  if (status === 429) {
    return {
      status: 429,
      body: {
        error: 'AI service is momentarily busy. No coins were deducted. Please try again.',
        deducted: false,
        balance,
      },
    };
  }
  if (status === 403 || status === 400) {
    return {
      status: 502,
      body: {
        error: 'AI service rejected the request. No coins were deducted.',
        deducted: false,
        balance,
      },
    };
  }
  if (rawMessage.includes('Devanagari')) {
    return {
      status: 502,
      body: {
        error: 'Could not generate clean Roman Hindi just now. No coins were deducted. Please retry.',
        deducted: false,
        balance,
      },
    };
  }
  return {
    status: 502,
    body: {
      error: 'Could not reach the story engine right now. No coins were deducted.',
      deducted: false,
      balance,
    },
  };
}

async function startServer(): Promise<void> {
  const app = express();
  app.set('trust proxy', 1);

  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    next();
  });

  app.use(express.json({ limit: '64kb' }));

  // Public catalog & non-secret configuration
  app.get('/api/config', (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const aiSettings = getAiSettings();
    res.json({
      stories: getMergedStories(false),
      packages: getPackages(false),
      aiPublic: {
        costPerMessage: aiSettings.costPerMessage,
        welcomeBonusCoins: aiSettings.welcomeBonusCoins,
        freeChatQuota: aiSettings.freeChatQuota,
        friendMaxLines: aiSettings.friendMaxLines,
        model: aiSettings.model,
      },
      directUpi: getPublicDirectUpiConfig(),
      monetag: getMonetagConfigStatus(),
      adSettings: getAdSettings(),
    });
  });

  // Authenticated wallet, transactions, recharge requests, quota, ad progress & per-story relationship meters
  app.get('/api/wallet', requireAuth, (req: AuthedRequest, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    const user = req.user!;
    const ledgerUser = getUser(user.uid);
    if (!ledgerUser) {
      res.status(404).json({ error: 'Wallet not found.' });
      return;
    }
    const aiSettings = getAiSettings();
    res.json({
      balance: ledgerUser.balance,
      totalMessages: ledgerUser.totalMessages,
      banned: ledgerUser.banned,
      isAdmin: user.isAdmin,
      costPerMessage: aiSettings.costPerMessage,
      hasRecharged: hasUserRecharged(user.uid),
      freeChatQuota: aiSettings.freeChatQuota,
      relationships: getUserRelationships(user.uid),
      transactions: getUserTransactions(user.uid, 50),
      paymentOrders: getUserPaymentHistory(user.uid, 50),
      adStatus: getUserAdStatus(user.uid),
    });
  });

  // Monetag Rewarded Video Ads (manual trigger only, S2S postback-verified, unlimited 5-ad bonus cycles)
  app.get('/api/ads/status', requireAuth, (req: AuthedRequest, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      adStatus: getUserAdStatus(req.user!.uid),
      monetag: getMonetagConfigStatus(),
    });
  });

  app.post('/api/ads/create-session', requireAuth, async (req: AuthedRequest, res: Response) => {
    const user = req.user!;
    if (!adSessionLimiter(user.uid)) {
      res.status(429).json({ error: 'Too many ad session requests. Please wait a moment.' });
      return;
    }
    await withUserLock(user.uid, async () => {
      const created = createAdRewardSession(user.uid);
      if (!created.ok) {
        const failed = created as { ok: false; status: number; error: string };
        res.status(failed.status).json({ error: failed.error });
        return;
      }
      res.status(201).json({
        sessionId: created.sessionId,
        ymid: created.ymid,
        userId: created.userId,
        zoneId: created.zoneId,
        sdkUrl: created.sdkUrl,
        rewardPerAd: created.rewardPerAd,
        cycleLength: created.cycleLength,
        fifthAdBonus: created.fifthAdBonus,
        cycleProgress: created.cycleProgress,
        expiresAt: created.expiresAt,
      });
    });
  });

  app.get('/api/ads/monetag/postback', async (req: Request, res: Response) => {
    const verification = verifyMonetagPostback(req.query as Record<string, unknown>);
    if (!verification.ok) {
      const failed = verification as { ok: false; status: number; error: string };
      res.status(failed.status).json({ ok: false, error: failed.error });
      return;
    }
    if (verification.ignored) {
      res.status(200).json({ ok: true, ignored: true, message: verification.reason });
      return;
    }

    const session = getAdSessionByYmid(verification.ymid);
    if (!session) {
      res.status(403).json({ ok: false, error: 'Unknown Monetag ad session (ymid).' });
      return;
    }

    await withUserLock('__ad_reward__', async () => {
      await withUserLock(session.uid, async () => {
        const result = processVerifiedAdReward({
          transactionId: verification.transactionId,
          uid: session.uid,
          sessionId: session.sessionId,
          zoneId: verification.zoneId,
          eventType: verification.eventType,
          estimatedPrice: verification.estimatedPrice,
        });
        res.status(result.status).json({
          ok: result.ok,
          alreadyProcessed: result.alreadyProcessed === true,
          coinsCredited: result.coinsCredited,
          baseCoins: result.baseCoins,
          bonusCoins: result.bonusCoins,
          balance: result.balance,
          cycleProgress: result.cycleProgress,
          cycleLength: result.cycleLength,
          totalCyclesCompleted: result.totalCyclesCompleted,
          totalAdsWatched: result.totalAdsWatched,
          message: result.message,
        });
      });
    });
  });

  // Shared authenticated chat handler supporting both JSON (/api/chat) and SSE (/api/chat/stream)
  async function handleChatRequest(
    req: AuthedRequest,
    res: Response,
    streaming: boolean,
  ): Promise<void> {
    const user = req.user!;
    if (!chatLimiter(user.uid)) {
      res.status(429).json({
        error: 'You are sending messages too quickly. Wait a moment.',
        deducted: false,
      });
      return;
    }

    const parsed = chatRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid chat message payload.', deducted: false });
      return;
    }

    const {
      storyId: rawStoryId,
      language,
      message,
      readerName,
      history,
      friendLinesUsed,
      currentMood,
      currentLocation,
    } = parsed.data;
    const canonicalStoryId = normalizeStoryId(rawStoryId);
    const story = getMergedStories(false).find((s) => s.id === canonicalStoryId);
    if (!story) {
      res.status(404).json({ error: 'Story not found or currently unavailable.', deducted: false });
      return;
    }

    const engine = resolveStoryEngine(story);

    await withUserLock(user.uid, async () => {
      if (res.writableEnded || res.destroyed) return;

      const ledgerUser = getUser(user.uid);
      if (!ledgerUser) {
        res.status(404).json({ error: 'Account wallet not found.', deducted: false });
        return;
      }
      if (ledgerUser.banned) {
        res.status(403).json({
          error: 'This account is currently restricted.',
          deducted: false,
          balance: ledgerUser.balance,
        });
        return;
      }

      const settings = getAiSettings();
      const cost = 0;
      const recharged = hasUserRecharged(user.uid);

      const currentRelationships = getStoryRelationships(user.uid, story.id, story.castIds);
      const maxAbsDelta = Math.max(
        Math.abs(engine.relationshipConfig.deltaBounds.great.max),
        Math.abs(engine.relationshipConfig.deltaBounds.terrible.min),
      );

      const abortController = new AbortController();
      const onResponseClose = () => {
        if (!res.writableEnded) {
          abortController.abort();
        }
      };
      res.on('close', onResponseClose);

      const writeSse = (event: string, data: unknown) => {
        if (!streaming || res.writableEnded || res.destroyed || abortController.signal.aborted) {
          return;
        }
        res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
      };

      if (streaming) {
        res.status(200);
        res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
        res.setHeader('Cache-Control', 'no-cache, no-transform');
        res.setHeader('Connection', 'keep-alive');
        res.setHeader('X-Accel-Buffering', 'no');
        res.flushHeaders?.();
        writeSse('start', { storyId: story.id });
      }

      try {
        const reply = await generateStoryReply({
          story,
          language,
          message,
          readerName: readerName || user.displayName || 'You',
          history,
          friendLinesUsed,
          currentMood,
          currentLocation,
          relationships: currentRelationships,
          settings,
          signal: abortController.signal,
          onEvent: streaming
            ? (ev: StoryStreamEvent) => {
                writeSse(ev.type, ev);
              }
            : undefined,
        });

        // If the client disconnected before completion, skip committing turn stats.
        if (abortController.signal.aborted || res.writableEnded || res.destroyed) {
          return;
        }

        const committed = commitChatTurn({
          uid: user.uid,
          cost: 0,
          storyId: story.id,
          storyTitle: story.title,
          castIds: story.castIds,
          updates: reply.relationshipUpdates,
          maxAbsDelta,
        });

        if (!committed.ok) {
          const payload = {
            error: 'Could not save this story turn. Please try again.',
            code: 'TURN_SAVE_FAILED',
            balance: committed.balance,
            totalMessages: committed.totalMessages,
            hasRecharged: recharged,
            freeChatQuota: settings.freeChatQuota,
            deducted: false,
            status: 500,
          };
          if (streaming) {
            writeSse('error', payload);
            res.end();
          } else {
            res.status(500).json(payload);
          }
          return;
        }

        const donePayload = {
          storyId: story.id,
          narration: reply.narration,
          messages: reply.messages,
          mood: reply.mood,
          sceneLocation: reply.sceneLocation,
          friendLinesAdded: reply.friendLinesAdded,
          balance: committed.balance,
          deducted: cost,
          totalMessages: committed.totalMessages,
          hasRecharged: recharged,
          freeChatQuota: settings.freeChatQuota,
          quotaReminder: null,
          relationships: committed.relationships,
          relationshipChanges: committed.changes,
        };

        if (streaming) {
          writeSse('done', donePayload);
          res.end();
        } else {
          res.json(donePayload);
        }
      } catch (err) {
        if (abortController.signal.aborted || (err instanceof Error && err.name === 'AbortError')) {
          if (!res.writableEnded) res.end();
          return;
        }
        const rawMessage = err instanceof Error ? err.message : 'Story generation failed.';
        console.error('Gemini chat error:', rawMessage);
        const mapped = mapGeminiError(err, ledgerUser.balance);
        if (streaming) {
          writeSse('error', { ...mapped.body, status: mapped.status });
          if (!res.writableEnded) res.end();
        } else if (!res.headersSent) {
          res.status(mapped.status).json(mapped.body);
        }
      } finally {
        res.off('close', onResponseClose);
      }
    });
  }

  // Authenticated streaming AI story chat (SSE)
  app.post('/api/chat/stream', requireAuth, async (req: AuthedRequest, res: Response) => {
    await handleChatRequest(req, res, true);
  });

  // Authenticated non-streaming AI story chat (JSON fallback)
  app.post('/api/chat', requireAuth, async (req: AuthedRequest, res: Response) => {
    await handleChatRequest(req, res, false);
  });

  // Reset per-story Hate-Love meters when a user restarts a story
  app.post('/api/stories/:storyId/reset-relationships', requireAuth, async (req: AuthedRequest, res: Response) => {
    const user = req.user!;
    const storyIdParam = Array.isArray(req.params.storyId) ? req.params.storyId[0] : req.params.storyId;
    const valid = idSchema.safeParse(storyIdParam);
    if (!valid.success) {
      res.status(400).json({ error: 'Invalid story ID.' });
      return;
    }
    const canonicalId = normalizeStoryId(valid.data);
    const story = getMergedStories(true).find((s) => s.id === canonicalId);
    if (!story) {
      res.status(404).json({ error: 'Story not found.' });
      return;
    }
    await withUserLock(user.uid, async () => {
      const relationships = resetStoryRelationshipsInLedger(user.uid, story.id, story.castIds);
      res.json({ relationships });
    });
  });

  // Direct UPI Intent routes (fixed server-locked packages + safe Pending Verification)
  app.get('/api/payments/orders/:orderId', requireAuth, (req: AuthedRequest, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    const user = req.user!;
    const orderIdParam = Array.isArray(req.params.orderId)
      ? req.params.orderId[0]
      : req.params.orderId;
    if (!orderIdParam || !/^[A-Za-z0-9_\-]{6,64}$/.test(orderIdParam)) {
      res.status(400).json({ error: 'Invalid order ID.' });
      return;
    }
    const order = getPaymentOrderById(orderIdParam);
    if (!order || order.uid !== user.uid) {
      res.status(404).json({ error: 'Payment order not found.' });
      return;
    }
    res.json({
      orderId: order.orderId,
      status: order.status,
      coins: order.coins,
      priceInr: order.priceInr,
      gatewayPaymentId: order.gatewayPaymentId || '',
      paidAt: order.paidAt || '',
      failedAt: order.failedAt || '',
      failureReason: order.failureReason || '',
    });
  });

  app.post('/api/payments/upi-intent/create', requireAuth, async (req: AuthedRequest, res: Response) => {
    const user = req.user!;
    if (!paymentLimiter(user.uid)) {
      res.status(429).json({ error: 'Too many order requests. Please wait a minute.' });
      return;
    }
    const parsed = createUpiOrderSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ error: 'Select one of the three fixed coin packages.' });
      return;
    }
    await withUserLock(user.uid, async () => {
      const created = createDirectUpiIntentOrder(user.uid, user.email, parsed.data.packageId);
      if (!created.ok) {
        const failed = created as { ok: false; error: string; status: number };
        res.status(failed.status).json({ error: failed.error });
        return;
      }
      const upiCfg = getPublicDirectUpiConfig();
      res.status(201).json({
        orderId: created.order.orderId,
        packageId: created.order.packageId,
        packageName: created.order.packageName,
        priceInr: created.order.priceInr,
        currency: created.order.currency,
        coins: created.order.coins,
        provider: 'upi_intent',
        payeeVpa: upiCfg.payeeVpa,
        payeeName: upiCfg.payeeName,
        upiIntentUrl: created.upiIntentUrl,
        status: 'pending',
        expiresAt: created.order.expiresAt,
      });
    });
  });

  app.post(
    '/api/payments/upi-intent/submit-reference',
    requireAuth,
    async (req: AuthedRequest, res: Response) => {
      const user = req.user!;
      if (!paymentLimiter(user.uid)) {
        res.status(429).json({ error: 'Too many submissions. Please wait a minute.' });
        return;
      }
      const parsed = submitUpiReferenceSchema.safeParse(req.body ?? {});
      if (!parsed.success) {
        res.status(400).json({
          error: parsed.error.issues[0]?.message || 'Enter a valid 12-digit UTR number.',
        });
        return;
      }
      await withUserLock('__upi_utr__', async () => {
        await withUserLock(user.uid, async () => {
          const updated = submitDirectUpiReference(
            user.uid,
            parsed.data.orderId,
            parsed.data.utr,
          );
          if (!updated.ok) {
            const failed = updated as { ok: false; error: string; status: number };
            res.status(failed.status).json({ error: failed.error });
            return;
          }
          res.json({
            ok: true,
            orderId: updated.order.orderId,
            utr: updated.order.utr,
            status: updated.status,
            coinsCredited: updated.coinsCredited,
            message: updated.message,
          });
        });
      });
    },
  );

  // Admin secret-code lock & setup routes (still strictly restricted to verified admin account)
  app.get('/api/admin/lock-status', requireAuth, requireAdmin, (req: AuthedRequest, res: Response) => {
    const secretState = getAdminSecretState();
    const unlocked = secretState.configured && hasValidAdminUnlock(req);
    res.json({
      configured: secretState.configured,
      source: secretState.source,
      unlocked,
    });
  });

  app.post(
    '/api/admin/setup-secret',
    requireAuth,
    requireAdmin,
    async (req: AuthedRequest, res: Response) => {
      const user = req.user!;
      if (!adminUnlockLimiter(`${user.uid}:${req.ip}`)) {
        res.status(429).json({ error: 'Too many attempts. Please wait a few minutes.' });
        return;
      }
      const parsed = adminSetupSecretSchema.safeParse(req.body ?? {});
      if (!parsed.success) {
        res.status(400).json({
          error: parsed.error.issues[0]?.message || 'Secret code must be 6 to 64 characters.',
        });
        return;
      }
      await withUserLock('__admin_secret__', async () => {
        const claimed = claimAdminSecretCode(parsed.data.secretCode, user.email);
        if (!claimed.ok) {
          const failed = claimed as { ok: false; status: number; error: string };
          res.status(failed.status).json({ error: failed.error });
          return;
        }
        const session = issueAdminUnlockToken(user.uid, user.email);
        res.status(201).json({
          ok: true,
          unlocked: true,
          unlockToken: session.token,
          expiresAt: session.expiresAt,
          source: 'claimed',
        });
      });
    },
  );

  app.post('/api/admin/unlock', requireAuth, requireAdmin, (req: AuthedRequest, res: Response) => {
    const user = req.user!;
    if (!adminUnlockLimiter(`${user.uid}:${req.ip}`)) {
      res.status(429).json({ error: 'Too many unlock attempts. Please wait a few minutes.' });
      return;
    }
    const secretState = getAdminSecretState();
    if (!secretState.configured) {
      res.status(409).json({
        error: 'Set your admin secret code first.',
        code: 'ADMIN_SETUP_REQUIRED',
      });
      return;
    }
    const parsed = adminUnlockSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ error: 'Enter your admin secret code.' });
      return;
    }
    if (!verifyAdminSecretCode(parsed.data.secretCode)) {
      res.status(401).json({ error: 'Incorrect secret code.' });
      return;
    }
    const session = issueAdminUnlockToken(user.uid, user.email);
    res.json({
      ok: true,
      unlocked: true,
      unlockToken: session.token,
      expiresAt: session.expiresAt,
      source: secretState.source,
    });
  });

  app.post('/api/admin/lock', requireAuth, requireAdmin, (req: AuthedRequest, res: Response) => {
    const token = readAdminUnlockHeader(req);
    if (token) {
      adminUnlockSessions.delete(hashUnlockToken(token));
    }
    if (req.user) {
      for (const [key, session] of adminUnlockSessions.entries()) {
        if (session.uid === req.user.uid) {
          adminUnlockSessions.delete(key);
        }
      }
    }
    res.json({ ok: true, unlocked: false });
  });

  // Admin dashboard routes (all require verified admin + unlocked secret-code session)
  app.get('/api/admin/overview', requireAuth, requireAdmin, requireAdminUnlock, (_req, res) => {
    res.json(getAdminOverview());
  });

  app.post('/api/admin/users/:uid/adjust-coins', requireAuth, requireAdmin, requireAdminUnlock, async (req: AuthedRequest, res: Response) => {
    const uidParam = Array.isArray(req.params.uid) ? req.params.uid[0] : req.params.uid;
    if (!uidParam || !/^[a-zA-Z0-9_\-]{1,128}$/.test(uidParam)) {
      res.status(400).json({ error: 'Invalid user ID.' });
      return;
    }
    const parsed = adjustCoinsSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Provide a non-zero integer delta and a brief reason.' });
      return;
    }
    await withUserLock(uidParam, async () => {
      const result = adjustUserCoins(uidParam, parsed.data.delta, parsed.data.reason, req.user!.email);
      if (!result) {
        res.status(404).json({ error: 'User not found.' });
        return;
      }
      res.json(result);
    });
  });

  app.patch('/api/admin/users/:uid', requireAuth, requireAdmin, requireAdminUnlock, (req: AuthedRequest, res: Response) => {
    const uidParam = Array.isArray(req.params.uid) ? req.params.uid[0] : req.params.uid;
    if (!uidParam || !/^[a-zA-Z0-9_\-]{1,128}$/.test(uidParam)) {
      res.status(400).json({ error: 'Invalid user ID.' });
      return;
    }
    const parsed = banUserSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid payload.' });
      return;
    }
    const updated = setUserBanned(uidParam, parsed.data.banned);
    if (!updated) {
      res.status(400).json({ error: 'User not found or cannot restrict an admin account.' });
      return;
    }
    res.json({ user: updated });
  });

  // Recharge packages are strictly fixed and locked in backend configuration.
  app.post('/api/admin/packages', requireAuth, requireAdmin, requireAdminUnlock, (_req: AuthedRequest, res: Response) => {
    res.status(403).json({
      error: 'Recharge packages are fixed and locked in backend configuration (₹10 = 180, ₹29 = 560, ₹69 = 1500).',
      code: 'PACKAGES_LOCKED',
    });
  });

  app.delete('/api/admin/packages/:id', requireAuth, requireAdmin, requireAdminUnlock, (_req: AuthedRequest, res: Response) => {
    res.status(403).json({
      error: 'Recharge packages are fixed and locked in backend configuration and cannot be deleted.',
      code: 'PACKAGES_LOCKED',
    });
  });

  // Admin Advertising Management routes (Monetag rewarded videos)
  app.get('/api/admin/ads', requireAuth, requireAdmin, requireAdminUnlock, (_req: AuthedRequest, res: Response) => {
    res.json(getAdminAdOverview());
  });

  app.patch('/api/admin/ads/settings', requireAuth, requireAdmin, requireAdminUnlock, (req: AuthedRequest, res: Response) => {
    const parsed = adSettingsPatchSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({
        error: parsed.error.issues[0]?.message || 'Invalid advertising settings.',
      });
      return;
    }
    const settings = updateAdSettings(parsed.data);
    res.json({ settings, overview: getAdminAdOverview() });
  });

  app.patch('/api/admin/stories/:id', requireAuth, requireAdmin, requireAdminUnlock, (req: AuthedRequest, res: Response) => {
    const storyId = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
    const valid = idSchema.safeParse(storyId);
    if (!valid.success) {
      res.status(400).json({ error: 'Invalid story ID.' });
      return;
    }
    const parsed = storyPatchSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid story update fields.' });
      return;
    }
    const canonicalId = normalizeStoryId(valid.data);
    const updated = updateStoryOverride(canonicalId, parsed.data);
    if (!updated) {
      res.status(404).json({ error: 'Story not found.' });
      return;
    }
    clearStoryEngineCache(canonicalId);
    res.json({ story: updated });
  });

  app.patch('/api/admin/ai-settings', requireAuth, requireAdmin, requireAdminUnlock, (req: AuthedRequest, res: Response) => {
    const parsed = aiSettingsPatchSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid AI settings.' });
      return;
    }
    const patch = { ...parsed.data };
    const current = getAiSettings();
    const targetModel = patch.model ?? current.model;
    const targetLevel = patch.thinkingLevel ?? current.thinkingLevel;
    // gemini-4-hydrogen does not support "minimal"; keep thinking_level valid.
    if (targetModel === 'gemini-4-hydrogen' && targetLevel === 'minimal') {
      patch.thinkingLevel = 'low';
    }
    const updated = updateAiSettings(patch);
    clearStoryEngineCache();
    res.json({ aiSettings: updated });
  });

  // Fallback 404 for unknown API routes
  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'API route not found.' });
  });

  const httpServer = http.createServer(app);

  if (process.env.NODE_ENV !== 'production') {
    const allowedHosts: string[] = [];
    const rawAppUrl = process.env.APP_URL?.trim();
    if (rawAppUrl && rawAppUrl !== 'MY_APP_URL') {
      try {
        const parsedHost = new URL(rawAppUrl).hostname;
        if (parsedHost) {
          allowedHosts.push(parsedHost);
          if (parsedHost.startsWith('ais-dev-')) {
            allowedHosts.push(parsedHost.replace(/^ais-dev-/, 'ais-pre-'));
          }
        }
      } catch {
        // Ignore malformed APP_URL
      }
    }

    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        allowedHosts,
        ws: { server: httpServer },
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.use((_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  const port = Number(process.env.PORT || 3000);
  httpServer.listen(port, '0.0.0.0', () => {
    console.log(`CHARU server listening on http://0.0.0.0:${port}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start CHARU server:', err);
  process.exit(1);
});
