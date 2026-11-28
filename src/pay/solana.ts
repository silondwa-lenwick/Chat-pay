import { address, createSolanaRpc, generateKeyPairSigner } from '@solana/kit';
import {
  encodeURL,
  findReference,
  FindReferenceError,
  parseURL,
  validateTransfer,
  ValidateTransferError,
  type TransferRequestURL,
} from '@solana/pay';
import QRCode from 'qrcode';
import { atomicToPayAmount } from '../domain/money.js';

export type VerificationOutcome =
  | { outcome: 'pending' }
  | { outcome: 'paid'; signature: string; slot: string | null }
  | { outcome: 'failed'; signature: string; reason: string }
  | { outcome: 'unavailable'; reason: string };

export type PayableInvoice = {
  reference: string;
  recipient: string;
  mint: string;
  amountAtomic: bigint;
};

export type PaymentVerifier = {
  verify(invoice: PayableInvoice): Promise<VerificationOutcome>;
  ping(): Promise<{ ok: true; slot: string } | { ok: false; reason: string }>;
};

/**
 * Fields passed to validateTransfer. Settlement requires all four:
 * recipient wallet, human USDC amount, USDC mint, and the invoice reference.
 * The URL also carries a memo (the public id) for the customer's wallet history.
 * Memo is not part of the accept/reject decision, because a wallet that omits it
 * would otherwise fail a payment that still paid the right account.
 */
export function paymentCriteria(invoice: PayableInvoice) {
  return {
    recipient: address(invoice.recipient),
    amount: atomicToPayAmount(invoice.amountAtomic),
    splToken: address(invoice.mint),
    reference: address(invoice.reference),
  };
}

export async function createPaymentRequest(input: {
  recipient: string;
  mint: string;
  amountAtomic: bigint;
  description: string;
  publicId: string;
  label: string;
}): Promise<{ reference: string; url: string }> {
  const signer = await generateKeyPairSigner();
  const reference = signer.address;
  const message = input.description.trim();
  const url = encodeURL({
    recipient: address(input.recipient),
    amount: atomicToPayAmount(input.amountAtomic),
    splToken: address(input.mint),
    reference,
    label: input.label,
    message: message.length <= 80 ? message : `${message.slice(0, 77)}...`,
    memo: input.publicId,
  });
  return { reference, url: url.toString() };
}

export function readTransferUrl(url: string): TransferRequestURL {
  const parsed = parseURL(url);
  if (!('recipient' in parsed)) {
    throw new Error('Expected a Solana Pay transfer URL.');
  }
  return parsed;
}

export async function qrPng(solanaPayUrl: string): Promise<Buffer> {
  return QRCode.toBuffer(solanaPayUrl, {
    type: 'png',
    width: 640,
    margin: 1,
    errorCorrectionLevel: 'M',
    color: { dark: '#1c1612', light: '#ffffff' },
  });
}

function errorText(error: unknown): string {
  if (error instanceof Error && error.message) return error.message;
  return 'Solana RPC request failed';
}

/**
 * @solana/pay 1.0.26 requests maxSupportedTransactionVersion 0.
 * Devnet USDC activity is already version 1, and the RPC then refuses the lookup
 * before recipient, amount, mint, and reference can be checked.
 * Asking for version 1 lets validateTransfer decode the transaction and apply those checks.
 */
export function createVerificationRpc(rpcUrl: string) {
  const rpc = createSolanaRpc(rpcUrl);
  return new Proxy(rpc, {
    get(target, prop, receiver) {
      const value = Reflect.get(target, prop, receiver);
      if (prop !== 'getTransaction' || typeof value !== 'function') {
        return typeof value === 'function' ? value.bind(target) : value;
      }
      return (signature: Parameters<typeof target.getTransaction>[0], config?: { maxSupportedTransactionVersion?: number }) => {
        const requested = config?.maxSupportedTransactionVersion ?? 0;
        return value.call(target, signature, {
          ...config,
          maxSupportedTransactionVersion: Math.max(requested, 1),
        });
      };
    },
  });
}

export function createPaymentVerifier(rpcUrl: string): PaymentVerifier {
  const rpc = createVerificationRpc(rpcUrl);

  return {
    async ping() {
      try {
        const slot = await rpc.getSlot().send({ abortSignal: AbortSignal.timeout(8000) });
        return { ok: true, slot: slot.toString() };
      } catch (error) {
        return { ok: false, reason: errorText(error) };
      }
    },

    async verify(invoice) {
      const reference = address(invoice.reference);
      let found: Awaited<ReturnType<typeof findReference>>;
      try {
        found = await findReference(rpc, reference, { commitment: 'confirmed' });
      } catch (error) {
        if (error instanceof FindReferenceError) return { outcome: 'pending' };
        return { outcome: 'unavailable', reason: errorText(error) };
      }

      if (found.err) {
        return {
          outcome: 'failed',
          signature: found.signature,
          reason: 'The transaction that referenced this invoice failed on-chain.',
        };
      }

      try {
        await validateTransfer(rpc, found.signature, paymentCriteria(invoice), { commitment: 'confirmed' });
      } catch (error) {
        if (error instanceof ValidateTransferError) {
          return {
            outcome: 'failed',
            signature: found.signature,
            reason: mismatchReason(error.message),
          };
        }
        return { outcome: 'unavailable', reason: errorText(error) };
      }

      return {
        outcome: 'paid',
        signature: found.signature,
        slot: found.slot == null ? null : String(found.slot),
      };
    },
  };
}

function mismatchReason(message: string): string {
  switch (message) {
    case 'amount not transferred':
      return 'The transfer amount was lower than this invoice.';
    case 'invalid transfer':
      return 'The transfer did not pay the Greys Vault wallet in the invoice USDC mint.';
    case 'invalid references':
    case 'invalid reference 0':
      return 'The transaction did not include this invoice reference.';
    case 'not found':
      return 'The referenced transaction was not available to verify.';
    default:
      return message || 'The transaction did not match this invoice.';
  }
}
