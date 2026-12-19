import type {
  AiSettings,
  CharacterId,
  CoinPackage,
  LanguageCode,
  RelationshipQuality,
  StoryDefinition,
  StoryRelationships,
} from './shared/catalog';

export type ScreenId =
  | 'home'
  | 'chats'
  | 'library'
  | 'language'
  | 'chat'
  | 'profile'
  | 'pro'
  | 'admin';

export interface UserProfileDoc {
  uid: string;
  displayName: string;
  email: string;
  photoURL: string;
  preferredLanguage: LanguageCode;
  readerName: string;
  role: 'user' | 'admin';
  createdAtMs: number;
  updatedAtMs: number;
}

export interface ConversationDoc {
  id: string;
  uid: string;
  storyId: string;
  language: LanguageCode;
  friendLinesUsed: number;
  currentMood: string;
  sceneLocation: string;
  lastMessagePreview: string;
  messageCount: number;
  createdAtMs: number;
  updatedAtMs: number;
}

export interface ChatMessageDoc {
  id: string;
  uid: string;
  conversationId: string;
  storyId: string;
  role: 'user' | 'character' | 'narration';
  speaker: string;
  text: string;
  language: LanguageCode;
  clientSeq: number;
  createdAtMs: number;
}

export interface TransactionRecord {
  id: string;
  uid: string;
  userEmail?: string;
  type:
    | 'welcome_bonus'
    | 'chat_debit'
    | 'credit_upi'
    | 'credit_ad'
    | 'credit_ad_bonus'
    | 'payment_failed'
    | 'admin_adjustment';
  amount: number;
  balanceAfter: number;
  status: 'completed' | 'failed' | 'pending';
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

export type PaymentOrderStatus = 'pending' | 'successful' | 'failed';

export interface UserPaymentOrder {
  orderId: string;
  packageId: string;
  packageName: string;
  priceInr: number;
  coins: number;
  currency: string;
  provider?: 'upi_intent' | 'upi';
  status: PaymentOrderStatus;
  gatewayOrderId: string;
  gatewayPaymentId: string;
  utr?: string;
  upiIntentUrl?: string;
  paymentMethod: string;
  failureReason: string;
  createdAt: string;
  paidAt: string;
  failedAt: string;
}

export interface AdRewardSettings {
  enabled: boolean;
  cycleLength: number;
  rewardPerAd: number;
  fifthAdBonus: number;
}

export interface MonetagConfigStatus {
  zoneId: string;
  zoneConfigured: boolean;
  sdkUrl: string;
  postbackUrl: string;
  postbackSecretConfigured: boolean;
  platformNote: string;
}

export interface UserAdStatus {
  enabled: boolean;
  cycleLength: number;
  cycleProgress: number;
  remainingInCycle: number;
  rewardPerAd: number;
  fifthAdBonus: number;
  cycleTotalCoins: number;
  totalAdsWatched: number;
  totalCyclesCompleted: number;
  totalCoinsEarnedFromAds: number;
  nextAdRewardCoins: number;
  unlimited: true;
}

export interface AdSessionResponse {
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

export interface AdRewardRecord {
  id: string;
  uid: string;
  userEmail: string;
  transactionId: string;
  sessionId: string;
  zoneId: string;
  sequenceInCycle: number;
  overallSequence: number;
  baseCoins: number;
  bonusCoins: number;
  totalCoins: number;
  eventType: string;
  estimatedPrice?: string;
  createdAt: string;
}

export interface AdminAdUserSummary {
  uid: string;
  displayName: string;
  email: string;
  cycleProgress: number;
  totalCyclesCompleted: number;
  totalAdsWatched: number;
  totalCoinsEarnedFromAds: number;
  lastAdAt: string;
}

export interface AdminAdOverview {
  settings: AdRewardSettings;
  monetag: MonetagConfigStatus;
  stats: {
    totalAdsCompleted: number;
    totalCyclesCompleted: number;
    totalCoinsDistributed: number;
    totalBonusCoinsDistributed: number;
    uniqueAdUsers: number;
  };
  users: AdminAdUserSummary[];
  rewards: AdRewardRecord[];
}

export interface DirectUpiConfig {
  enabled: boolean;
  payeeVpa: string;
  payeeName: string;
  currency: string;
  note: string;
  autoVerifyAvailable: boolean;
}

export interface DirectUpiOrderResponse {
  orderId: string;
  packageId: string;
  packageName: string;
  priceInr: number;
  currency: string;
  coins: number;
  provider: 'upi_intent';
  payeeVpa: string;
  payeeName: string;
  upiIntentUrl: string;
  status: 'pending';
  expiresAt: string;
}

export interface QuotaReminder {
  used: number;
  quota: number;
  remaining: number;
  kind: 'countdown' | 'exhausted';
  isFreeQuota: boolean;
}

export interface RelationshipChange {
  characterId: CharacterId;
  name: string;
  hate: number;
  love: number;
  loveDelta: number;
  quality: RelationshipQuality;
  reason: string;
}

export interface WalletState {
  balance: number;
  totalMessages: number;
  banned: boolean;
  isAdmin: boolean;
  costPerMessage: number;
  hasRecharged: boolean;
  freeChatQuota: number;
  relationships: Record<string, StoryRelationships>;
  transactions: TransactionRecord[];
  paymentOrders?: UserPaymentOrder[];
  adStatus?: UserAdStatus;
}

export interface PublicConfig {
  stories: StoryDefinition[];
  packages: CoinPackage[];
  aiPublic: {
    costPerMessage: number;
    welcomeBonusCoins: number;
    freeChatQuota: number;
    friendMaxLines: number;
    model: AiSettings['model'];
  };
  directUpi: DirectUpiConfig;
  monetag: MonetagConfigStatus;
  adSettings: AdRewardSettings;
}

export interface AdminUserSummary {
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

export interface AdminPaymentOrder {
  orderId: string;
  uid: string;
  userName: string;
  userEmail: string;
  packageId: string;
  packageName: string;
  priceInr: number;
  coins: number;
  currency: string;
  provider: 'upi' | 'upi_intent';
  gatewayOrderId: string;
  gatewayPaymentId: string;
  utr?: string;
  paymentMethod: string;
  status: PaymentOrderStatus;
  failureReason: string;
  createdAt: string;
  paidAt: string;
  failedAt: string;
}

export interface AdminLockStatus {
  configured: boolean;
  source: 'env' | 'claimed' | 'unclaimed';
  unlocked: boolean;
}

export interface AdminOverview {
  stats: {
    totalUsers: number;
    totalMessages: number;
    totalCoinsInCirculation: number;
    successfulPayments: number;
    totalRevenueInr: number;
    totalCoinsCredited: number;
    pendingPayments: number;
    failedPayments: number;
  };
  users: AdminUserSummary[];
  paymentOrders: AdminPaymentOrder[];
  transactions: TransactionRecord[];
  packages: CoinPackage[];
  stories: StoryDefinition[];
  aiSettings: AiSettings;
  directUpi: DirectUpiConfig;
}

export interface NavigationState {
  screen: ScreenId;
  activeStoryId: string;
}
