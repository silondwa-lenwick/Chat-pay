import { address } from '@solana/kit';

/** Solana Devnet USDC mint. Arc lists Solana as a supported USDC chain: https://docs.arc.io/app-kit/references/supported-blockchains */
export const DEVNET_USDC_MINT = '4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU';

export const DEVNET_RPC_URL = 'https://api.devnet.solana.com';
export const DEVNET_WS_URL = 'wss://api.devnet.solana.com';

export type TelegramMode = 'off' | 'polling' | 'webhook';

export type AppConfig = {
  host: string;
  port: number;
  publicBaseUrl: string;
  databasePath: string;
  solanaRpcUrl: string;
  solanaSubscriptionsUrl: string;
  solanaCluster: 'devnet';
  usdcMint: string;
  merchantName: string;
  merchantCity: string;
  merchantWallet: string | null;
  invoiceTtlMinutes: number;
  pollIntervalMs: number;
  logLevel: string;
  telegramBotToken: string | null;
  telegramMode: TelegramMode;
  telegramWebhookSecret: string | null;
  twilioAccountSid: string | null;
  twilioAuthToken: string | null;
  twilioWhatsappFrom: string;
  metaAccessToken: string | null;
  metaPhoneNumberId: string | null;
};

function first(env: NodeJS.ProcessEnv, names: string[]): string | null {
  for (const name of names) {
    const value = trimmed(env, name);
    if (value) return value;
  }
  return null;
}

function trimmed(env: NodeJS.ProcessEnv, name: string): string | null {
  const value = env[name];
  if (value == null) return null;
  const next = value.trim();
  return next.length > 0 ? next : null;
}

function integer(env: NodeJS.ProcessEnv, name: string, fallback: number, min: number, max: number): number {
  const raw = trimmed(env, name);
  if (raw == null) return fallback;
  if (!/^\d+$/.test(raw)) {
    throw new Error(`${name} must be a whole number.`);
  }
  const value = Number(raw);
  if (value < min || value > max) {
    throw new Error(`${name} must be between ${min} and ${max}.`);
  }
  return value;
}

function solanaAddress(label: string, value: string): string {
  try {
    return address(value);
  } catch {
    throw new Error(`${label} is not a valid Solana address.`);
  }
}

function resolveTelegramMode(token: string | null, requested: string | null, publicBaseUrl: string): TelegramMode {
  if (!token) return 'off';
  const mode = (requested ?? 'auto').toLowerCase();
  if (mode === 'polling') return 'polling';
  if (mode === 'webhook') {
    if (!publicBaseUrl.startsWith('https://')) {
      throw new Error('TELEGRAM_MODE=webhook requires PUBLIC_BASE_URL to start with https://.');
    }
    return 'webhook';
  }
  if (mode !== 'auto') {
    throw new Error('TELEGRAM_MODE must be auto, polling, or webhook.');
  }
  return publicBaseUrl.startsWith('https://') ? 'webhook' : 'polling';
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const cluster = (trimmed(env, 'SOLANA_CLUSTER') ?? 'devnet').toLowerCase();
  if (cluster !== 'devnet') {
    throw new Error('This build verifies payments on Solana Devnet only. Set SOLANA_CLUSTER=devnet.');
  }

  const port = integer(env, 'PORT', 47231, 1, 65535);
  const publicBaseUrl = (trimmed(env, 'PUBLIC_BASE_URL') ?? `http://127.0.0.1:${port}`).replace(/\/+$/, '');
  let parsedBase: URL;
  try {
    parsedBase = new URL(publicBaseUrl);
  } catch {
    throw new Error('PUBLIC_BASE_URL must be an absolute http(s) URL.');
  }
  if (parsedBase.protocol !== 'http:' && parsedBase.protocol !== 'https:') {
    throw new Error('PUBLIC_BASE_URL must be an absolute http(s) URL.');
  }

  const mintRaw = first(env, ['USDC_MINT']) ?? DEVNET_USDC_MINT;
  const usdcMint = solanaAddress('USDC_MINT', mintRaw);
  const walletRaw = first(env, ['MERCHANT_WALLET', 'MERCHANT_WALLET_ADDRESS']);
  const merchantWallet = walletRaw ? solanaAddress('MERCHANT_WALLET', walletRaw) : null;
  const databaseRaw = first(env, ['DATABASE_URL', 'DATABASE_PATH']) ?? './data/chatpay.sqlite';
  const databasePath = databaseRaw.replace(/^sqlite:\/\//, '');

  const telegramBotToken = trimmed(env, 'TELEGRAM_BOT_TOKEN');
  const telegramMode = resolveTelegramMode(telegramBotToken, trimmed(env, 'TELEGRAM_MODE'), publicBaseUrl);
  const telegramWebhookSecret = first(env, ['WEBHOOK_SECRET', 'TELEGRAM_WEBHOOK_SECRET']);
  if (telegramWebhookSecret && !/^[A-Za-z0-9_-]{1,256}$/.test(telegramWebhookSecret)) {
    throw new Error('TELEGRAM_WEBHOOK_SECRET must be 1–256 characters of letters, numbers, underscores, or hyphens.');
  }

  const twilioAccountSid = trimmed(env, 'TWILIO_ACCOUNT_SID');
  const twilioAuthToken = trimmed(env, 'TWILIO_AUTH_TOKEN');

  return {
    host: trimmed(env, 'HOST') ?? '0.0.0.0',
    port,
    publicBaseUrl,
    databasePath,
    solanaRpcUrl: first(env, ['RPC_URL', 'SOLANA_RPC_URL']) ?? DEVNET_RPC_URL,
    solanaSubscriptionsUrl: first(env, ['RPC_SUBSCRIPTIONS_URL']) ?? DEVNET_WS_URL,
    solanaCluster: 'devnet',
    usdcMint,
    merchantName: trimmed(env, 'MERCHANT_NAME') ?? 'Greys Vault',
    merchantCity: trimmed(env, 'MERCHANT_CITY') ?? 'Lusaka',
    merchantWallet,
    invoiceTtlMinutes: integer(env, 'INVOICE_TTL_MINUTES', 60, 5, 1440),
    pollIntervalMs: integer(env, 'POLL_INTERVAL_MS', 12000, 3000, 120000),
    logLevel: trimmed(env, 'LOG_LEVEL') ?? 'info',
    telegramBotToken,
    telegramMode,
    telegramWebhookSecret,
    twilioAccountSid,
    twilioAuthToken,
    twilioWhatsappFrom: normalizeWhatsapp(first(env, ['TWILIO_WHATSAPP_NUMBER', 'TWILIO_WHATSAPP_FROM']) ?? 'whatsapp:+14155238886'),
    metaAccessToken: trimmed(env, 'META_ACCESS_TOKEN'),
    metaPhoneNumberId: trimmed(env, 'META_PHONE_NUMBER_ID'),
  };
}

function normalizeWhatsapp(value: string): string {
  if (value.startsWith('whatsapp:')) return value;
  return `whatsapp:${value}`;
}

export function checkoutUrl(config: AppConfig, publicId: string): string {
  return `${config.publicBaseUrl}/pay/${publicId}`;
}

export function receiptUrl(config: AppConfig, publicId: string): string {
  return `${config.publicBaseUrl}/receipt/${publicId}`;
}

export function explorerTxUrl(signature: string): string {
  return `https://explorer.solana.com/tx/${signature}?cluster=devnet`;
}

export function whatsappConfigured(config: AppConfig): boolean {
  return Boolean(config.twilioAccountSid && config.twilioAuthToken);
}
