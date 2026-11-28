import type { AppConfig } from '../config.js';

/**
 * Future WhatsApp Cloud API adapter.
 * Inactive until META_ACCESS_TOKEN and META_PHONE_NUMBER_ID are set.
 * ChatPay does not require Meta approval for the Devnet demo.
 */
export async function sendMetaText(config: AppConfig, to: string, body: string): Promise<void> {
  if (!config.metaAccessToken || !config.metaPhoneNumberId) {
    throw new Error('Meta WhatsApp Cloud API is not configured.');
  }
  const response = await fetch(`https://graph.facebook.com/v21.0/${config.metaPhoneNumberId}/messages`, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${config.metaAccessToken}`,
      'content-type': 'application/json',
    },
    body: JSON.stringify({
      messaging_product: 'whatsapp',
      to: to.replace(/^whatsapp:/, '').replace(/^\+/, ''),
      type: 'text',
      text: { body },
    }),
  });
  if (!response.ok) {
    throw new Error(`Meta WhatsApp returned ${response.status}.`);
  }
}
