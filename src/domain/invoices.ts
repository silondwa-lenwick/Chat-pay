import { randomBytes, randomUUID } from 'node:crypto';
import { and, asc, desc, eq } from 'drizzle-orm';
import { findPiece } from './catalog.js';
import { checkoutUrl, explorerTxUrl, type AppConfig } from '../config.js';
import { channelIdentities, claimWebhookEvent, invoices, receipts, sellers, type DatabaseHandle } from '../db/client.js';
import { ChatPayError } from './errors.js';
import { formatUsdc, parseUsdc } from './money.js';
import { createPaymentRequest, paymentCriteria, type PaymentVerifier, type VerificationOutcome } from '../pay/solana.js';

export type InvoiceStatus = 'pending' | 'paid' | 'expired' | 'cancelled' | 'failed';
export type Channel = 'dashboard' | 'telegram' | 'whatsapp';

export type Invoice = {
  id: string;
  publicId: string;
  reference: string;
  amountAtomic: bigint;
  description: string;
  customerLabel: string | null;
  sku: string | null;
  status: InvoiceStatus;
  channel: Channel;
  channelChatId: string | null;
  sellerId: string | null;
  buyerIdentityId: string | null;
  buyerChannel: Channel | null;
  buyerChatId: string | null;
  recipient: string;
  mint: string;
  solanaPayUrl: string;
  signature: string | null;
  mismatchReason: string | null;
  createdAt: number;
  expiresAt: number;
  paidAt: number | null;
};

export type Receipt = {
  id: string;
  invoiceId: string;
  publicId: string;
  signature: string;
  slot: string | null;
  amountAtomic: bigint;
  recipient: string;
  mint: string;
  reference: string;
  description: string;
  explorerUrl: string;
  receiptNumber: string;
  paidAt: number;
};

export type CreateInvoiceInput = {
  amount?: string;
  description?: string;
  customerLabel?: string | null;
  sku?: string | null;
  channel: Channel;
  channelChatId?: string | null;
  displayName?: string | null;
};

const PUBLIC_ALPHABET = 'abcdefghjkmnpqrstuvwxyz23456789';
const STATUSES = new Set<InvoiceStatus>(['pending', 'paid', 'expired', 'cancelled', 'failed']);
const CHANNELS = new Set<Channel>(['dashboard', 'telegram', 'whatsapp']);

type InvoiceRow = typeof invoices.$inferSelect;
type ReceiptRow = typeof receipts.$inferSelect;

function newPublicId(): string {
  const bytes = randomBytes(8);
  let id = 'gv_';
  for (const byte of bytes) id += PUBLIC_ALPHABET[byte % PUBLIC_ALPHABET.length];
  return id;
}

function newReceiptNumber(): string {
  const bytes = randomBytes(4);
  let id = 'RCP-';
  for (const byte of bytes) id += PUBLIC_ALPHABET[byte % PUBLIC_ALPHABET.length];
  return id;
}

export function isPublicId(value: string): boolean {
  return /^gv_[a-z0-9]{8}$/.test(value);
}

function cleanText(value: string, max: number, label: string): string {
  const cleaned = value.replace(/[\u0000-\u001F\u007F]/g, ' ').replace(/\s+/g, ' ').trim();
  if (!cleaned) throw new ChatPayError(`${label} is required.`);
  if (cleaned.length > max) throw new ChatPayError(`${label} must be ${max} characters or fewer.`);
  return cleaned;
}

function asStatus(value: string): InvoiceStatus {
  if (!STATUSES.has(value as InvoiceStatus)) {
    throw new Error(`Unknown invoice status: ${value}`);
  }
  return value as InvoiceStatus;
}

function asChannel(value: string): Channel {
  if (!CHANNELS.has(value as Channel)) {
    throw new Error(`Unknown channel: ${value}`);
  }
  return value as Channel;
}

