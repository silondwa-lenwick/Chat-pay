import assert from 'node:assert/strict';
import { test } from 'node:test';
import { address, createSolanaRpc, generateKeyPairSigner } from '@solana/kit';
import { validateTransfer, ValidateTransferError } from '@solana/pay';
import { DEVNET_USDC_MINT } from '../src/config.js';
import { createPaymentVerifier, createVerificationRpc } from '../src/pay/solana.js';
import { makeStack } from './helpers.js';

const RPC = 'https://api.devnet.solana.com';

async function devnetReachable(): Promise<boolean> {
  try {
    const rpc = createSolanaRpc(RPC);
    await rpc.getSlot().send({ abortSignal: AbortSignal.timeout(8000) });
    return true;
  } catch (error) {
    console.warn('[devnet] RPC not reachable, skipping on-chain checks:', error instanceof Error ? error.message : error);
    return false;
  }
}

const online = await devnetReachable();

test('fresh reference is not paid on Devnet, and an unrelated transaction is rejected', { timeout: 40_000, skip: !online }, async () => {
  const verifier = createPaymentVerifier(RPC);
  const ping = await verifier.ping();
  assert.equal(ping.ok, true);

  const stack = await makeStack({
    verifier,
    env: { SOLANA_RPC_URL: RPC, USDC_MINT: DEVNET_USDC_MINT },
  });
  try {
    const invoice = await stack.service.create({
      amount: '1.25',
      description: 'Devnet reference check',
      channel: 'dashboard',
    });
    const refreshed = await stack.service.refresh(invoice.publicId);
    assert.equal(refreshed?.invoice.status, 'pending');
    assert.equal(refreshed?.becamePaid, false);
    assert.equal(stack.service.receiptFor(invoice.publicId), null);

    const rpc = createVerificationRpc(RPC);
    const mintInfo = await rpc.getAccountInfo(address(DEVNET_USDC_MINT), { encoding: 'base64' }).send({
      abortSignal: AbortSignal.timeout(8000),
    });
    assert.ok(mintInfo.value, 'Circle Devnet USDC mint account should exist');

    const signatures = await rpc.getSignaturesForAddress(address(DEVNET_USDC_MINT), { limit: 5 }).send({
      abortSignal: AbortSignal.timeout(8000),
    });
    assert.ok(signatures.length > 0, 'expected recent Devnet transactions mentioning USDC');

    const stranger = await generateKeyPairSigner();
    const reference = await generateKeyPairSigner();
    let rejected = 0;
    for (const entry of signatures) {
      try {
        await validateTransfer(rpc, entry.signature, {
          recipient: stranger.address,
          amount: 1,
          splToken: address(DEVNET_USDC_MINT),
          reference: reference.address,
        }, { commitment: 'confirmed' });
      } catch (error) {
        rejected += 1;
        assert.ok(error instanceof ValidateTransferError, error instanceof Error ? error.message : 'expected ValidateTransferError');
      }
    }
    assert.equal(rejected, signatures.length);
  } finally {
    await stack.close();
  }
});
