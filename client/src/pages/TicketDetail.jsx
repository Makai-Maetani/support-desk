import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { ArrowLeft, CheckCircle2, Code2, FileText, Globe, Mail, RotateCcw, Send, ShieldAlert, StickyNote, UserCheck } from 'lucide-react';
import { api, downloadAttachment } from '../api.js';
import { useAuth } from '../auth.jsx';
import { useSocket } from '../socket.js';
import { FilePicker } from '../components/NewTicketModal.jsx';
import { Avatar, Badge, CategoryBadge, ErrorState, EventIcon, PageLoading, PriorityBadge, StatusBadge, Stars, useLoad, useTeam, useToast } from '../ui.jsx';
import { CATEGORIES, CATEGORY_LABEL, PRIORITIES, PRIORITY_LABEL, SOURCE_LABEL, STATUSES, STATUS_LABEL, describeEvent, fileSize, fmtDateTime, formatMinutes, slaState, timeAgo } from '../lib.js';

const SOURCE_ICON = { web: Globe, email: Mail, api: Code2 };

function Attachments({ items }) {
  const toast = useToast();
  if (!items?.length) return null;
  return (
    <div className="attachments">
      {items.map((a) => (
        <button key={a.id} className="attachment" onClick={() => downloadAttachment(a).catch((e) => toast(e.message, { tone: 'rose' }))}>
          <FileText size={15} /><span>{a.filename}</span><span className="muted small">{fileSize(a.size)}</span>
        </button>
      ))}
    </div>
  );
}

function Message({ name, role, when, body, internal, via, attachments }) {
  return (
    <div className={`message ${internal ? 'internal' : ''}`}>
      <Avatar name={name} size={36} />
      <div className="message-main">
        <div className="message-meta">
          <b>{name}</b>
          {role === 'customer' ? <Badge tone="sky">Customer</Badge> : role ? <Badge tone="iris">Team</Badge> : null}
          {internal && <Badge tone="amber">Internal note</Badge>}
          {via && via !== 'web' && <Badge tone="slate">via {via}</Badge>}
          <span className="muted small" title={fmtDateTime(when)}>{timeAgo(when)}</span>
        </div>
        <div className="message-body">{body}</div>
        <Attachments items={attachments} />
      </div>
    </div>
  );
}

function Composer({ staff, ticketId, onSent }) {
  const toast = useToast();
  const [mode, setMode] = useState('reply');
  const [body, setBody] = useState('');
  const [files, setFiles] = useState([]);
  const [busy, setBusy] = useState(false);
  const note = mode === 'note';

  async function send() {
    if (!body.trim() || busy) return;
    setBusy(true);
    const form = new FormData();
    form.set('body', body);
    if (note) form.set('isInternal', 'true');
    files.forEach((f) => form.append('files', f));
    try {
      await api(`/tickets/${ticketId}/comments`, { method: 'POST', form });
      setBody(''); setFiles([]);
      onSent();
    } catch (err) { toast(err.message, { tone: 'rose' }); }
    setBusy(false);
  }
  return (
    <div className={`composer ${note ? 'note' : ''}`}>
      {staff && (
        <div className="tabs compact" role="tablist">
          <button role="tab" aria-selected={!note} className={!note ? 'on' : ''} onClick={() => setMode('reply')}><Send size={14} /> Reply to customer</button>
          <button role="tab" aria-selected={note} className={note ? 'on' : ''} onClick={() => setMode('note')}><StickyNote size={14} /> Internal note</button>
        </div>
      )}
      <textarea className="textarea" value={body} onChange={(e) => setBody(e.target.value)} aria-label={note ? 'Internal note' : 'Reply'}
        placeholder={note ? 'Only your team can see this note.' : staff ? 'Write a reply. The customer is emailed a copy.' : 'Write your reply'}
        onKeyDown={(e) => (e.ctrlKey || e.metaKey) && e.key === 'Enter' && send()} />
      <div className="composer-foot">
        <FilePicker files={files} setFiles={setFiles} onError={(m) => toast(m, { tone: 'rose' })} />
        <div className="row"><span className="muted small hide-sm">Ctrl+Enter to send</span>
          <button className={`btn ${note ? '' : 'btn-primary'}`} onClick={send} disabled={busy || !body.trim()}>{busy ? 'Sending...' : note ? 'Add note' : 'Send reply'}</button></div>
      </div>
    </div>
  );
}