function mapInvoice(row: InvoiceRow): Invoice {
  return {
    id: row.id,
    publicId: row.publicId,
    reference: row.reference,
    amountAtomic: BigInt(row.amountAtomic),
    description: row.description,
    customerLabel: row.customerLabel,
    sku: row.sku,
    status: asStatus(row.status),
    channel: asChannel(row.channel),
    channelChatId: row.channelChatId,
    sellerId: row.sellerId,
    buyerIdentityId: row.buyerIdentityId,
    buyerChannel: row.buyerChannel ? asChannel(row.buyerChannel) : null,
    buyerChatId: row.buyerChatId,
    recipient: row.recipient,
    mint: row.mint,
    solanaPayUrl: row.solanaPayUrl,
    signature: row.signature,
    mismatchReason: row.mismatchReason,
    createdAt: row.createdAt,
    expiresAt: row.expiresAt,
    paidAt: row.paidAt,
  };
}

function mapReceipt(row: ReceiptRow): Receipt {
  return {
    id: row.id,
    invoiceId: row.invoiceId,
    publicId: row.publicId,
    signature: row.signature,
    slot: row.slot,
    amountAtomic: BigInt(row.amountAtomic),
    recipient: row.recipient,
    mint: row.mint,
    reference: row.reference,
    description: row.description,
    explorerUrl: row.explorerUrl,
    receiptNumber: row.receiptNumber ?? row.id,
    paidAt: row.paidAt,
  };
}

function isUniqueConstraint(error: unknown): boolean {
  return typeof error === 'object' && error !== null && 'code' in error && (error as { code: string }).code === 'SQLITE_CONSTRAINT_UNIQUE';
}

export class InvoiceService {
  private readonly lastCheck = new Map<string, number>();

  constructor(
    private readonly handle: DatabaseHandle,
    private readonly config: AppConfig,
    private readonly verifier: PaymentVerifier,
  ) {}

  async create(input: CreateInvoiceInput): Promise<Invoice> {
    if (!this.config.merchantWallet) {
      throw new ChatPayError(
        'Set MERCHANT_WALLET_ADDRESS to the Greys Vault Devnet wallet before creating invoices.',
        409,
      );
    }

    let amount = input.amount?.trim() ?? '';
    let description = input.description?.trim() ?? '';
    let sku = input.sku?.trim() ? input.sku.trim().toUpperCase() : null;

    if (sku) {
      const piece = findPiece(sku);
      if (!piece) throw new ChatPayError(`Unknown piece ${sku}.`);
      if (!amount) amount = piece.priceUsdc;
      if (!description) description = piece.name;
    }

    const amountAtomic = parseUsdc(amount);
    description = cleanText(description, 140, 'Description');
    const customerLabel = input.customerLabel?.trim()
      ? cleanText(input.customerLabel, 80, 'Customer note')
      : null;

    const now = Date.now();
    const expiresAt = now + this.config.invoiceTtlMinutes * 60_000;

    for (let attempt = 0; attempt < 3; attempt += 1) {
      const publicId = newPublicId();
      const request = await createPaymentRequest({
        recipient: this.config.merchantWallet,
        mint: this.config.usdcMint,
        amountAtomic,
        description,
        publicId,
        label: this.config.merchantName,
      });
      const id = randomUUID();
      try {
        const sellerId = this.merchantSellerId();
        if (input.channelChatId) {
          this.registerIdentity({
            channel: input.channel,
            externalId: input.channelChatId,
            role: 'seller',
            displayName: input.displayName ?? null,
            sellerId,
          });
        }
        this.handle.db
          .insert(invoices)
          .values({
            id,
            publicId,
            sellerId,
            buyerIdentityId: null,
            reference: request.reference,
            amountAtomic: amountAtomic.toString(),
            amountMicro: amountAtomic.toString(),
            description,
            item: description,
            customerLabel,
            sku,
            status: 'pending',
            channel: input.channel,
            channelChatId: input.channelChatId ?? null,
            buyerChannel: null,
            buyerChatId: null,
            recipient: this.config.merchantWallet,
            mint: this.config.usdcMint,
            solanaPayUrl: request.url,
            checkoutUrl: checkoutUrl(this.config, publicId),
            signature: null,
            mismatchReason: null,
            createdAt: now,
            expiresAt,
            paidAt: null,
          })
          .run();
        return this.must(publicId);
      } catch (error) {
        if (isUniqueConstraint(error) && attempt < 2) continue;
        throw error;
      }
    }
    throw new ChatPayError('Could not allocate an invoice id.', 500);
  }

