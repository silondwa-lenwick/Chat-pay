import { randomUUID } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import Database from 'better-sqlite3';
import { drizzle, type BetterSQLite3Database } from 'drizzle-orm/better-sqlite3';
import { integer, sqliteTable, text } from 'drizzle-orm/sqlite-core';

export const sellers = sqliteTable('sellers', {
  id: text('id').primaryKey(),
  displayName: text('display_name').notNull(),
  wallet: text('wallet'),
  createdAt: integer('created_at', { mode: 'number' }).notNull(),
});

export const channelIdentities = sqliteTable('channel_identities', {
  id: text('id').primaryKey(),
  sellerId: text('seller_id'),
  role: text('role').notNull(),
  channel: text('channel').notNull(),
  externalId: text('external_id').notNull(),
  displayName: text('display_name'),
  createdAt: integer('created_at', { mode: 'number' }).notNull(),
});

export const webhookEvents = sqliteTable('webhook_events', {
  id: text('id').primaryKey(),
  source: text('source').notNull(),
  eventId: text('event_id').notNull(),
  createdAt: integer('created_at', { mode: 'number' }).notNull(),
});

export const invoices = sqliteTable('invoices', {
  id: text('id').primaryKey(),
  publicId: text('public_id').notNull().unique(),
  sellerId: text('seller_id'),
  buyerIdentityId: text('buyer_identity_id'),
  reference: text('reference').notNull().unique(),
  amountAtomic: text('amount_atomic').notNull(),
  amountMicro: text('amount_micro'),
  description: text('description').notNull(),
  item: text('item'),
  customerLabel: text('customer_label'),
  sku: text('sku'),
  status: text('status').notNull(),
  channel: text('channel').notNull(),
  channelChatId: text('channel_chat_id'),
  buyerChannel: text('buyer_channel'),
  buyerChatId: text('buyer_chat_id'),
  recipient: text('recipient').notNull(),
  mint: text('mint').notNull(),
  solanaPayUrl: text('solana_pay_url').notNull(),
  checkoutUrl: text('checkout_url'),
  signature: text('signature'),
  mismatchReason: text('mismatch_reason'),
  createdAt: integer('created_at', { mode: 'number' }).notNull(),
  expiresAt: integer('expires_at', { mode: 'number' }).notNull(),
  paidAt: integer('paid_at', { mode: 'number' }),
});

export const receipts = sqliteTable('receipts', {
  id: text('id').primaryKey(),
  invoiceId: text('invoice_id').notNull().unique(),
  publicId: text('public_id').notNull(),
  signature: text('signature').notNull(),
  slot: text('slot'),
  amountAtomic: text('amount_atomic').notNull(),
  recipient: text('recipient').notNull(),
  mint: text('mint').notNull(),
  reference: text('reference').notNull(),
  description: text('description').notNull(),
  explorerUrl: text('explorer_url').notNull(),
  receiptNumber: text('receipt_number'),
  paidAt: integer('paid_at', { mode: 'number' }).notNull(),
});

const schema = { sellers, channelIdentities, webhookEvents, invoices, receipts };