function SlaBlock({ t }) {
  const s = slaState(t);
  const created = new Date(t.created_at).getTime();
  const due = new Date(t.resolution_due_at).getTime();
  const active = !['resolved', 'closed'].includes(t.status);
  const pct = Math.max(0, Math.min(100, ((Date.now() - created) / (due - created)) * 100));
  return (
    <div className="side-block">
      <h4>Deadlines</h4>
      <div className="kv"><span>First reply</span>
        <b>{t.first_response_at ? <span className="text-green">{formatMinutes((new Date(t.first_response_at) - created) / 60000)}</span> : <span className={new Date(t.first_response_due_at) < Date.now() ? 'text-rose' : ''}>due {fmtDateTime(t.first_response_due_at)}</span>}</b></div>
      <div className="kv"><span>Resolution</span><b>{s && <Badge tone={s.tone}>{s.label}</Badge>}</b></div>
      <div className="small muted" style={{ marginBottom: 6 }}>Due {fmtDateTime(t.resolution_due_at)}</div>
      {active && <div className="progress" role="img" aria-label={`${Math.round(pct)}% of the time used`}><span className={`tone-${s?.tone || 'teal'}`} style={{ width: `${pct}%` }} /></div>}
    </div>
  );
}

export default function TicketDetail() {
  const { id } = useParams();
  const { user } = useAuth();
  const staff = user.role !== 'customer';
  const navigate = useNavigate();
  const toast = useToast();
  const team = useTeam(api);
  const { data, error, reload } = useLoad(() => api(`/tickets/${id}`), [id]);
  const [rate, setRate] = useState({ score: 0, comment: '' });
  const bottom = useRef(null);

  const timer = useRef(null);
  const refresh = useCallback((payload) => {
    if (payload && (payload.ticket_id ?? payload.id) !== Number(id)) return;
    clearTimeout(timer.current);
    timer.current = setTimeout(() => reload(true), 250);
  }, [id, reload]);
  useSocket('comment:created', refresh);
  useSocket('ticket:updated', refresh);
  useEffect(() => () => clearTimeout(timer.current), []);
  const count = data?.comments.length;
  useEffect(() => { if (count) bottom.current?.scrollIntoView({ block: 'nearest' }); }, [count]);

  async function patch(changes, okMessage) {
    try {
      await api(`/tickets/${id}`, { method: 'PATCH', body: changes });
      if (okMessage) toast(okMessage, { tone: 'green' });
      reload(true);
    } catch (err) { toast(err.message, { tone: 'rose' }); }
  }
  async function submitRating() {
    try { await api(`/tickets/${id}/rating`, { method: 'POST', body: { score: rate.score, comment: rate.comment || undefined } }); toast('Thanks for the feedback!', { tone: 'green' }); reload(true); } catch (err) { toast(err.message, { tone: 'rose' }); }
  }

  if (error) return <div className="page"><ErrorState error={error} onRetry={() => reload()} /><div style={{ textAlign: 'center' }}><Link to="/tickets">Back to tickets</Link></div></div>;
  if (!data) return <PageLoading />;
  const { ticket: t, comments, attachments, events, rating, requester } = data;
  const firstFiles = attachments.filter((a) => a.comment_id === null);
  const SourceIcon = SOURCE_ICON[t.source] || Globe;
  const done = ['resolved', 'closed'].includes(t.status);
  const mine = t.assignee_id === user.id;

  return (
    <div className="page detail">
      <button className="btn btn-ghost btn-sm back" onClick={() => (window.history.length > 1 ? navigate(-1) : navigate('/tickets'))}><ArrowLeft size={15} /> Back</button>
      <div className="detail-grid">
        <section className="detail-main">
          <div className="panel panel-pad detail-head">
            <div className="row row-wrap" style={{ gap: 8, marginBottom: 10 }}>
              <span className="num muted">#{t.number}</span>
              <StatusBadge status={t.status} />
              {staff && <PriorityBadge priority={t.priority} />}
              <CategoryBadge category={t.category} />
              {staff && <Badge tone="slate"><SourceIcon size={12} /> {SOURCE_LABEL[t.source]}</Badge>}
            </div>
            <h1 className="detail-title">{t.subject}</h1>
            <p className="muted small" style={{ marginTop: 6 }}>Opened {fmtDateTime(t.created_at)} by {t.requester_name}</p>
            {staff && t.escalation_level > 0 && !done && <div className="notice rose"><ShieldAlert size={16} /> This ticket missed a deadline and was escalated automatically.</div>}
            {staff && (
              <div className="row row-wrap" style={{ marginTop: 14 }}>
                {!done && !mine && <button className="btn btn-sm" onClick={() => patch({ assignee_id: user.id, ...(t.status === 'open' ? { status: 'in_progress' } : {}) }, 'You took this ticket')}><UserCheck size={15} /> Take ticket</button>}
                {!done && <button className="btn btn-sm btn-green" onClick={() => patch({ status: 'resolved' }, 'Marked as resolved')}><CheckCircle2 size={15} /> Resolve</button>}
                {done && <button className="btn btn-sm" onClick={() => patch({ status: 'open' }, 'Ticket reopened')}><RotateCcw size={15} /> Reopen</button>}
              </div>
            )}
          </div>

          <div className="thread">
            <Message name={t.requester_name} role="customer" when={t.created_at} body={t.description} attachments={firstFiles} via={t.source === 'email' ? 'email' : null} />
            {comments.map((c) => (
              <Message key={c.id} name={c.author_name || 'Deleted user'} role={c.author_role} when={c.created_at} body={c.body} internal={c.is_internal} via={c.via}
                attachments={attachments.filter((a) => a.comment_id === c.id)} />
            ))}
            {t.status === 'pending' && !staff && <div className="notice amber">The team is waiting for your reply.</div>}
            <div ref={bottom} />
          </div>

          {t.status === 'closed' && !staff ? (
            <div className="notice slate">This ticket is closed. Replying will reopen it.</div>
          ) : null}
          <Composer staff={staff} ticketId={t.id} onSent={() => reload(true)} />
        </section>

        <aside className="detail-side">
          {staff ? (
            <>
              <div className="panel panel-pad">
                <div className="side-block">
                  <h4>Details</h4>
                  <label className="side-label" htmlFor="st">Status</label>
                  <select id="st" className="select" value={t.status} onChange={(e) => patch({ status: e.target.value })}>{STATUSES.map((s) => <option key={s} value={s}>{STATUS_LABEL[s]}</option>)}</select>
                  <label className="side-label" htmlFor="pr">Priority</label>
                  <select id="pr" className="select" value={t.priority} onChange={(e) => patch({ priority: e.target.value })}>{PRIORITIES.map((p) => <option key={p} value={p}>{PRIORITY_LABEL[p]}</option>)}</select>
                  <label className="side-label" htmlFor="as">Assigned to</label>
                  <select id="as" className="select" value={t.assignee_id ?? ''} onChange={(e) => patch({ assignee_id: e.target.value ? Number(e.target.value) : null })}>
                    <option value="">Unassigned</option>
                    {team.filter((m) => m.is_active || m.id === t.assignee_id).map((m) => <option key={m.id} value={m.id}>{m.name}{m.online ? ' (clocked in)' : ''}</option>)}
                  </select>
                  <label className="side-label" htmlFor="ca">Category</label>
                  <select id="ca" className="select" value={t.category} onChange={(e) => patch({ category: e.target.value })}>{CATEGORIES.map((c) => <option key={c} value={c}>{CATEGORY_LABEL[c]}</option>)}</select>
                </div>
                <SlaBlock t={t} />
              </div>

              <div className="panel panel-pad">
                <div className="side-block">
                  <h4>Customer</h4>
                  <div className="row" style={{ marginBottom: 8 }}><Avatar name={requester.name} size={38} /><div><b>{requester.name}</b><div className="small muted" style={{ wordBreak: 'break-all' }}>{requester.email}</div></div></div>
                  <div className="kv"><span>Tickets in total</span><b className="num">{requester.total_tickets}</b></div>
                  <div className="kv"><span>Currently open</span><b className="num">{requester.open_tickets}</b></div>
                </div>
                {t.metadata && Object.keys(t.metadata).length > 0 && (
                  <div className="side-block">
                    <h4>Context from the website</h4>
                    {Object.entries(t.metadata).map(([k, v]) => <div className="kv" key={k}><span>{k}</span><b style={{ wordBreak: 'break-all' }}>{String(v)}</b></div>)}
                  </div>
                )}
                {rating && (
                  <div className="side-block">
                    <h4>Customer rating</h4>
                    <Stars value={rating.score} size={20} />
                    {rating.comment && <p className="small" style={{ marginTop: 6 }}>"{rating.comment}"</p>}
                  </div>
                )}
              </div>

              <div className="panel panel-pad">
                <h4 style={{ marginBottom: 12 }}>History</h4>
                <ol className="timeline">
                  {events.map((e) => { const d = describeEvent(e); return (
                    <li key={e.id}><EventIcon icon={d.icon} tone={d.tone} /><div><div className="small">{d.text}</div><div className="muted small" title={fmtDateTime(e.created_at)}>{timeAgo(e.created_at)}</div></div></li>
                  ); })}
                </ol>
              </div>
            </>
          ) : (
            <div className="panel panel-pad">
              <div className="side-block">
                <h4>Status</h4>
                <StatusBadge status={t.status} />
                <div className="kv" style={{ marginTop: 12 }}><span>Handled by</span><b>{t.assignee_name || 'Not assigned yet'}</b></div>
                <div className="kv"><span>Opened</span><b>{fmtDateTime(t.created_at)}</b></div>
              </div>
              {done && (
                <div className="side-block">
                  <h4>How did we do?</h4>
                  {rating ? <><Stars value={rating.score} size={22} /><p className="small muted" style={{ marginTop: 6 }}>Thanks for your feedback.</p></> : (
                    <>
                      <Stars value={rate.score} onChange={(n) => setRate({ ...rate, score: n })} size={30} />
                      <textarea className="textarea" style={{ marginTop: 10, minHeight: 70 }} placeholder="Anything you would like to add? (optional)" value={rate.comment} onChange={(e) => setRate({ ...rate, comment: e.target.value })} />
                      <button className="btn btn-primary btn-sm" style={{ marginTop: 8 }} disabled={!rate.score} onClick={submitRating}>Send feedback</button>
                    </>
                  )}
                </div>
              )}
            </div>
          )}
        </aside>
      </div>
    </div>
  );
}
