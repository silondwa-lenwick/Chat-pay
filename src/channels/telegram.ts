import { Bot, InputFile } from 'grammy';
import { handleChatMessage } from '../commands/handle.js';
import type { AppConfig } from '../config.js';
import type { InvoiceService } from '../domain/invoices.js';
import { qrPng } from '../pay/solana.js';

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
      displayName: [ctx.from?.first_name, ctx.from?.last_name].filter(Boolean).join(' ') || ctx.from?.username || null,
    });
    if (reply.payUrl) {
      const png = await qrPng(reply.payUrl);
      await ctx.replyWithPhoto(new InputFile(png, 'chatpay-qr.png'), { caption: reply.text });
      return;
    }
    await ctx.reply(reply.text);
  });
  return bot;
}
