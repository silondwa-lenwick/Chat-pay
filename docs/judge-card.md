# ChatPay judge card

Greys Vault, Lusaka. Chat-first USDC checkout on Solana Devnet.

## What is implemented

- Seller command `/pay 12.50 "Aviator sunglasses"` creates a unique invoice, reference, Solana Pay URL, QR, and checkout link.
- Amounts are stored as USDC micro-units (1 USDC = 1,000,000).
- Checkout shows Greys Vault, the amount, the QR, a copyable Solana Pay link, expiry, and the Devnet warning.
- The server polls Devnet with `findReference` and `validateTransfer`, and also subscribes with `watchReference`.
- Paid is written only after recipient, amount, USDC mint, and reference match. The signature is unique.
- A late payment, a wrong amount, a wrong mint, a wrong recipient, or a reused signature becomes Failed. It does not get a receipt.
- Unpaid invoices expire. The seller can cancel a pending invoice they created.
- The seller is notified in the chat that created the invoice. A buyer who sends `/watch <invoice>` is notified with the receipt. If the buyer never checks in, the seller still gets the confirmation and the receipt page stays public.
- The desk shows created, paid, pending, and expired counts, search, status filters, signatures, and explorer links.
- Telegram is the primary channel. Twilio WhatsApp sandbox is the second. Meta WhatsApp Cloud API is an inactive adapter.

## What this environment could not demonstrate

No merchant wallet, Telegram token, Twilio credentials, or public HTTPS URL were provided. A real Devnet USDC transfer was not sent from a funded buyer wallet. The tests prove a fresh reference stays unpaid and that real unrelated Devnet transactions are rejected. They do not pretend a payment succeeded.

## Do not accept

- A screenshot of a Paid badge with no explorer transaction.
- Any path that marks an invoice paid from the browser.
