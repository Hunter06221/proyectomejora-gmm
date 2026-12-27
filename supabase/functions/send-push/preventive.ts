// Agrupación de avisos preventivos para el despacho push (Fase 7).
// tag = prev:<plan_id>:<fecha>:<aviso>. Si un mismo plan genera dos avisos en la misma ventana
// (p. ej. amarillo_15 y amarillo_7), cada destinatario recibe UN solo push con el aviso más urgente.

export interface PrevRow { id: string; profile_id: string; title: string; body: string; url: string; tag: string }

export interface PrevGroup {
  key: string;
  profile_id: string;
  plan: string;
  title: string;
  body: string;
  url: string;
  tag: string;
  ids: string[];
}

/** Plan al que pertenece un aviso preventivo (segundo segmento del tag). */
export function planOfTag(tag: string): string {
  const parts = tag.split(':');
  return parts[0] === 'prev' && parts.length >= 4 ? parts[1] : tag;
}

/** Prioridad del aviso: vencido (rojo_N) > esta semana (amarillo_7) > próximo (amarillo_15). */
export function urgencyOfTag(tag: string): number {
  const kind = tag.split(':').pop() ?? '';
  if (kind.startsWith('rojo_')) return 300 + (Number(kind.slice(5)) || 0);
  if (kind === 'amarillo_7') return 200;
  if (kind === 'amarillo_15') return 100;
  return 0;
}

/** Un grupo por destinatario y plan; el texto es el del aviso más urgente. Todos los ids del grupo se confirman juntos. */
export function groupPreventivePush(rows: PrevRow[]): PrevGroup[] {
  const groups = new Map<string, PrevGroup & { urgency: number }>();
  for (const r of rows) {
    const plan = planOfTag(r.tag);
    const key = r.profile_id + '|' + plan;
    const urgency = urgencyOfTag(r.tag);
    const g = groups.get(key);
    if (!g) {
      groups.set(key, { key, profile_id: r.profile_id, plan, title: r.title, body: r.body, url: r.url, tag: 'prev:' + plan, ids: [r.id], urgency });
      continue;
    }
    g.ids.push(r.id);
    if (urgency > g.urgency) {
      g.urgency = urgency; g.title = r.title; g.body = r.body; g.url = r.url;
    }
  }
  return [...groups.values()].map(({ urgency: _u, ...g }) => g);
}
