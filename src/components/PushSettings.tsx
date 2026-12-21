import { useEffect, useState } from 'react';
import { Bell, BellOff, BellRing } from 'lucide-react';
import { disablePush, enablePush, pushState, type PushState } from '../lib/push';

const TITULO: Record<PushState, string> = {
  on: 'Notificaciones activadas en este dispositivo',
  off: 'Notificaciones desactivadas en este dispositivo',
  denied: 'Notificaciones bloqueadas en este dispositivo',
  'ios-install': 'En iPhone, instala la App para recibir notificaciones',
  unsupported: 'Este navegador no admite notificaciones push',
};

const DETALLE: Record<PushState, string> = {
  on: 'Recibirás en este dispositivo las fallas nuevas, los cambios de estado, las asignaciones y los avisos preventivos quincenales, aunque la App esté cerrada.',
  off: 'Actívalas para enterarte al instante de las fallas nuevas, los cambios de estado, las asignaciones y los avisos preventivos, aunque la App esté cerrada.',
  denied: 'Actívalas en los ajustes del navegador o del teléfono para esta App (en iPhone: Ajustes → Notificaciones → GMM) y vuelve a abrirla.',
  'ios-install': 'En iPhone las notificaciones solo funcionan con la App instalada en la pantalla de inicio: en Safari toca Compartir → Agregar a pantalla de inicio, abre GMM desde el ícono nuevo, entra a Avisos y toca "Activar notificaciones".',
  unsupported: 'Este navegador no admite notificaciones push, o la App está en modo demostración. Igual verás todos tus avisos en esta bandeja.',
};

/** Vista (sin estado propio) del control de notificaciones de la página Avisos. */
export function PushSettingsView({ state, busy, msg, onEnable, onDisable }: { state: PushState; busy?: boolean; msg?: string; onEnable: () => void; onDisable: () => void }) {
  const Icon = state === 'on' ? BellRing : state === 'off' ? Bell : BellOff;
  return (
    <div className="card pushsettings" style={{ marginBottom: 16 }} data-state={state}>
      <div className="row" style={{ alignItems: 'flex-start', gap: 12 }}>
        <Icon size={26} aria-hidden style={{ flexShrink: 0, marginTop: 2, color: state === 'on' ? 'var(--celeste, #0096d2)' : undefined }} />
        <div style={{ flex: 1, minWidth: 200 }}>
          <b>{TITULO[state]}</b>
          <p className="muted" style={{ margin: '4px 0 0' }}>{DETALLE[state]}</p>
          {msg && <div className="alert" style={{ marginTop: 8 }} role="status">{msg}</div>}
        </div>
        {state === 'off' && <button type="button" className="btn" disabled={busy} onClick={onEnable}>{busy ? 'Activando…' : 'Activar notificaciones'}</button>}
        {state === 'on' && <button type="button" className="btn sec" disabled={busy} onClick={onDisable}>{busy ? 'Desactivando…' : 'Desactivar'}</button>}
      </div>
    </div>
  );
}

/** Control visible para activar o desactivar las notificaciones push en este dispositivo. */
export default function PushSettings() {
  const [st, setSt] = useState<PushState | null>(null);
  const [busy, setBusy] = useState(false); const [msg, setMsg] = useState('');
  const refresh = () => pushState().then(setSt);
  useEffect(() => { void refresh(); }, []);
  if (!st) return null;
  return (
    <PushSettingsView state={st} busy={busy} msg={msg}
      onEnable={async () => { setBusy(true); setMsg(''); setMsg((await enablePush()) ?? ''); await refresh(); setBusy(false); }}
      onDisable={async () => { setBusy(true); setMsg(''); await disablePush(); await refresh(); setBusy(false); }} />
  );
}
