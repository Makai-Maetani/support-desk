import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Archive, Flag, MessageSquare, Moon, Plus, RotateCcw, Siren, Star, StickyNote, Sun, Tag, UserCheck, UserMinus, Wand2, ArrowRightLeft, X, Circle,
} from 'lucide-react';
import {
  CATEGORY_LABEL, CATEGORY_TONE, PRIORITY_LABEL, PRIORITY_TONE, STATUS_LABEL, STATUS_TONE, avatarTone, initials, slaState,
} from './lib.js';

export function Avatar({ name, size = 34, online }) {
  const circle = (
    <span className={`avatar tone-${avatarTone(name)}`} style={{ width: size, height: size, fontSize: size * 0.38 }} aria-hidden="true">
      {initials(name)}
    </span>
  );
  if (online === undefined) return circle;
  return <span className="avatar-wrap">{circle}{online && <span className="presence" title="Clocked in" />}</span>;
}

export const Badge = ({ tone = 'slate', dot, children }) => (
  <span className={`badge tone-${tone}`}>{dot && <span className="dot" />}{children}</span>
);
export const StatusBadge = ({ status }) => <Badge tone={STATUS_TONE[status]} dot>{STATUS_LABEL[status] || status}</Badge>;
export const PriorityBadge = ({ priority }) => <Badge tone={PRIORITY_TONE[priority]}>{PRIORITY_LABEL[priority] || priority}</Badge>;
export const CategoryBadge = ({ category }) => <Badge tone={CATEGORY_TONE[category] || 'slate'}>{CATEGORY_LABEL[category] || category}</Badge>;

export function SlaChip({ ticket }) {
  const s = slaState(ticket);
  if (!s) return null;
  return <Badge tone={s.tone}>{s.label}</Badge>;
}

export const Spinner = () => <div className="spinner" role="status" aria-label="Loading" />;
export const PageLoading = () => <div className="center-screen"><Spinner /></div>;

export function EmptyState({ icon: Icon, tone = 'iris', title, children }) {
  return (
    <div className="empty">
      {Icon && <div className={`empty-icon tone-${tone}`}><Icon size={24} /></div>}
      <h3>{title}</h3>
      <div>{children}</div>
    </div>
  );
}

export function ErrorState({ error, onRetry }) {
  return (
    <div className="empty">
      <h3>That did not load</h3>
      <p style={{ marginBottom: 14 }}>{error}</p>
      {onRetry && <button className="btn" onClick={onRetry}>Try again</button>}
    </div>
  );
}

export function Modal({ title, onClose, children, footer, wide }) {
  const ref = useRef(null);
  useEffect(() => {
    const onKey = (e) => e.key === 'Escape' && onClose();
    document.addEventListener('keydown', onKey);
    ref.current?.querySelector('input, textarea, select')?.focus();
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <div className="overlay" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className={`modal ${wide ? 'wide' : ''}`} role="dialog" aria-modal="true" aria-label={title} ref={ref}>
        <div className="modal-head">
          <h2>{title}</h2>
          <button className="icon-btn" onClick={onClose} aria-label="Close"><X size={18} /></button>
        </div>
        <div className="modal-body">{children}</div>
        {footer && <div className="modal-foot">{footer}</div>}
      </div>
    </div>
  );
}

// ----- toasts -----
const ToastContext = createContext(() => {});
export const useToast = () => useContext(ToastContext);

export function ToastProvider({ children }) {
  const [items, setItems] = useState([]);
  const push = useCallback((message, { tone = 'iris', to, label } = {}) => {
    const id = Math.random();
    setItems((list) => [...list.slice(-3), { id, message, tone, to, label }]);
    setTimeout(() => setItems((list) => list.filter((t) => t.id !== id)), 6000);
  }, []);
  return (
    <ToastContext.Provider value={push}>
      {children}
      <div className="toasts" aria-live="polite">
        {items.map((t) => (
          <div key={t.id} className={`toast tone-${t.tone}`}>
            <span className="grow">{t.message} {t.to && <Link to={t.to}>{t.label || 'View'}</Link>}</span>
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}

export function ThemeToggle() {
  const [theme, setTheme] = useState(() => document.documentElement.dataset.theme || (window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'));
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    try { localStorage.setItem('sd_theme', theme); } catch { /* ignore */ }
  }, [theme]);
  return (
    <button className="icon-btn" onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')} aria-label={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'} title="Toggle theme">
      {theme === 'dark' ? <Sun size={18} /> : <Moon size={18} />}
    </button>
  );
}

const EVENT_ICONS = { plus: Plus, wand: Wand2, user: UserCheck, userminus: UserMinus, swap: ArrowRightLeft, flag: Flag, tag: Tag, message: MessageSquare, note: StickyNote, siren: Siren, undo: RotateCcw, star: Star, archive: Archive, dot: Circle };
export function EventIcon({ icon, tone, size = 28 }) {
  const Icon = EVENT_ICONS[icon] || Circle;
  return <span className={`avatar tone-${tone}`} style={{ width: size, height: size }}><Icon size={size * 0.52} /></span>;
}

export function Stars({ value, onChange, size = 26 }) {
  const [hover, setHover] = useState(0);
  const shown = hover || value || 0;
  return (
    <div className="stars" role="radiogroup" aria-label="Rating" onMouseLeave={() => setHover(0)}>
      {[1, 2, 3, 4, 5].map((n) => (
        <button type="button" key={n} role="radio" aria-checked={value === n} aria-label={`${n} star${n > 1 ? 's' : ''}`} className="star-btn"
          onMouseEnter={() => onChange && setHover(n)} onClick={() => onChange?.(n)} disabled={!onChange}>
          <Star size={size} fill={n <= shown ? 'var(--amber)' : 'none'} color={n <= shown ? 'var(--amber)' : 'var(--line-2)'} />
        </button>
      ))}
    </div>
  );
}

export function useDebounced(value, ms = 300) {
  const [v, setV] = useState(value);
  useEffect(() => { const t = setTimeout(() => setV(value), ms); return () => clearTimeout(t); }, [value, ms]);
  return v;
}

// Small data-loading hook: { data, error, loading, reload }. Ignores stale responses.
export function useLoad(fn, deps) {
  const [state, setState] = useState({ data: null, error: null, loading: true });
  const counter = useRef(0);
  const load = useCallback(async (quiet = false) => {
    const id = ++counter.current;
    if (!quiet) setState((s) => ({ ...s, loading: true, error: null }));
    try {
      const data = await fn();
      if (id === counter.current) setState({ data, error: null, loading: false });
    } catch (err) {
      if (id === counter.current && err.name !== 'AbortError') setState((s) => ({ data: quiet ? s.data : null, error: err.message, loading: false }));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  useEffect(() => { load(); }, [load]);
  return { ...state, reload: load };
}

// Team list for assignee dropdowns, cached for the session.
let teamCache = null;
export function useTeam(api) {
  const [team, setTeam] = useState(teamCache || []);
  useEffect(() => {
    api('/users').then((r) => { teamCache = r.users; setTeam(r.users); }).catch(() => {});
  }, [api]);
  return team;
}
export const clearTeamCache = () => { teamCache = null; };
