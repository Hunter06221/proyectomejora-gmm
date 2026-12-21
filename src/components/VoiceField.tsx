import { useEffect, useRef, useState } from 'react';
import { Mic, Square } from 'lucide-react';

interface Rec { lang: string; continuous: boolean; interimResults: boolean; start(): void; stop(): void; abort(): void; onresult: ((e: { resultIndex: number; results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal: boolean }> }) => void) | null; onerror: ((e: { error: string }) => void) | null; onend: (() => void) | null; onstart: (() => void) | null; onaudiostart: (() => void) | null; onsoundstart: (() => void) | null; onspeechstart: (() => void) | null }
const SR = (): (new () => Rec) | null => { const w = window as unknown as { SpeechRecognition?: new () => Rec; webkitSpeechRecognition?: new () => Rec }; return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null; };

const IOS = typeof navigator !== 'undefined' && (/iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1));
/** Solo un dictado a la vez (iOS/Safari no tolera dos reconocedores): al iniciar otro se cancela el anterior. */
let active: { abort(): void } | null = null;
const wait = (ms: number) => new Promise((res) => setTimeout(res, ms));

interface Props { label: string; value: string; onChange: (v: string) => void; multiline?: boolean; required?: boolean; hint?: string; placeholder?: string; disabled?: boolean; onBlur?: () => void; rows?: number }

