import { config as loadDotenv } from 'dotenv';
import { loadConfig } from './config.js';
import { openDatabase } from './db/client.js';
import { InvoiceService } from './domain/invoices.js';
import { createNotifier } from './channels/notify.js';
import { startPoller } from './pay/poller.js';
import { startReferenceWatchers } from './pay/watch.js';
import { createPaymentVerifier } from './pay/solana.js';
import { createTelegramBot } from './channels/telegram.js';
import { buildApp } from './http/app.js';

loadDotenv();

const config = loadConfig();
const database = openDatabase(config.databasePath);
const verifier = createPaymentVerifier(config.solanaRpcUrl);
const service = new InvoiceService(database, config, verifier);
const bot = config.telegramBotToken ? createTelegramBot(config.telegramBotToken, service, config) : null;

const notify = createNotifier(
  config,
  bot ? { send: async (chatId, text) => { await bot.api.sendMessage(chatId, text); } } : null,
  (message) => console.log(`[chatpay] ${message}`),
);

const app = await buildApp({
  config,
  service,
  verifier,
  onTelegramUpdate: bot ? async (update) => { await bot.handleUpdate(update as never); } : undefined,
  onPaid: notify,
});

const poller = startPoller({
  service,
  notify,
  intervalMs: config.pollIntervalMs,
  log: (message, error) => app.log.error({ err: error }, message),
});

const watchers = startReferenceWatchers({
  subscriptionsUrl: config.solanaSubscriptionsUrl,
  service,
  notify,
  log: (message, error) => app.log.warn({ err: error }, message),
});

const shutdown = async () => {
  poller.stop();
  watchers.stop();
  if (bot && config.telegramMode === 'polling') bot.stop();
  await app.close();
  database.close();
};

process.on('SIGINT', () => { void shutdown(); });
process.on('SIGTERM', () => { void shutdown(); });

await app.listen({ port: config.port, host: config.host });

if (bot && config.telegramMode === 'polling') {
  void bot.start({
    onStart: (info) => app.log.info(`Telegram polling as @${info.username}`),
  }).catch((error: unknown) => {
    app.log.error({ err: error }, 'Telegram polling stopped. The desk is still up.');
  });
}

if (bot && config.telegramMode === 'webhook') {
  const webhook = `${config.publicBaseUrl}/webhooks/telegram`;
  try {
    await bot.api.setWebhook(webhook, config.telegramWebhookSecret ? { secret_token: config.telegramWebhookSecret } : {});
    app.log.info(`Telegram webhook set to ${webhook}`);
  } catch (error) {
    app.log.error({ err: error }, 'Could not register the Telegram webhook. The desk is still up.');
  }
}

if (!config.merchantWallet) {
  app.log.warn('MERCHANT_WALLET is not set. ChatPay is up, but invoices cannot be created until you add the Greys Vault Devnet wallet address.');
}
if (!config.telegramBotToken) {
  app.log.warn('TELEGRAM_BOT_TOKEN is not set. ChatPay is up, but the Telegram bot is off until you add a BotFather token.');
}

app.log.info(
  {
    url: `http://${config.host}:${config.port}`,
    wallet: config.merchantWallet ?? 'not set',
    telegram: config.telegramMode,
    whatsapp: Boolean(config.twilioAccountSid && config.twilioAuthToken),
  },
  'ChatPay is listening',
);
