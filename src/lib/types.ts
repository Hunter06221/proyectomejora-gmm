export type Role = 'admin' | 'mantenimiento' | 'supervisor' | 'consulta';
export type AssetStatus = 'operativo' | 'fuera_servicio' | 'en_mantencion' | 'standby' | 'desincorporado';
export type Severity = 'urgente' | 'informativo';
export type FailureStatus = 'abierto' | 'en_revision' | 'gestion_compra' | 'resuelto' | 'cerrado';
export type FailureKind = 'falla' | 'hallazgo';
export type WOType = 'correctivo' | 'preventivo';
export type WOStatus = 'pendiente' | 'en_curso' | 'completada';

export interface Profile { id: string; nombre: string; email: string; rol: Role }
export interface Area { id: string; nombre: string }
export interface Asset {
  id: string; parent_id: string | null; area_id: string | null; tag: string; tipo: string;
  marca: string; modelo: string; serie: string; anio_fab: number | null;
  estado: AssetStatus; criticidad: string; diagnostico: string; es_componente: boolean;
}
export interface Assignment { id: string; profile_id: string; asset_id: string | null; area_id: string | null }
export interface Failure {
  id: string; numero: number; tipo: FailureKind; asset_id: string; reportado_por: string; severidad: Severity;
  detiene_produccion: boolean; inicio_detencion: string | null; liberacion: string | null;
  descripcion: string; causa_inmediata: string; extra: Record<string, string>;
  estado: FailureStatus; fotos: string[]; videos?: string[]; creado: string;
  fecha_inicio_solucion: string | null; nota_status: string; nota_solucion: string; encargado_id: string | null;
}
export interface Feedback { id: string; failure_id: string; autor: string; comentario: string; estado: FailureStatus | null; fotos?: string[]; creado: string }
export interface Plan {
  id: string; asset_id: string; nombre: string; tareas: string[]; frecuencia_dias: number;
  proxima_fecha: string; responsable: string | null;
}
export interface WorkOrder {
  id: string; failure_id: string | null; plan_id: string | null; asset_id: string; tipo: WOType;
  asignado_a: string | null; estado: WOStatus; descripcion: string; creado: string; inicio: string | null; fin: string | null;
}
export interface CostDoc {
  id: string; tipo: 'compra' | 'gasto' | 'factura'; numero: string; proveedor: string; monto: number;
  fecha: string; fecha_llegada?: string | null; failure_id: string | null; work_order_id: string | null; archivo: string | null;
}

export type InvTipo = 'Herramienta' | 'Suministro/Repuesto' | 'Insumo/Consumible' | 'Instrumento de medición' | 'EPP' | 'Equipo/Máquina de taller';
export type InvLugar = 'Taller' | 'Bodega' | '';
/** Ítem del inventario de Mantención. Ubicación: Lugar · Rack · Nivel. `stock` lo mantienen los movimientos (no se edita directo). */
export interface InventoryItem {
  id: string; codigo: string; codigo_provisional: boolean; tipo: InvTipo; categoria_general: string; categoria_particular: string;
  descripcion: string; marca: string; modelo: string; serie_parte: string; unidad: string;
  lugar: InvLugar; rack: string; nivel: string; area: string; asset_tag: string; estado: string;
  requiere_calibracion: boolean; fecha_calibracion: string | null; foto: string; proveedor: string; valor_unitario: number | null;
  observaciones: string; umbral_rojo: number | null; umbral_amarillo: number | null; stock: number; creado: string; actualizado: string;
  /** Vínculo con un área y un activo de GMM (migración 0014). Los textos `area` y `asset_tag` del Excel se conservan. */
  area_id?: string | null; asset_id?: string | null;
}
export type MovTipo = 'importacion' | 'ajuste' | 'entrada' | 'consumo' | 'uso';
/** Movimiento del kardex. `cantidad` es la variación del stock (+ entra, − sale; 0 en 'uso' de herramientas). */
export interface InventoryMovement {
  id: string; item_id: string; tipo: MovTipo; cantidad: number; failure_id: string | null; valor_unitario: number | null;
  nota: string; autor: string | null; creado: string;
  /** Movimiento inverso: anula a otro (p. ej. un repuesto quitado de una falla). Tipo 'ajuste' con la cantidad contraria (migración 0014). */
  anula_id?: string | null;
}

export interface Tables {
  profiles: Profile; areas: Area; assets: Asset; assignments: Assignment; failures: Failure;
  feedback: Feedback; plans: Plan; work_orders: WorkOrder; cost_docs: CostDoc;
  inventory_items: InventoryItem; inventory_movements: InventoryMovement;
}
export type TableName = keyof Tables;
