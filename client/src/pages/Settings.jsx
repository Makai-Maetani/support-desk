import { useState } from 'react';
import { Check, Copy, ExternalLink, KeyRound, Plus, Send, Trash2 } from 'lucide-react';
import { api } from '../api.js';
import { Badge, ErrorState, Modal, PageLoading, PriorityBadge, useLoad, useToast } from '../ui.jsx';
import { PRIORITIES, timeAgo } from '../lib.js';

function useCopy() {
  const toast = useToast();
  return (text) => navigator.clipboard.writeText(text).then(() => toast('Copied to clipboard', { tone: 'green' })).catch(() => toast('Copy failed. Select the text and copy it manually.', { tone: 'rose' }));
}
const CodeBlock = ({ code }) => {
  const copy = useCopy();
  return <div className="code-block"><pre><code>{code}</code></pre><button className="btn btn-sm" onClick={() => copy(code)}><Copy size={13} /> Copy</button></div>;
};

function General({ org, reload }) {
  const toast = useToast();
  const [name, setName] = useState(org.name);
  const [sla, setSla] = useState(() => Object.fromEntries(PRIORITIES.map((p) => [p, { first: org.settings.sla[p].first_response / 60, res: org.settings.sla[p].resolution / 60 }])));
  const [busy, setBusy] = useState(false);
  const setVal = (p, k, v) => setSla({ ...sla, [p]: { ...sla[p], [k]: v } });

  async function save(e) {
    e.preventDefault(); setBusy(true);
    try {
      await api('/org', { method: 'PATCH', body: { name, settings: { sla: Object.fromEntries(PRIORITIES.map((p) => [p, { first_response: Math.round(sla[p].first * 60), resolution: Math.round(sla[p].res * 60) }])) } } });
      toast('Settings saved', { tone: 'green' }); reload();
    } catch (err) { toast(err.message, { tone: 'rose' }); }
    setBusy(false);
  }
  return (
    <form className="panel panel-pad" onSubmit={save}>
      <div className="field" style={{ maxWidth: 360 }}><label htmlFor="on">Organization name</label><input id="on" className="input" value={name} onChange={(e) => setName(e.target.value)} required minLength={2} /></div>
      <h3 style={{ margin: '22px 0 4px' }}>Response deadlines</h3>
      <p className="muted small" style={{ marginBottom: 12 }}>How long each priority gets, counted from when the ticket was opened. Overdue tickets are escalated automatically.</p>
      <div className="table-wrap"><table className="table sla-table">
        <thead><tr><th>Priority</th><th>First reply within (hours)</th><th>Resolved within (hours)</th></tr></thead>
        <tbody>{PRIORITIES.slice().reverse().map((p) => (
          <tr key={p}><td><PriorityBadge priority={p} /></td>
            <td><input className="input" style={{ maxWidth: 130 }} type="number" min="0.1" step="0.25" required value={sla[p].first} onChange={(e) => setVal(p, 'first', e.target.value)} aria-label={`${p} first reply hours`} /></td>
            <td><input className="input" style={{ maxWidth: 130 }} type="number" min="0.1" step="0.25" required value={sla[p].res} onChange={(e) => setVal(p, 'res', e.target.value)} aria-label={`${p} resolution hours`} /></td></tr>
        ))}</tbody></table></div>
      <p className="hint" style={{ margin: '10px 0 16px' }}>Changes apply to new tickets, and to existing tickets when their priority changes.</p>
      <button className="btn btn-primary" disabled={busy}>{busy ? 'Saving...' : 'Save changes'}</button>
    </form>
  );
}

const STRATEGIES = [
  ['least_loaded', 'Fewest open tickets', 'Goes to the agent with the lightest workload. Agents who are clocked in are preferred.'],
  ['round_robin', 'Take turns', 'Rotates through agents so everyone gets an even share, whatever their workload.'],
  ['category', 'By specialty', 'Matches the ticket topic to an agent\'s specialties (set on the Team page), then balances by workload.'],
  ['manual', 'Manual only', 'Tickets stay unassigned until someone takes them or an admin assigns them.'],
];

