import { generateKeyPairSigner } from '@solana/kit';
import { loadConfig, type AppConfig } from '../src/config.js';
import { openDatabase, type DatabaseHandle } from '../src/db/client.js';
import { InvoiceService } from '../src/domain/invoices.js';
import { buildApp } from '../src/http/app.js';
import type { PaymentVerifier } from '../src/pay/solana.js';

export function noPaymentYet(): PaymentVerifier {
  return {
    async verify() {
      return { outcome: 'pending' };
    },
    async ping() {
      return { ok: true, slot: '0' };
    },
  };
}

export async function makeStack(options?: {
  wallet?: string | null;
  verifier?: PaymentVerifier;
  env?: NodeJS.ProcessEnv;
}) {
  const generated = options?.wallet === undefined ? (await generateKeyPairSigner()).address : options.wallet;
  const config = loadConfig({
    PORT: '47231',
    PUBLIC_BASE_URL: 'http://127.0.0.1:47231',
    DATABASE_PATH: ':memory:',
    MERCHANT_WALLET_ADDRESS: generated ?? '',
    TELEGRAM_BOT_TOKEN: '',
    TWILIO_ACCOUNT_SID: '',
    TWILIO_AUTH_TOKEN: '',
    LOG_LEVEL: 'silent',
    ...options?.env,
  });
  const handle = openDatabase(':memory:');
  const verifier = options?.verifier ?? noPaymentYet();
  const service = new InvoiceService(handle, config, verifier);
  const app = await buildApp({ config, service, verifier });
  return {
    config,
    handle,
    service,
    app,
    async close() {
      await app.close();
      handle.close();
    },
  };
}

export type Stack = Awaited<ReturnType<typeof makeStack>> & { config: AppConfig; handle: DatabaseHandle };
