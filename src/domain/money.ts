import { ChatPayError } from './errors.js';

/** USDC has 6 decimal places on Solana. */
export const USDC_DECIMALS = 6;
const SCALE = 1_000_000n;
/** Retail safety cap so a stray extra digit cannot create a huge invoice. */
const MAX_ATOMIC = 100_000n * SCALE;

/**
 * Parse a human USDC amount into base units.
 * Accepts "185", "185.00", and up to 6 decimal places. Rejects zero, negatives, and exponents.
 */
export function parseUsdc(input: string): bigint {
  const trimmed = input.trim();
  if (!/^\d+(\.\d{1,6})?$/.test(trimmed)) {
    throw new ChatPayError('Enter a USDC amount with up to 6 decimal places.');
  }

  const [whole, frac = ''] = trimmed.split('.');
  if (whole.length > 1 && whole.startsWith('0')) {
    throw new ChatPayError('Enter a USDC amount with up to 6 decimal places.');
  }

  const atomic = BigInt(whole) * SCALE + BigInt(frac.padEnd(USDC_DECIMALS, '0'));
  if (atomic <= 0n) {
    throw new ChatPayError('Amount must be greater than zero.');
  }
  if (atomic > MAX_ATOMIC) {
    throw new ChatPayError('Amount cannot exceed 100,000 USDC.');
  }
  return atomic;
}

/** Display form with at least two decimal places. */
export function formatUsdc(atomic: bigint): string {
  const negative = atomic < 0n;
  const abs = negative ? -atomic : atomic;
  const whole = abs / SCALE;
  const fracFull = (abs % SCALE).toString().padStart(USDC_DECIMALS, '0');
  const trimmed = fracFull.replace(/0+$/, '');
  const frac = trimmed.length < 2 ? fracFull.slice(0, 2) : trimmed;
  return `${negative ? '-' : ''}${whole.toString()}.${frac}`;
}

/**
 * Number form required by @solana/pay encodeURL / validateTransfer.
 * Built from the decimal string so 185.10 does not become 185.099999999.
 */
export function atomicToPayAmount(atomic: bigint): number {
  if (atomic < 0n) {
    throw new ChatPayError('Amount must be greater than zero.');
  }
  const whole = atomic / SCALE;
  const frac = (atomic % SCALE).toString().padStart(USDC_DECIMALS, '0').replace(/0+$/, '');
  const asString = frac ? `${whole.toString()}.${frac}` : whole.toString();
  const amount = Number(asString);
  if (!Number.isFinite(amount)) {
    throw new ChatPayError('Amount is not a safe number.');
  }
  return amount;
}
