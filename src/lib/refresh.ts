import type { TableName } from './types';

/** Tablas que cambian a menudo y se refrescan solas (fallas, comentarios, estado de equipos, asignaciones y órdenes). */
export const LIVE_TABLES: TableName[] = ['failures', 'feedback', 'assets', 'assignments', 'work_orders', 'solpeds', 'inventory_items', 'plans', 'work_order_comments', 'preventive_interventions', 'capex_projects'];
/** Cada cuánto se refresca mientras la App está visible. */
export const REFRESH_EVERY_MS = 60_000;
/** Mínimo entre dos refrescos automáticos, para que volver a la App, el temporizador y un push seguidos no repitan consultas. */
export const MIN_REFRESH_MS = 10_000;

/** ¿Toca refrescar ahora? No si ya hay un refresco en curso o si el último fue hace menos de `minMs`. */
export const debeRefrescar = (ultima: number, ahora: number, minMs: number, enCurso: boolean) => !enCurso && ahora - ultima >= minMs;
