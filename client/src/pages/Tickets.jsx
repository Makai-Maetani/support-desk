import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { ArrowDown, ArrowUp, Inbox, Plus, Search, X } from 'lucide-react';
import { api } from '../api.js';
import { useAuth } from '../auth.jsx';
import { useSocket } from '../socket.js';
import NewTicketModal from '../components/NewTicketModal.jsx';
import { Avatar, CategoryBadge, EmptyState, ErrorState, PriorityBadge, SlaChip, StatusBadge, useDebounced, useLoad, useTeam } from '../ui.jsx';
import { CATEGORIES, CATEGORY_LABEL, PRIORITIES, PRIORITY_LABEL, SOURCE_LABEL, STATUSES, STATUS_LABEL, timeAgo } from '../lib.js';

const ACTIVE = 'open,in_progress,pending';
const BASIC_FILTERS = ['priority', 'category', 'assignee', 'source', 'status', 'q'];
// Filters that come from clicking something on the dashboard. They show up as chips you can remove.
const EXTRA_FILTERS = ['createdWithin', 'resolvedWithin', 'createdOn', 'resolvedOn', 'sla', 'rating', 'ratedWithin'];
const RATING_LABEL = { good: 'good (4-5)', ok: 'okay (3)', bad: 'bad (1-2)' };
function extraChips(p) {
  const chips = [];
  if (p.get('createdWithin')) chips.push({ keys: ['createdWithin'], text: `Created in the last ${p.get('createdWithin')} days` });
  if (p.get('resolvedWithin')) chips.push({ keys: ['resolvedWithin'], text: `Resolved in the last ${p.get('resolvedWithin')} days` });
  if (p.get('createdOn')) chips.push({ keys: ['createdOn'], text: `Created on ${p.get('createdOn')}` });
  if (p.get('resolvedOn')) chips.push({ keys: ['resolvedOn'], text: `Resolved on ${p.get('resolvedOn')}` });
  if (p.get('sla')) chips.push({ keys: ['sla'], text: p.get('sla') === 'met' ? 'Met their deadline' : 'Missed their deadline' });
  if (p.get('rating')) chips.push({ keys: ['rating', 'ratedWithin'], text: `Rated ${RATING_LABEL[p.get('rating')] || p.get('rating')}${p.get('ratedWithin') ? ` in the last ${p.get('ratedWithin')} days` : ''}` });
  return chips;
}

const VIEWS = [
  { key: 'active', label: 'Active', params: { status: ACTIVE } },
  { key: 'mine', label: 'Mine', params: { assignee: 'me', status: ACTIVE } },
  { key: 'unassigned', label: 'Unassigned', params: { assignee: 'unassigned', status: ACTIVE } },
  { key: 'overdue', label: 'Overdue', params: { overdue: '1' } },
  { key: 'done', label: 'Resolved', params: { status: 'resolved,closed' } },
  { key: 'all', label: 'Everything', params: {} },
];

