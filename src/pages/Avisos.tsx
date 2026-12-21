import { useNavigate } from 'react-router-dom';
import { Top } from '../components/Brand';
import PushBell from '../components/PushBell';
import { timeAgo, type Notice } from '../lib/inbox';
import PushSettings from '../components/PushSettings';

type Inbox = { items: Notice[]; unread: number; markRead: (ids: string[]) => Promise<void>; refresh: () => Promise<void> };

/** Bandeja de avisos: todo lo que se notificó a esta cuenta, haya llegado o no el push al teléfono. */
export default function Avisos({ inbox }: { inbox: Inbox }) {
  const nav = useNavigate();
  const { items, unread, markRead } = inbox;
  const open = async (n: Notice) => { await markRead([n.id]); nav(n.url); };
  return (
    <>
      <Top><h1>Avisos</h1><PushBell /></Top>
      <PushSettings />
      <div className="card">
        <div className="row" style={{ justifyContent: 'space-between', alignItems: 'center' }}>
          <p className="muted" style={{ margin: 0 }}>{unread ? `${unread} sin leer` : 'Estás al día.'} Se conservan 30 días.</p>
          <button type="button" className="btn ghost sm" disabled={!unread} onClick={() => markRead(items.filter((n) => !n.read_at).map((n) => n.id))}>Marcar todo como leído</button>
        </div>
        {!items.length ? <p className="muted" style={{ marginTop: 16 }}>Aún no hay avisos. Aquí aparecerán las fallas nuevas, los cambios de estado y las asignaciones que te correspondan.</p> : (
          <ul className="avisos">
            {items.map((n) => (
              <li key={n.id}>
                <button type="button" className={n.read_at ? 'aviso' : 'aviso unread'} onClick={() => open(n)}>
                  <span className="aviso-title">{n.title}</span>
                  {n.body && <span className="aviso-body">{n.body}</span>}
                  <span className="aviso-time muted">{timeAgo(n.created)}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </>
  );
}
