// A thin fetch wrapper. In development the Vite proxy makes API_BASE empty (same origin).
export const API_BASE = (import.meta.env.VITE_API_URL || '').replace(/\/$/, '');

let token = null;
try { token = localStorage.getItem('sd_token'); } catch { /* private mode */ }
let onUnauthorized = null;

export const getToken = () => token;
export function setToken(t) {
  token = t;
  try { t ? localStorage.setItem('sd_token', t) : localStorage.removeItem('sd_token'); } catch { /* ignore */ }
}
export const setUnauthorizedHandler = (fn) => { onUnauthorized = fn; };

export class ApiError extends Error {
  constructor(status, message, data) { super(message); this.status = status; this.data = data; }
}

export async function api(path, { method = 'GET', body, form, signal } = {}) {
  const headers = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  let payload;
  if (form) payload = form;
  else if (body !== undefined) { headers['Content-Type'] = 'application/json'; payload = JSON.stringify(body); }

  let res;
  try {
    res = await fetch(`${API_BASE}/api${path}`, { method, headers, body: payload, signal });
  } catch (err) {
    if (err.name === 'AbortError') throw err;
    throw new ApiError(0, "Can't reach the server. Check your connection and try again.");
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    if (res.status === 401 && token && !path.startsWith('/auth/login')) onUnauthorized?.();
    throw new ApiError(res.status, data.error || 'Something went wrong. Please try again.', data);
  }
  return data;
}

// Attachments need the auth header, so they are fetched as blobs and saved from memory.
export async function downloadAttachment(att) {
  const res = await fetch(`${API_BASE}/api/attachments/${att.id}`, { headers: { Authorization: `Bearer ${token}` } });
  if (!res.ok) throw new ApiError(res.status, 'Could not download that file.');
  const url = URL.createObjectURL(await res.blob());
  const a = document.createElement('a');
  a.href = url; a.download = att.filename; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}
