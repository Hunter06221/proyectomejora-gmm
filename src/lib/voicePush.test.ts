import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { groupPreventivePush, planOfTag, urgencyOfTag, type PrevRow } from '../../supabase/functions/send-push/preventive';

const leer = (p: string) => readFileSync(new URL('../../' + p, import.meta.url), 'utf8');
const cuenta = (s: string, re: RegExp) => (s.match(re) ?? []).length;

describe('Fase 7 · dictado por voz en los 11 campos de terreno', () => {
  it('VoiceField acepta placeholder, disabled, onBlur y rows, y oculta el botón si está deshabilitado', () => {
    const v = leer('src/components/VoiceField.tsx');
    expect(v).toContain('placeholder?: string; disabled?: boolean; onBlur?: () => void; rows?: number');
    expect(v).toContain('supported && !disabled');
    expect(v).toContain('disabled={disabled}');
    expect(v).toContain('onBlur={onBlur}');
  });
  it('detalle de falla: comentario, solución aplicada y solución al pasar a Resuelto', () => {
    const f = leer('src/pages/FailureDetail.tsx');
    expect(cuenta(f, /<VoiceField/g)).toBe(3);
    expect(f).toContain('<VoiceField label="Comentario"');
    expect(f).toContain('<VoiceField label="Solución aplicada" disabled={!isMant}');
    expect(f).toContain("{st === 'resuelto' && <VoiceField label=\"Solución aplicada\" required");
  });
  it('planes: actividad y descripción del imprevisto, y cierre de OT desde el detalle del plan', () => {
    const p = leer('src/pages/Plans.tsx');
    expect(cuenta(p, /<VoiceField/g)).toBe(3);
    expect(p).toContain('<VoiceField label="Actividad / tarea preventiva" required multiline={false}');
  });
  it('órdenes: motivo de espera y cierre en /ordenes; motivo, cierre y comentario en el detalle', () => {
    expect(cuenta(leer('src/pages/WorkOrders.tsx'), /<VoiceField/g)).toBe(2);
    const d = leer('src/pages/WorkOrderDetail.tsx');
    expect(cuenta(d, /<VoiceField/g)).toBe(3);
    expect(d).toContain('<VoiceField label="Nuevo comentario"');
  });
  it('en total son 11 campos nuevos más los 2 de /fallas/nueva', () => {
    const total = ['FailureDetail', 'Plans', 'WorkOrders', 'WorkOrderDetail', 'FailureNew']
      .reduce((n, p) => n + cuenta(leer(`src/pages/${p}.tsx`), /<VoiceField/g), 0);
    expect(total).toBe(13);
  });
});

