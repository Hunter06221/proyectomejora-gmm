import { Top } from '../components/Brand';
import { useEffect, useState } from 'react';
import { useApp } from '../lib/app';
import { insert, isDemo, remove, supabase, uid, update } from '../lib/db';
import { deviceCounts, notifyEvent } from '../lib/push';
import type { Profile, Role } from '../lib/types';
import { areaOptions, areaLabel } from '../lib/areas';
import { ROLES, ROLE_LABEL, esAdmin, esMantencion, filtrarPorRol } from '../lib/roles';

type EditState = { nombre: string; email: string; rol: Role; aprueba_solped: boolean; aprueba_oc: boolean };

export default function UsersPage() {
  const { data, me, reload, can } = useApp();
  const [sel, setSel] = useState<string | null>(null);
  const [filtroRol, setFiltroRol] = useState<Role | ''>('');
  const [asg, setAsg] = useState({ kind: 'area', target: '' });
  const [nu, setNu] = useState({ nombre: '', email: '', rol: 'supervisor' as Role, password: '', aprueba_solped: false, aprueba_oc: false });
  const [msg, setMsg] = useState('');
  const [ed, setEd] = useState<EditState | null>(null);
  const [busy, setBusy] = useState(false);
  const [pw, setPw] = useState('');
  const pick = (p: Profile) => {
    setSel(p.id); setPw(''); setAsgMsg('');
    if (window.matchMedia('(max-width: 820px)').matches) window.scrollTo({ top: 0 });
    setEd({ nombre: p.nombre, email: p.email, rol: p.rol, aprueba_solped: !!p.aprueba_solped, aprueba_oc: !!p.aprueba_oc });
    setMsg('');
  };
  const admins = data.profiles.filter((p) => esAdmin(p.rol));
  const visibles = filtrarPorRol(data.profiles, filtroRol);
  // Dispositivos con avisos activos por persona (solo lo ve el administrador; null = sin datos).
  const [dev, setDev] = useState<Record<string, number> | null>(null);
  useEffect(() => { if (!isDemo && can()) void deviceCounts().then(setDev); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  /** Edita o elimina un perfil. En Supabase pasa por la función de servidor (que también cambia/elimina el acceso). */
  const manage = async (action: 'update' | 'delete', p: Profile, v?: EditState): Promise<boolean> => {
    setBusy(true); setMsg('');
    try {
      if (isDemo) {
        const lastAdmin = esAdmin(p.rol) && admins.length === 1;
        if (action === 'delete') {
          if (p.id === me!.id) return fail('No puedes eliminar tu propio perfil.');
          if (lastAdmin) return fail('Debe quedar al menos un administrador.');
          const hist = data.failures.filter((f) => f.reportado_por === p.id).length
            + data.feedback.filter((f) => f.autor === p.id).length
            + data.solpeds.filter((s) => s.solicitante === p.id || s.aprobado_por === p.id || s.oc_registrada_por === p.id || s.oc_aprobado_por === p.id || s.recepcion_por === p.id).length;
          if (hist) return fail('Tiene historial asociado (fallas, comentarios o SOLPEDs); cámbiale el rol o quítale sus asignaciones en su lugar.');
          data.assignments.filter((a) => a.profile_id === p.id).forEach((a) => void remove('assignments', a.id));
          await remove('profiles', p.id);
        } else {
          if (lastAdmin && !esAdmin(v!.rol)) return fail('Debe quedar al menos un administrador.');
          if (data.profiles.some((x) => x.id !== p.id && x.email.toLowerCase() === v!.email.toLowerCase())) return fail('Ese correo ya pertenece a otro perfil.');
          await update('profiles', p.id, v!);
        }
      } else {
        const { data: r, error } = await supabase!.functions.invoke('admin-manage-user', { body: { action, id: p.id, ...v } });
        let reason: string | undefined = r?.error;
        if (!reason && error && 'context' in error) reason = (await (error as { context: Response }).context.json().catch(() => null))?.error;
        if (error || r?.error) return fail(reason ?? 'No se pudo completar la acción.');
      }
      await reload();
      return true;
    } finally { setBusy(false); }
    function fail(m: string) { setMsg(m); return false; }
  };
  const save = async () => {
    const p = data.profiles.find((x) => x.id === sel);
    if (!p || !ed) return;
    if (!ed.nombre.trim() || !ed.email.trim()) return setMsg('Completa nombre y correo.');
    const next: EditState = { ...ed, nombre: ed.nombre.trim(), email: ed.email.trim() };
    if (await manage('update', p, next)) { setMsg('Cambios guardados.'); setEd(next); }
  };
  /** Solo administradores: asigna una contraseña nueva al acceso del perfil (la valida también el servidor). */
  const setPassword = async () => {
    const p = data.profiles.find((x) => x.id === sel);
    if (!p || !can()) return;
    if (pw.trim().length < 8) return setMsg('La contraseña debe tener 8 o más caracteres.');
    if (!window.confirm(`¿Cambiar la contraseña de ${p.nombre}? La anterior dejará de funcionar.`)) return;
    setBusy(true); setMsg('');
    try {
      const { data: r, error } = await supabase!.functions.invoke('admin-manage-user', { body: { action: 'set-password', id: p.id, password: pw.trim() } });
      let reason: string | undefined = r?.error;
      if (!reason && error && 'context' in error) reason = (await (error as { context: Response }).context.json().catch(() => null))?.error;
      if (error || r?.error) return setMsg(reason ?? 'No se pudo cambiar la contraseña.');
      setPw(''); setMsg(`Contraseña de ${p.nombre} actualizada. Entrégasela por un canal seguro.`);
    } finally { setBusy(false); }
  };
  const del = async () => {
    const p = data.profiles.find((x) => x.id === sel);
    if (!p) return;
    if (!window.confirm(`¿Eliminar a ${p.nombre} (${p.email})? Perderá su acceso a GMM y sus asignaciones. No se puede deshacer.`)) return;
    if (await manage('delete', p)) { setSel(null); setEd(null); setMsg('Perfil eliminado.'); }
  };
  const mine = data.assignments.filter((a) => a.profile_id === sel);
  const label = (a: typeof mine[number]) => a.asset_id ? data.assets.find((x) => x.id === a.asset_id)?.tag || 'S/TAG' : `Área ${data.areas.find((x) => x.id === a.area_id)?.nombre}`;
  const [asgMsg, setAsgMsg] = useState('');
  const assign = async () => {
    if (!sel) return;
    if (!asg.target) return setAsgMsg(asg.kind === 'area' ? 'Elige un área de la lista.' : 'Elige un activo de la lista.');
    const dup = mine.some((a) => (asg.kind === 'area' ? a.area_id : a.asset_id) === asg.target);
    if (dup) return setAsgMsg('Esa asignación ya existe.');
    try {
      const aid = uid();
      await insert('assignments', { id: aid, profile_id: sel, asset_id: asg.kind === 'activo' ? asg.target : null, area_id: asg.kind === 'area' ? asg.target : null });
      notifyEvent({ event: 'area_assigned', assignment_id: aid });
      setAsg({ ...asg, target: '' }); setAsgMsg('Asignación agregada.');
      await reload();
    } catch (e) { setAsgMsg(e instanceof Error ? `No se pudo asignar: ${e.message}` : 'No se pudo asignar.'); }
  };
  const create = async () => {
    if (!nu.nombre || !nu.email) return setMsg('Completa nombre y correo.');
    setMsg('');
    if (isDemo) await insert('profiles', { id: uid(), nombre: nu.nombre, email: nu.email, rol: nu.rol, aprueba_solped: nu.aprueba_solped, aprueba_oc: nu.aprueba_oc });
    else {
      const { data: r, error } = await supabase!.functions.invoke('admin-create-user', { body: { ...nu, nombre: nu.nombre.trim(), email: nu.email.trim(), password: nu.password.trim() } });
      if (error || r?.error) return setMsg(r?.error ?? 'No se pudo crear el usuario.');
      setMsg('Usuario creado. Entrégale su contraseña inicial.');
    }
    setNu({ nombre: '', email: '', rol: 'supervisor', password: '', aprueba_solped: false, aprueba_oc: false }); await reload();
  };
  const roleOptions = ROLES.map((r) => <option key={r} value={r}>{ROLE_LABEL[r]}</option>);
  return (
    <>
      <Top><h1>Usuarios y asignaciones</h1></Top>
      <div className={`grid g2 users ${sel ? 'has-sel' : ''}`}>
        <div className="card">
          <div className="row" style={{ justifyContent: 'space-between', alignItems: 'center' }}>
            <h2 style={{ margin: 0 }}>Perfiles ({visibles.length})</h2>
            <select aria-label="Filtrar por rol" style={{ maxWidth: 220 }} value={filtroRol} onChange={(e) => setFiltroRol(e.target.value as Role | '')}>
              <option value="">Todos los roles</option>
              {roleOptions}
            </select>
          </div>
          {sel && <button type="button" className="btn ghost sm only-mobile" style={{ marginTop: 8 }} onClick={() => { setSel(null); setEd(null); }}>← Volver a la lista de usuarios</button>}
          <table className="stack u-hide-sel" style={{ marginTop: 8 }}><tbody>{visibles.map((p) => (
            <tr key={p.id} className="click" onClick={() => pick(p)} style={{ background: sel === p.id ? 'var(--sky-100)' : undefined }}>
              <td>
                <b>{p.nombre}</b>
                <div className="muted">{p.email}</div>
                {(p.aprueba_solped || p.aprueba_oc) && (
                  <div className="row" style={{ gap: 4, marginTop: 4 }}>
                    {p.aprueba_solped && <span className="b info">Aprueba SOLPED</span>}
                    {p.aprueba_oc && <span className="b ok">Aprueba OC</span>}
                  </div>
                )}
              </td>
              <td><select value={p.rol} onClick={(e) => e.stopPropagation()} onChange={async (e) => { const rol = e.target.value as Role; const v: EditState = { nombre: p.nombre, email: p.email, rol, aprueba_solped: !!p.aprueba_solped, aprueba_oc: !!p.aprueba_oc }; if (await manage('update', p, v) && sel === p.id) setEd((x) => x && { ...x, rol }); }}>{roleOptions}</select></td>
              <td className="muted">{data.assignments.filter((a) => a.profile_id === p.id).length} asig.</td>
              {dev && <td className={dev[p.id] ? 'avisos-on' : esMantencion(p.rol) ? 'avisos-off' : 'muted'} title="Dispositivos de esta persona con notificaciones activadas">{dev[p.id] ? `Avisos activos (${dev[p.id]})` : 'Avisos sin activar'}</td>}</tr>
          ))}</tbody></table>
          {sel && ed && <div className="form" style={{ marginTop: 16, paddingTop: 16, borderTop: '1px solid var(--border-1)' }}>
            <h3>Editar perfil</h3>
            <div className="grid g4">
              <label className="f">Nombre<input value={ed.nombre} onChange={(e) => setEd({ ...ed, nombre: e.target.value })} /></label>
              <label className="f">Correo<input type="email" value={ed.email} onChange={(e) => setEd({ ...ed, email: e.target.value })} /></label>
              <label className="f">Rol<select value={ed.rol} onChange={(e) => setEd({ ...ed, rol: e.target.value as Role })}>{roleOptions}</select></label>
            </div>
            <div className="row" style={{ gap: 16 }}>
              <label className="row" style={{ gap: 6, cursor: 'pointer' }}><input type="checkbox" style={{ width: 'auto' }} checked={ed.aprueba_solped} onChange={(e) => setEd({ ...ed, aprueba_solped: e.target.checked })} />Aprueba SOLPED</label>
              <label className="row" style={{ gap: 6, cursor: 'pointer' }}><input type="checkbox" style={{ width: 'auto' }} checked={ed.aprueba_oc} onChange={(e) => setEd({ ...ed, aprueba_oc: e.target.checked })} />Aprueba OC</label>
            </div>
            {can() && !isDemo && <div className="row" style={{ alignItems: 'flex-end' }}>
              <label className="f" style={{ maxWidth: 260 }}>Nueva contraseña (8+)<input type="text" autoComplete="off" value={pw} onChange={(e) => setPw(e.target.value)} /></label>
              <button className="btn sec" disabled={busy || pw.trim().length < 8} onClick={setPassword}>Cambiar contraseña</button>
            </div>}
            <div className="row">
              <button className="btn" disabled={busy} onClick={save}>Guardar cambios</button>
              <button className="btn danger" disabled={busy || sel === me!.id} title={sel === me!.id ? 'No puedes eliminar tu propio perfil' : undefined} onClick={del}>Eliminar perfil</button>
              <button className="btn ghost" onClick={() => { setSel(null); setEd(null); }}>Cerrar</button>
            </div>
          </div>}
          <h3 className="u-hide-sel" style={{ marginTop: 16 }}>Nuevo perfil</h3>
          <div className="row u-hide-sel" style={{ marginTop: 8 }}>
            <input style={{ maxWidth: 160 }} placeholder="Nombre" value={nu.nombre} onChange={(e) => setNu({ ...nu, nombre: e.target.value })} />
            <input style={{ maxWidth: 200 }} placeholder="correo@glasstech.cl" value={nu.email} onChange={(e) => setNu({ ...nu, email: e.target.value })} />
            <select style={{ maxWidth: 180 }} value={nu.rol} onChange={(e) => setNu({ ...nu, rol: e.target.value as Role })}>{roleOptions}</select>
            {!isDemo && <input style={{ maxWidth: 160 }} type="text" placeholder="Contraseña (8+)" value={nu.password} onChange={(e) => setNu({ ...nu, password: e.target.value })} />}
            <label className="row" style={{ gap: 6, cursor: 'pointer', fontSize: 13 }}><input type="checkbox" style={{ width: 'auto' }} checked={nu.aprueba_solped} onChange={(e) => setNu({ ...nu, aprueba_solped: e.target.checked })} />Aprueba SOLPED</label>
            <label className="row" style={{ gap: 6, cursor: 'pointer', fontSize: 13 }}><input type="checkbox" style={{ width: 'auto' }} checked={nu.aprueba_oc} onChange={(e) => setNu({ ...nu, aprueba_oc: e.target.checked })} />Aprueba OC</label>
            <button className="btn" onClick={create}>Crear</button>
          </div>
          {msg && <div className="alert" style={{ marginTop: 8 }}>{msg}</div>}
        </div>
        <div className="card"><h2>Asignaciones {sel && `· ${data.profiles.find((p) => p.id === sel)?.nombre}`}</h2>
          {!sel ? <div className="muted">Selecciona una persona para ver o agregar asignaciones de áreas o activos.</div> : <>
            <div className="row" style={{ marginBottom: 12 }}>
              <select style={{ maxWidth: 120 }} value={asg.kind} onChange={(e) => setAsg({ kind: e.target.value, target: '' })}><option value="area">Área</option><option value="activo">Activo</option></select>
              <select style={{ maxWidth: 260 }} value={asg.target} onChange={(e) => { setAsg({ ...asg, target: e.target.value }); setAsgMsg(''); }}><option value="">Elegir…</option>
                {asg.kind === 'area' ? areaOptions(data.areas).map((o) => <option key={o.area.id} value={o.area.id}>{areaLabel(o)}</option>)
                  : data.assets.map((a) => <option key={a.id} value={a.id}>{a.tag || 'S/TAG'} · {a.tipo} {a.marca}</option>)}</select>
              <button className="btn" onClick={assign}>Asignar</button>
            </div>
            {asgMsg && <div className="alert" style={{ marginBottom: 8 }}>{asgMsg}</div>}
            <ul style={{ listStyle: 'none', padding: 0 }}>{mine.map((a) => <li key={a.id} className="row" style={{ justifyContent: 'space-between', padding: '6px 0', borderBottom: '1px solid var(--border-1)' }}><span>{label(a)}</span><button className="btn ghost sm" onClick={async () => { await remove('assignments', a.id); await reload(); }}>Quitar</button></li>)}</ul>
          </>}
        </div>
      </div>
    </>
  );
}
