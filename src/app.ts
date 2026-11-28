import formbody from '@fastify/formbody';
import Fastify, { type FastifyInstance } from 'fastify';
import { whatsappConfigured, type AppConfig } from './config.js';
import { handleChatMessage } from './chat.js';
import { CATALOG } from './catalog.js';
import { ChatPayError } from './errors.js';
import {
  isPublicId,
  ledgerStamp,
  toInvoiceJson,
  type Invoice,
  type InvoiceService,
  type Receipt,
} from './invoices.js';
import { renderCheckout, renderDashboard, renderNotFound, renderReceipt } from './pages.js';
import { qrPng, type PaymentVerifier } from './solana.js';

type FormBody = Record<string, string | undefined>;

function field(body: unknown, name: string): string {
  if (!body || typeof body !== 'object') return '';
  const value = (body as FormBody)[name];
  return typeof value === 'string' ? value : '';
}

export async function buildApp(deps: {
  config: AppConfig;
  service: InvoiceService;
  verifier: PaymentVerifier;
  onTelegramUpdate?: (update: unknown) => Promise<void>;
  onPaid?: (invoice: Invoice, receipt: Receipt) => Promise<void>;
}): Promise<FastifyInstance> {
  const { config, service, verifier } = deps;
  const app = Fastify({ logger: { level: config.logLevel } });
  await app.register(formbody);

  app.addHook('onSend', async (_request, reply, payload) => {
    reply.header('x-content-type-options', 'nosniff');
    reply.header('referrer-policy', 'no-referrer');
    return payload;
  });

  app.setErrorHandler((error, request, reply) => {
    request.log.error({ err: error }, 'request failed');
    const status = error instanceof ChatPayError ? error.statusCode : 500;
    const message = error instanceof ChatPayError ? error.message : 'Something went wrong on the desk.';
    if (request.headers.accept?.includes('text/html') && status === 500) {
      return reply.code(500).type('text/html; charset=utf-8').send(renderNotFound());
    }
    return reply.code(status).send({ error: message });
  });

  app.setNotFoundHandler((request, reply) => {
    if (request.headers.accept?.includes('text/html')) {
      return reply.code(404).type('text/html; charset=utf-8').send(renderNotFound());
    }
    return reply.code(404).send({ error: 'Not found' });
  });

  const syncInvoice = async (publicId: string) => {
    const refreshed = await service.refresh(publicId);
    if (refreshed?.becamePaid && deps.onPaid) {
      const receipt = service.receiptFor(publicId);
      if (receipt) {
        try {
          await deps.onPaid(refreshed.invoice, receipt);
        } catch (error) {
          app.log.error({ err: error }, `Could not notify ${publicId}`);
        }
      }
    }
    return refreshed;
  };

  app.get('/health', async () => ({
    ok: true,
    service: 'chatpay',
    merchant: config.merchantName,
    city: config.merchantCity,
    cluster: config.solanaCluster,
    usdcMint: config.usdcMint,
    walletConfigured: Boolean(config.merchantWallet),
    telegramMode: config.telegramMode,
    whatsappConfigured: whatsappConfigured(config),
    publicBaseUrl: config.publicBaseUrl,
  }));

  app.get('/health/solana', async (_request, reply) => {
    const result = await verifier.ping();
    if (!result.ok) {
      return reply.code(503).send({ ok: false, cluster: 'devnet', reason: result.reason });
    }
    return { ok: true, cluster: 'devnet', slot: result.slot, usdcMint: config.usdcMint };
  });

  app.get('/api/catalog', async () => ({ pieces: CATALOG }));

  app.get('/api/invoices', async () => {
    const rows = service.list({ limit: 50 });
    return {
      stamp: ledgerStamp(rows),
      invoices: rows.map((invoice) => toInvoiceJson(invoice, config)),
    };
  });

  app.post('/api/invoices', async (request, reply) => {
    const invoice = await service.create({
      amount: field(request.body, 'amount') || undefined,
      description: field(request.body, 'description') || undefined,
      customerLabel: field(request.body, 'customerLabel') || null,
      sku: field(request.body, 'sku') || null,
      channel: 'dashboard',
    });
    return reply.code(201).send(toInvoiceJson(invoice, config));
  });

  app.get('/api/invoices/:publicId', async (request, reply) => {
    const publicId = (request.params as { publicId: string }).publicId;
    if (!isPublicId(publicId)) return reply.code(404).send({ error: 'Not found' });
    const refreshed = await syncInvoice(publicId);
    if (!refreshed) return reply.code(404).send({ error: 'Not found' });
    return toInvoiceJson(refreshed.invoice, config);
  });

  app.post('/api/invoices/:publicId/cancel', async (request, reply) => {
    const publicId = (request.params as { publicId: string }).publicId;
    if (!isPublicId(publicId)) return reply.code(404).send({ error: 'Not found' });
    const invoice = service.cancel(publicId);
    return toInvoiceJson(invoice, config);
  });

  app.get('/', async (request, reply) => {
    const query = request.query as { error?: string; created?: string };
    const rows = service.list({ limit: 50 });
    const created = query.created && isPublicId(query.created) ? service.getByPublicId(query.created) : null;
    return reply.type('text/html; charset=utf-8').send(renderDashboard({
      config,
      invoices: rows,
      stats: service.stats(),
      stamp: ledgerStamp(rows),
      error: typeof query.error === 'string' ? query.error.slice(0, 240) : null,
      created,
    }));
  });

  app.post('/invoices', async (request, reply) => {
    try {
      const invoice = await service.create({
        amount: field(request.body, 'amount') || undefined,
        description: field(request.body, 'description') || undefined,
        customerLabel: field(request.body, 'customerLabel') || null,
        sku: field(request.body, 'sku') || null,
        channel: 'dashboard',
      });
      return reply.redirect(`/?created=${invoice.publicId}`);
    } catch (error) {
      const message = error instanceof ChatPayError ? error.message : 'Could not create the invoice.';
      return reply.redirect(`/?error=${encodeURIComponent(message)}`);
    }
  });

  app.post('/invoices/:publicId/cancel', async (request, reply) => {
    const publicId = (request.params as { publicId: string }).publicId;
    if (!isPublicId(publicId)) return reply.redirect('/?error=That%20invoice%20was%20not%20found.');
    try {
      service.cancel(publicId);
      return reply.redirect('/');
    } catch (error) {
      const message = error instanceof ChatPayError ? error.message : 'Could not cancel the invoice.';
      return reply.redirect(`/?error=${encodeURIComponent(message)}`);
    }
  });

  app.get('/pay/:publicId', async (request, reply) => {
    const publicId = (request.params as { publicId: string }).publicId;
    if (!isPublicId(publicId)) return reply.code(404).type('text/html; charset=utf-8').send(renderNotFound());
    const existing = service.getByPublicId(publicId);
    if (!existing) return reply.code(404).type('text/html; charset=utf-8').send(renderNotFound());
    const invoice = existing.status === 'pending' ? (await syncInvoice(publicId))?.invoice ?? existing : existing;
    return reply.type('text/html; charset=utf-8').send(renderCheckout(invoice, config));
  });

  app.get('/pay/:publicId/qr.png', async (request, reply) => {
    const publicId = (request.params as { publicId: string }).publicId;
    if (!isPublicId(publicId)) return reply.code(404).send({ error: 'Not found' });
    const invoice = service.getByPublicId(publicId);
    if (!invoice) return reply.code(404).send({ error: 'Not found' });
    const png = await qrPng(invoice.solanaPayUrl);
    return reply.type('image/png').header('cache-control', 'public, max-age=300').send(png);
  });

  app.get('/receipt/:publicId', async (request, reply) => {
    const publicId = (request.params as { publicId: string }).publicId;
    if (!isPublicId(publicId)) return reply.code(404).type('text/html; charset=utf-8').send(renderNotFound());
    const invoice = service.getByPublicId(publicId);
    if (!invoice) return reply.code(404).type('text/html; charset=utf-8').send(renderNotFound());
    const receipt = service.receiptFor(publicId);
    return reply.type('text/html; charset=utf-8').send(renderReceipt(invoice, receipt, config));
  });

  app.post('/webhooks/telegram', async (request, reply) => {
    if (!deps.onTelegramUpdate) {
      return reply.code(503).send({ error: 'TELEGRAM_BOT_TOKEN is not set.' });
    }
    if (config.telegramWebhookSecret) {
      const header = request.headers['x-telegram-bot-api-secret-token'];
      if (header !== config.telegramWebhookSecret) {
        return reply.code(401).send({ error: 'Invalid Telegram secret.' });
      }
    }
    await deps.onTelegramUpdate(request.body);
    return reply.code(200).send({ ok: true });
  });

  app.post('/webhooks/whatsapp', async (request, reply) => {
    if (config.twilioAuthToken) {
      const signature = request.headers['x-twilio-signature'];
      const { default: twilio } = await import('twilio');
      const url = `${config.publicBaseUrl}${request.url}`;
      const params = request.body && typeof request.body === 'object' ? request.body as Record<string, string> : {};
      const valid = typeof signature === 'string' && twilio.validateRequest(config.twilioAuthToken, signature, url, params);
      if (!valid) return reply.code(403).send('Invalid Twilio signature');
    }

    const from = field(request.body, 'From');
    const text = field(request.body, 'Body');
    if (!from || !text) return reply.code(400).send('From and Body are required');

    const message = await handleChatMessage(service, config, {
      text,
      channel: 'whatsapp',
      chatId: from,
    });
    const xml = `<?xml version="1.0" encoding="UTF-8"?><Response><Message>${escapeXml(message)}</Message></Response>`;
    return reply.type('text/xml; charset=utf-8').send(xml);
  });

  return app;
}

function escapeXml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&apos;');
}
