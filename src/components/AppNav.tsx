import { useEffect, useId, useRef, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { AlertTriangle, BarChart3, BellRing, Boxes, CalendarClock, ChevronDown, ClipboardList, Columns3, LayoutDashboard, LogOut, Menu, Package, PlusCircle, QrCode, Smartphone, TrendingUp, Users, Wallet, X, type LucideIcon } from 'lucide-react';
import { barraMovil, filtrarMenu, masActivo, resolverActivo, type NavContext, type NavGroup, type NavItem } from '../lib/navigation';

const ICONOS: Record<string, LucideIcon> = { AlertTriangle, BarChart3, BellRing, Boxes, CalendarClock, ClipboardList, Columns3, LayoutDashboard, Package, PlusCircle, QrCode, TrendingUp, Users, Wallet };

interface Props {
  ctx: NavContext;
  unread: number;
}

function Badge({ n }: { n: number }) {
  return n > 0 ? <span className="nbadge" aria-label={`${n} sin leer`}>{n > 9 ? '9+' : n}</span> : null;
}

function ItemLink({ item, activo, unread, onClick }: { item: NavItem; activo: boolean; unread: number; onClick?: () => void }) {
  const Icon = ICONOS[item.icon] ?? LayoutDashboard;
  return (
    <Link to={item.to} className={activo ? 'active' : undefined} aria-current={activo ? 'page' : undefined} onClick={onClick}>
      <Icon size={18} aria-hidden /><span>{item.label}</span>{item.to === '/avisos' && <Badge n={unread} />}
    </Link>
  );
}

/** Lista de grupos con encabezado colapsable (abiertos por defecto); al cambiar de ruta se vuelve a abrir el grupo activo. */
function Grupos({ groups, activo, unread, onNavigate, idPrefix }: { groups: NavGroup[]; activo: ReturnType<typeof resolverActivo>; unread: number; onNavigate?: () => void; idPrefix: string }) {
  const [cerrados, setCerrados] = useState<Record<string, boolean>>({});
  const ref = useRef<HTMLDivElement>(null);
  const ruta = useLocation().pathname;
  useEffect(() => {
    setCerrados((s) => (activo && s[activo.groupId] ? { ...s, [activo.groupId]: false } : s));
    // Si el menú lateral tiene scroll, deja visible el grupo de la sección actual.
    const cont = ref.current?.parentElement;
    const g = ref.current?.querySelector<HTMLElement>('.navgroup.current');
    if (cont && g && cont.scrollHeight > cont.clientHeight) {
      const top = g.offsetTop - cont.offsetTop, bottom = top + g.offsetHeight;
      if (top < cont.scrollTop) cont.scrollTop = Math.max(0, top - 4);
      else if (bottom > cont.scrollTop + cont.clientHeight) cont.scrollTop = bottom - cont.clientHeight + 4;
    }
  }, [ruta]);
  return (
    <div ref={ref} className="navgroups-list">
      {groups.map((g) => {
        const esActivo = activo?.groupId === g.id;
        const abierto = !cerrados[g.id];
        const listId = `${idPrefix}-${g.id}`;
        return (
          <div key={g.id} className={`navgroup${esActivo ? ' current' : ''}`}>
            <button type="button" className="navgroup-h" aria-expanded={abierto} aria-controls={listId} onClick={() => setCerrados((s) => ({ ...s, [g.id]: abierto }))}>
              <span>{g.label}</span>
              {!abierto && esActivo && <i className="navgroup-dot" aria-hidden />}
              <ChevronDown size={14} aria-hidden className={`navgroup-ch${abierto ? ' open' : ''}`} />
            </button>
            <div id={listId} className="navgroup-items" hidden={!abierto}>
              {g.items.map((i) => <ItemLink key={i.to} item={i} activo={activo?.to === i.to} unread={unread} onClick={onNavigate} />)}
            </div>
          </div>
        );
      })}
    </div>
  );
}

/** Menú lateral de escritorio: grupos con encabezado y subsecciones. */
export function SideNav({ ctx, unread }: Props) {
  const loc = useLocation();
  return (
    <nav className="nav navgroups" aria-label="Secciones">
      <Grupos groups={filtrarMenu(ctx)} activo={resolverActivo(loc.pathname)} unread={unread} idPrefix="side" />
    </nav>
  );
}

interface MobileProps extends Props {
  nombre: string;
  rol: string;
  demo: boolean;
  version: string;
  instalada: boolean;
  onInstalar: () => void;
  onSalir: () => void;
}

/** Barra inferior del celular: Dashboard, Fallas, Avisos, Tablero y "Más" (panel con el resto de secciones). */
export function MobileNav(p: MobileProps) {
  const loc = useLocation();
  const { fijos, mas } = barraMovil(p.ctx);
  const activo = resolverActivo(loc.pathname);
  const [open, setOpen] = useState(false);
  const sheetId = useId();
  const masBtn = useRef<HTMLButtonElement>(null);
  const sheet = useRef<HTMLDivElement>(null);
  const cerrarBtn = useRef<HTMLButtonElement>(null);

  // Cierra al navegar.
  useEffect(() => { setOpen(false); }, [loc.pathname, loc.search]);

  // Escape cierra, Tab queda dentro del panel, y al cerrar el foco vuelve a "Más".
  useEffect(() => {
    if (!open) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    cerrarBtn.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { e.preventDefault(); setOpen(false); return; }
      if (e.key !== 'Tab' || !sheet.current) return;
      const f = [...sheet.current.querySelectorAll<HTMLElement>('a[href],button:not([disabled])')].filter((el) => el.offsetParent !== null);
      if (!f.length) return;
      const first = f[0], last = f[f.length - 1];
      if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    };
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('keydown', onKey);
      document.body.style.overflow = prevOverflow;
      masBtn.current?.focus();
    };
  }, [open]);

  // Si se pasa a escritorio con el panel abierto, se cierra.
  useEffect(() => {
    const mq = window.matchMedia('(min-width:821px)');
    const h = () => { if (mq.matches) setOpen(false); };
    mq.addEventListener('change', h);
    return () => mq.removeEventListener('change', h);
  }, []);

  const masOn = masActivo(loc.pathname, fijos);
  const cerrar = () => setOpen(false);

  return (
    <>
      <nav className="tabbar tabbar-fixed" aria-label="Secciones">
        {fijos.map((i) => {
          const Icon = ICONOS[i.icon] ?? LayoutDashboard;
          const on = activo?.to === i.to;
          return (
            <Link key={i.to} to={i.to} className={on ? 'active' : undefined} aria-current={on ? 'page' : undefined}>
              <Icon size={20} aria-hidden /><span>{i.label}</span>{i.to === '/avisos' && <Badge n={p.unread} />}
            </Link>
          );
        })}
        <button type="button" ref={masBtn} className={masOn || open ? 'active' : undefined} aria-expanded={open} aria-controls={sheetId} aria-haspopup="dialog" onClick={() => setOpen((o) => !o)}>
          <Menu size={20} aria-hidden /><span>Más</span>
        </button>
      </nav>
      {open && <div className="sheet-backdrop" onClick={cerrar} aria-hidden />}
      {open && (
        <div className="sheet" id={sheetId} ref={sheet} role="dialog" aria-modal="true" aria-label="Más secciones">
          <div className="sheet-grip" aria-hidden />
          <div className="sheet-head">
            <div><b>Más secciones</b><small>{p.nombre} · {p.rol}{p.demo && ' · demo'}</small></div>
            <button type="button" ref={cerrarBtn} className="sheet-x" onClick={cerrar} aria-label="Cerrar menú"><X size={20} aria-hidden /></button>
          </div>
          <nav className="nav navgroups sheet-nav" aria-label="Más secciones">
            <Grupos groups={mas} activo={activo} unread={p.unread} onNavigate={cerrar} idPrefix="sheet" />
          </nav>
          <div className="sheet-foot">
            {!p.instalada && <button type="button" className="btn ghost sm" onClick={() => { cerrar(); p.onInstalar(); }}><Smartphone size={14} />Instalar la App</button>}
            <button type="button" className="btn ghost sm" onClick={p.onSalir}><LogOut size={14} />Salir</button>
            <span className="ver">Versión {p.version}</span>
          </div>
        </div>
      )}
    </>
  );
}
