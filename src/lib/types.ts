export type Role = 'admin' | 'gerencia_operaciones' | 'jefe_mantencion' | 'planificador' | 'mantenimiento' | 'supervisor';
export type AssetStatus = 'operativo' | 'fuera_servicio' | 'en_mantencion' | 'standby' | 'desincorporado';
export type Severity = 'urgente' | 'informativo';
export type FailureStatus = 'abierto' | 'en_revision' | 'gestion_compra' | 'resuelto' | 'cerrado';
export type FailureKind = 'falla' | 'hallazgo';
export type WOType = 'correctivo' | 'preventivo';
export type WOStatus = 'pendiente' | 'en_curso' | 'en_espera' | 'completada';
export type PlanFrequency = 'semanal' | 'mensual' | 'trimestral' | 'semestral' | 'anual' | 'imprevistos';

export interface Profile { id: string; nombre: string; email: string; rol: Role }
export interface Area { id: string; nombre: string }
export interface Asset {
  id: string; parent_id: string | null; area_id: string | null; tag: string; tipo: string;
  marca: string; modelo: string; serie: string; anio_fab: number | null;
  estado: AssetStatus; criticidad: string; diagnostico: string; es_componente: boolean;
  /** Reemplazo de activos desde CAPEX (migración 0015): enlace entre el equipo antiguo y el nuevo, y alerta de Tag/QR pendiente del nuevo. */
  replaced_by_asset_id?: string | null; replaces_asset_id?: string | null; qr_pendiente?: boolean;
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
  id: string; codigo?: string | null; asset_id: string; nombre: string; tareas: string[];
  frecuencia: PlanFrequency; frecuencia_dias: number;
  proxima_fecha: string | null; responsable: string | null; observaciones?: string;
}
export interface WorkOrder {
  id: string; failure_id: string | null; plan_id: string | null; asset_id: string; tipo: WOType;
  asignado_a: string | null; estado: WOStatus; descripcion: string; creado: string; inicio: string | null; fin: string | null;
  completado_por?: string | null; resultado?: string;
  motivo_espera?: string; espera_desde?: string | null;
}
/** Comentario con fotos y videos en el detalle de una orden de trabajo (migración 0020). */
export interface WorkOrderComment {
  id: string; work_order_id: string; autor: string | null; comentario: string;
  estado: WOStatus | null; fotos?: string[]; videos?: string[]; creado: string;
}
/** Intervención preventiva no planificada (imprevisto) asociada a un activo (migración 0018). */
export interface PreventiveIntervention {
  id: string; asset_id: string; plan_id: string | null; tipo: 'imprevisto';
  actividad: string; descripcion: string; responsable: string | null;
  realizado_en: string; creado_por: string | null; creado: string;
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
  /** Consumo, uso o devolución de un proyecto CAPEX (migración 0015). */
  capex_project_id?: string | null;
  /** Consumo, uso o devolución de una orden de trabajo (migración 0020). */
  work_order_id?: string | null;
}

export type CapexTipo = 'overhaul' | 'reemplazo' | 'mejora' | 'activo_nuevo' | 'infraestructura';
export type CapexEstado = 'propuesto' | 'aprobado' | 'en_ejecucion' | 'completado' | 'postergado' | 'cancelado';
export type CapexPrioridad = 'alta' | 'media' | 'baja';
/** Proyecto CAPEX: inversión de capital planificada por año, separada del OPEX de fallas (migración 0015). */
export interface CapexProject {
  id: string; anio: number; titulo: string; tipo: CapexTipo; estado: CapexEstado; prioridad: CapexPrioridad;
  area_id: string | null; asset_id: string | null; replacement_asset_id: string | null; responsable_id: string | null;
  justificacion: string; alcance: string; presupuesto_estimado: number; presupuesto_aprobado: number | null;
  fecha_inicio_plan: string | null; fecha_fin_plan: string | null; fecha_inicio_real: string | null; fecha_fin_real: string | null;
  creado_por: string | null; creado: string; actualizado: string;
}
export type CapexTaskEstado = 'pendiente' | 'en_curso' | 'completada';
export interface CapexTask {
  id: string; project_id: string; titulo: string; responsable_id: string | null; fecha_plan: string | null; fecha_real: string | null;
  estado: CapexTaskEstado; orden: number; nota: string; creado: string;
}
export type CapexResEstado = 'planificado' | 'retirado' | 'usado';
/** Recurso del proyecto: ítem de bodega (se retira con movimiento en el kardex) o compra directa que no pasa por bodega. */
export interface CapexResource {
  id: string; project_id: string; origen: 'bodega' | 'compra_directa'; item_id: string | null; descripcion: string; categoria: string; unidad: string;
  cantidad_planificada: number; cantidad_consumida: number; estado: CapexResEstado; costo_unitario_est: number | null; costo_unitario_real: number | null;
  proveedor: string; movement_id: string | null; nota: string; creado: string;
}
export type CapexDocTipo = 'cotizacion' | 'orden_compra' | 'factura' | 'gasto';
export interface CapexDoc {
  id: string; project_id: string; tipo: CapexDocTipo; numero: string; proveedor: string; descripcion: string; monto: number; fecha: string;
  archivo: string | null; creado_por: string | null; creado: string;
}
export type CapexEtapa = 'antes' | 'durante' | 'despues';
export interface CapexPhoto { id: string; project_id: string; etapa: CapexEtapa; url: string; nota: string; autor_id: string | null; creado: string }
export interface CapexNote { id: string; project_id: string; contenido: string; autor_id: string | null; creado: string }

export interface Tables {
  profiles: Profile; areas: Area; assets: Asset; assignments: Assignment; failures: Failure;
  feedback: Feedback; plans: Plan; work_orders: WorkOrder; work_order_comments: WorkOrderComment; preventive_interventions: PreventiveIntervention; cost_docs: CostDoc;
  inventory_items: InventoryItem; inventory_movements: InventoryMovement;
  capex_projects: CapexProject; capex_tasks: CapexTask; capex_resources: CapexResource; capex_docs: CapexDoc; capex_photos: CapexPhoto; capex_notes: CapexNote;
}
export type TableName = keyof Tables;
