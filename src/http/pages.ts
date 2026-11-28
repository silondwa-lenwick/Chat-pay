import { readFileSync } from 'node:fs';
import { CATALOG, findPiece } from '../domain/catalog.js';
import { explorerTxUrl, whatsappConfigured, type AppConfig } from '../config.js';
import { formatUsdc } from '../domain/money.js';
import { formatLusaka } from '../domain/time.js';
import type { Invoice, InvoiceStatus, Receipt } from '../domain/invoices.js';

const CSS = readFileSync(new URL('../../public/styles.css', import.meta.url), 'utf8');

const STATUS_LABEL: Record<InvoiceStatus, string> = {
  pending: 'Pending',
  paid: 'Paid',
  expired: 'Expired',
  cancelled: 'Cancelled',
  failed: 'Failed',
};

function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function page(options: { title: string; bodyClass: string; theme: string; body: string }): string {
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="theme-color" content="${options.theme}">
  <title>${escapeHtml(options.title)}</title>
  <link rel="icon" href="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 64 64'%3E%3Ccircle cx='32' cy='32' r='30' fill='none' stroke='%23d4b483' stroke-width='2'/%3E%3Ctext x='32' y='38' text-anchor='middle' font-family='Georgia' font-size='18' fill='%23d4b483'%3EGV%3C/text%3E%3C/svg%3E">
  <link rel="preconnect" href="https://fonts.googleapis.com">
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
  <link href="https://fonts.googleapis.com/css2?family=Fraunces:opsz,wght@9..144,460;9..144,560&family=Outfit:wght@380;500;560&display=swap" rel="stylesheet">
  <style>${CSS}</style>
</head>
<body class="${options.bodyClass}">
${options.body}
</body>
</html>`;
}

function copyScript(): string {
  return `<script>
document.addEventListener('click', async (event) => {
  const button = event.target instanceof Element ? event.target.closest('[data-copy], [data-copy-path]') : null;
  if (!(button instanceof HTMLButtonElement)) return;
  const value = button.dataset.copy || (button.dataset.copyPath ? location.origin + button.dataset.copyPath : '');
  const previous = button.textContent;
  try {
    await navigator.clipboard.writeText(value);
    button.textContent = 'Copied';
  } catch {
    button.textContent = 'Select the link instead';
  }
  setTimeout(() => { button.textContent = previous; }, 1600);
});
</script>`;
}

const CHANNEL_LABEL = { dashboard: 'Desk', telegram: 'Telegram', whatsapp: 'WhatsApp' } as const;

export function renderDashboard(model: {
  config: AppConfig;
  invoices: Invoice[];
  recent: Invoice[];
  stats: { total: number; pending: number; paid: number; expired: number; cancelled: number; failed: number; settledAtomic: bigint };
  stamp: string;
  status: string;
  query: string;
  rpc: { ok: true; slot: string } | { ok: false; reason: string };
  error: string | null;
  created: Invoice | null;
}): string {
  const { config } = model;
  const walletReady = Boolean(config.merchantWallet);
  const flashes = [
    model.error ? `<p class="flash error" role="alert">${escapeHtml(model.error)}</p>` : '',
    model.created
      ? `<p class="flash" role="status">Invoice ${escapeHtml(model.created.publicId)} is ready. <a href="/pay/${escapeHtml(model.created.publicId)}">Open checkout</a></p>`
      : '',
  ].join('');

  const setup = walletReady
    ? ''
    : `<section class="banner">
        <h2>Wallet needed</h2>
        <p>Invoices stay off until <code>MERCHANT_WALLET_ADDRESS</code> is the Greys Vault wallet on Solana Devnet. Use the wallet address, not the USDC token account. The desk, checkout, and receipt pages still open.</p>
      </section>`;

  const channels = [
    config.telegramMode === 'off' ? 'Telegram is off until TELEGRAM_BOT_TOKEN is set.' : `Telegram is ${config.telegramMode}.`,
    whatsappConfigured(config)
      ? 'WhatsApp replies are on.'
      : 'WhatsApp replies need the Twilio sandbox credentials.',
  ].join(' ');

  const catalog = CATALOG.map((piece) => {
    if (!walletReady) {
      return `<div class="chip"><b>${escapeHtml(piece.name)}</b><span>${escapeHtml(piece.priceUsdc)} USDC · ${escapeHtml(piece.detail)}</span></div>`;
    }
    return `<form method="post" action="/invoices">
      <input type="hidden" name="sku" value="${escapeHtml(piece.sku)}">
      <button class="chip" type="submit"><b>${escapeHtml(piece.name)}</b><span>${escapeHtml(piece.priceUsdc)} USDC · ${escapeHtml(piece.detail)}</span></button>
    </form>`;
  }).join('');

  const composer = walletReady
    ? `<form method="post" action="/invoices">
        <label for="amount">Amount</label>
        <input id="amount" name="amount" inputmode="decimal" autocomplete="off" placeholder="0.00" required>
        <label for="description">Piece</label>
        <input id="description" name="description" maxlength="140" placeholder="Piece name" required>
        <label for="customer">Customer note, optional</label>
        <input id="customer" name="customerLabel" maxlength="80" placeholder="Optional note">
        <div class="actions"><button class="btn primary" type="submit">Create invoice</button></div>
      </form>`
    : '<p class="hint">The floor list is here so you can see the pieces. Creating an invoice starts after the wallet is set.</p>';

  const rows = model.invoices.length
    ? model.invoices.map((invoice) => renderInvoiceRow(invoice, model.created?.publicId === invoice.publicId)).join('')
    : '<p class="empty">No invoices yet. Create one for a piece on the floor, or send /invoice from Telegram once the bot token is set.</p>';

  const body = `<div class="wrap" data-stamp="${escapeHtml(model.stamp)}">
    <header class="top">
      <div>
        <p class="eyebrow">ChatPay</p>
        <h1>${escapeHtml(config.merchantName)}</h1>
        <p class="sub">Floor desk · ${escapeHtml(config.merchantCity)}</p>
      </div>
      <div class="cluster">Devnet · USDC</div>
    </header>
    <section class="stats" aria-label="Invoice totals">
      <article class="stat"><span>Created</span><b>${model.stats.total}</b></article>
      <article class="stat"><span>Paid</span><b>${model.stats.paid}</b></article>
      <article class="stat"><span>Pending</span><b>${model.stats.pending}</b></article>
      <article class="stat"><span>Expired</span><b>${model.stats.expired}</b></article>
    </section>
    <p class="fine">Settled ${escapeHtml(formatUsdc(model.stats.settledAtomic))} USDC · ${model.stats.failed} failed · ${model.stats.cancelled} cancelled · ${model.rpc.ok ? `Devnet slot ${escapeHtml(model.rpc.slot)}` : 'Devnet RPC is not responding. Pending invoices stay pending.'}</p>
    ${flashes}
    ${setup}
    <div class="grid">
      <section class="card">
        <h2>New invoice</h2>
        <p class="hint">Amount in USDC. The customer pays that exact figure on Devnet.</p>
        ${composer}
        <h2 style="margin-top:22px">Floor pieces</h2>
        <div class="chips">${catalog}</div>
      </section>
      <section class="card">
        <h2>Invoices</h2>
        <form class="filters" method="get" action="/">
          <label class="sr" for="q">Search</label>
          <input id="q" name="q" value="${escapeHtml(model.query)}" placeholder="Search id, piece, customer, signature">
          <label class="sr" for="status">Status</label>
          <select id="status" name="status">
            ${['', 'pending', 'paid', 'expired', 'cancelled', 'failed'].map((value) => `<option value="${value}"${model.status === value ? ' selected' : ''}>${value === '' ? 'All statuses' : value[0].toUpperCase() + value.slice(1)}</option>`).join('')}
          </select>
          <button class="btn" type="submit">Filter</button>
        </form>
        <div class="table-wrap">${renderTable(model.invoices)}</div>
        <div class="ledger">${rows}</div>
        <h2 class="quiet">Recent payments</h2>
        ${model.recent.length ? `<ul class="recent">${model.recent.map((invoice) => `<li><a href="${escapeHtml(explorerTxUrl(invoice.signature ?? ''))}">${escapeHtml(invoice.publicId)}</a> · ${escapeHtml(invoice.description)} · ${escapeHtml(formatUsdc(invoice.amountAtomic))} USDC</li>`).join('')}</ul>` : '<p class="empty">No verified payments yet.</p>'}
      </section>
    </div>
    <p class="desk-foot">${escapeHtml(channels)} Payments are accepted only after Devnet confirms the recipient, amount, USDC mint, and reference.</p>
  </div>
  <script>
    const root = document.querySelector('[data-stamp]');
    const current = root?.getAttribute('data-stamp') || '';
    async function watchDesk() {
      try {
        const response = await fetch('/api/invoices');
        if (!response.ok) return;
        const data = await response.json();
        if (typeof data.stamp === 'string' && data.stamp !== current) location.reload();
      } catch { /* leave the desk as it is and try again */ }
    }
    setInterval(watchDesk, 8000);
  </script>
  ${copyScript()}`;

  return page({
    title: `${config.merchantName} desk · ChatPay`,
    bodyClass: 'desk',
    theme: '#f3ecdf',
    body,
  });
}

function renderTable(rows: Invoice[]): string {
  if (rows.length === 0) return '';
  const body = rows.map((invoice) => `<tr>
    <td class="mono">${escapeHtml(invoice.publicId)}</td>
    <td>${escapeHtml(invoice.customerLabel ?? '—')}</td>
    <td>${escapeHtml(invoice.description)}</td>
    <td>${escapeHtml(formatUsdc(invoice.amountAtomic))}</td>
    <td>${escapeHtml(formatLusaka(invoice.createdAt))}</td>
    <td>${escapeHtml(formatLusaka(invoice.expiresAt))}</td>
    <td><span class="pill ${invoice.status}">${STATUS_LABEL[invoice.status]}</span></td>
    <td>${invoice.signature ? `<a href="${escapeHtml(explorerTxUrl(invoice.signature))}">${escapeHtml(invoice.signature.slice(0, 6))}…</a>` : '—'}</td>
  </tr>`).join('');
  return `<table>
    <thead><tr><th>Invoice</th><th>Customer</th><th>Piece</th><th>USDC</th><th>Created</th><th>Expires</th><th>Status</th><th>Signature</th></tr></thead>
    <tbody>${body}</tbody>
  </table>`;
}

function renderInvoiceRow(invoice: Invoice, isNew: boolean): string {
  const cancel = invoice.status === 'pending'
    ? `<form method="post" action="/invoices/${escapeHtml(invoice.publicId)}/cancel"><button class="btn" type="submit">Cancel</button></form>`
    : '';
  const receipt = invoice.status === 'paid'
    ? `<a class="btn" href="/receipt/${escapeHtml(invoice.publicId)}">Receipt</a>`
    : '';
  return `<article class="invoice${isNew ? ' is-new' : ''}">
    <div class="invoice-top">
      <span class="pill ${invoice.status}">${STATUS_LABEL[invoice.status]}</span>
      <span class="price">${escapeHtml(formatUsdc(invoice.amountAtomic))} USDC</span>
    </div>
    <h3>${escapeHtml(invoice.description)}</h3>
    <p class="invoice-id"><span class="mono">${escapeHtml(invoice.publicId)}</span> · ${escapeHtml(invoice.customerLabel ?? CHANNEL_LABEL[invoice.channel])} · created ${escapeHtml(formatLusaka(invoice.createdAt))} · expires ${escapeHtml(formatLusaka(invoice.expiresAt))}</p>
    ${invoice.signature ? `<p class="invoice-id">Signature <a href="${escapeHtml(explorerTxUrl(invoice.signature))}">${escapeHtml(invoice.signature.slice(0, 8))}…${escapeHtml(invoice.signature.slice(-8))}</a></p>` : ''}
    <div class="row-actions">
      <a class="btn" href="/pay/${escapeHtml(invoice.publicId)}">Checkout</a>
      <button class="btn" type="button" data-copy-path="/pay/${escapeHtml(invoice.publicId)}">Copy link</button>
      ${receipt}
      ${cancel}
    </div>
  </article>`;
}

function payLink(invoice: Invoice, config: AppConfig): string {
  const base = config.publicBaseUrl.replace(/\/$/, '');
  return `${base}/pay/${invoice.publicId}`;
}

export function renderCheckout(invoice: Invoice, config: AppConfig): string {
  const piece = invoice.sku ? findPiece(invoice.sku) : undefined;
  const payable = invoice.status === 'pending';
  const qr = payable
    ? `<div class="qr"><img src="/pay/${escapeHtml(invoice.publicId)}/qr.png" alt="Solana Pay code for ${escapeHtml(invoice.description)}"></div>
       <p class="hint">In Phantom or Solflare, switch the network to Devnet before you approve. A Mainnet wallet cannot settle this invoice. The code is the payment request, not this page.</p>`
    : '';
  const actions = payable
    ? `<div class="actions">
        <a class="btn primary wide" href="${escapeHtml(invoice.solanaPayUrl)}">Open in wallet</a>
        <button class="btn wide" type="button" data-copy="${escapeHtml(invoice.solanaPayUrl)}">Copy wallet link</button>
       </div>`
    : invoice.status === 'paid'
      ? `<div class="actions"><a class="btn primary wide" href="/receipt/${escapeHtml(invoice.publicId)}">View receipt</a></div>`
      : '';
  const live = payable ? '<p class="hint" data-live>Waiting for the transfer</p>' : '';
  const note = invoice.customerLabel ? `<div><dt>Note</dt><dd>${escapeHtml(invoice.customerLabel)}</dd></div>` : '';
  const reason = invoice.mismatchReason ? `<p class="hint">${escapeHtml(invoice.mismatchReason)} ChatPay did not mark this invoice paid.</p>` : '';

  const body = `<main class="stage">
    <article class="pay-card" data-status="${invoice.status}" data-id="${escapeHtml(invoice.publicId)}">
      <header class="brand">
        <div class="mark" aria-hidden="true">GV</div>
        <div>
          <p class="eyebrow">ChatPay · ${escapeHtml(config.merchantCity)}</p>
          <h1>${escapeHtml(config.merchantName)}</h1>
        </div>
        </header>
      <p class="network-banner">NETWORK: SOLANA DEVNET — TEST USDC ONLY</p>
      <p class="piece">${escapeHtml(invoice.description)}</p>
      ${piece ? `<p class="detail">${escapeHtml(piece.detail)}</p>` : ''}
      <p class="amount">${escapeHtml(formatUsdc(invoice.amountAtomic))} <span>USDC</span></p>
      <p><span class="pill ${invoice.status}">${STATUS_LABEL[invoice.status]}</span></p>
      ${reason}
      ${qr}
      ${live}
      ${actions}
      <dl class="meta">
        <div><dt>Invoice</dt><dd class="mono">${escapeHtml(invoice.publicId)}</dd></div>
        <div><dt>Expires</dt><dd>${escapeHtml(formatLusaka(invoice.expiresAt))}</dd></div>
        <div><dt>Recipient</dt><dd class="mono">${escapeHtml(invoice.recipient)}</dd></div>
        <div><dt>USDC mint</dt><dd class="mono">${escapeHtml(invoice.mint)}</dd></div>
        <div><dt>Reference</dt><dd class="mono">${escapeHtml(invoice.reference)}</dd></div>
        ${note}
      </dl>
      <p class="pay-foot">USDC on Solana Devnet. These tokens have no cash value. A payment counts only when the recipient, amount, mint, and reference all match.</p>
    </article>
  </main>
  ${copyScript()}
  <script>
    const card = document.querySelector('.pay-card');
    const status = card?.getAttribute('data-status');
    const id = card?.getAttribute('data-id');
    if (status === 'pending' && id) {
      let misses = 0;
      async function poll() {
        const live = document.querySelector('[data-live]');
        try {
          const response = await fetch('/api/invoices/' + id);
          if (!response.ok) throw new Error('status');
          misses = 0;
          const data = await response.json();
          if (data.status !== 'pending') location.reload();
          else if (live) live.textContent = 'Waiting for the transfer';
        } catch {
          misses += 1;
          if (live && misses > 1) live.textContent = 'Can’t reach ChatPay just now. This page will keep trying.';
        }
      }
      setInterval(poll, 4000);
    }
  </script>`;

  return page({
    title: `${invoice.description} · ${config.merchantName}`,
    bodyClass: 'client',
    theme: '#f3ecdf',
    body,
  });
}

export function renderReceipt(invoice: Invoice, receipt: Receipt | null, config: AppConfig): string {
  if (invoice.status !== 'paid' || !receipt) {
    const body = `<main class="stage">
      <article class="pay-card">
        <header class="brand">
          <div class="mark" aria-hidden="true">GV</div>
          <div>
            <p class="eyebrow">${escapeHtml(config.merchantName)}</p>
            <h1>Receipt not ready</h1>
          </div>
        </header>
        <p class="piece">${escapeHtml(invoice.description)}</p>
        <p class="amount">${escapeHtml(formatUsdc(invoice.amountAtomic))} <span>USDC</span></p>
        <p><span class="pill ${invoice.status}">${STATUS_LABEL[invoice.status]}</span></p>
        <p class="hint">${invoice.status === 'failed' ? escapeHtml(invoice.mismatchReason ?? 'The transfer did not match.') : 'A receipt is written only after Devnet verification succeeds.'}</p>
        <div class="actions"><a class="btn primary" href="/pay/${escapeHtml(invoice.publicId)}">Back to checkout</a></div>
      </article>
    </main>`;
    return page({
      title: `Receipt · ${invoice.publicId}`,
      bodyClass: 'client',
      theme: '#f3ecdf',
      body,
    });
  }

  const body = `<main class="stage">
    <article class="pay-card">
      <header class="brand">
        <div class="mark" aria-hidden="true">GV</div>
        <div>
          <p class="eyebrow">${escapeHtml(config.merchantName)} · ${escapeHtml(config.merchantCity)}</p>
          <h1>Receipt</h1>
        </div>
      </header>
      <p class="piece">${escapeHtml(receipt.description)}</p>
      <p class="amount">${escapeHtml(formatUsdc(receipt.amountAtomic))} <span>USDC</span></p>
      <p><span class="pill paid">Paid</span></p>
      <p class="hint">Recipient, amount, USDC mint, and reference matched this invoice.</p>
      <dl class="meta">
        <div><dt>Receipt</dt><dd class="mono">${escapeHtml(receipt.receiptNumber)}</dd></div>
        <div><dt>Merchant</dt><dd>${escapeHtml(config.merchantName)}</dd></div>
        <div><dt>Invoice</dt><dd class="mono">${escapeHtml(receipt.publicId)}</dd></div>
        <div><dt>Currency</dt><dd>USDC</dd></div>
        <div><dt>Paid</dt><dd>${escapeHtml(formatLusaka(receipt.paidAt))}</dd></div>
        <div><dt>Signature</dt><dd class="mono">${escapeHtml(receipt.signature)}</dd></div>
        <div><dt>Recipient</dt><dd class="mono">${escapeHtml(receipt.recipient)}</dd></div>
        <div><dt>Mint</dt><dd class="mono">${escapeHtml(receipt.mint)}</dd></div>
        <div><dt>Reference</dt><dd class="mono">${escapeHtml(receipt.reference)}</dd></div>
      </dl>
      <div class="actions no-print">
        <a class="btn primary" href="${escapeHtml(receipt.explorerUrl)}">View on explorer</a>
        <button class="btn" type="button" onclick="print()">Print</button>
      </div>
    </article>
  </main>`;

  return page({
    title: `Receipt ${receipt.publicId} · ${config.merchantName}`,
    bodyClass: 'client',
    theme: '#f3ecdf',
    body,
  });
}

export function renderNotFound(): string {
  const body = `<main class="stage">
    <article class="pay-card">
      <p class="eyebrow">ChatPay</p>
      <h1>Not on the books</h1>
      <p class="hint">That invoice is not in this desk. Check the link, or create a new one.</p>
      <div class="actions"><a class="btn primary" href="/">Back to the desk</a></div>
    </article>
  </main>`;
  return page({ title: 'Not found · ChatPay', bodyClass: 'client', theme: '#f3ecdf', body });
}

export function payLinkFor(invoice: Invoice, config: AppConfig): string {
  return payLink(invoice, config);
}
