import { describe, expect, it } from 'vitest';
import { DEMO_MATERIALS } from '../demo/materials.js';
import { indentLineInputSchema } from './indents.js';
import { findMaterial, materialKey } from './materials.js';

describe('material list', () => {
  it('finds a material by name, ignoring case and spacing', () => {
    const list = [
      { name: 'Cement OPC 53 grade', unit: 'bag' },
      { name: 'River sand', unit: 'cum' },
    ];
    expect(findMaterial(list, '  river   SAND ')?.unit).toBe('cum');
    expect(findMaterial(list, 'River')).toBeUndefined();
    expect(findMaterial(list, '   ')).toBeUndefined();
    expect(materialKey(' A  b ')).toBe('a b');
  });

  it('the demo list has unique names, and each name and unit fits an indent line', () => {
    const keys = DEMO_MATERIALS.map((m) => materialKey(m.name));
    expect(new Set(keys).size).toBe(keys.length);
    for (const m of DEMO_MATERIALS) {
      expect(
        indentLineInputSchema.safeParse({
          costCodeId: null,
          description: m.name,
          unit: m.unit,
          quantity: '1',
          rate: null,
        }).success,
        m.name,
      ).toBe(true);
      expect(m.category.length).toBeGreaterThan(0);
    }
  });
});
