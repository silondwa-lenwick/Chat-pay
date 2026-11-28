import { CATALOG } from './catalog.js';
import { checkoutUrl, receiptUrl, type AppConfig } from './config.js';
import { parseChatCommand } from './commands.js';
import { ChatPayError } from './errors.js';
import { formatUsdc } from './money.js';
import { formatLusaka } from './time.js';
import type { Channel, Invoice, InvoiceService, Receipt } from './invoices.js';

const HELP = [
  'Greys Vault on ChatPay',
  '',
  '/invoice 185 Aurum Oval Sunglasses',
  '/invoice sku GV-SUN-AURUM',
  '/status gv_xxxxxxxx',
  '/cancel gv_xxxxxxxx',
  '/invoices',
  '/catalog',
  '/help',
  '',
  'Amounts are USDC on Solana Devnet. I will send a checkout link and confirm here when the transfer is verified.',
].join('\n');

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
    case 'mismatch':
      return `Not accepted. ${invoice.mismatchReason ?? 'The transfer did not match this invoice.'}`;
  }
}

export function invoiceMessage(config: AppConfig, invoice: Invoice): string {
  return [
    `${config.merchantName} invoice ${invoice.publicId}`,
    '',
    invoice.description,
    `${formatUsdc(invoice.amountAtomic)} USDC · Solana Devnet`,
    '',
    `Pay: ${checkoutUrl(config, invoice.publicId)}`,
    '',
    `Expires ${formatLusaka(invoice.expiresAt)}. I will message you when the payment is verified on-chain.`,
  ].join('\n');
}

export function paidMessage(config: AppConfig, invoice: Invoice, receipt: Receipt): string {
  const short = `${receipt.signature.slice(0, 8)}…${receipt.signature.slice(-8)}`;
  return [
    `Payment verified for ${invoice.publicId}`,
    '',
    invoice.description,
    `${formatUsdc(invoice.amountAtomic)} USDC`,
    '',
    `Signature: ${short}`,
    `Receipt: ${receiptUrl(config, invoice.publicId)}`,
    '',
    `${config.merchantName} · Solana Devnet`,
  ].join('\n');
}

export async function handleChatMessage(
  service: InvoiceService,
  config: AppConfig,
  input: { text: string; channel: Exclude<Channel, 'dashboard'>; chatId: string },
): Promise<string> {
  const command = parseChatCommand(input.text);

  try {
    switch (command.type) {
      case 'start':
        return `${config.merchantName}, ${config.merchantCity}.\n\nAsk me for an invoice and I will send a Solana Pay checkout for USDC on Devnet.\n\n${HELP}`;
      case 'help':
      case 'usage':
        return HELP;
      case 'catalog':
        return [
          `${config.merchantName} floor`,
          '',
          ...CATALOG.map((piece) => `${piece.sku} · ${piece.name} · ${piece.priceUsdc} USDC`),
          '',
          'Send /invoice sku GV-SUN-AURUM or /invoice 185 Aurum Oval Sunglasses',
        ].join('\n');
      case 'invoices': {
        const rows = service.list({ channelChatId: input.chatId, limit: 5 });
        if (rows.length === 0) return 'No invoices in this chat yet. Send /invoice 185 Aurum Oval Sunglasses';
        return rows
          .map((row) => `${row.publicId} · ${formatUsdc(row.amountAtomic)} USDC · ${row.status} · ${row.description}`)
          .join('\n');
      }
      case 'invoice': {
        const invoice = await service.create({
          amount: command.amount,
          description: command.description,
          channel: input.channel,
          channelChatId: input.chatId,
        });
        return invoiceMessage(config, invoice);
      }
      case 'invoice_sku': {
        const invoice = await service.create({
          sku: command.sku,
          channel: input.channel,
          channelChatId: input.chatId,
        });
        return invoiceMessage(config, invoice);
      }
      case 'status': {
        const found = await service.refresh(command.publicId);
        if (!found) return `No invoice ${command.publicId}.`;
        const invoice = found.invoice;
        const lines = [
          `${invoice.publicId} · ${invoice.description}`,
          `${formatUsdc(invoice.amountAtomic)} USDC`,
          statusLine(invoice),
        ];
        if (invoice.status === 'pending') lines.push(checkoutUrl(config, invoice.publicId));
        if (invoice.status === 'paid') lines.push(receiptUrl(config, invoice.publicId));
        return lines.join('\n');
      }
      case 'cancel': {
        const invoice = service.cancel(command.publicId, { channel: input.channel, channelChatId: input.chatId });
        return `${invoice.publicId} is ${invoice.status}.`;
      }
      case 'unknown':
        return 'I can invoice a piece, check a payment, or list recent invoices. Send /help.';
    }
  } catch (error) {
    if (error instanceof ChatPayError) return error.message;
    throw error;
  }
}