function Automation({ org, reload }) {
  const toast = useToast();
  const [s, setS] = useState({ assignment: org.settings.assignment, auto_close_days: org.settings.auto_close_days, escalation: org.settings.escalation });
  async function save(e) {
    e.preventDefault();
    try { await api('/org', { method: 'PATCH', body: { settings: { ...s, auto_close_days: Number(s.auto_close_days) } } }); toast('Automation saved', { tone: 'green' }); reload(); } catch (err) { toast(err.message, { tone: 'rose' }); }
  }
  return (
    <form className="panel panel-pad" onSubmit={save}>
      <h3 style={{ marginBottom: 10 }}>When a ticket arrives, assign it to</h3>
      <div className="radio-list">
        {STRATEGIES.map(([key, title, text]) => (
          <label key={key} className={`radio-card ${s.assignment === key ? 'on' : ''}`}>
            <input type="radio" name="assignment" checked={s.assignment === key} onChange={() => setS({ ...s, assignment: key })} />
            <div><b>{title}</b><div className="small muted">{text}</div></div>
          </label>
        ))}
      </div>
      <h3 style={{ margin: '24px 0 8px' }}>Other rules</h3>
      <label className="check"><input type="checkbox" checked={s.escalation} onChange={(e) => setS({ ...s, escalation: e.target.checked })} /><div><b>Escalate overdue tickets</b><div className="small muted">Raise the priority one level and notify the assignee and admins when a deadline passes.</div></div></label>
      <div className="field" style={{ maxWidth: 300, marginTop: 14 }}><label htmlFor="ac">Close resolved tickets after (days)</label>
        <input id="ac" className="input" type="number" min="0" max="60" value={s.auto_close_days} onChange={(e) => setS({ ...s, auto_close_days: e.target.value })} /><span className="hint">Use 0 to never close them automatically.</span></div>
      <button className="btn btn-primary">Save automation</button>
    </form>
  );
}

function CreateKeyModal({ onClose, onCreated }) {
  const [form, setForm] = useState({ name: '', kind: 'publishable', origins: '' });
  const [error, setError] = useState('');
  async function submit(e) {
    e.preventDefault();
    try {
      const allowed_origins = form.origins.split(/[\s,]+/).map((s) => s.trim().replace(/\/$/, '')).filter(Boolean);
      onCreated(await api('/org/api-keys', { method: 'POST', body: { name: form.name, kind: form.kind, allowed_origins } }));
    } catch (err) { setError(err.message); }
  }
  return (
    <Modal title="Create an API key" onClose={onClose} footer={<><button className="btn" type="button" onClick={onClose}>Cancel</button><button className="btn btn-primary" form="key-form">Create key</button></>}>
      <form id="key-form" onSubmit={submit}>
        {error && <div className="form-error">{error}</div>}
        <div className="field"><label htmlFor="kn">Name</label><input id="kn" className="input" required minLength={2} placeholder="Marketing website" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></div>
        <div className="field"><span className="label">Type</span>
          <label className={`radio-card ${form.kind === 'publishable' ? 'on' : ''}`}><input type="radio" checked={form.kind === 'publishable'} onChange={() => setForm({ ...form, kind: 'publishable' })} /><div><b>Publishable</b><div className="small muted">Safe to put in website code. Can only create tickets.</div></div></label>
          <label className={`radio-card ${form.kind === 'secret' ? 'on' : ''}`}><input type="radio" checked={form.kind === 'secret'} onChange={() => setForm({ ...form, kind: 'secret' })} /><div><b>Secret</b><div className="small muted">For your server. Can read tickets and add replies. Never put it in a web page.</div></div></label></div>
        {form.kind === 'publishable' && <div className="field"><label htmlFor="ko">Allowed websites</label><textarea id="ko" className="textarea" style={{ minHeight: 70 }} placeholder="https://www.example.com" value={form.origins} onChange={(e) => setForm({ ...form, origins: e.target.value })} /><span className="hint">One per line. Leave empty to allow any site (fine for testing).</span></div>}
      </form>
    </Modal>
  );
}

