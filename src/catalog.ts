export type CatalogPiece = {
  sku: string;
  name: string;
  priceUsdc: string;
  detail: string;
};

/**
 * Starter floor list for Greys Vault, Lusaka.
 * Prices are demo USDC amounts for Devnet. Edit this list to match the cabinet.
 */
export const CATALOG: readonly CatalogPiece[] = [
  {
    sku: 'GV-SUN-AURUM',
    name: 'Aurum Oval Sunglasses',
    priceUsdc: '185.00',
    detail: 'Gold-tone oval frames, hand-polished.',
  },
  {
    sku: 'GV-SUN-NIGHT',
    name: 'Nightline Titanium Frames',
    priceUsdc: '265.00',
    detail: 'Matte titanium with a night lens.',
  },
  {
    sku: 'GV-EAR-LUNA',
    name: 'Luna Hoop Earrings',
    priceUsdc: '240.00',
    detail: 'Light 18k gold-plated hoops.',
  },
  {
    sku: 'GV-CUFF-KAFUE',
    name: 'Kafue Gold Cuff',
    priceUsdc: '420.00',
    detail: 'Open cuff in brushed gold.',
  },
  {
    sku: 'GV-PEND-VF',
    name: 'Victoria Falls Pendant',
    priceUsdc: '310.00',
    detail: 'Drop pendant on a fine chain.',
  },
  {
    sku: 'GV-RING-SOL',
    name: 'Solitaire Signet Ring',
    priceUsdc: '560.00',
    detail: 'Polished signet, ready to engrave.',
  },
];

export function findPiece(sku: string): CatalogPiece | undefined {
  const key = sku.trim().toUpperCase();
  return CATALOG.find((piece) => piece.sku === key);
}
