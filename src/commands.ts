export type ChatCommand =
  | { type: 'start' }
  | { type: 'help' }
  | { type: 'catalog' }
  | { type: 'invoices' }
  | { type: 'invoice'; amount: string; description: string }
  | { type: 'invoice_sku'; sku: string }
  | { type: 'status'; publicId: string }
  | { type: 'cancel'; publicId: string }
  | { type: 'usage'; command: 'invoice' | 'status' | 'cancel' }
  | { type: 'unknown'; text: string };

function normalize(raw: string): string {
  let text = raw.trim().replace(/\s+/g, ' ');
  if (text.startsWith('/')) {
    text = text.slice(1).replace(/^([a-z0-9_]+)@[A-Za-z0-9_]+/i, '$1');
  }
  return text;
}

export function parseChatCommand(raw: string): ChatCommand {
  const text = normalize(raw);
  if (!text) return { type: 'unknown', text: raw };

  const [head, ...rest] = text.split(' ');
  const command = head.toLowerCase();

  if (command === 'start') return { type: 'start' };
  if (command === 'help') return { type: 'help' };
  if (command === 'catalog' || command === 'pieces' || command === 'menu') return { type: 'catalog' };
  if (command === 'invoices' || command === 'list') return { type: 'invoices' };

  if (command === 'status') {
    const publicId = rest[0]?.toLowerCase();
    if (!publicId) return { type: 'usage', command: 'status' };
    return { type: 'status', publicId };
  }

  if (command === 'cancel') {
    const publicId = rest[0]?.toLowerCase();
    if (!publicId) return { type: 'usage', command: 'cancel' };
    return { type: 'cancel', publicId };
  }

  if (command === 'invoice' || command === 'pay') {
    if (rest.length === 0) return { type: 'usage', command: 'invoice' };
    if (rest[0].toLowerCase() === 'sku') {
      const sku = rest[1]?.toUpperCase();
      if (!sku) return { type: 'usage', command: 'invoice' };
      return { type: 'invoice_sku', sku };
    }
    if (/^GV-[A-Z0-9-]+$/i.test(rest[0]) && rest.length === 1) {
      return { type: 'invoice_sku', sku: rest[0].toUpperCase() };
    }
    const description = rest.slice(1).join(' ').trim();
    if (!description) return { type: 'usage', command: 'invoice' };
    return { type: 'invoice', amount: rest[0], description };
  }

  return { type: 'unknown', text };
}
