# Devnet demo script

Run `npm install && npm start`. The desk is http://127.0.0.1:47231.

Before the live payment:

1. Put the Greys Vault Devnet wallet in `MERCHANT_WALLET`.
2. Fund that wallet with Solana Devnet USDC, following https://docs.arc.io/app-kit/quickstarts/bridge-tokens-across-blockchains, so the USDC account exists.
3. Fund the buyer wallet with Devnet SOL from https://faucet.solana.com and Solana Devnet USDC the same way Arc documents.
4. Put the BotFather token in `TELEGRAM_BOT_TOKEN` and restart. Leave `TELEGRAM_MODE=auto` so the bot long-polls.

Then:

1. Seller opens Telegram and sends `/start`.
2. Seller sends `/pay 12.50 "Aviator sunglasses"`.
3. ChatPay replies with the product, amount, invoice id, checkout URL, expiry, and a QR image.
4. Seller forwards that message to the buyer. The buyer does not need an account.
5. Buyer opens the checkout page. It says `NETWORK: SOLANA DEVNET — TEST USDC ONLY`.
6. Buyer switches Phantom or Solflare to Devnet and scans the QR.
7. Buyer approves 12.50 USDC.
8. The server finds the reference and validates recipient, amount, mint, and reference.
9. The invoice changes from Pending to Paid.
10. The seller receives `Payment received!` with the explorer link.
11. If the buyer sent `/watch <invoice>` from their own chat, they receive the receipt. Otherwise the receipt page is the buyer's copy.
12. The desk counts update. The signature links to https://explorer.solana.com/?cluster=devnet.

Failure checks, without marking anything paid:

- Leave an invoice until it expires. Status becomes Expired.
- `/cancel <invoice>` on a pending invoice the seller created. Status becomes Cancelled.
- A transfer for the wrong amount, mint, or recipient becomes Failed.
