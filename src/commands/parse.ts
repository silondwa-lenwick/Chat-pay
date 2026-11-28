export type ChatCommand =
  | { type: 'start' }
  | { type: 'help' }
  | { type: 'catalog' }
  | { type: 'invoices' }
  | { type: 'invoice'; amount: string; description: string }
  | { type: 'invoice_sku'; sku: string }
  | { type: 'status'; publicId: string }
  | { type: 'cancel'; publicId: string }
  | { type: 'watch'; publicId: string }
  | { type: 'usage'; command: 'invoice' | 'status' | 'cancel' | 'watch' }
  | { type: 'unknown'; text: string };

function tokenize(text: string): string[] {
  const tokens: string[] = [];
  for (const match of text.matchAll(/"([^"]*)"|'([^']*)'|(\S+)/g)) {
    tokens.push((match[1] ?? match[2] ?? match[3]).trim());
  }
  return tokens.filter((token) => token.length > 0);
}

export function parseChatCommand(raw: string): ChatCommand {
  let text = raw.trim();
  if (text.startsWith('/')) {
    text = text.slice(1).replace(/^([a-z0-9_]+)@[A-Za-z0-9_]+/i, '$1');
  }
  const tokens = tokenize(text);
  if (tokens.length === 0) return { type: 'unknown', text: raw };

  const [head, ...rest] = tokens;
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

  if (command === 'watch') {
    const publicId = rest[0]?.toLowerCase();
    if (!publicId) return { type: 'usage', command: 'watch' };
    return { type: 'watch', publicId };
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
    const description = rest.slice(1).join(' ').trim().replace(/^["']|["']$/g, '');
    if (!description) return { type: 'usage', command: 'invoice' };
    return { type: 'invoice', amount: rest[0], description };
  }

  return { type: 'unknown', text };
}
