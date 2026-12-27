export type Role = 'admin' | 'gerencia_operaciones' | 'jefe_mantencion' | 'planificador' | 'mantenimiento' | 'supervisor';
export type AssetStatus = 'operativo' | 'fuera_servicio' | 'en_mantencion' | 'standby' | 'desincorporado';
export type Severity = 'urgente' | 'informativo';
export type FailureStatus = 'abierto' | 'en_revision' | 'gestion_compra' | 'resuelto' | 'cerrado';
export type FailureKind = 'falla' | 'hallazgo';
export type WOType = 'correctivo' | 'preventivo';
export type WOStatus = 'pendiente' | 'en_curso' | 'en_espera' | 'completada';
export type PlanFrequency = 'semanal' | 'mensual' | 'bimensual' | 'trimestral' | 'semestral' | 'anual' | 'imprevistos';

/** `aprueba_solped`: aprueba las SOLPED (Jefe de Mantenimiento). `aprueba_oc`: aprueba las órdenes de compra antes de enviarlas al proveedor. */
export interface Profile { id: string; nombre: string; email: string; rol: Role; aprueba_solped?: boolean; aprueba_oc?: boolean }
export interface Area { id: string; nombre: string; parent_id?: string | null }
export interface Asset {
  id: string; parent_id: string | null; area_id: string | null; tag: string; tipo: string;
  marca: string; modelo: string; serie: string; anio_fab: number | null;
  estado: AssetStatus; criticidad: string; diagnostico: string; es_componente: boolean;
  /** Fase 5 (CAPEX): reemplazo de activos y alerta Tag/QR pendiente del activo nuevo. */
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
  id: string; asset_id: string; nombre: string; tareas: string[]; frecuencia_dias: number;
  /** null solo en planes de frecuencia «imprevistos». */
  proxima_fecha: string | null; responsable: string | null;
  /** Fase 4: código opcional único (sin distinguir mayúsculas), frecuencia nominal y observaciones. */
  codigo?: string | null; frecuencia?: PlanFrequency; observaciones?: string;
}
export interface WorkOrder {
  id: string; failure_id: string | null; plan_id: string | null; asset_id: string; tipo: WOType;
  asignado_a: string | null; estado: WOStatus; descripcion: string; creado: string; inicio: string | null; fin: string | null;
  /** Fase 4: cierre (quién realizó y qué se hizo), espera y informe PDF archivado. */
  completado_por?: string | null; resultado?: string; motivo_espera?: string; espera_desde?: string | null;
  informe_pdf_path?: string | null; informe_pdf_generado?: string | null;
  /** Ajustes prueba de fuego (0021): fecha programada del plan al crear la OT, congelada para el informe PDF. */
  fecha_programada?: string | null;
}
/** Comentario o evidencia de una orden de trabajo (hasta 3 fotos y 2 videos). */
export interface WorkOrderComment {
  id: string; work_order_id: string; autor: string | null; comentario: string; estado: WOStatus | null;
  fotos: string[]; videos: string[]; creado: string;
}
/** Intervención preventiva imprevista: acción preventiva no planificada registrada sobre un activo. */
export interface PreventiveIntervention {
  id: string; asset_id: string; plan_id: string | null; tipo: 'imprevisto'; actividad: string; descripcion: string;
  responsable: string | null; realizado_en: string; creado_por: string | null; creado: string;
}
export interface CostDoc {
  id: string; tipo: 'compra' | 'gasto' | 'factura'; numero: string; proveedor: string; monto: number;
  fecha: string; fecha_llegada?: string | null; failure_id: string | null; work_order_id: string | null; archivo: string | null;
}

export type PurchaseKind = 'repuestos' | 'servicios' | 'insumos';
export type PurchaseOrigin = 'falla' | 'preventivo' | 'stock';
export type SolpedStatus = 'pendiente_aprobacion' | 'rechazada' | 'espera_oc' | 'oc_por_aprobar' | 'oc_aprobada' | 'cerrada' | 'anulada';
export interface SolpedItem { descripcion: string; cantidad: number; unidad: string }
/** `archivo`: ruta en el almacenamiento (o data URL en modo demo) de la foto, escaneo o PDF de la cotización. */
export interface Quote { id: string; proveedor: string; monto: number; archivo: string; nota?: string }
export interface SolpedEvent { fecha: string; usuario: string; accion: string; nota?: string }
/** Solicitud de pedido (SOLPED) y todo su seguimiento: aprobación, orden de compra, factura y recepción. */
export interface Solped {
  id: string; numero: number; tipo: PurchaseKind; origen: PurchaseOrigin; failure_id: string | null; plan_id: string | null; asset_id: string | null;
  titulo: string; descripcion: string; items: SolpedItem[]; cotizaciones: Quote[]; cotizacion_elegida: string | null;
  solicitante: string; creado: string; estado: SolpedStatus;
  aprobado_por: string | null; fecha_aprobacion: string | null; nota_rechazo: string;
  oc_numero: string; oc_fecha: string | null; oc_monto: number | null; oc_archivo: string | null; oc_registrada_por: string | null;
  oc_aprobado_por: string | null; oc_fecha_aprobacion: string | null;
  factura_numero: string; factura_fecha: string | null; factura_monto: number | null; factura_archivo: string | null;
  recepcion_por: string | null; recepcion_fecha: string | null; recepcion_nota: string;
  historial: SolpedEvent[];
}

