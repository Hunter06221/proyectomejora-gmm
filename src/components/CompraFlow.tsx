import { Check, X } from 'lucide-react';
import { STEPS, stepStates } from '../lib/compras';
import type { Solped } from '../lib/types';
import { fmtDate } from '../lib/ui';

/** Recorrido de la compra en cinco etapas: lo hecho, lo que está en curso y lo que falta. `who` traduce un id de perfil a su nombre. */
export default function CompraFlow({ s, who }: { s: Solped; who: (id: string | null) => string | undefined }) {
  const st = stepStates(s.estado);
  const sub = [
    `${fmtDate(s.creado)} · ${who(s.solicitante) ?? ''}`,
    s.estado === 'rechazada' ? 'Rechazada' : s.aprobado_por ? `${who(s.aprobado_por) ?? ''} · ${fmtDate(s.fecha_aprobacion)}` : 'Jefe de Mantenimiento',
    s.oc_numero ? `${s.oc_numero} · emitida ${fmtDate(s.oc_fecha)}` : 'Registrar la OC con su foto',
    s.oc_aprobado_por ? `${who(s.oc_aprobado_por) ?? ''} · ${fmtDate(s.oc_fecha_aprobacion)}` : 'Aprueba el envío al proveedor',
    s.factura_numero ? `${s.factura_numero} · ${fmtDate(s.factura_fecha)}` : 'Factura + recepción conforme',
  ];
  return (
    <ol className="flow" aria-label="Etapas de la compra">
      {STEPS.map((label, i) => (
        <li key={label} className={st[i]} aria-current={st[i] === 'current' ? 'step' : undefined}>
          <span className="flow-dot">{st[i] === 'done' ? <Check size={14} /> : st[i] === 'stopped' ? <X size={14} /> : i + 1}</span>
          <span className="flow-t"><b>{label}</b><small>{sub[i]}</small></span>
        </li>
      ))}
    </ol>
  );
}
