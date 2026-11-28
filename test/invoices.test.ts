import assert from 'node:assert/strict';
import { test } from 'node:test';
import { eq } from 'drizzle-orm';
import { handleChatMessage } from '../src/commands/handle.js';
import { invoices } from '../src/db/client.js';
import { ChatPayError } from '../src/domain/errors.js';
import { DEVNET_USDC_MINT } from '../src/config.js';
import { readTransferUrl } from '../src/pay/solana.js';
import { makeStack } from './helpers.js';
import type { PaymentVerifier } from '../src/pay/solana.js';

test('creates a pending invoice with a unique reference and a Solana Pay URL', async () => {
  const stack = await makeStack();
  try {
    const invoice = await stack.service.create({
      amount: '185.50',
      description: 'Aurum Oval Sunglasses',
      channel: 'dashboard',
    });
    assert.equal(invoice.status, 'pending');
    assert.equal(invoice.amountAtomic, 185_500_000n);
    assert.equal(invoice.mint, DEVNET_USDC_MINT);
    assert.equal(invoice.recipient, stack.config.merchantWallet);
    assert.match(invoice.publicId, /^gv_[a-z0-9]{8}$/);

    const again = await stack.service.create({
      sku: 'GV-EAR-LUNA',
      channel: 'telegram',
      channelChatId: '42',
    });
    assert.notEqual(again.reference, invoice.reference);
    assert.equal(again.description, 'Luna Hoop Earrings');
    assert.equal(again.amountAtomic, 240_000_000n);

    const parsed = readTransferUrl(invoice.solanaPayUrl);
    assert.equal(parsed.recipient, invoice.recipient);
    assert.equal(parsed.splToken, invoice.mint);
    assert.deepEqual(parsed.reference, [invoice.reference]);
    assert.equal(parsed.amount, 185.5);
    assert.equal(parsed.label, 'Greys Vault');
    assert.equal(parsed.memo, invoice.publicId);

    const criteria = stack.service.criteriaFor(invoice);
    assert.equal(criteria.recipient, invoice.recipient);
    assert.equal(criteria.splToken, invoice.mint);
    assert.equal(criteria.reference, invoice.reference);
    assert.equal(criteria.amount, 185.5);
  } finally {
    await stack.close();
  }
});

test('refuses invoices when the merchant wallet is not configured', async () => {
  const stack = await makeStack({ wallet: null });
  try {
    await assert.rejects(
      () => stack.service.create({ amount: '10', description: 'Test pendant', channel: 'dashboard' }),
      (error: unknown) => error instanceof ChatPayError && error.statusCode === 409,
    );
  } finally {
    await stack.close();
  }
});

test('cancel, expiry, failed payment, and paid bookkeeping follow the verification result', async () => {
  const stack = await makeStack();
  try {
    const invoice = await stack.service.create({
      amount: '310',
      description: 'Victoria Falls Pendant',
      channel: 'dashboard',
    });

    const cancelled = stack.service.cancel(invoice.publicId);
    assert.equal(cancelled.status, 'cancelled');
    assert.equal(stack.service.cancel(invoice.publicId).status, 'cancelled');

    const open = await stack.service.create({
      amount: '42.00',
      description: 'Nightline Titanium Frames',
      channel: 'telegram',
      channelChatId: '99',
    });
    stack.handle.db.update(invoices).set({ expiresAt: Date.now() - 1000 }).where(eq(invoices.id, open.id)).run();
    const expired = await stack.service.refresh(open.publicId);
    assert.equal(expired?.invoice.status, 'expired');
    assert.equal(stack.service.receiptFor(open.publicId), null);

    const reviewed = await stack.service.create({
      amount: '12',
      description: 'Kafue Gold Cuff',
      channel: 'whatsapp',
      channelChatId: 'whatsapp:+260971234567',
    });
    const failed = stack.service.applyVerification(reviewed, {
      outcome: 'failed',
      signature: 'failed-sig',
      reason: 'The transfer amount was lower than this invoice.',
    });
    assert.equal(failed, false);
    assert.equal(stack.service.getByPublicId(reviewed.publicId)?.status, 'failed');
    assert.equal(stack.service.receiptFor(reviewed.publicId), null);

    const settling = await stack.service.create({
      amount: '18',
      description: 'Solitaire Signet Ring',
      channel: 'dashboard',
    });
    const paid = stack.service.applyVerification(settling, {
      outcome: 'paid',
      signature: '5'.repeat(88),
      slot: '123',
    });
    assert.equal(paid, true);
    assert.equal(stack.service.applyVerification(settling, { outcome: 'paid', signature: 'other', slot: null }), false);
    const receipt = stack.service.receiptFor(settling.publicId);
    assert.ok(receipt);
    assert.equal(receipt.signature, '5'.repeat(88));
    assert.equal(receipt.reference, settling.reference);
    assert.equal(receipt.mint, DEVNET_USDC_MINT);
    assert.equal(stack.service.getByPublicId(settling.publicId)?.status, 'paid');
    assert.throws(() => stack.service.cancel(settling.publicId), ChatPayError);
  } finally {
    await stack.close();
  }
});