export type InvTipo = 'Herramienta' | 'Suministro/Repuesto' | 'Insumo/Consumible' | 'Instrumento de medición' | 'EPP' | 'Equipo/Máquina de taller';
export type InvLugar = 'Taller' | 'Bodega' | '';
/** Ítem del inventario de Mantención (Fase 3). Ubicación: Lugar · Rack · Nivel. `stock` lo mantienen los movimientos (no se edita directo). */
export interface InventoryItem {
  id: string; codigo: string; codigo_provisional: boolean; tipo: InvTipo; categoria_general: string; categoria_particular: string;
  descripcion: string; marca: string; modelo: string; serie_parte: string; unidad: string;
  lugar: InvLugar; rack: string; nivel: string; area: string; asset_tag: string; estado: string;
  requiere_calibracion: boolean; fecha_calibracion: string | null; foto: string; proveedor: string; valor_unitario: number | null;
  observaciones: string; umbral_rojo: number | null; umbral_amarillo: number | null; stock: number; creado: string; actualizado: string;
  /** Vínculo con un área y un activo de GMM. Los textos `area` y `asset_tag` del Excel se conservan. */
  area_id?: string | null; asset_id?: string | null;
}
export type MovTipo = 'importacion' | 'ajuste' | 'entrada' | 'consumo' | 'uso';
/** Movimiento del kardex (inmutable). `cantidad` es la variación del stock (+ entra, − sale; 0 en 'uso' de herramientas). */
export interface InventoryMovement {
  id: string; item_id: string; tipo: MovTipo; cantidad: number; failure_id: string | null; valor_unitario: number | null;
  nota: string; autor: string | null; creado: string;
  /** Movimiento inverso: anula a otro (un repuesto quitado de una falla o de una OT). */
  anula_id?: string | null;
  /** Fase 4: orden de trabajo donde se usó (excluyente con failure_id). */
  work_order_id?: string | null;
  /** Fase 5: proyecto CAPEX donde se usó (excluyente con failure_id y work_order_id). */
  capex_project_id?: string | null;
}

export type CapexTipo = 'overhaul' | 'reemplazo' | 'mejora' | 'activo_nuevo' | 'infraestructura';
export type CapexEstado = 'propuesto' | 'aprobado' | 'en_ejecucion' | 'completado' | 'postergado' | 'cancelado';
export type CapexPrioridad = 'alta' | 'media' | 'baja';
/** Proyecto de inversión de capital (Proyecciones CAPEX), separado del OPEX de fallas. */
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
/** Recurso del proyecto: ítem de bodega (inventario) o compra directa. */
export interface CapexResource {
  id: string; project_id: string; origen: 'bodega' | 'compra_directa'; item_id: string | null;
  descripcion: string; categoria: string; unidad: string;
  cantidad_planificada: number; cantidad_consumida: number; estado: CapexResEstado; costo_unitario_est: number | null; costo_unitario_real: number | null;
  proveedor: string; movement_id: string | null; nota: string; creado: string;
}
export type CapexDocTipo = 'cotizacion' | 'orden_compra' | 'factura' | 'gasto';
export interface CapexDoc {
  id: string; project_id: string; tipo: CapexDocTipo; numero: string; proveedor: string; descripcion: string; monto: number; fecha: string;
  archivo: string | null; creado_por: string | null; creado: string;
}
export type CapexEtapa = 'antes' | 'durante' | 'despues';
/** `url`: ruta en el bucket privado capex-photos (o data URL en modo demo). */
export interface CapexPhoto { id: string; project_id: string; etapa: CapexEtapa; url: string; nota: string; autor_id: string | null; creado: string }
export interface CapexNote { id: string; project_id: string; contenido: string; autor_id: string | null; creado: string }

export interface Tables {
  profiles: Profile; areas: Area; assets: Asset; assignments: Assignment; failures: Failure;
  feedback: Feedback; plans: Plan; work_orders: WorkOrder; cost_docs: CostDoc; solpeds: Solped;
  inventory_items: InventoryItem; inventory_movements: InventoryMovement;
  work_order_comments: WorkOrderComment; preventive_interventions: PreventiveIntervention;
  capex_projects: CapexProject; capex_tasks: CapexTask; capex_resources: CapexResource; capex_docs: CapexDoc; capex_photos: CapexPhoto; capex_notes: CapexNote;
}
export type TableName = keyof Tables;