/** Campo de texto que se puede escribir o dictar por voz (español de Chile): lo dictado se agrega al texto. */
export default function VoiceField({ label, value, onChange, multiline = true, required, hint, placeholder, disabled, onBlur, rows }: Props) {
  const supported = SR() !== null;
  const [on, setOn] = useState(false); const [msg, setMsg] = useState('');
  const [diag, setDiag] = useState<{ audio: boolean; sound: boolean; speech: boolean; results: number; error: string } | null>(null);
  const dg = useRef({ audio: false, sound: false, speech: false, results: 0, error: '' });
  const mark = (patch: Partial<typeof dg.current>) => { dg.current = { ...dg.current, ...patch }; setDiag(dg.current); };
  const rec = useRef<Rec | null>(null); const base = useRef(''); const valueRef = useRef(value);
  valueRef.current = value;
  useEffect(() => () => rec.current?.abort(), []);

  const join = (a: string, b: string) => (a && b ? `${a.replace(/\s+$/, '')} ${b}` : a || b);
  /** Pide el permiso del micrófono de forma explícita (abre el aviso del navegador) y explica por qué falla si no se obtiene. */
  const ensureMic = async (): Promise<string | null> => {
    const pp = (document as unknown as { permissionsPolicy?: { allowsFeature(f: string): boolean }; featurePolicy?: { allowsFeature(f: string): boolean } });
    const policy = pp.permissionsPolicy ?? pp.featurePolicy;
    if (policy && !policy.allowsFeature('microphone'))
      return 'Esta versión de la App tiene el micrófono bloqueado. Es una versión antigua guardada en el dispositivo: cierra la App o la pestaña, ábrela de nuevo (o recarga con Ctrl+Shift+R) para actualizarla.';
    if (IOS || !navigator.mediaDevices?.getUserMedia) return null; // iOS: el propio dictado pide el permiso; pedirlo antes por otra vía lo interfiere
    try { (await navigator.mediaDevices.getUserMedia({ audio: true })).getTracks().forEach((t) => t.stop()); return null; }
    catch (e) {
      const name = (e as DOMException).name;
      if (name === 'NotFoundError') return 'No se encontró un micrófono en este dispositivo.';
      if (name === 'NotReadableError') return 'El micrófono está en uso por otra aplicación. Ciérrala e intenta de nuevo.';
      let state = '';
      try { state = (await navigator.permissions.query({ name: 'microphone' as PermissionName })).state; } catch { /* no soportado */ }
      return state === 'denied'
        ? 'El micrófono está bloqueado para este sitio. Toca el candado junto a la dirección → Micrófono → Permitir, y recarga la página.'
        : 'No se concedió el permiso del micrófono. Toca "Dictar" de nuevo y elige "Permitir" en el aviso del navegador.';
    }
  };
  const start = async () => {
    const R = SR(); if (!R) return;
    setMsg(''); base.current = valueRef.current;
    if (active) { active.abort(); active = null; await wait(350); }
    const problem = await ensureMic();
    if (problem) return setMsg(problem);
    const r = new R(); r.lang = 'es-CL'; r.continuous = true; r.interimResults = true;
    const start0 = base.current;
    dg.current = { audio: false, sound: false, speech: false, results: 0, error: '' }; setDiag(dg.current);
    r.onaudiostart = () => mark({ audio: true }); r.onsoundstart = () => mark({ sound: true }); r.onspeechstart = () => mark({ speech: true });
    // Cada evento trae la transcripción completa de la sesión: se recalcula todo (sin duplicar) y se guarda en el campo
    // al instante, incluso la parte provisional, para que al detener no se pierda nada.
    r.onresult = (e) => {
      mark({ results: dg.current.results + 1 });
      let all = '';
      for (let i = 0; i < e.results.length; i++) all += e.results[i][0].transcript;
      all = all.trim();
      if (all) { base.current = join(start0, all); onChange(base.current); }
    };
    r.onerror = (e) => { mark({ error: e.error }); setMsg(e.error === 'aborted' ? '' : e.error === 'not-allowed' || e.error === 'service-not-allowed' ? (IOS ? 'iPhone no permite el dictado. Revisa en Ajustes: General → Teclado → Activar dictado, y Privacidad y seguridad → Micrófono y Reconocimiento de voz (permitir para Safari / esta App).' : 'No diste permiso para usar el micrófono. Actívalo en los ajustes del navegador para este sitio.') : e.error === 'no-speech' ? 'No se escuchó nada. Intenta de nuevo.' : e.error === 'network' ? 'El dictado necesita conexión a internet y que tu navegador pueda usar su servicio de voz (algunos, como Brave, lo bloquean).' : e.error === 'audio-capture' ? 'El navegador no pudo tomar el audio del micrófono. Revisa que sea el micrófono correcto en los ajustes del sistema.' : `No se pudo dictar (${e.error}). Escribe el texto.`); };
    r.onend = () => { if (active === r) active = null; setOn(false); if (dg.current.results === 0 && !dg.current.error) setMsg(`Tu navegador cerró el dictado sin entregar texto (${dg.current.audio ? 'recibió audio' : 'sin audio'}, ${dg.current.sound ? 'detectó sonido' : 'sin sonido'}, ${dg.current.speech ? 'detectó voz' : 'sin voz'}). ${IOS ? 'En iPhone revisa Ajustes → General → Teclado → Activar dictado, o usa el micrófono del teclado.' : 'Prueba con Google Chrome o Edge actualizado, o escribe el texto.'}`); };
    rec.current = r; setOn(true);
    if (!IOS) await wait(250); // deja que el sistema libere el micrófono tomado para pedir el permiso
    active = r;
    try { r.start(); } catch (err) { setOn(false); setMsg(`No se pudo iniciar el dictado (${err instanceof Error ? err.message : 'error'}).`); }
  };
  const stop = () => rec.current?.stop();

  return (
    <div className="f">
      <span className="row" style={{ justifyContent: 'space-between' }}>
        <span>{label}{required && ' *'}</span>
        {supported && !disabled && <button type="button" className={`btn sm ${on ? 'danger' : 'sec'}`} onClick={on ? stop : () => void start()} aria-pressed={on}>{on ? <><Square size={14} />Detener</> : <><Mic size={14} />Dictar</>}</button>}
      </span>
      {multiline
        ? <textarea value={value} rows={rows} placeholder={placeholder} disabled={disabled} readOnly={on} onChange={(e) => onChange(e.target.value)} onBlur={onBlur} aria-label={label} />
        : <input value={value} placeholder={placeholder} disabled={disabled} readOnly={on} onChange={(e) => onChange(e.target.value)} onBlur={onBlur} aria-label={label} />}
      {on && <span className="muted">● Escuchando… habla con normalidad y toca "Detener" al terminar.</span>}
      {diag && (on || diag.results === 0) && <span className="muted" style={{ fontSize: 12 }}>Diagnóstico: audio {diag.audio ? '✓' : '✗'} · sonido {diag.sound ? '✓' : '✗'} · voz {diag.speech ? '✓' : '✗'} · textos recibidos {diag.results}{diag.error ? ` · error: ${diag.error}` : ''}</span>}
      {msg && <span className="alert">{msg}</span>}
      {!supported && !disabled && <span className="muted">Este navegador no dicta por voz en la app; usa el micrófono del teclado de tu teléfono.</span>}
      {hint && !on && <span className="muted">{hint}</span>}
    </div>
  );
}
