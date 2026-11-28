# ChatPay

ChatPay is a chat-first checkout for **Greys Vault**, a luxury eyewear and jewellery house in Lusaka. A seller sends `/pay 12.50 "Aviator sunglasses"` from Telegram, or creates the same invoice on the floor desk. The buyer gets a Solana Pay link and QR code and does not need an account. ChatPay marks the invoice paid only after Solana Devnet shows a transfer that matches the **recipient**, **amount**, **USDC mint**, and **reference**.

This build is a Devnet demo. Devnet USDC has no cash value.

## Run it

Requires Node.js 20 or newer.

```bash
npm install && npm start
```

The floor desk is then at [http://127.0.0.1:47231](http://127.0.0.1:47231).

That command works with an empty `.env`. Invoices stay off until `MERCHANT_WALLET_ADDRESS` is set. The desk explains that on the page. Health check: `GET /health`.

## What works before any credentials

- Floor desk, checkout page, and receipt page
- Invoice create, cancel, expiry, Failed, and the status machine
- Desk totals, search, and status filters
- Solana Pay URL and QR for a configured wallet
- Devnet payment checks (a fresh reference stays unpaid; a real unrelated transaction is rejected)
- WhatsApp command parsing, if you POST to the webhook yourself

## What needs configuration

| You want | Set |
| --- | --- |
| Create invoices | `MERCHANT_WALLET_ADDRESS` |
| Telegram `/invoice` | `TELEGRAM_BOT_TOKEN` |
| Telegram webhook instead of polling | `PUBLIC_BASE_URL` as `https://…`, or `TELEGRAM_MODE=webhook` |
| WhatsApp sandbox replies from Twilio | `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, and a public `https` URL |
| WhatsApp payment alerts after the customer has closed the chat | the same Twilio values (`TWILIO_WHATSAPP_FROM` defaults to the sandbox sender) |

Copy `.env.example` to `.env`. Never commit `.env`.

## Devnet demo

1. Install and start, once, so you can see the desk: `npm install && npm start`.
2. Install a Devnet wallet (Phantom or Solflare) and switch the network to **Devnet**.
3. Create or copy the **Greys Vault receiving wallet address**. This is the owner address, not the USDC token account.
4. Fund that wallet with Solana Devnet USDC, using [Arc’s Solana Devnet funding steps](https://docs.arc.io/app-kit/quickstarts/bridge-tokens-across-blockchains), so the USDC account exists. A wallet with no USDC account cannot be paid by Solana Pay.
5. Fund the **customer** wallet with Devnet SOL from the [Solana faucet](https://faucet.solana.com/) (for fees) and Solana Devnet USDC the same way Arc documents.
6. Put the receiving address in `.env`:

   ```bash
   MERCHANT_WALLET=YourDevnetWalletAddress
   PUBLIC_BASE_URL=http://127.0.0.1:47231
   ```

7. Restart `npm start`.
8. On the desk, create an invoice, or send the bot `/pay 12.50 "Aviator sunglasses"`.
9. Open the checkout link. Scan the QR or tap **Open in wallet** from the customer wallet, on Devnet.
10. Within a few seconds the checkout, the desk, and the chat show the invoice as paid. The receipt is at `/receipt/<id>` and links to the Devnet explorer.

USDC on this network is the Solana Devnet mint `4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU`. [Arc documents Solana as a supported USDC chain](https://docs.arc.io/app-kit/references/supported-blockchains). Leave `USDC_MINT` on that value.

## Telegram

1. Open [@BotFather](https://t.me/BotFather), create a bot, and copy the token into `TELEGRAM_BOT_TOKEN`.
2. Leave `TELEGRAM_MODE=auto`. On a laptop this uses long polling, so you do not need a public URL.
3. Restart, then message the bot:

   - `/start` registers this chat as the seller
   - `/pay 12.50 "Aviator sunglasses"`
   - `/invoice sku GV-SUN-AURUM`
   - `/status gv_xxxxxxxx`
   - `/cancel gv_xxxxxxxx`
   - `/watch gv_xxxxxxxx` from the buyer's own chat, so they receive the receipt
   - `/invoices`
   - `/catalog`
   - `/help`

The create reply includes the checkout link and a QR image. Forward that message to the buyer. When Devnet verifies the payment, the seller receives `Payment received!` with the explorer link. The buyer receives a receipt message only if they sent `/watch`. The receipt page is public either way.

4. For a webhook instead of polling, expose the app over HTTPS (ngrok, Cloudflare Tunnel, or a host) and set `PUBLIC_BASE_URL` to that origin. Auto mode registers `POST /webhooks/telegram`. Optional: `TELEGRAM_WEBHOOK_SECRET`.

If the token is missing or rejected, the desk keeps running and the log says Telegram is off or that polling stopped.

## WhatsApp sandbox

1. Open the [Twilio WhatsApp sandbox](https://www.twilio.com/console/sms/whatsapp/sandbox) and join it from your phone with the sandbox code.
2. Set `TWILIO_ACCOUNT_SID` and `TWILIO_AUTH_TOKEN`.
3. Set `PUBLIC_BASE_URL` to the public `https` origin Twilio can reach.
4. Point the sandbox “When a message comes in” webhook at `https://<your host>/webhooks/whatsapp` (HTTP POST).
5. Text the sandbox the same commands, with or without a slash: `invoice 185 Aurum Oval Sunglasses`.

Twilio signs the webhook. When the auth token is set, ChatPay rejects a request whose `X-Twilio-Signature` does not match. The signature is computed over `PUBLIC_BASE_URL` plus the request path, so that URL must be the one Twilio calls.

A payment notice after the fact uses Twilio’s REST API. The in-chat reply to the customer’s message uses TwiML and does not need a second API call.

## How a payment is accepted

Invoice statuses are Pending, Paid, Expired, Cancelled, and Failed. A payment after expiry, a wrong amount, a wrong mint, a wrong recipient, or a signature already used on another invoice becomes Failed and does not get a receipt. References and signatures are unique.

The desk lists every invoice with customer, piece, amount, created time, expiry, status, and signature. Filter by status or search. Paid rows link to the Devnet explorer.

Each invoice gets a new reference address (a public key that is never used as a signer). The Solana Pay URL carries:

- recipient: `MERCHANT_WALLET_ADDRESS`
- amount: the invoice, in USDC
- `spl-token`: Devnet USDC
- reference: that invoice’s reference
- label, message, and memo for the wallet UI

The poller calls `@solana/pay` `findReference` and then `validateTransfer`. New invoices are also watched with `watchReference` on `RPC_SUBSCRIPTIONS_URL`. Paid is stored only when validation returns. There is no button that marks an invoice paid.

`@solana/pay` 1.0.26 asks RPC nodes for transaction version 0. Current Devnet transactions are version 1, so ChatPay asks for version 1 before handing the response to `validateTransfer`. The match rules are still the library’s.

## Floor list

Starter pieces live in `src/catalog.ts` (Aurum Oval Sunglasses, Nightline Titanium Frames, Luna Hoop Earrings, Kafue Gold Cuff, Victoria Falls Pendant, Solitaire Signet Ring). Prices are Devnet demo amounts.

## Deploy to Render

This repo includes a `render.yaml` Blueprint for a free Node web service in Frankfurt.

1. Open the [Render Blueprint page](https://dashboard.render.com/blueprint/new?repo=https://github.com/silondwa-lenwick/Chat-pay) and apply the Blueprint from this repository.
2. When Render asks for values, you can leave `MERCHANT_WALLET`, `TELEGRAM_BOT_TOKEN`, and `PUBLIC_BASE_URL` blank for the first deploy. The desk still starts and `/health` returns 200. After Render gives the service a URL, set `PUBLIC_BASE_URL` to that `https://…onrender.com` origin (no trailing slash), add the Greys Vault Devnet wallet and Telegram token, and redeploy.
3. Build command: `npm ci --include=dev`. Start command: `npm start`. The process listens on `0.0.0.0` and `PORT` (Render sets this). Health check: `GET /health`.

Free-plan storage is lost on every redeploy, so the SQLite file at `./data/chatpay.db` will be wiped. To keep invoices, upgrade to a paid plan and attach a persistent disk.

## Scripts

```bash
npm start        # one process: desk, checkout, poller, Telegram if configured
npm run dev      # restart on file changes
npm test         # invoice, URL, QR, chat, and Devnet verification tests
npm run typecheck
```

Tests that talk to Devnet are skipped, with a warning, if `https://api.devnet.solana.com` cannot be reached. They do not simulate a successful payment.

## Layout

```
src/index.ts           process entry
src/config.ts
src/db/                sellers, channel identities, invoices, receipts
src/domain/            amounts, catalog, invoice service
src/pay/               Solana Pay URL, verification, poller, reference watch
src/commands/          /pay /status /cancel /watch
src/channels/          Telegram, Twilio WhatsApp, inactive Meta adapter
src/http/              desk, checkout, receipt
public/                styles and the Greys Vault mark
docs/                  judge card and demo script
```

SQLite is created at `./data/chatpay.sqlite` on startup. Drizzle talks to it through `better-sqlite3`.