function Developers({ data }) {
  const toast = useToast();
  const copy = useCopy();
  const { data: keys, error, reload } = useLoad(() => api('/org/api-keys'), []);
  const [creating, setCreating] = useState(false);
  const [secret, setSecret] = useState(null);
  const api_ = data.urls.api;
  if (error) return <ErrorState error={error} onRetry={() => reload()} />;
  if (!keys) return <PageLoading />;
  const live = keys.keys.filter((k) => !k.revoked_at);
  const pub = live.find((k) => k.kind === 'publishable');

  async function revoke(k) {
    if (!window.confirm(`Revoke "${k.name}"? Anything using it will stop working immediately.`)) return;
    try { await api(`/org/api-keys/${k.id}`, { method: 'DELETE' }); reload(true); } catch (err) { toast(err.message, { tone: 'rose' }); }
  }
  const snippet = `<script src="${api_}/widget.js"\n        data-key="${pub?.key_plain || 'pk_live_...'}"\n        data-title="Contact support"></script>`;
  const curl = `curl -X POST ${api_}/api/v1/tickets \\\n  -H "Content-Type: application/json" \\\n  -H "X-API-Key: ${pub?.key_plain || 'pk_live_...'}" \\\n  -d '{"name":"Jane Doe","email":"jane@example.com",\n       "subject":"Order never arrived",\n       "message":"I ordered last week and nothing has shown up.",\n       "metadata":{"orderId":"8841"}}'`;

  return (
    <div className="stack">
      <div className="panel">
        <div className="panel-head"><h3>API keys</h3><button className="btn btn-sm btn-primary" onClick={() => setCreating(true)}><Plus size={14} /> New key</button></div>
        <div className="panel-body">
          {live.length === 0 ? <p className="muted small">No keys yet. Create a publishable key to add the contact widget to a website.</p> : (
            <div className="table-wrap"><table className="table">
              <thead><tr><th>Name</th><th>Key</th><th>Websites</th><th>Last used</th><th /></tr></thead>
              <tbody>{live.map((k) => (
                <tr key={k.id}>
                  <td><div className="row" style={{ gap: 8 }}><KeyRound size={15} className="muted" /><b>{k.name}</b></div><Badge tone={k.kind === 'secret' ? 'rose' : 'teal'}>{k.kind}</Badge></td>
                  <td>{k.key_plain ? <button className="btn btn-sm" onClick={() => copy(k.key_plain)}><Copy size={13} /> {k.key_plain.slice(0, 16)}...</button> : <code className="small">{k.key_prefix}... (hidden)</code>}</td>
                  <td className="small">{k.kind === 'publishable' ? (k.allowed_origins.length ? k.allowed_origins.join(', ') : 'Any site') : 'Server only'}</td>
                  <td className="small muted">{k.last_used_at ? timeAgo(k.last_used_at) : 'Never'}</td>
                  <td style={{ textAlign: 'right' }}><button className="btn btn-sm btn-danger" onClick={() => revoke(k)}><Trash2 size={13} /> Revoke</button></td>
                </tr>))}</tbody></table></div>
          )}
        </div>
      </div>

      <div className="panel panel-pad">
        <h3>Add a contact form to any website</h3>
        <p className="muted small" style={{ margin: '4px 0 12px' }}>Paste this before the closing body tag. Visitors get a floating "Contact support" button, and every message becomes a ticket with the page they were on.</p>
        <CodeBlock code={snippet} />
        {pub && <a className="btn btn-sm" style={{ marginTop: 10 }} href={`${api_}/widget-demo.html?key=${pub.key_plain}`} target="_blank" rel="noreferrer"><ExternalLink size={13} /> Try it on a demo page</a>}
      </div>

      <div className="panel panel-pad">
        <h3>Or call the API from your own form or server</h3>
        <p className="muted small" style={{ margin: '4px 0 12px' }}>Works from a browser or a backend. With a secret key you can also list tickets (<code>GET /api/v1/tickets</code>) and add replies (<code>POST /api/v1/tickets/:number/comments</code>).</p>
        <CodeBlock code={curl} />
      </div>

      {creating && <CreateKeyModal onClose={() => setCreating(false)} onCreated={(r) => { setCreating(false); reload(true); if (r.secret) setSecret(r.secret); }} />}
      {secret && (
        <Modal title="Copy your secret key now" onClose={() => setSecret(null)} footer={<button className="btn btn-primary" onClick={() => setSecret(null)}>I saved it</button>}>
          <p className="muted" style={{ marginBottom: 12 }}>This is the only time it will be shown. We store just a fingerprint of it.</p>
          <CodeBlock code={secret} />
        </Modal>
      )}
    </div>
  );
}

