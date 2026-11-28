import { CATALOG } from '../domain/catalog.js';
import { checkoutUrl, receiptUrl, type AppConfig } from '../config.js';
import { parseChatCommand } from './parse.js';
import { ChatPayError } from '../domain/errors.js';
import { formatUsdc } from '../domain/money.js';
import { formatLusaka } from '../domain/time.js';
import type { Channel, Invoice, InvoiceService, Receipt } from '../domain/invoices.js';

const HELP = [
  'Greys Vault on ChatPay',
  '',
  '/pay 12.50 "Aviator sunglasses"',
  '/pay 185 Aurum Oval Sunglasses',
  '/invoice sku GV-SUN-AURUM',
  '/status gv_xxxxxxxx',
  '/cancel gv_xxxxxxxx',
  '/watch gv_xxxxxxxx',
  '/invoices',
  '/catalog',
  '/help',
  '',
  'Amounts are USDC on Solana Devnet. Forward the checkout link to the buyer. They do not need a ChatPay account.',
  'A buyer who messages /watch <invoice> receives the receipt in this chat when Devnet verifies the payment.',
].join('\n');

export type ChatReply = { text: string; payUrl?: string };

function statusLine(invoice: Invoice): string {
  switch (invoice.status) {
    case 'pending':
      return `Awaiting payment until ${formatLusaka(invoice.expiresAt)}`;
    case 'paid':
      return `Paid ${invoice.paidAt ? formatLusaka(invoice.paidAt) : ''}`.trim();
    case 'expired':
      return 'Expired before a matching payment was verified';
    case 'cancelled':
      return 'Cancelled';
    case 'failed':
      return `Failed. ${invoice.mismatchReason ?? 'The transfer did not match this invoice.'}`;
  }
}

export function invoiceMessage(config: AppConfig, invoice: Invoice): string {
  return [
    `${config.merchantName} invoice ${invoice.publicId}`,
    '',
    `Product: ${invoice.description}`,
    `Amount: ${formatUsdc(invoice.amountAtomic)} USDC`,
    `Invoice: ${invoice.publicId}`,
    `Checkout: ${checkoutUrl(config, invoice.publicId)}`,
    `Expires: ${formatLusaka(invoice.expiresAt)}`,
    '',
    'Forward this message to the buyer. They can pay from the link or the QR. They do not need a ChatPay account.',
    `Ask them to send /watch ${invoice.publicId} here if they want the receipt in chat.`,
    '',
    'NETWORK: SOLANA DEVNET — TEST USDC ONLY',
  ].join('\n');
}

export function paidMessage(config: AppConfig, invoice: Invoice, receipt: Receipt): string {
  return [
    'Payment received!',
    '',
    `Product: ${invoice.description}`,
    `Amount: ${formatUsdc(invoice.amountAtomic)} USDC`,
    'Status: PAID',
    `Invoice: ${invoice.publicId}`,
    '',
    `Transaction: ${receipt.explorerUrl}`,
    `Receipt: ${receiptUrl(config, invoice.publicId)}`,
  ].join('\n');
}

export function buyerReceiptMessage(config: AppConfig, invoice: Invoice, receipt: Receipt): string {
  return [
    'Payment confirmed.',
    '',
    `${config.merchantName}`,
    `Product: ${invoice.description}`,
    `Amount: ${formatUsdc(invoice.amountAtomic)} USDC`,
    `Receipt: ${receipt.receiptNumber}`,
    receiptUrl(config, invoice.publicId),
    '',
    `Transaction: ${receipt.explorerUrl}`,
  ].join('\n');
}

export async function handleChatMessage(
  service: InvoiceService,
  config: AppConfig,
  input: { text: string; channel: Exclude<Channel, 'dashboard'>; chatId: string; displayName?: string | null },
): Promise<ChatReply> {
  const command = parseChatCommand(input.text);

  try {
    switch (command.type) {
      case 'start':
        service.registerIdentity({
          channel: input.channel,
          externalId: input.chatId,
          role: 'seller',
          displayName: input.displayName ?? null,
        });
        return { text: `${config.merchantName}, ${config.merchantCity}.\n\nYou are registered on this chat. Ask me for an invoice and I will send a Solana Pay checkout for USDC on Devnet.\n\n${HELP}` };
      case 'help':
      case 'usage':
        return { text: HELP };
      case 'catalog':
        return { text: [
          `${config.merchantName} floor`,
          '',
          ...CATALOG.map((piece) => `${piece.sku} · ${piece.name} · ${piece.priceUsdc} USDC`),
          '',
          'Send /pay 12.50 "Aviator sunglasses" or /invoice sku GV-SUN-AURUM',
        ].join('\n') };
      case 'invoices': {
        const rows = service.list({ channelChatId: input.chatId, limit: 5 });
        if (rows.length === 0) return { text: 'No invoices in this chat yet. Send /pay 12.50 "Aviator sunglasses"' };
        return {
          text: rows
            .map((row) => `${row.publicId} · ${formatUsdc(row.amountAtomic)} USDC · ${row.status} · ${row.description}`)
            .join('\n'),
        };
      }
      case 'invoice': {
        const invoice = await service.create({
          amount: command.amount,
          description: command.description,
          channel: input.channel,
          channelChatId: input.chatId,
          displayName: input.displayName ?? null,
        });
        return { text: invoiceMessage(config, invoice), payUrl: invoice.solanaPayUrl };
      }
      case 'invoice_sku': {
        const invoice = await service.create({
          sku: command.sku,
          channel: input.channel,
          channelChatId: input.chatId,
          displayName: input.displayName ?? null,
        });
        return { text: invoiceMessage(config, invoice), payUrl: invoice.solanaPayUrl };
      }
      case 'watch': {
        const invoice = service.watchAsBuyer(command.publicId, {
          channel: input.channel,
          chatId: input.chatId,
          displayName: input.displayName ?? null,
        });
        return { text: `You will receive the receipt for ${invoice.publicId} in this chat when the payment is verified.\n${checkoutUrl(config, invoice.publicId)}` };
      }
      case 'status': {
        const found = await service.refresh(command.publicId);
        if (!found) return { text: `No invoice ${command.publicId}.` };
        const invoice = found.invoice;
        const lines = [
          `${invoice.publicId} · ${invoice.description}`,
          `${formatUsdc(invoice.amountAtomic)} USDC`,
          statusLine(invoice),
        ];
        if (invoice.status === 'pending') lines.push(checkoutUrl(config, invoice.publicId));
        if (invoice.status === 'paid') lines.push(receiptUrl(config, invoice.publicId));
        return { text: lines.join('\n') };
      }
      case 'cancel': {
        const invoice = service.cancel(command.publicId, { channel: input.channel, channelChatId: input.chatId });
        return { text: `${invoice.publicId} is ${invoice.status}.` };
      }
      case 'unknown':
        return { text: 'I can invoice a piece, check a payment, or list recent invoices. Send /help.' };
    }
  } catch (error) {
    if (error instanceof ChatPayError) return { text: error.message };
    throw error;
  }
}
