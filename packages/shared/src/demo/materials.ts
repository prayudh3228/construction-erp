/**
 * FAKE starting material list (Q12: the stores will share the real one later). Common items on
 * an Indian building site, with the units stores usually issue them in.
 */
export interface DemoMaterial {
  name: string;
  unit: string;
  category: string;
}

export const DEMO_MATERIALS: DemoMaterial[] = [
  { category: 'Cement and concrete', name: 'Cement OPC 53 grade', unit: 'bag' },
  { category: 'Cement and concrete', name: 'Cement PPC', unit: 'bag' },
  { category: 'Cement and concrete', name: 'Ready-mix concrete M20', unit: 'cum' },
  { category: 'Cement and concrete', name: 'Ready-mix concrete M25', unit: 'cum' },
  { category: 'Cement and concrete', name: 'Ready-mix concrete M30', unit: 'cum' },
  { category: 'Cement and concrete', name: 'Cover blocks 25 mm', unit: 'nos' },
  { category: 'Cement and concrete', name: 'Concrete admixture (plasticiser)', unit: 'litre' },
  { category: 'Steel', name: 'TMT bars Fe550D 8 mm', unit: 'MT' },
  { category: 'Steel', name: 'TMT bars Fe550D 10 mm', unit: 'MT' },
  { category: 'Steel', name: 'TMT bars Fe550D 12 mm', unit: 'MT' },
  { category: 'Steel', name: 'TMT bars Fe550D 16 mm', unit: 'MT' },
  { category: 'Steel', name: 'TMT bars Fe550D 20 mm', unit: 'MT' },
  { category: 'Steel', name: 'TMT bars Fe550D 25 mm', unit: 'MT' },
  { category: 'Steel', name: 'Binding wire', unit: 'kg' },
  { category: 'Aggregates', name: 'River sand', unit: 'cum' },
  { category: 'Aggregates', name: 'M-sand', unit: 'cum' },
  { category: 'Aggregates', name: 'P-sand (plastering)', unit: 'cum' },
  { category: 'Aggregates', name: 'Coarse aggregate 20 mm', unit: 'cum' },
  { category: 'Aggregates', name: 'Coarse aggregate 12 mm', unit: 'cum' },
  { category: 'Aggregates', name: 'GSB (granular sub-base)', unit: 'cum' },
  { category: 'Masonry', name: 'AAC blocks 600 x 200 x 200', unit: 'cum' },
  { category: 'Masonry', name: 'AAC blocks 600 x 200 x 100', unit: 'cum' },
  { category: 'Masonry', name: 'Solid concrete blocks 6 inch', unit: 'nos' },
  { category: 'Masonry', name: 'Red bricks', unit: 'nos' },
  { category: 'Masonry', name: 'Block jointing mortar', unit: 'bag' },
  { category: 'Shuttering', name: 'Shuttering plywood 12 mm', unit: 'sheet' },
  { category: 'Shuttering', name: 'Steel props', unit: 'nos' },
  { category: 'Shuttering', name: 'Shuttering oil', unit: 'litre' },
  { category: 'Waterproofing', name: 'Waterproofing compound', unit: 'kg' },
  { category: 'Waterproofing', name: 'APP membrane 3 mm', unit: 'sqm' },
  { category: 'Plumbing', name: 'CPVC pipe 25 mm', unit: 'm' },
  { category: 'Plumbing', name: 'UPVC pipe 110 mm', unit: 'm' },
  { category: 'Plumbing', name: 'GI pipe 25 mm', unit: 'm' },
  { category: 'Electrical', name: 'PVC conduit 25 mm', unit: 'm' },
  { category: 'Electrical', name: 'FR wire 2.5 sq mm', unit: 'coil' },
  { category: 'Electrical', name: 'FR wire 1.5 sq mm', unit: 'coil' },
  { category: 'Finishes', name: 'Vitrified tiles 600x600', unit: 'sqm' },
  { category: 'Finishes', name: 'Ceramic wall tiles 300x450', unit: 'sqm' },
  { category: 'Finishes', name: 'Tile adhesive', unit: 'bag' },
  { category: 'Finishes', name: 'Wall putty', unit: 'bag' },
  { category: 'Finishes', name: 'Interior emulsion paint', unit: 'litre' },
  { category: 'Finishes', name: 'Exterior emulsion paint', unit: 'litre' },
  { category: 'Finishes', name: 'Primer', unit: 'litre' },
  { category: 'Consumables', name: 'Diesel', unit: 'litre' },
  { category: 'Consumables', name: 'Cutting wheels 4 inch', unit: 'nos' },
  { category: 'Safety', name: 'Safety helmets', unit: 'nos' },
  { category: 'Safety', name: 'Safety shoes', unit: 'pair' },
  { category: 'Safety', name: 'Safety nets', unit: 'sqm' },
];