const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS invoices (
  id TEXT PRIMARY KEY,
  public_id TEXT NOT NULL UNIQUE,
  reference TEXT NOT NULL UNIQUE,
  amount_atomic TEXT NOT NULL,
  description TEXT NOT NULL,
  customer_label TEXT,
  sku TEXT,
  status TEXT NOT NULL,
  channel TEXT NOT NULL,
  channel_chat_id TEXT,
  recipient TEXT NOT NULL,
  mint TEXT NOT NULL,
  solana_pay_url TEXT NOT NULL,
  signature TEXT,
  mismatch_reason TEXT,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  paid_at INTEGER
);
CREATE TABLE IF NOT EXISTS receipts (
  id TEXT PRIMARY KEY,
  invoice_id TEXT NOT NULL UNIQUE REFERENCES invoices(id),
  public_id TEXT NOT NULL,
  signature TEXT NOT NULL,
  slot TEXT,
  amount_atomic TEXT NOT NULL,
  recipient TEXT NOT NULL,
  mint TEXT NOT NULL,
  reference TEXT NOT NULL,
  description TEXT NOT NULL,
  explorer_url TEXT NOT NULL,
  paid_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS invoices_status_idx ON invoices(status, created_at);
CREATE INDEX IF NOT EXISTS invoices_chat_idx ON invoices(channel_chat_id, created_at);
CREATE TABLE IF NOT EXISTS sellers (
  id TEXT PRIMARY KEY,
  display_name TEXT NOT NULL,
  wallet TEXT,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS channel_identities (
  id TEXT PRIMARY KEY,
  seller_id TEXT REFERENCES sellers(id),
  role TEXT NOT NULL,
  channel TEXT NOT NULL,
  external_id TEXT NOT NULL,
  display_name TEXT,
  created_at INTEGER NOT NULL,
  UNIQUE(channel, external_id, role)
);
CREATE TABLE IF NOT EXISTS webhook_events (
  id TEXT PRIMARY KEY,
  source TEXT NOT NULL,
  event_id TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  UNIQUE(source, event_id)
);
`;

function columnNames(sqlite: Database.Database, table: string): Set<string> {
  const rows = sqlite.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[];
  return new Set(rows.map((row) => row.name));
}

function ensureColumn(sqlite: Database.Database, table: string, name: string, definition: string) {
  if (!columnNames(sqlite, table).has(name)) {
    sqlite.exec(`ALTER TABLE ${table} ADD COLUMN ${definition}`);
  }
}

function migrate(sqlite: Database.Database) {
  for (const [name, definition] of [
    ['seller_id', 'seller_id TEXT REFERENCES sellers(id)'],
    ['buyer_identity_id', 'buyer_identity_id TEXT REFERENCES channel_identities(id)'],
    ['amount_micro', 'amount_micro TEXT'],
    ['item', 'item TEXT'],
    ['buyer_channel', 'buyer_channel TEXT'],
    ['buyer_chat_id', 'buyer_chat_id TEXT'],
    ['checkout_url', 'checkout_url TEXT'],
  ] as const) {
    ensureColumn(sqlite, 'invoices', name, definition);
  }
  ensureColumn(sqlite, 'receipts', 'receipt_number', 'receipt_number TEXT');
  sqlite.exec(`
    UPDATE invoices SET amount_micro = amount_atomic WHERE amount_micro IS NULL;
    UPDATE invoices SET item = description WHERE item IS NULL;
    UPDATE invoices SET status = 'failed' WHERE status = 'mismatch';
    CREATE UNIQUE INDEX IF NOT EXISTS invoices_signature_unique ON invoices(signature) WHERE signature IS NOT NULL;
    CREATE UNIQUE INDEX IF NOT EXISTS receipts_signature_unique ON receipts(signature);
    CREATE UNIQUE INDEX IF NOT EXISTS receipts_number_unique ON receipts(receipt_number) WHERE receipt_number IS NOT NULL;
  `);
}

export type AppDatabase = BetterSQLite3Database<typeof schema>;

export type DatabaseHandle = {
  db: AppDatabase;
  sqlite: Database.Database;
  close: () => void;
};

export function openDatabase(path: string): DatabaseHandle {
  if (path !== ':memory:') {
    mkdirSync(dirname(path), { recursive: true });
  }
  const sqlite = new Database(path);
  sqlite.pragma('foreign_keys = ON');
  sqlite.pragma('busy_timeout = 5000');
  if (path !== ':memory:') {
    sqlite.pragma('journal_mode = WAL');
  }
  sqlite.exec(SCHEMA_SQL);
  migrate(sqlite);
  const db = drizzle(sqlite, { schema });
  return {
    db,
    sqlite,
    close: () => sqlite.close(),
  };
}

/** Returns false when this webhook delivery was already processed. */
export function claimWebhookEvent(handle: DatabaseHandle, source: string, eventId: string): boolean {
  try {
    handle.db.insert(webhookEvents).values({
      id: randomId(),
      source,
      eventId,
      createdAt: Date.now(),
    }).run();
    return true;
  } catch (error) {
    if (typeof error === 'object' && error !== null && 'code' in error && (error as { code: string }).code === 'SQLITE_CONSTRAINT_UNIQUE') {
      return false;
    }
    throw error;
  }
}

function randomId(): string {
  return randomUUID();
}