export default function Tickets() {
  const { user } = useAuth();
  const staff = user.role !== 'customer';
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const team = useTeam(api);
  const [creating, setCreating] = useState(false);
  const [flash, setFlash] = useState(new Set());

  const view = params.get('view') || (staff ? 'active' : 'all');
  const sort = params.get('sort') || 'updated_at';
  const dir = params.get('dir') || 'desc';
  const page = Number(params.get('page')) || 1;
  const [qText, setQText] = useState(params.get('q') || '');
  const q = useDebounced(qText);

  const set = useCallback((patch) => {
    const next = new URLSearchParams(params);
    Object.entries(patch).forEach(([k, v]) => (v ? next.set(k, v) : next.delete(k)));
    if (!('page' in patch)) next.delete('page');
    setParams(next, { replace: true });
  }, [params, setParams]);

  // Keep the search box and the ?q= URL parameter in sync in both directions without fighting each other.
  const written = useRef(params.get('q') || '');
  useEffect(() => { if (q !== written.current) { written.current = q; set({ q }); } }, [q]); // eslint-disable-line
  useEffect(() => { const p = params.get('q') || ''; if (p !== written.current) { written.current = p; setQText(p); } }, [params]);

  const query = new URLSearchParams({ ...(VIEWS.find((v) => v.key === view)?.params || {}), sort, dir, page });
  for (const k of [...BASIC_FILTERS, ...EXTRA_FILTERS]) if (params.get(k)) query.set(k, params.get(k));

  const { data, error, loading, reload } = useLoad(() => api(`/tickets?${query}`), [query.toString()]);

  // Live updates: refetch quietly and briefly highlight the rows that changed.
  const timer = useRef(null);
  const onChange = useCallback((t) => {
    if (t?.id) { setFlash((s) => new Set(s).add(t.id)); setTimeout(() => setFlash((s) => { const n = new Set(s); n.delete(t.id); return n; }), 2000); }
    clearTimeout(timer.current);
    timer.current = setTimeout(() => reload(true), 400);
  }, [reload]);
  useSocket('ticket:created', onChange);
  useSocket('ticket:updated', onChange);
  useEffect(() => () => clearTimeout(timer.current), []);

  function toggleSort(key) { set(sort === key ? { sort: key, dir: dir === 'desc' ? 'asc' : 'desc' } : { sort: key, dir: 'desc' }); }
  const SortHead = ({ k, children }) => (
    <th className="sortable" onClick={() => toggleSort(k)} aria-sort={sort === k ? (dir === 'asc' ? 'ascending' : 'descending') : 'none'}>
      <span className="row" style={{ gap: 4 }}>{children}{sort === k && (dir === 'asc' ? <ArrowUp size={13} /> : <ArrowDown size={13} />)}</span>
    </th>
  );

  const total = data?.total || 0;
  const pageSize = data?.pageSize || 20;
  const filtered = [...BASIC_FILTERS, ...EXTRA_FILTERS].some((k) => params.get(k));
  const chips = extraChips(params);

  return (
    <div className="page">
      <div className="page-head">
        <div><h1>{staff ? 'Tickets' : 'My tickets'}</h1><p className="muted">{staff ? 'Everything your customers have asked, in one list.' : 'Your conversations with our support team.'}</p></div>
        <button className="btn btn-primary" onClick={() => setCreating(true)}><Plus size={16} /> New ticket</button>
      </div>

      {staff && (
        <div className="tabs" role="tablist">
          {VIEWS.map((v) => <button key={v.key} role="tab" aria-selected={view === v.key} className={view === v.key ? 'on' : ''} onClick={() => set({ view: v.key })}>{v.label}</button>)}
        </div>
      )}

      <div className="filters">
        <div className="search-field"><Search size={15} /><input className="input" placeholder="Search subject, customer, or #number" aria-label="Search" value={qText} onChange={(e) => setQText(e.target.value)} /></div>
        <select className="select select-sm" aria-label="Status" value={params.get('status') || ''} onChange={(e) => set({ status: e.target.value })}>
          <option value="">Any status</option>{STATUSES.map((s) => <option key={s} value={s}>{STATUS_LABEL[s]}</option>)}
        </select>
        {staff && <>
          <select className="select select-sm" aria-label="Priority" value={params.get('priority') || ''} onChange={(e) => set({ priority: e.target.value })}>
            <option value="">Any priority</option>{PRIORITIES.map((p) => <option key={p} value={p}>{PRIORITY_LABEL[p]}</option>)}
          </select>
          <select className="select select-sm" aria-label="Category" value={params.get('category') || ''} onChange={(e) => set({ category: e.target.value })}>
            <option value="">Any topic</option>{CATEGORIES.map((c) => <option key={c} value={c}>{CATEGORY_LABEL[c]}</option>)}
          </select>
          <select className="select select-sm" aria-label="Assignee" value={params.get('assignee') || ''} onChange={(e) => set({ assignee: e.target.value })}>
            <option value="">Anyone</option><option value="me">Me</option><option value="unassigned">Unassigned</option>
            {team.filter((t) => t.is_active).map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
          </select>
          <select className="select select-sm" aria-label="Source" value={params.get('source') || ''} onChange={(e) => set({ source: e.target.value })}>
            <option value="">Any source</option>{Object.entries(SOURCE_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select>
        </>}
        {filtered && <button className="btn btn-sm btn-ghost" onClick={() => { setQText(''); setParams(new URLSearchParams({ view })); }}>Clear filters</button>}
      </div>

      {chips.length > 0 && (
        <div className="chips" aria-label="Active filters">
          {chips.map((c) => <button key={c.text} className="chip on" onClick={() => set(Object.fromEntries(c.keys.map((k) => [k, ''])))} aria-label={`Remove filter: ${c.text}`}>{c.text} <X size={13} /></button>)}
        </div>
      )}

      <div className="panel">
        {error ? <ErrorState error={error} onRetry={() => reload()} /> : !data ? <div className="empty"><div className="spinner" style={{ margin: '0 auto' }} /></div> : data.tickets.length === 0 ? (
          <EmptyState icon={Inbox} tone="sky" title={filtered ? 'No tickets match those filters' : staff ? 'No tickets here yet' : 'You have no tickets yet'}>
            {filtered ? 'Try removing a filter or searching for something else.' : 'New tickets show up here the moment they arrive.'}
          </EmptyState>
        ) : (
          <div className="table-wrap" style={{ opacity: loading ? 0.6 : 1, transition: 'opacity .15s' }}>
            <table className="table">
              <thead><tr>
                <SortHead k="number">#</SortHead><th>Subject</th><SortHead k="status">Status</SortHead>
                {staff && <SortHead k="priority">Priority</SortHead>}
                <th>{staff ? 'Assigned to' : 'Agent'}</th>
                {staff && <SortHead k="due">Deadline</SortHead>}
                <SortHead k="updated_at">Updated</SortHead>
              </tr></thead>
              <tbody>
                {data.tickets.map((t) => (
                  <tr key={t.id} className={`clickable ${flash.has(t.id) ? 'flash' : ''}`} onClick={() => navigate(`/tickets/${t.id}`)}>
                    <td className="num muted">#{t.number}</td>
                    <td className="subject-cell">
                      <Link to={`/tickets/${t.id}`} onClick={(e) => e.stopPropagation()} className="t-subject">{t.subject}</Link>
                      <div className="small muted row" style={{ gap: 8, marginTop: 3 }}>{staff && <span>{t.requester_name}</span>}<CategoryBadge category={t.category} /></div>
                    </td>
                    <td><StatusBadge status={t.status} /></td>
                    {staff && <td><PriorityBadge priority={t.priority} /></td>}
                    <td>{t.assignee_name ? <span className="row" style={{ gap: 8 }}><Avatar name={t.assignee_name} size={24} />{staff ? t.assignee_name : t.assignee_name}</span> : <span className="muted">{staff ? 'Unassigned' : 'Not yet'}</span>}</td>
                    {staff && <td><SlaChip ticket={t} /></td>}
                    <td className="muted small" title={new Date(t.updated_at).toLocaleString()}>{timeAgo(t.updated_at)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {data && data.tickets.length > 0 && (
          <div className="pager">
            <span className="muted small num">Showing {(page - 1) * pageSize + 1}-{Math.min(page * pageSize, total)} of {total}</span>
            <div className="row" style={{ gap: 8 }}>
              <button className="btn btn-sm" disabled={page <= 1} onClick={() => set({ page: String(page - 1) })}>Previous</button>
              <button className="btn btn-sm" disabled={page * pageSize >= total} onClick={() => set({ page: String(page + 1) })}>Next</button>
            </div>
          </div>
        )}
      </div>

      {creating && <NewTicketModal staff={staff} onClose={() => setCreating(false)} onCreated={(t) => { setCreating(false); navigate(`/tickets/${t.id}`); }} />}
    </div>
  );
}
