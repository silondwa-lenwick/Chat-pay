/** Shared outbound chat surface. Payment logic does not depend on a provider. */
export interface ChatChannel {
  readonly name: 'telegram' | 'whatsapp' | 'meta';
  sendText(externalId: string, text: string): Promise<void>;
  sendImage(externalId: string, png: Buffer, caption: string): Promise<void>;
  sendReceipt(externalId: string, text: string): Promise<void>;
}
