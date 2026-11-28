import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseChatCommand } from '../src/commands/parse.js';

test('parses invoice commands from Telegram and WhatsApp phrasing', () => {
  assert.deepEqual(parseChatCommand('/invoice 185 Aurum Oval Sunglasses'), {
    type: 'invoice',
    amount: '185',
    description: 'Aurum Oval Sunglasses',
  });
  assert.deepEqual(parseChatCommand('/invoice@GreysVaultBot 185.50 Luna Hoop Earrings'), {
    type: 'invoice',
    amount: '185.50',
    description: 'Luna Hoop Earrings',
  });
  assert.deepEqual(parseChatCommand('invoice sku gv-sun-aurum'), {
    type: 'invoice_sku',
    sku: 'GV-SUN-AURUM',
  });
  assert.deepEqual(parseChatCommand('pay GV-CUFF-KAFUE'), {
    type: 'invoice_sku',
    sku: 'GV-CUFF-KAFUE',
  });
  assert.deepEqual(parseChatCommand('/status GV_K7M2P9QX'), {
    type: 'status',
    publicId: 'gv_k7m2p9qx',
  });
  assert.deepEqual(parseChatCommand('cancel gv_k7m2p9qx'), {
    type: 'cancel',
    publicId: 'gv_k7m2p9qx',
  });
  assert.equal(parseChatCommand('/catalog').type, 'catalog');
  assert.equal(parseChatCommand('help').type, 'help');
  assert.deepEqual(parseChatCommand('/pay 12.50 "Aviator sunglasses"'), {
    type: 'invoice',
    amount: '12.50',
    description: 'Aviator sunglasses',
  });
  assert.equal(parseChatCommand('/invoice').type, 'usage');
  assert.equal(parseChatCommand('hello').type, 'unknown');
});
