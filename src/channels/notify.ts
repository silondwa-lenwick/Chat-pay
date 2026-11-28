import { buyerReceiptMessage, paidMessage } from '../commands/handle.js';
import { whatsappConfigured, type AppConfig } from '../config.js';
import type { Channel, Invoice, Receipt } from '../domain/invoices.js';

export type Notifier = (invoice: Invoice, receipt: Receipt) => Promise<void>;

type TelegramSender = {
  send: (chatId: string, text: string) => Promise<void>;
};

async function sendChat(config: AppConfig, telegram: TelegramSender | null, channel: Channel, chatId: string, text: string) {
  if (channel === 'telegram') {
    if (!telegram) throw new Error('Telegram is not connected.');
    await telegram.send(chatId, text);
    return;
  }
  if (channel === 'whatsapp') {
    if (!whatsappConfigured(config)) throw new Error('Twilio WhatsApp is not configured.');
    const { default: twilio } = await import('twilio');
    const client = twilio(config.twilioAccountSid ?? '', config.twilioAuthToken ?? '');
    await client.messages.create({ from: config.twilioWhatsappFrom, to: chatId, body: text });
    return;
  }
  const { sendMetaText } = await import('./meta.js');
  await sendMetaText(config, chatId, text);
}

export function createNotifier(config: AppConfig, telegram: TelegramSender | null, log: (message: string) => void): Notifier {
  return async (invoice, receipt) => {
    const sellerText = paidMessage(config, invoice, receipt);
    if (invoice.channelChatId && invoice.channel !== 'dashboard') {
      try {
        await sendChat(config, telegram, invoice.channel, invoice.channelChatId, sellerText);
      } catch (error) {
        log(`Paid ${invoice.publicId}. Could not reach the seller on ${invoice.channel}: ${error instanceof Error ? error.message : 'send failed'}`);
      }
    } else if (invoice.channel !== 'dashboard') {
      log(`Paid ${invoice.publicId}. The seller chat is not on file. The receipt is still on the receipt page.`);
    }

    if (invoice.buyerChatId && invoice.buyerChannel && invoice.buyerChannel !== 'dashboard') {
      try {
        await sendChat(config, telegram, invoice.buyerChannel, invoice.buyerChatId, buyerReceiptMessage(config, invoice, receipt));
      } catch (error) {
        log(`Paid ${invoice.publicId}. The seller was notified, but the buyer chat could not be reached: ${error instanceof Error ? error.message : 'send failed'}`);
      }
    }
  };
}
