import type { TableName } from './types';

/** Tablas que cambian a menudo y se refrescan solas (fallas, comentarios, estado de equipos, asignaciones, órdenes y stock del inventario). Los movimientos del inventario se leen al abrir cada ítem o falla. */
export const LIVE_TABLES: TableName[] = ['failures', 'feedback', 'assets', 'assignments', 'plans', 'work_orders', 'work_order_comments', 'preventive_interventions', 'inventory_items'];
/** Cada cuánto se refresca mientras la App está visible. */
export const REFRESH_EVERY_MS = 60_000;
/** Mínimo entre dos refrescos automáticos, para que volver a la App, el temporizador y un push seguidos no repitan consultas. */
export const MIN_REFRESH_MS = 10_000;

/** ¿Toca refrescar ahora? No si ya hay un refresco en curso o si el último fue hace menos de `minMs`. */
export const debeRefrescar = (ultima: number, ahora: number, minMs: number, enCurso: boolean) => !enCurso && ahora - ultima >= minMs;
