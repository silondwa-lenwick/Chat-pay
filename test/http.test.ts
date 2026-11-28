import assert from 'node:assert/strict';
import { test } from 'node:test';
import twilio from 'twilio';
import { makeStack } from './helpers.js';

test('dashboard, checkout, and qr render, and the api creates an invoice', async () => {
  const stack = await makeStack();
  try {
    const home = await stack.app.inject({ method: 'GET', url: '/' });
    assert.equal(home.statusCode, 200);
    assert.match(home.body, /Greys Vault/);
    assert.match(home.body, /Floor desk/);
    assert.match(home.body, /Aurum Oval Sunglasses/);

    const created = await stack.app.inject({
      method: 'POST',
      url: '/api/invoices',
      headers: { 'content-type': 'application/json' },
      payload: JSON.stringify({ amount: '185.00', description: 'Aurum Oval Sunglasses' }),
    });
    assert.equal(created.statusCode, 201);
    const invoice = created.json() as { publicId: string; solanaPayUrl: string; status: string };
    assert.equal(invoice.status, 'pending');
    assert.match(invoice.solanaPayUrl, /^solana:/);

    const checkout = await stack.app.inject({ method: 'GET', url: `/pay/${invoice.publicId}` });
    assert.equal(checkout.statusCode, 200);
    assert.match(checkout.body, /185\.00/);
    assert.match(checkout.body, /Open in wallet/);
    assert.match(checkout.body, new RegExp(`/pay/${invoice.publicId}/qr.png`));

    const qr = await stack.app.inject({ method: 'GET', url: `/pay/${invoice.publicId}/qr.png` });
    assert.equal(qr.statusCode, 200);
    assert.equal(qr.headers['content-type'], 'image/png');
    assert.equal(qr.rawPayload.subarray(0, 8).toString('hex'), '89504e470d0a1a0a');

    const receipt = await stack.app.inject({ method: 'GET', url: `/receipt/${invoice.publicId}` });
    assert.equal(receipt.statusCode, 200);
    assert.match(receipt.body, /Receipt not ready/);

    const health = await stack.app.inject({ method: 'GET', url: '/health' });
    assert.equal(health.statusCode, 200);
    assert.equal(health.json().walletConfigured, true);
    assert.equal(health.json().cluster, 'devnet');
  } finally {
    await stack.close();
  }
});

test('whatsapp webhook answers help and rejects a bad signature when configured', async () => {
  const token = 'twilio-test-token';
  const stack = await makeStack({
    env: {
      TWILIO_ACCOUNT_SID: 'ACaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
      TWILIO_AUTH_TOKEN: token,
    },
  });
  try {
    const params = { From: 'whatsapp:+260971234567', To: 'whatsapp:+14155238886', Body: 'help' };
    const url = 'http://127.0.0.1:47231/webhooks/whatsapp';
    const signature = twilio.getExpectedTwilioSignature(token, url, params);
    const ok = await stack.app.inject({
      method: 'POST',
      url: '/webhooks/whatsapp',
      headers: {
        'content-type': 'application/x-www-form-urlencoded',
        'x-twilio-signature': signature,
      },
      payload: new URLSearchParams(params).toString(),
    });
    assert.equal(ok.statusCode, 200);
    assert.match(ok.body, /Greys Vault on ChatPay/);

    const bad = await stack.app.inject({
      method: 'POST',
      url: '/webhooks/whatsapp',
      headers: {
        'content-type': 'application/x-www-form-urlencoded',
        'x-twilio-signature': 'nope',
      },
      payload: new URLSearchParams(params).toString(),
    });
    assert.equal(bad.statusCode, 403);
  } finally {
    await stack.close();
  }
});

test('dashboard explains that invoices need a merchant wallet', async () => {
  const stack = await makeStack({ wallet: null });
  try {
    const home = await stack.app.inject({ method: 'GET', url: '/' });
    assert.match(home.body, /MERCHANT_WALLET_ADDRESS/);
    const denied = await stack.app.inject({
      method: 'POST',
      url: '/api/invoices',
      headers: { 'content-type': 'application/json' },
      payload: JSON.stringify({ amount: '10', description: 'Test' }),
    });
    assert.equal(denied.statusCode, 409);
  } finally {
    await stack.close();
  }
});