test('telegram invoice command creates a checkout link and will not cancel another chat', async () => {
  const stack = await makeStack();
  try {
    const reply = await handleChatMessage(stack.service, stack.config, {
      text: '/pay 12.50 "Aviator sunglasses"',
      channel: 'telegram',
      chatId: '100',
    });
    assert.match(reply.text, /Checkout: http:\/\/127\.0\.0\.1:47231\/pay\/gv_/);
    assert.match(reply.text, /Aviator sunglasses/);
    assert.ok(reply.payUrl);
    const publicId = reply.text.match(/gv_[a-z0-9]{8}/)?.[0];
    assert.ok(publicId);

    const status = await handleChatMessage(stack.service, stack.config, {
      text: `/status ${publicId}`,
      channel: 'telegram',
      chatId: '100',
    });
    assert.match(status.text, /Awaiting payment/);

    const refused = await handleChatMessage(stack.service, stack.config, {
      text: `/cancel ${publicId}`,
      channel: 'telegram',
      chatId: '200',
    });
    assert.match(refused.text, /another chat/);

    const cancelled = await handleChatMessage(stack.service, stack.config, {
      text: `/cancel ${publicId}`,
      channel: 'telegram',
      chatId: '100',
    });
    assert.match(cancelled.text, /cancelled/);

    const catalog = await handleChatMessage(stack.service, stack.config, {
      text: '/catalog',
      channel: 'whatsapp',
      chatId: 'whatsapp:+260971111111',
    });
    assert.match(catalog.text, /Aurum Oval Sunglasses/);
  } finally {
    await stack.close();
  }
});

test('refresh persists a paid result that comes back from verification', async () => {
  let calls = 0;
  const verifier: PaymentVerifier = {
    async verify(invoice) {
      calls += 1;
      assert.equal(invoice.mint, DEVNET_USDC_MINT);
      return { outcome: 'paid', signature: 'verified-signature', slot: '9' };
    },
    async ping() {
      return { ok: true, slot: '9' };
    },
  };
  const stack = await makeStack({ verifier });
  try {
    const invoice = await stack.service.create({
      amount: '5',
      description: 'Desk test',
      channel: 'dashboard',
    });
    const refreshed = await stack.service.refresh(invoice.publicId);
    assert.equal(calls, 1);
    assert.equal(refreshed?.becamePaid, true);
    assert.equal(refreshed?.invoice.status, 'paid');
    assert.equal(stack.service.receiptFor(invoice.publicId)?.signature, 'verified-signature');
    assert.match(stack.service.receiptFor(invoice.publicId)?.receiptNumber ?? '', /^RCP-/);
  } finally {
    await stack.close();
  }
});

test('an expired invoice is not marked paid, and a reused signature is rejected', async () => {
  const stack = await makeStack();
  try {
    const late = await stack.service.create({ amount: '3', description: 'Late pendant', channel: 'dashboard' });
    stack.handle.db.update(invoices).set({ expiresAt: Date.now() - 1000 }).where(eq(invoices.id, late.id)).run();
    const accepted = stack.service.applyVerification(
      { ...late, expiresAt: Date.now() - 1000 },
      { outcome: 'paid', signature: 'late-signature', slot: '1' },
    );
    assert.equal(accepted, false);
    assert.equal(stack.service.getByPublicId(late.publicId)?.status, 'failed');
    assert.equal(stack.service.receiptFor(late.publicId), null);

    const first = await stack.service.create({ amount: '4', description: 'First cuff', channel: 'telegram', channelChatId: '1' });
    assert.equal(stack.service.applyVerification(first, { outcome: 'paid', signature: 'shared-signature', slot: '2' }), true);
    const second = await stack.service.create({ amount: '4', description: 'Second cuff', channel: 'telegram', channelChatId: '1' });
    assert.equal(stack.service.applyVerification(second, { outcome: 'paid', signature: 'shared-signature', slot: '3' }), false);
    assert.equal(stack.service.getByPublicId(second.publicId)?.status, 'failed');

    const watched = await handleChatMessage(stack.service, stack.config, {
      text: `/watch ${second.publicId}`,
      channel: 'telegram',
      chatId: 'buyer-9',
    });
    assert.match(watched.text, /receipt/);
    assert.equal(stack.service.getByPublicId(second.publicId)?.buyerChatId, 'buyer-9');
  } finally {
    await stack.close();
  }
});
