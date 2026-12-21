import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';

const read = (p: string) => readFileSync(new URL(p, import.meta.url), 'utf8');

describe('dictado por voz en terreno', () => {
  it('está en comentarios, solución aplicada, imprevistos y cierre de OT', () => {
    const fd = read('../pages/FailureDetail.tsx');
    expect(fd).toContain('<VoiceField label="Comentario"');
    expect(fd.match(/<VoiceField label="Solución aplicada"/g)?.length).toBe(2);
    const pl = read('../pages/Plans.tsx');
    expect(pl).toContain('label="Actividad / tarea preventiva"');
    expect(pl).toContain('<VoiceField label="Descripción de lo realizado" required rows={3} value={imp.descripcion}');
    expect(pl).toContain('<VoiceField label="Descripción de lo realizado" required rows={3} value={otResultado}');
    expect(read('../pages/WorkOrders.tsx')).toContain('value={resultado} onChange={setResultado}');
  });
  it('el campo sigue siendo editable y lo dictado se agrega al texto existente', () => {
    const vf = read('../components/VoiceField.tsx');
    expect(vf).toContain('base.current = join(start0, all)');
    expect(vf).toContain('base.current = valueRef.current');
    expect(vf).toContain('{!supported && !disabled && <span');
  });
});

describe('push de avisos preventivos', () => {
  it('la App pide el despacho después de generar los avisos preventivos', () => {
    expect(read('./inbox.ts')).toContain('dispatchPreventivePush()');
    expect(read('./push.ts')).toContain("action: 'dispatch-preventive'");
  });
  it('la función send-push exige el secreto o una sesión y toma los avisos marcándolos (sin duplicados)', () => {
    const fn = read('../../supabase/functions/send-push/index.ts');
    expect(fn).toContain("action === 'dispatch-preventive'");
    expect(fn).toContain("db.rpc('claim_preventive_push'");
    expect(fn).toContain("db.rpc('push_dispatch_secret')");
    const sql = read('../../supabase/migrations/0019_push_preventivos.sql');
    expect(sql).toContain('for update skip locked');
    expect(sql).toContain("cron.schedule('gmm-preventive-push', '*/15 * * * *'");
    expect(sql).toContain("where tag like 'prev:%' and push_sent_at is null");
    expect(sql).not.toContain('service_role_key');
  });
  it('el control de notificaciones está en Avisos y explica la instalación en iPhone', () => {
    expect(read('../pages/Avisos.tsx')).toContain('<PushSettings />');
    expect(read('../components/PushSettings.tsx')).toContain('Agregar a pantalla de inicio');
  });
});
