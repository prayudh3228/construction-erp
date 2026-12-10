import { type MaterialView, type SaveMaterial } from '@erp/shared';
import { DEMO_MATERIALS } from '@erp/shared/demo';
import {
  type AdminMaterial,
  type MaterialsAdminClient,
  setMaterialsAdminClient,
} from '@/data/materials';

let rows: AdminMaterial[] = [];
const fresh = () =>
  DEMO_MATERIALS.map((m, i) => ({ id: `demo-material-${i + 1}`, ...m, active: true }));

export class FakeMaterials implements MaterialsAdminClient {
  list = async () => rows.map((r) => ({ ...r }));
  create = async (input: SaveMaterial): Promise<MaterialView> => {
    const row = { id: `demo-material-${rows.length + 1}`, ...input, active: true };
    rows.push(row);
    return row;
  };
  update = async (
    input: SaveMaterial & { id: string; active: boolean },
  ): Promise<AdminMaterial> => {
    const index = rows.findIndex((r) => r.id === input.id);
    if (index < 0) throw new Error('Material not found');
    rows[index] = {
      ...rows[index]!,
      name: input.name,
      unit: input.unit,
      category: input.category,
      active: input.active,
    };
    return { ...rows[index]! };
  };
}

export function resetFakeMaterials() {
  rows = fresh();
  setMaterialsAdminClient(new FakeMaterials());
}