  getByPublicId(publicId: string): Invoice | null {
    const row = this.handle.db.select().from(invoices).where(eq(invoices.publicId, publicId)).get();
    return row ? mapInvoice(row) : null;
  }

  list(options?: { status?: InvoiceStatus; channelChatId?: string; query?: string; limit?: number }): Invoice[] {
    const query = options?.query?.trim().toLowerCase();
    const rows = this.handle.db.select().from(invoices).orderBy(desc(invoices.createdAt)).all();
    return rows
      .map(mapInvoice)
      .filter((row) => (options?.status ? row.status === options.status : true))
      .filter((row) => (options?.channelChatId ? row.channelChatId === options.channelChatId : true))
      .filter((row) => {
        if (!query) return true;
        const haystack = [row.publicId, row.description, row.customerLabel ?? '', row.signature ?? '', row.reference].join(' ').toLowerCase();
        return haystack.includes(query);
      })
      .slice(0, options?.limit ?? 50);
  }

  listPending(limit = 20): Invoice[] {
    const rows = this.handle.db
      .select()
      .from(invoices)
      .where(eq(invoices.status, 'pending'))
      .orderBy(asc(invoices.createdAt))
      .limit(limit)
      .all();
    return rows.map(mapInvoice);
  }

  receiptFor(publicId: string): Receipt | null {
    const row = this.handle.db.select().from(receipts).where(eq(receipts.publicId, publicId)).get();
    return row ? mapReceipt(row) : null;
  }

  stats(): { total: number; pending: number; paid: number; expired: number; cancelled: number; failed: number; settledAtomic: bigint } {
    const rows = this.handle.db
      .select({ status: invoices.status, amountAtomic: invoices.amountAtomic })
      .from(invoices)
      .all();
    const stats = { total: rows.length, pending: 0, paid: 0, expired: 0, cancelled: 0, failed: 0, settledAtomic: 0n };
    for (const row of rows) {
      if (row.status === 'pending') stats.pending += 1;
      if (row.status === 'paid') {
        stats.paid += 1;
        stats.settledAtomic += BigInt(row.amountAtomic);
      }
      if (row.status === 'expired') stats.expired += 1;
      if (row.status === 'cancelled') stats.cancelled += 1;
      if (row.status === 'failed') stats.failed += 1;
    }
    return stats;
  }

  claimEvent(source: string, eventId: string): boolean {
    return claimWebhookEvent(this.handle, source, eventId);
  }

  registerIdentity(input: { channel: Channel; externalId: string; role: 'seller' | 'buyer'; displayName?: string | null; sellerId?: string | null }): string {
    const existing = this.handle.db
      .select()
      .from(channelIdentities)
      .where(and(
        eq(channelIdentities.channel, input.channel),
        eq(channelIdentities.externalId, input.externalId),
        eq(channelIdentities.role, input.role),
      ))
      .get();
    if (existing) {
      if (input.displayName && input.displayName !== existing.displayName) {
        this.handle.db.update(channelIdentities).set({ displayName: input.displayName }).where(eq(channelIdentities.id, existing.id)).run();
      }
      return existing.id;
    }
    const id = randomUUID();
    this.handle.db.insert(channelIdentities).values({
      id,
      sellerId: input.sellerId ?? (input.role === 'seller' ? this.merchantSellerId() : null),
      role: input.role,
      channel: input.channel,
      externalId: input.externalId,
      displayName: input.displayName ?? null,
      createdAt: Date.now(),
    }).run();
    return id;
  }

