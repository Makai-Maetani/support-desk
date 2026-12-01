import { useState } from 'react';
import { UserPlus } from 'lucide-react';
import { api } from '../api.js';
import { useAuth } from '../auth.jsx';
import { Avatar, Badge, ErrorState, Modal, PageLoading, useLoad, useToast, clearTeamCache } from '../ui.jsx';
import { CATEGORIES, CATEGORY_LABEL } from '../lib.js';

function InviteModal({ onClose, onDone }) {
  const toast = useToast();
  const [form, setForm] = useState({ name: '', email: '', role: 'agent', categories: [] });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const toggle = (c) => setForm({ ...form, categories: form.categories.includes(c) ? form.categories.filter((x) => x !== c) : [...form.categories, c] });

  async function submit(e) {
    e.preventDefault(); setBusy(true); setError('');
    try {
      await api('/users', { method: 'POST', body: form });
      toast(`Invite sent to ${form.email}`, { tone: 'green' });
      onDone();
    } catch (err) { setError(err.message); setBusy(false); }
  }
  return (
    <Modal title="Invite a teammate" onClose={onClose}
      footer={<><button className="btn" type="button" onClick={onClose}>Cancel</button><button className="btn btn-primary" form="invite" disabled={busy}>{busy ? 'Sending...' : 'Send invite'}</button></>}>
      <form id="invite" onSubmit={submit}>
        {error && <div className="form-error" role="alert">{error}</div>}
        <div className="field"><label htmlFor="n">Name</label><input id="n" className="input" required minLength={2} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></div>
        <div className="field"><label htmlFor="e">Email</label><input id="e" className="input" type="email" required value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} /></div>
        <div className="field"><label htmlFor="r">Role</label>
          <select id="r" className="select" value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value })}><option value="agent">Agent (works tickets)</option><option value="admin">Admin (full access)</option></select></div>
        <div className="field"><span className="label">Specialties</span><span className="hint">Used when auto-assignment is set to "by specialty".</span>
          <div className="row row-wrap" style={{ gap: 8 }}>{CATEGORIES.map((c) => <button type="button" key={c} className={`chip ${form.categories.includes(c) ? 'on' : ''}`} onClick={() => toggle(c)}>{CATEGORY_LABEL[c]}</button>)}</div></div>
        <p className="hint">They get an email with a link to choose a password. If email is not set up yet, the link is printed in the server log.</p>
      </form>
    </Modal>
  );
}

export default function Team() {
  const { user } = useAuth();
  const toast = useToast();
  const { data, error, reload } = useLoad(() => api('/users'), []);
  const [inviting, setInviting] = useState(false);

  async function update(id, body) {
    try { await api(`/users/${id}`, { method: 'PATCH', body }); clearTeamCache(); reload(true); } catch (err) { toast(err.message, { tone: 'rose' }); }
  }
  if (error) return <div className="page"><ErrorState error={error} onRetry={() => reload()} /></div>;
  if (!data) return <PageLoading />;

  return (
    <div className="page">
      <div className="page-head">
        <div><h1>Team</h1><p className="muted">Who can work tickets, and what they are best at.</p></div>
        <button className="btn btn-primary" onClick={() => setInviting(true)}><UserPlus size={16} /> Invite teammate</button>
      </div>
      <div className="panel">
        <div className="table-wrap">
          <table className="table">
            <thead><tr><th>Person</th><th>Role</th><th>Specialties</th><th>Open tickets</th><th>Status</th><th /></tr></thead>
            <tbody>
              {data.users.map((m) => (
                <tr key={m.id} style={{ opacity: m.is_active ? 1 : 0.55 }}>
                  <td><div className="row"><Avatar name={m.name} online={m.online} /><div><b>{m.name}</b><div className="small muted">{m.email}</div></div></div></td>
                  <td>
                    <select className="select select-sm" aria-label={`Role for ${m.name}`} value={m.role} disabled={m.id === user.id} onChange={(e) => update(m.id, { role: e.target.value })}>
                      <option value="agent">Agent</option><option value="admin">Admin</option>
                    </select>
                  </td>
                  <td><div className="row row-wrap" style={{ gap: 6 }}>
                    {CATEGORIES.map((c) => {
                      const on = m.categories.includes(c);
                      return <button key={c} className={`chip chip-sm ${on ? 'on' : ''}`} aria-pressed={on} onClick={() => update(m.id, { categories: on ? m.categories.filter((x) => x !== c) : [...m.categories, c] })}>{CATEGORY_LABEL[c]}</button>;
                    })}
                  </div></td>
                  <td className="num">{m.open_tickets}</td>
                  <td>{!m.is_active ? <Badge tone="slate">Deactivated</Badge> : m.online ? <Badge tone="green" dot>Clocked in</Badge> : <Badge tone="slate">Offline</Badge>}</td>
                  <td style={{ textAlign: 'right' }}>
                    {m.id !== user.id && <button className={`btn btn-sm ${m.is_active ? 'btn-danger' : ''}`} onClick={() => update(m.id, { is_active: !m.is_active })}>{m.is_active ? 'Deactivate' : 'Reactivate'}</button>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
      {inviting && <InviteModal onClose={() => setInviting(false)} onDone={() => { setInviting(false); clearTeamCache(); reload(true); }} />}
    </div>
  );
}
