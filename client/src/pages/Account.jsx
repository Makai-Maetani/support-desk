import { useState } from 'react';
import { api } from '../api.js';
import { useAuth } from '../auth.jsx';
import { useToast } from '../ui.jsx';

export default function Account() {
  const { user, org, refresh } = useAuth();
  const toast = useToast();
  const [name, setName] = useState(user.name);
  const [pw, setPw] = useState({ currentPassword: '', newPassword: '' });
  const [error, setError] = useState('');

  async function save(e) {
    e.preventDefault(); setError('');
    const body = { name };
    if (pw.newPassword) Object.assign(body, pw);
    try {
      await api('/auth/me', { method: 'PATCH', body });
      await refresh();
      setPw({ currentPassword: '', newPassword: '' });
      toast('Account updated', { tone: 'green' });
    } catch (err) { setError(err.message); }
  }
  return (
    <div className="page narrow-page">
      <div className="page-head"><div><h1>Account</h1><p className="muted">{user.email} at {org?.name}</p></div></div>
      <form className="panel panel-pad" onSubmit={save}>
        {error && <div className="form-error" role="alert">{error}</div>}
        <div className="field"><label htmlFor="name">Name</label><input id="name" className="input" value={name} onChange={(e) => setName(e.target.value)} required minLength={2} /></div>
        <h3 style={{ margin: '22px 0 12px' }}>Change password</h3>
        <div className="grid-2">
          <div className="field"><label htmlFor="cur">Current password</label><input id="cur" className="input" type="password" autoComplete="current-password" value={pw.currentPassword} onChange={(e) => setPw({ ...pw, currentPassword: e.target.value })} /></div>
          <div className="field"><label htmlFor="new">New password</label><input id="new" className="input" type="password" autoComplete="new-password" minLength={8} value={pw.newPassword} onChange={(e) => setPw({ ...pw, newPassword: e.target.value })} /></div>
        </div>
        <button className="btn btn-primary">Save changes</button>
      </form>
    </div>
  );
}
