import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ChatPayError } from '../src/domain/errors.js';
import { atomicToPayAmount, formatUsdc, parseUsdc } from '../src/domain/money.js';

test('parses USDC amounts into base units and formats them back', () => {
  assert.equal(parseUsdc('185'), 185_000_000n);
  assert.equal(parseUsdc('185.00'), 185_000_000n);
  assert.equal(parseUsdc('185.5'), 185_500_000n);
  assert.equal(parseUsdc('0.000001'), 1n);
  assert.equal(formatUsdc(185_000_000n), '185.00');
  assert.equal(formatUsdc(185_500_000n), '185.50');
  assert.equal(formatUsdc(185_100_000n), '185.10');
  assert.equal(formatUsdc(1n), '0.000001');
  assert.equal(atomicToPayAmount(185_500_000n), 185.5);
  assert.equal(atomicToPayAmount(1n), 0.000001);
});

test('rejects empty, zero, negative, and over-precise amounts', () => {
  for (const value of ['', '0', '0.0', '-1', '1.1234567', 'abc', '1e2', '01.5', '100001']) {
    assert.throws(() => parseUsdc(value), ChatPayError);
  }
});
