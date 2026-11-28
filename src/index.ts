import { config as loadDotenv } from 'dotenv';
import { loadConfig } from './config.js';
import { openDatabase } from './db.js';
import { InvoiceService } from './invoices.js';
import { createNotifier } from './notify.js';
import { startPoller } from './poller.js';
import { createPaymentVerifier } from './solana.js';
import { createTelegramBot } from './telegram.js';
import { buildApp } from './app.js';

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

const shutdown = async () => {
  poller.stop();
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

app.log.info(
  {
    url: `http://127.0.0.1:${config.port}`,
    wallet: config.merchantWallet ?? 'not set',
    telegram: config.telegramMode,
    whatsapp: Boolean(config.twilioAccountSid && config.twilioAuthToken),
  },
  'ChatPay is listening',
);
