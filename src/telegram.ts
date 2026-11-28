import { Bot } from 'grammy';
import { handleChatMessage } from './chat.js';
import type { AppConfig } from './config.js';
import type { InvoiceService } from './invoices.js';

export function createTelegramBot(token: string, service: InvoiceService, config: AppConfig): Bot {
  const bot = new Bot(token);
  bot.catch((error) => {
    console.error('[telegram]', error.error ?? error.message);
  });
  bot.on('message:text', async (ctx) => {
    const reply = await handleChatMessage(service, config, {
      text: ctx.message.text,
      channel: 'telegram',
      chatId: String(ctx.chat.id),
    });
    await ctx.reply(reply);
  });
  return bot;
}
