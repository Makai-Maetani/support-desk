import { useRef, useState } from 'react';
import { Paperclip, X } from 'lucide-react';
import { api } from '../api.js';
import { Modal, useToast } from '../ui.jsx';
import { CATEGORIES, CATEGORY_LABEL, PRIORITIES, PRIORITY_LABEL, fileSize } from '../lib.js';

const MAX = 5 * 1024 * 1024;

export function FilePicker({ files, setFiles, onError }) {
  const input = useRef(null);
  function add(list) {
    const next = [...files];
    for (const f of list) {
      if (f.size > MAX) { onError?.(`${f.name} is larger than 5 MB.`); continue; }
      if (next.length < 5) next.push(f);
    }
    setFiles(next);
  }
  return (
    <div>
      <input ref={input} type="file" multiple hidden onChange={(e) => { add(e.target.files); e.target.value = ''; }} />
      <button type="button" className="btn btn-sm" onClick={() => input.current.click()}><Paperclip size={14} /> Attach files</button>
      {files.length > 0 && (
        <ul className="file-list">
          {files.map((f, i) => (
            <li key={i}><Paperclip size={13} /> {f.name} <span className="muted small">{fileSize(f.size)}</span>
              <button type="button" className="icon-btn" style={{ width: 24, height: 24 }} aria-label={`Remove ${f.name}`} onClick={() => setFiles(files.filter((_, j) => j !== i))}><X size={13} /></button></li>
          ))}
        </ul>
      )}
    </div>
  );
}

export default function NewTicketModal({ staff, onClose, onCreated }) {
  const toast = useToast();
  const [form, setForm] = useState({ subject: '', description: '', category: '', priority: '', requesterEmail: '', requesterName: '' });
  const [files, setFiles] = useState([]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });

  async function submit(e) {
    e.preventDefault(); setBusy(true); setError('');
    const data = new FormData();
    Object.entries(form).forEach(([k, v]) => v && data.append(k, v));
    files.forEach((f) => data.append('files', f));
    try {
      const { ticket } = await api('/tickets', { method: 'POST', form: data });
      toast(`Ticket #${ticket.number} created`, { tone: 'green' });
      onCreated(ticket);
    } catch (err) { setError(err.message); setBusy(false); }
  }

  return (
    <Modal title={staff ? 'New ticket' : 'How can we help?'} onClose={onClose} wide
      footer={<><button className="btn" onClick={onClose} type="button">Cancel</button><button className="btn btn-primary" form="new-ticket" disabled={busy}>{busy ? 'Creating...' : 'Create ticket'}</button></>}>
      <form id="new-ticket" onSubmit={submit}>
        {error && <div className="form-error" role="alert">{error}</div>}
        {staff && (
          <div className="grid-2">
            <div className="field"><label htmlFor="re">Customer email</label><input id="re" className="input" type="email" required value={form.requesterEmail} onChange={set('requesterEmail')} /></div>
            <div className="field"><label htmlFor="rn">Customer name</label><input id="rn" className="input" value={form.requesterName} onChange={set('requesterName')} placeholder="Optional" /></div>
          </div>
        )}
        <div className="field"><label htmlFor="sub">Subject</label><input id="sub" className="input" required minLength={3} maxLength={200} value={form.subject} onChange={set('subject')} /></div>
        <div className="field"><label htmlFor="desc">Details</label><textarea id="desc" className="textarea" required minLength={3} value={form.description} onChange={set('description')} /></div>
        <div className="grid-2">
          <div className="field"><label htmlFor="cat">Topic</label>
            <select id="cat" className="select" value={form.category} onChange={set('category')}>
              <option value="">{staff ? 'Detect automatically' : 'Not sure'}</option>
              {CATEGORIES.map((c) => <option key={c} value={c}>{CATEGORY_LABEL[c]}</option>)}
            </select></div>
          {staff && (
            <div className="field"><label htmlFor="pri">Priority</label>
              <select id="pri" className="select" value={form.priority} onChange={set('priority')}>
                <option value="">Detect automatically</option>
                {PRIORITIES.map((p) => <option key={p} value={p}>{PRIORITY_LABEL[p]}</option>)}
              </select></div>
          )}
        </div>
        <FilePicker files={files} setFiles={setFiles} onError={setError} />
      </form>
    </Modal>
  );
}
