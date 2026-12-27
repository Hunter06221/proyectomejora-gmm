/** Convierte a número un valor que PostgREST puede entregar como texto (numeric) o jsonb. null/undefined/'' → fallback. */
export function toNum(v: unknown, fallback = 0): number {
  if (v == null || v === '') return fallback;
  const n = typeof v === 'number' ? v : Number(String(v).trim().replace(',', '.'));
  return Number.isFinite(n) ? n : fallback;
}

/** Suma segura de montos que pueden venir como texto. */
export const sumNum = <T>(rows: readonly T[], pick: (r: T) => unknown): number =>
  rows.reduce((s, r) => s + toNum(pick(r)), 0);

/** Monto en pesos chilenos: $1.500.000. null/undefined/'' → '—' (igual que money() de Compras). */
export function formatCLP(v: unknown, opts: { empty?: string } = {}): string {
  if (v == null || v === '') return opts.empty ?? '—';
  return '$' + Math.round(toNum(v)).toLocaleString('es-CL');
}
