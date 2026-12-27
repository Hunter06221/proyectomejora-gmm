import { esAdmin, esMantencion } from './roles';
import { formatCLP } from './format';
import type { Profile, Quote, Solped, SolpedEvent, SolpedItem, SolpedStatus } from './types';

/** Etapas del recorrido de una compra, de la solicitud al cierre. */
export const STEPS = ['Solicitud', 'Aprobación SOLPED', 'Orden de compra', 'Aprobación OC', 'Factura y recepción'] as const;

export const KIND_LABEL = { repuestos: 'Repuestos', servicios: 'Servicios', insumos: 'Insumos' } as const;
export const ORIGIN_LABEL = { falla: 'Falla o hallazgo', preventivo: 'Mantención preventiva', stock: 'Abastecimiento de stock' } as const;

/** Etiqueta, color de insignia, etapa en curso (0-4; 5 = todo listo) y a quién le toca. */
export const STATUS: Record<SolpedStatus, { label: string; badge: string; step: number; waiting: string }> = {
  pendiente_aprobacion: { label: 'SOLPED por aprobar', badge: 'warn', step: 1, waiting: 'la aprobación del Jefe de Mantenimiento' },
  espera_oc: { label: 'Esperando OC', badge: 'info', step: 2, waiting: 'que se registre la orden de compra' },
  oc_por_aprobar: { label: 'OC por aprobar', badge: 'warn', step: 3, waiting: 'la aprobación de la orden de compra' },
  oc_aprobada: { label: 'Esperando factura y recepción', badge: 'info', step: 4, waiting: 'la factura y la recepción conforme' },
  cerrada: { label: 'Cerrada', badge: 'ok', step: 5, waiting: '' },
  rechazada: { label: 'Rechazada', badge: 'bad', step: 1, waiting: '' },
  anulada: { label: 'Anulada', badge: '', step: 0, waiting: '' },
};
/** Las cinco columnas del resumen de la sección, en orden. */
export const PIPELINE: SolpedStatus[] = ['pendiente_aprobacion', 'espera_oc', 'oc_por_aprobar', 'oc_aprobada', 'cerrada'];
export const isFinal = (e: SolpedStatus) => e === 'cerrada' || e === 'rechazada' || e === 'anulada';

type P = Pick<Profile, 'rol' | 'aprueba_solped' | 'aprueba_oc'> | null | undefined;
const mant = (p: P) => esMantencion(p?.rol);
/** Crear SOLPED y registrar OC, factura y recepción: Mantenimiento y administradores. */
export const canOperate = mant;
export const canApproveSolped = (p: P) => !!p?.aprueba_solped;
export const canApproveOC = (p: P) => !!p?.aprueba_oc;

export type Action = 'aprobar_solped' | 'registrar_oc' | 'aprobar_oc' | 'cerrar';
/** Lo que esta persona puede hacer ahora mismo con la SOLPED (null si nada). */
export function actionFor(s: Pick<Solped, 'estado'>, p: P): Action | null {
  switch (s.estado) {
    case 'pendiente_aprobacion': return canApproveSolped(p) ? 'aprobar_solped' : null;
    case 'espera_oc': return mant(p) ? 'registrar_oc' : null;
    case 'oc_por_aprobar': return canApproveOC(p) ? 'aprobar_oc' : null;
    case 'oc_aprobada': return mant(p) ? 'cerrar' : null;
    default: return null;
  }
}
export const pendingFor = (list: Solped[], p: P) => list.filter((s) => actionFor(s, p));
export const canCancel = (s: Pick<Solped, 'estado' | 'solicitante'>, p: (P & { id?: string }) | null) => !isFinal(s.estado) && !!p && (esAdmin(p.rol) || (mant(p) && s.solicitante === p.id));

export const money = (n?: number | string | null) => formatCLP(n);
export const cheapest = (q: Quote[]) => [...q].sort((a, b) => a.monto - b.monto)[0];
export const chosenQuote = (s: Pick<Solped, 'cotizaciones' | 'cotizacion_elegida'>) => s.cotizaciones.find((q) => q.id === s.cotizacion_elegida);

const ev = (usuario: string, accion: string, nota?: string): SolpedEvent => ({ fecha: new Date().toISOString(), usuario, accion, ...(nota?.trim() ? { nota: nota.trim() } : {}) });
const add = (s: Pick<Solped, 'historial'>, e: SolpedEvent) => [...(s.historial ?? []), e];
const today = () => new Date().toISOString().slice(0, 10);

export type Result<T> = { error: string } | { patch: T };
type Patch = Partial<Solped>;

/** Revisa el borrador de una SOLPED: debe tener qué se pide y al menos una cotización completa y con su archivo. */
export function validateDraft(d: { titulo: string; items: SolpedItem[]; cotizaciones: { proveedor: string; monto: number; archivo: unknown }[]; origen: string; failure_id: string | null; plan_id: string | null }): string | null {
  if (!d.titulo.trim()) return 'Escribe qué se necesita comprar (título).';
  if (d.origen === 'falla' && !d.failure_id) return 'Elige la falla o hallazgo que origina la compra.';
  if (d.origen === 'preventivo' && !d.plan_id) return 'Elige el plan de mantención preventiva.';
  if (!d.items.length || d.items.some((i) => !i.descripcion.trim() || !(i.cantidad > 0))) return 'Detalla cada ítem con su descripción y una cantidad mayor a cero.';
  if (!d.cotizaciones.length) return 'Adjunta al menos una cotización.';
  const bad = d.cotizaciones.findIndex((q) => !q.proveedor.trim() || !(q.monto > 0) || !q.archivo);
  if (bad >= 0) return `La cotización ${bad + 1} necesita proveedor, monto y el archivo adjunto (foto, escaneo o PDF).`;
  return null;
}

