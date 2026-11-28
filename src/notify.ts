import { paidMessage } from './chat.js';
import { whatsappConfigured, type AppConfig } from './config.js';
import type { Invoice, Receipt } from './invoices.js';

export type Notifier = (invoice: Invoice, receipt: Receipt) => Promise<void>;

type TelegramSender = {
  send: (chatId: string, text: string) => Promise<void>;
};

export function createNotifier(config: AppConfig, telegram: TelegramSender | null, log: (message: string) => void): Notifier {
  return async (invoice, receipt) => {
    const text = paidMessage(config, invoice, receipt);
    if (invoice.channel === 'telegram') {
      if (!invoice.channelChatId || !telegram) {
        log(`Paid ${invoice.publicId}, but Telegram is not connected to notify the chat.`);
        return;
      }
      await telegram.send(invoice.channelChatId, text);
      return;
    }
    if (invoice.channel === 'whatsapp') {
      if (!invoice.channelChatId || !whatsappConfigured(config)) {
        log(`Paid ${invoice.publicId}. WhatsApp was not given Twilio credentials, so the receipt stays on the receipt page.`);
        return;
      }
      const { default: twilio } = await import('twilio');
      const client = twilio(config.twilioAccountSid ?? '', config.twilioAuthToken ?? '');
      await client.messages.create({
        from: config.twilioWhatsappFrom,
        to: invoice.channelChatId,
        body: text,
      });
    }
  };
}
