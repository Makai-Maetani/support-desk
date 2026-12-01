import { useState } from 'react';
import { Link } from 'react-router-dom';
import { ScrollText } from 'lucide-react';
import { api } from '../api.js';
import { EmptyState, ErrorState, EventIcon, useLoad, useTeam } from '../ui.jsx';
import { EVENT_TYPES, describeEvent, fmtDateTime, timeAgo } from '../lib.js';

export default function Audit() {
  const [type, setType] = useState('');
  const [actor, setActor] = useState('');
  const [page, setPage] = useState(1);
  const team = useTeam(api);
  const qs = new URLSearchParams({ page });
  if (type) qs.set('type', type);
  if (actor) qs.set('actor', actor);
  const { data, error, loading, reload } = useLoad(() => api(`/audit?${qs}`), [qs.toString()]);

  return (
    <div className="page">
      <div className="page-head"><div><h1>Audit log</h1><p className="muted">Every change to every ticket: who did it, what changed, and when.</p></div></div>
      <div className="filters">
        <select className="select select-sm" aria-label="Event type" value={type} onChange={(e) => { setType(e.target.value); setPage(1); }}>
          <option value="">All events</option>{EVENT_TYPES.map((t) => <option key={t} value={t}>{t.replace('_', ' ')}</option>)}
        </select>
        <select className="select select-sm" aria-label="Person" value={actor} onChange={(e) => { setActor(e.target.value); setPage(1); }}>
          <option value="">Anyone</option>{team.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
        </select>
      </div>
      <div className="panel">
        {error ? <ErrorState error={error} onRetry={() => reload()} /> : !data ? <div className="empty"><div className="spinner" style={{ margin: '0 auto' }} /></div> : data.events.length === 0 ? (
          <EmptyState icon={ScrollText} tone="rose" title="Nothing logged for that filter">Try another event type.</EmptyState>
        ) : (
          <div className="table-wrap" style={{ opacity: loading ? 0.6 : 1 }}>
            <table className="table">
              <thead><tr><th>When</th><th>Ticket</th><th>What happened</th></tr></thead>
              <tbody>
                {data.events.map((e) => { const d = describeEvent(e); return (
                  <tr key={e.id}>
                    <td className="muted small" style={{ whiteSpace: 'nowrap' }} title={fmtDateTime(e.created_at)}>{timeAgo(e.created_at)}</td>
                    <td><Link to={`/tickets/${e.ticket_id}`}><span className="num">#{e.number}</span></Link> <span className="muted small">{e.subject.length > 44 ? `${e.subject.slice(0, 44)}...` : e.subject}</span></td>
                    <td><div className="row" style={{ gap: 10 }}><EventIcon icon={d.icon} tone={d.tone} size={26} /><span>{d.text}</span></div></td>
                  </tr>
                ); })}
              </tbody>
            </table>
          </div>
        )}
        {data && data.events.length > 0 && (
          <div className="pager">
            <span className="muted small num">Page {data.page} of {Math.max(1, Math.ceil(data.total / data.pageSize))}, {data.total} events</span>
            <div className="row" style={{ gap: 8 }}>
              <button className="btn btn-sm" disabled={page <= 1} onClick={() => setPage(page - 1)}>Previous</button>
              <button className="btn btn-sm" disabled={page * data.pageSize >= data.total} onClick={() => setPage(page + 1)}>Next</button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