export function newEvent(userId: string, accion: string, nota?: string) { return ev(userId, accion, nota); }

export function approveSolped(s: Solped, by: string, elegida: string, nota = ''): Result<Patch> {
  if (s.estado !== 'pendiente_aprobacion') return { error: 'Esta SOLPED ya no está pendiente de aprobación.' };
  if (!s.cotizaciones.some((q) => q.id === elegida)) return { error: 'Elige la cotización que se aprueba.' };
  return { patch: { estado: 'espera_oc', cotizacion_elegida: elegida, aprobado_por: by, fecha_aprobacion: new Date().toISOString(), nota_rechazo: '', historial: add(s, ev(by, 'Aprobó la SOLPED', nota)) } };
}
export function rejectSolped(s: Solped, by: string, nota: string): Result<Patch> {
  if (s.estado !== 'pendiente_aprobacion') return { error: 'Esta SOLPED ya no está pendiente de aprobación.' };
  if (!nota.trim()) return { error: 'Explica el motivo del rechazo.' };
  return { patch: { estado: 'rechazada', nota_rechazo: nota.trim(), historial: add(s, ev(by, 'Rechazó la SOLPED', nota)) } };
}
export function registerOC(s: Solped, by: string, v: { numero: string; fecha: string; monto: number; archivo: string | null }): Result<Patch> {
  if (s.estado !== 'espera_oc') return { error: 'Esta SOLPED no está esperando la orden de compra.' };
  if (!v.numero.trim()) return { error: 'Indica el número de la orden de compra.' };
  if (!v.fecha) return { error: 'Indica la fecha de emisión de la OC.' };
  if (v.fecha > today()) return { error: 'La fecha de emisión no puede ser futura.' };
  if (!(v.monto > 0)) return { error: 'Indica el monto de la OC.' };
  if (!v.archivo) return { error: 'Adjunta la foto o el escaneo de la OC.' };
  return { patch: { estado: 'oc_por_aprobar', oc_numero: v.numero.trim(), oc_fecha: v.fecha, oc_monto: v.monto, oc_archivo: v.archivo, oc_registrada_por: by, nota_rechazo: '', historial: add(s, ev(by, `Registró la OC ${v.numero.trim()}`)) } };
}
export function approveOC(s: Solped, by: string, nota = ''): Result<Patch> {
  if (s.estado !== 'oc_por_aprobar') return { error: 'Esta OC ya no está pendiente de aprobación.' };
  return { patch: { estado: 'oc_aprobada', oc_aprobado_por: by, oc_fecha_aprobacion: new Date().toISOString(), nota_rechazo: '', historial: add(s, ev(by, 'Aprobó la OC y se envía al proveedor', nota)) } };
}
/** Devolver la OC: vuelve a "Esperando OC" para registrar una corregida. */
export function returnOC(s: Solped, by: string, nota: string): Result<Patch> {
  if (s.estado !== 'oc_por_aprobar') return { error: 'Esta OC ya no está pendiente de aprobación.' };
  if (!nota.trim()) return { error: 'Explica qué hay que corregir en la OC.' };
  return { patch: { estado: 'espera_oc', nota_rechazo: nota.trim(), oc_numero: '', oc_fecha: null, oc_monto: null, oc_archivo: null, oc_registrada_por: null, historial: add(s, ev(by, 'Devolvió la OC para corregir', nota)) } };
}
export function closePurchase(s: Solped, by: string, v: { numero: string; fecha: string; monto: number; archivo: string | null; conforme: boolean; nota: string }): Result<Patch> {
  if (s.estado !== 'oc_aprobada') return { error: 'La OC aún no está aprobada.' };
  if (!v.numero.trim()) return { error: 'Indica el número de la factura.' };
  if (!v.fecha) return { error: 'Indica la fecha de la factura.' };
  if (!(v.monto > 0)) return { error: 'Indica el monto de la factura.' };
  if (!v.archivo) return { error: 'Adjunta la foto, escaneo o PDF de la factura.' };
  if (!v.conforme) return { error: 'Para cerrar debes confirmar que lo pedido se recibió conforme.' };
  const now = new Date().toISOString();
  return { patch: { estado: 'cerrada', factura_numero: v.numero.trim(), factura_fecha: v.fecha, factura_monto: v.monto, factura_archivo: v.archivo, recepcion_por: by, recepcion_fecha: now, recepcion_nota: v.nota.trim(), historial: add(s, ev(by, `Registró la factura ${v.numero.trim()} y confirmó la recepción conforme`, v.nota)) } };
}
export function cancelSolped(s: Solped, by: string, nota: string): Result<Patch> {
  if (isFinal(s.estado)) return { error: 'Esta SOLPED ya está cerrada.' };
  return { patch: { estado: 'anulada', historial: add(s, ev(by, 'Anuló la solicitud', nota)) } };
}

/** Estado de cada etapa del recorrido: hecha, en curso, pendiente o detenida (rechazada/anulada). */
export function stepStates(estado: SolpedStatus): ('done' | 'current' | 'todo' | 'stopped')[] {
  const st = STATUS[estado];
  return STEPS.map((_, i) => {
    if (estado === 'cerrada') return 'done';
    if (estado === 'rechazada') return i === 0 ? 'done' : i === 1 ? 'stopped' : 'todo';
    if (estado === 'anulada') return 'todo';
    return i < st.step ? 'done' : i === st.step ? 'current' : 'todo';
  });
}