  /** Attach the buyer chat that should receive the receipt. The seller chat cannot claim itself. */
  watchAsBuyer(publicId: string, input: { channel: Channel; chatId: string; displayName?: string | null }): Invoice {
    const invoice = this.getByPublicId(publicId);
    if (!invoice) throw new ChatPayError('No invoice with that id.', 404);
    if (invoice.channel === input.channel && invoice.channelChatId === input.chatId) {
      throw new ChatPayError('You created this invoice. Forward the checkout link to the buyer, or ask them to send /watch ' + invoice.publicId);
    }
    if (invoice.buyerChatId && invoice.buyerChatId !== input.chatId) {
      throw new ChatPayError('A buyer is already attached to this invoice.');
    }
    const buyerIdentityId = this.registerIdentity({
      channel: input.channel,
      externalId: input.chatId,
      role: 'buyer',
      displayName: input.displayName ?? null,
    });
    this.handle.db.update(invoices).set({
      buyerIdentityId,
      buyerChannel: input.channel,
      buyerChatId: input.chatId,
    }).where(eq(invoices.id, invoice.id)).run();
    return this.must(publicId);
  }

  cancel(publicId: string, actor?: { channel: Channel; channelChatId: string }): Invoice {
    const invoice = this.getByPublicId(publicId);
    if (!invoice) throw new ChatPayError('No invoice with that id.', 404);
    if (actor) {
      const sameChat = invoice.channel === actor.channel && invoice.channelChatId === actor.channelChatId;
      if (!sameChat) {
        throw new ChatPayError('That invoice was opened in another chat. Cancel it from the desk, or from the chat that created it.', 403);
      }
    }
    if (invoice.status === 'paid') throw new ChatPayError('This invoice is already paid.');
    if (invoice.status === 'cancelled') return invoice;
    if (invoice.status !== 'pending') {
      throw new ChatPayError(`This invoice is ${invoice.status} and can no longer be cancelled.`);
    }
    const result = this.handle.db
      .update(invoices)
      .set({ status: 'cancelled' })
      .where(and(eq(invoices.id, invoice.id), eq(invoices.status, 'pending')))
      .run();
    if (result.changes !== 1) return this.must(publicId);
    return this.must(publicId);
  }

  /**
   * Ask Devnet whether this invoice has been paid, then persist the outcome.
   * Paid is written only when verify() returns outcome "paid".
   */
  async refresh(publicId: string, options?: { force?: boolean }): Promise<{ invoice: Invoice; becamePaid: boolean } | null> {
    const current = this.getByPublicId(publicId);
    if (!current) return null;
    if (current.status !== 'pending') return { invoice: current, becamePaid: false };

    const now = Date.now();
    const previous = this.lastCheck.get(current.id) ?? 0;
    if (!options?.force && now - previous < 3000) {
      return { invoice: this.must(publicId), becamePaid: false };
    }
    this.lastCheck.set(current.id, now);

    const outcome = await this.verifier.verify(current);
    const becamePaid = this.applyVerification(current, outcome);
    return { invoice: this.must(publicId), becamePaid };
  }

  applyVerification(invoice: Invoice, outcome: VerificationOutcome): boolean {
    if (invoice.status !== 'pending') return false;
    const late = Date.now() >= invoice.expiresAt;

    if (late && outcome.outcome === 'pending') {
      this.markTerminal(invoice.id, 'expired', null, null);
      return false;
    }

    if (late && (outcome.outcome === 'paid' || outcome.outcome === 'failed')) {
      this.markTerminal(
        invoice.id,
        'failed',
        null,
        'This invoice had already expired. The transfer was not accepted.',
      );
      return false;
    }

    if (outcome.outcome === 'paid') {
      if (this.signatureTaken(outcome.signature, invoice.id)) {
        this.markTerminal(invoice.id, 'failed', null, 'This transaction signature was already used on another invoice.');
        return false;
      }
      return this.recordPaid(invoice, outcome.signature, outcome.slot);
    }

    if (outcome.outcome === 'failed') {
      const signature = this.signatureTaken(outcome.signature, invoice.id) ? null : outcome.signature;
      this.markTerminal(invoice.id, 'failed', signature, outcome.reason);
    }

    return false;
  }

  criteriaFor(invoice: Invoice) {
    return paymentCriteria(invoice);
  }