function Webhooks() {
  const toast = useToast();
  const copy = useCopy();
  const { data, error, reload } = useLoad(() => api('/org/webhooks'), []);
  const [url, setUrl] = useState('');
  const [events, setEvents] = useState([]);
  const [shown, setShown] = useState(null);
  if (error) return <ErrorState error={error} onRetry={() => reload()} />;
  if (!data) return <PageLoading />;

  async function add(e) {
    e.preventDefault();
    try { await api('/org/webhooks', { method: 'POST', body: { url, events } }); setUrl(''); setEvents([]); reload(true); toast('Webhook added', { tone: 'green' }); } catch (err) { toast(err.message, { tone: 'rose' }); }
  }
  async function act(fn, msg) { try { await fn(); if (msg) toast(msg, { tone: 'green' }); reload(true); } catch (err) { toast(err.message, { tone: 'rose' }); } }

  return (
    <div className="stack">
      <form className="panel panel-pad" onSubmit={add}>
        <h3>Send events to another system</h3>
        <p className="muted small" style={{ margin: '4px 0 12px' }}>We POST a signed JSON message to your URL when something happens. Failed deliveries are retried a few times.</p>
        <div className="field"><label htmlFor="wu">Endpoint URL</label><input id="wu" className="input" type="url" required placeholder="https://example.com/hooks/support" value={url} onChange={(e) => setUrl(e.target.value)} /></div>
        <div className="field"><span className="label">Events</span><span className="hint">Choose none to receive everything.</span>
          <div className="row row-wrap" style={{ gap: 8 }}>{data.events.map((ev) => <button type="button" key={ev} className={`chip ${events.includes(ev) ? 'on' : ''}`} onClick={() => setEvents(events.includes(ev) ? events.filter((x) => x !== ev) : [...events, ev])}>{ev}</button>)}</div></div>
        <button className="btn btn-primary">Add webhook</button>
      </form>
      {data.webhooks.length > 0 && (
        <div className="panel"><div className="panel-body"><div className="table-wrap"><table className="table">
          <thead><tr><th>Endpoint</th><th>Events</th><th>Signing secret</th><th /></tr></thead>
          <tbody>{data.webhooks.map((w) => (
            <tr key={w.id}>
              <td style={{ wordBreak: 'break-all' }}>{w.url}</td>
              <td className="small">{w.events.length ? w.events.join(', ') : 'Everything'}</td>
              <td><button className="btn btn-sm" onClick={() => (shown === w.id ? copy(w.secret) : setShown(w.id))}>{shown === w.id ? <><Copy size={13} /> {w.secret.slice(0, 14)}...</> : 'Reveal'}</button></td>
              <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                <button className="btn btn-sm" onClick={() => act(() => api(`/org/webhooks/${w.id}/test`, { method: 'POST' }), 'Test event queued')}><Send size={13} /> Test</button>{' '}
                <button className="btn btn-sm btn-danger" onClick={() => window.confirm('Delete this webhook?') && act(() => api(`/org/webhooks/${w.id}`, { method: 'DELETE' }))}><Trash2 size={13} /></button>
              </td>
            </tr>))}</tbody></table></div></div></div>
      )}
      <div className="panel panel-pad">
        <h3>Verifying a delivery</h3>
        <p className="muted small" style={{ margin: '4px 0 12px' }}>The signature is an HMAC-SHA256 of <code>timestamp.body</code> using your signing secret.</p>
        <CodeBlock code={`const expected = crypto.createHmac('sha256', SECRET)\n  .update(req.headers['x-supportdesk-timestamp'] + '.' + rawBody)\n  .digest('hex');\nconst ok = req.headers['x-supportdesk-signature'] === 'sha256=' + expected;`} />
      </div>
    </div>
  );
}

