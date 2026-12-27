import type { Area } from './types';

/** Áreas agrupadas bajo cada área "madre" (p. ej. Cristales → Corte, Pulido…). */
export const childrenOf = (id: string, areas: Area[]) => areas.filter((a) => a.parent_id === id);

/** Indica si el área agrupa subáreas (p. ej. Cristales). Los activos se asignan a subáreas concretas. */
export const esAreaMadre = (id: string, areas: Area[]) => childrenOf(id, areas).length > 0;

/** El área y todas las que cuelgan de ella (a cualquier nivel). Sirve para filtrar por un grupo completo. */
export function areaAndDescendants(id: string, areas: Area[]): Set<string> {
  const out = new Set([id]);
  for (let grew = true; grew;) { grew = false; for (const a of areas) if (a.parent_id && out.has(a.parent_id) && !out.has(a.id)) { out.add(a.id); grew = true; } }
  return out;
}

/** El área y sus áreas madre: una asignación sobre la madre alcanza a sus áreas hijas. */
export function areaAndAncestors(id: string | null, areas: Area[]): string[] {
  const byId = new Map(areas.map((a) => [a.id, a]));
  if (!id) return [];
  const out = [id];
  for (let cur = byId.get(id)?.parent_id; cur && !out.includes(cur); cur = byId.get(cur)?.parent_id) out.push(cur);
  return out;
}

/** Lista plana en orden de árbol, con la profundidad para sangrar las opciones de un selector. */
export function areaOptions(areas: Area[]): { area: Area; depth: number }[] {
  const ids = new Set(areas.map((a) => a.id));
  const out: { area: Area; depth: number }[] = [];
  const walk = (a: Area, depth: number) => { out.push({ area: a, depth }); childrenOf(a.id, areas).forEach((c) => depth < 5 && walk(c, depth + 1)); };
  areas.filter((a) => !a.parent_id || !ids.has(a.parent_id)).forEach((a) => walk(a, 0));
  return out;
}

export const areaLabel = (o: { area: Area; depth: number }) => `${'\u2003'.repeat(o.depth)}${o.area.nombre}`;