  private recordPaid(invoice: Invoice, signature: string, slot: string | null): boolean {
    const paidAt = Date.now();
    let inserted = false;
    this.handle.db.transaction((tx) => {
      const updated = tx
        .update(invoices)
        .set({
          status: 'paid',
          signature,
          paidAt,
          mismatchReason: null,
        })
        .where(and(eq(invoices.id, invoice.id), eq(invoices.status, 'pending')))
        .run();
      if (updated.changes !== 1) return;
      tx.insert(receipts)
        .values({
          id: randomUUID(),
          invoiceId: invoice.id,
          publicId: invoice.publicId,
          signature,
          slot,
          amountAtomic: invoice.amountAtomic.toString(),
          recipient: invoice.recipient,
          mint: invoice.mint,
          reference: invoice.reference,
          description: invoice.description,
          explorerUrl: explorerTxUrl(signature),
          receiptNumber: newReceiptNumber(),
          paidAt,
        })
        .run();
      inserted = true;
    });
    return inserted;
  }

  private merchantSellerId(): string {
    const wallet = this.config.merchantWallet;
    const existing = wallet
      ? this.handle.db.select().from(sellers).where(eq(sellers.wallet, wallet)).get()
      : this.handle.db.select().from(sellers).where(eq(sellers.displayName, this.config.merchantName)).get();
    if (existing) return existing.id;
    const id = randomUUID();
    this.handle.db.insert(sellers).values({
      id,
      displayName: this.config.merchantName,
      wallet,
      createdAt: Date.now(),
    }).run();
    return id;
  }

  private signatureTaken(signature: string, invoiceId: string): boolean {
    const row = this.handle.db.select().from(invoices).where(eq(invoices.signature, signature)).get();
    return Boolean(row && row.id !== invoiceId);
  }

  private markTerminal(invoiceId: string, status: 'expired' | 'failed', signature: string | null, reason: string | null) {
    this.handle.db
      .update(invoices)
      .set({ status, signature, mismatchReason: reason })
      .where(and(eq(invoices.id, invoiceId), eq(invoices.status, 'pending')))
      .run();
  }

  private must(publicId: string): Invoice {
    const invoice = this.getByPublicId(publicId);
    if (!invoice) throw new ChatPayError('Invoice disappeared after it was written.', 500);
    return invoice;
  }
}

export function ledgerStamp(rows: Invoice[]): string {
  return rows.map((row) => `${row.publicId}:${row.status}:${row.signature ?? ''}`).join('|');
}

export type InvoiceJson = {
  publicId: string;
  status: InvoiceStatus;
  amountUsdc: string;
  amountAtomic: string;
  description: string;
  customerLabel: string | null;
  sku: string | null;
  channel: Channel;
  reference: string;
  recipient: string;
  mint: string;
  solanaPayUrl: string;
  checkoutUrl: string;
  receiptUrl: string;
  signature: string | null;
  failureReason: string | null;
  createdAt: string;
  expiresAt: string;
  paidAt: string | null;
};

export function toInvoiceJson(invoice: Invoice, config: AppConfig): InvoiceJson {
  return {
    publicId: invoice.publicId,
    status: invoice.status,
    amountUsdc: formatUsdc(invoice.amountAtomic),
    amountAtomic: invoice.amountAtomic.toString(),
    description: invoice.description,
    customerLabel: invoice.customerLabel,
    sku: invoice.sku,
    channel: invoice.channel,
    reference: invoice.reference,
    recipient: invoice.recipient,
    mint: invoice.mint,
    solanaPayUrl: invoice.solanaPayUrl,
    checkoutUrl: checkoutUrl(config, invoice.publicId),
    receiptUrl: `${config.publicBaseUrl}/receipt/${invoice.publicId}`,
    signature: invoice.signature,
    failureReason: invoice.mismatchReason,
    createdAt: new Date(invoice.createdAt).toISOString(),
    expiresAt: new Date(invoice.expiresAt).toISOString(),
    paidAt: invoice.paidAt ? new Date(invoice.paidAt).toISOString() : null,
  };
}
