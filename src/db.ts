import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import Database from 'better-sqlite3';
import { drizzle, type BetterSQLite3Database } from 'drizzle-orm/better-sqlite3';
import { integer, sqliteTable, text } from 'drizzle-orm/sqlite-core';

export const invoices = sqliteTable('invoices', {
  id: text('id').primaryKey(),
  publicId: text('public_id').notNull().unique(),
  reference: text('reference').notNull().unique(),
  amountAtomic: text('amount_atomic').notNull(),
  description: text('description').notNull(),
  customerLabel: text('customer_label'),
  sku: text('sku'),
  status: text('status').notNull(),
  channel: text('channel').notNull(),
  channelChatId: text('channel_chat_id'),
  recipient: text('recipient').notNull(),
  mint: text('mint').notNull(),
  solanaPayUrl: text('solana_pay_url').notNull(),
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
  paidAt: integer('paid_at', { mode: 'number' }).notNull(),
});

const schema = { invoices, receipts };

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
`;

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
  const db = drizzle(sqlite, { schema });
  return {
    db,
    sqlite,
    close: () => sqlite.close(),
  };
}
