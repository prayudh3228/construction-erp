import { z } from 'zod';

/**
 * The material list (Q12): names and units that indent lines are picked from. For now it only
 * suggests a name and fills the unit; an indent line keeps its own text, so a line can still ask
 * for something that is not on the list. The Stores phase adds codes and stock to this list and
 * links lines to it. The starting list is FAKE demo data until the stores share theirs.
 */
export interface MaterialView {
  id: string;
  name: string;
  unit: string;
  category: string;
}

export const saveMaterialSchema = z.object({
  name: z.string().trim().min(1).max(300),
  unit: z.string().trim().min(1).max(20),
  category: z.string().trim().min(1).max(80),
});
export type SaveMaterial = z.infer<typeof saveMaterialSchema>;

/** The material whose name matches the text (case and spacing ignored), if any. */
export function findMaterial<T extends { name: string }>(
  materials: readonly T[],
  text: string,
): T | undefined {
  const key = materialKey(text);
  if (key === '') return undefined;
  return materials.find((m) => materialKey(m.name) === key);
}

/** How names are compared: trimmed, single spaces, lower case. */
export function materialKey(name: string): string {
  return name.trim().replace(/\s+/g, ' ').toLowerCase();
}