describe('Fase 7 · push de avisos preventivos', () => {
  const sql = leer('supabase/migrations/0020_voz_y_push_preventivos.sql');
  const fn = leer('supabase/functions/send-push/index.ts');

  it('la migración no fija ninguna URL de proyecto ni secreto', () => {
    expect(sql).not.toMatch(/supabase\.co/);
    expect(sql).not.toContain('jeheppwpvlvlnxkqriez');
    expect(sql).not.toContain('proyectomejora');
    expect(sql).not.toMatch(/eyJ[A-Za-z0-9_-]{20,}/);
    expect(sql).toContain('endpoint_url');
    expect(sql).toContain('anon_jwt');
    expect(sql).toContain('dispatch_secret');
  });
  it('habilita pg_cron y pg_net y programa cada 15 minutos', () => {
    expect(sql).toContain('create extension if not exists pg_net');
    expect(sql).toContain('create extension if not exists pg_cron');
    expect(sql).toContain("'*/15 * * * *'");
  });
  it('revoca todo a anon y authenticated sobre push_dispatch y las funciones internas', () => {
    expect(sql).toContain('revoke all on public.push_dispatch from public, anon, authenticated');
    for (const f of ['sync_preventive_notifications_internal()', 'schedule_preventive_push()', 'push_dispatch_secret()', 'claim_preventive_push(integer)', 'finish_preventive_push(uuid[])', 'release_preventive_push(uuid[])', 'prune_notifications()']) {
      expect(sql).toContain(`revoke all on function public.${f} from public, anon, authenticated`);
    }
  });
  it('la ventana 07:00–20:00 se evalúa en America/Santiago y el despacho manda Authorization además de apikey', () => {
    expect(sql).toContain("at time zone 'America/Santiago'");
    expect(sql).toContain("default '07:00'");
    expect(sql).toContain("default '20:00'");
    expect(sql).toContain("'Authorization', 'Bearer ' || cfg.anon_jwt");
    expect(sql).toContain("'apikey', cfg.anon_jwt");
    expect(sql).toContain('public.preventive_push_window_open(now())');
  });
  it('incluye a supervisor y conserva en_espera y la guarda de sesión de Fase 4', () => {
    expect(sql).toContain("'planificador', 'mantenimiento', 'supervisor'");
    expect(cuenta(sql, /w\.estado = 'en_espera'/g)).toBe(1);
    expect(sql).toMatch(/if auth\.uid\(\) is null then\s+return 0;/);
  });
  it('claim reserva sin marcar push_sent_at; finish lo marca después del envío', () => {
    const claim = sql.slice(sql.indexOf('function public.claim_preventive_push'), sql.indexOf('function public.finish_preventive_push'));
    expect(claim).toContain('set push_claimed_at = now()');
    expect(claim).not.toContain('set push_sent_at');
    expect(claim).toContain('for update skip locked');
    expect(sql).toContain('set push_sent_at = now(), push_claimed_at = null');
  });
  it('la poda no borra avisos prev: pendientes de push', () => {
    expect(sql).toContain("not (coalesce(tag, '') like 'prev:%' and push_sent_at is null)");
    expect(fn).toContain("db.rpc('prune_notifications')");
    expect(fn).not.toContain('INBOX_DAYS');
  });
  it('send-push atiende dispatch-preventive con secreto, respeta la ventana y confirma solo al final', () => {
    expect(fn).toContain("action === 'dispatch-preventive'");
    expect(fn).toContain("req.headers.get('x-dispatch-secret')");
    expect(fn).toContain("db.rpc('preventive_push_window_open')");
    expect(fn.indexOf('webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, payload, { TTL: 86400'))
      .toBeLessThan(fn.indexOf("db.rpc('finish_preventive_push'"));
  });
  it('la App pide el despacho como respaldo tras generar los avisos', () => {
    expect(leer('src/lib/push.ts')).toContain("call({ action: 'dispatch-preventive' })");
    expect(leer('src/lib/inbox.ts')).toContain('dispatchPreventivePush();');
  });

  const fila = (id: string, profile: string, plan: string, aviso: string): PrevRow =>
    ({ id, profile_id: profile, title: 'T ' + aviso, body: 'B ' + aviso, url: '/planes?plan=' + plan, tag: `prev:${plan}:2026-12-31:${aviso}` });

  it('lee el plan y la urgencia desde el tag', () => {
    expect(planOfTag('prev:p1:2026-12-31:amarillo_7')).toBe('p1');
    expect(urgencyOfTag('prev:p1:2026-12-31:rojo_2')).toBeGreaterThan(urgencyOfTag('prev:p1:2026-12-31:amarillo_7'));
    expect(urgencyOfTag('prev:p1:2026-12-31:amarillo_7')).toBeGreaterThan(urgencyOfTag('prev:p1:2026-12-31:amarillo_15'));
  });
  it('dos avisos del mismo plan para el mismo destinatario se consolidan en un solo push con el más urgente', () => {
    const g = groupPreventivePush([fila('a', 'u1', 'p1', 'amarillo_15'), fila('b', 'u1', 'p1', 'amarillo_7')]);
    expect(g).toHaveLength(1);
    expect(g[0].title).toBe('T amarillo_7');
    expect(g[0].ids.sort()).toEqual(['a', 'b']);
    expect(g[0].tag).toBe('prev:p1');
  });
  it('no mezcla planes distintos ni destinatarios distintos', () => {
    const g = groupPreventivePush([fila('a', 'u1', 'p1', 'amarillo_15'), fila('b', 'u1', 'p2', 'amarillo_15'), fila('c', 'u2', 'p1', 'amarillo_15')]);
    expect(g).toHaveLength(3);
  });
});