function EmailTab({ data }) {
  const copy = useCopy();
  const { email, org } = data;
  const origin = window.location.origin;
  const Row = ({ ok, label, detail }) => <div className="status-row"><span className={`avatar tone-${ok ? 'green' : 'slate'}`} style={{ width: 28, height: 28 }}>{ok ? <Check size={15} /> : '-'}</span><div><b>{label}</b><div className="small muted">{detail}</div></div></div>;
  return (
    <div className="stack">
      <div className="panel panel-pad">
        <h3 style={{ marginBottom: 12 }}>Email</h3>
        <Row ok={email.outgoing} label="Notifications" detail={email.outgoing ? 'Customers and agents are emailed about replies, assignments, and escalations.' : 'Not configured. Emails are printed to the server log instead. Add SMTP_USER and SMTP_PASS to turn them on.'} />
        <Row ok={email.incoming} label="Email to ticket" detail={email.incoming ? `Messages sent to ${email.replyAddress || 'the support inbox'} become tickets. ${email.lastPoll ? `Last checked ${timeAgo(email.lastPoll)}.` : 'The first check happens within a minute.'}${email.lastError ? ` Last error: ${email.lastError}` : ''}` : 'Not configured. Add IMAP_USER and IMAP_PASS (a Gmail app password works) to read a support inbox.'} />
        {email.replyAddress && <button className="btn btn-sm" onClick={() => copy(email.replyAddress)}><Copy size={13} /> Copy support address</button>}
      </div>
      <div className="panel panel-pad">
        <h3 style={{ marginBottom: 12 }}>Public pages for your customers</h3>
        {[['Contact form (no login)', `${origin}/help/${org.slug}`], ['Create a customer account', `${origin}/join/${org.slug}`]].map(([label, link]) => (
          <div className="link-row" key={link}><div><b>{label}</b><div className="small muted">{link}</div></div><div className="row" style={{ gap: 8 }}><button className="btn btn-sm" onClick={() => copy(link)}><Copy size={13} /> Copy</button><a className="btn btn-sm" href={link} target="_blank" rel="noreferrer"><ExternalLink size={13} /> Open</a></div></div>
        ))}
      </div>
    </div>
  );
}

const TABS = [['general', 'General'], ['automation', 'Automation'], ['developers', 'Website and API'], ['webhooks', 'Webhooks'], ['email', 'Email and links']];

export default function Settings() {
  const { data, error, reload } = useLoad(() => api('/org'), []);
  const [tab, setTab] = useState('general');
  if (error) return <div className="page"><ErrorState error={error} onRetry={() => reload()} /></div>;
  if (!data) return <PageLoading />;
  return (
    <div className="page narrow-page">
      <div className="page-head"><div><h1>Settings</h1><p className="muted">{data.org.name}</p></div></div>
      <div className="tabs" role="tablist">{TABS.map(([k, l]) => <button key={k} role="tab" aria-selected={tab === k} className={tab === k ? 'on' : ''} onClick={() => setTab(k)}>{l}</button>)}</div>
      {tab === 'general' && <General org={data.org} reload={() => reload(true)} />}
      {tab === 'automation' && <Automation org={data.org} reload={() => reload(true)} />}
      {tab === 'developers' && <Developers data={data} />}
      {tab === 'webhooks' && <Webhooks />}
      {tab === 'email' && <EmailTab data={data} />}
    </div>
  );
}
