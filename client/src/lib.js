export const STATUSES = ['open', 'in_progress', 'pending', 'resolved', 'closed'];
export const PRIORITIES = ['low', 'normal', 'high', 'urgent'];
export const CATEGORIES = ['general', 'billing', 'technical', 'account', 'feature_request'];

export const STATUS_LABEL = { open: 'Open', in_progress: 'In progress', pending: 'Waiting on customer', resolved: 'Resolved', closed: 'Closed' };
export const STATUS_TONE = { open: 'sky', in_progress: 'violet', pending: 'amber', resolved: 'green', closed: 'slate' };
export const PRIORITY_LABEL = { low: 'Low', normal: 'Normal', high: 'High', urgent: 'Urgent' };
export const PRIORITY_TONE = { low: 'teal', normal: 'slate', high: 'coral', urgent: 'rose' };
export const CATEGORY_LABEL = { general: 'General', billing: 'Billing', technical: 'Technical', account: 'Account', feature_request: 'Feature request' };
export const CATEGORY_TONE = { general: 'slate', billing: 'amber', technical: 'sky', account: 'teal', feature_request: 'violet' };
export const SOURCE_LABEL = { web: 'Web form', email: 'Email', api: 'API' };

const AVATAR_TONES = ['iris', 'sky', 'teal', 'amber', 'coral', 'rose', 'violet', 'green'];
export function avatarTone(name = '') {
  let h = 0;
  for (const ch of name) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return AVATAR_TONES[h % AVATAR_TONES.length];
}
export const initials = (name = '?') => name.split(/\s+/).filter(Boolean).slice(0, 2).map((p) => p[0].toUpperCase()).join('');

// 45 -> "45m", 150 -> "2.5h", 3000 -> "2.1d"
export function formatMinutes(min) {
  if (min == null) return '-';
  const m = Math.abs(min);
  if (m < 1) return '<1m';
  if (m < 60) return `${Math.round(m)}m`;
  if (m < 1440) return `${trim(m / 60)}h`;
  return `${trim(m / 1440)}d`;
}
const trim = (n) => (n >= 10 ? Math.round(n) : Math.round(n * 10) / 10);

export function timeAgo(iso) {
  if (!iso) return '';
  const s = (Date.now() - new Date(iso).getTime()) / 1000;
  if (s < 45) return 'just now';
  if (s < 3600) return `${Math.round(s / 60)}m ago`;
  if (s < 86400) return `${Math.round(s / 3600)}h ago`;
  if (s < 86400 * 14) return `${Math.round(s / 86400)}d ago`;
  return new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}
export const fmtDateTime = (iso) => (iso ? new Date(iso).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : '-');
export const fileSize = (b) => (b < 1024 ? `${b} B` : b < 1048576 ? `${(b / 1024).toFixed(0)} KB` : `${(b / 1048576).toFixed(1)} MB`);

// Where a ticket stands against its resolution deadline.
export function slaState(t, now = Date.now()) {
  if (!t.resolution_due_at) return null;
  const due = new Date(t.resolution_due_at).getTime();
  if (['resolved', 'closed'].includes(t.status)) {
    const done = t.resolved_at ? new Date(t.resolved_at).getTime() : null;
    return done && done <= due ? { tone: 'green', label: 'Met SLA' } : { tone: 'rose', label: 'Missed SLA' };
  }
  const left = (due - now) / 60000;
  const total = (due - new Date(t.created_at).getTime()) / 60000;
  if (left < 0) return { tone: 'rose', label: `Overdue ${formatMinutes(-left)}`, overdue: true };
  if (left < Math.max(60, total * 0.25)) return { tone: 'amber', label: `${formatMinutes(left)} left` };
  return { tone: 'teal', label: `${formatMinutes(left)} left` };
}

// Turns an audit-log row into a sentence. Shared by the ticket timeline and the audit log page.
export function describeEvent(e) {
  const who = e.actor_name || 'The system';
  const S = (v) => STATUS_LABEL[v] || v;
  switch (e.type) {
    case 'created': return { icon: 'plus', tone: 'sky', text: `${who} opened the ticket${e.meta?.source ? ` (${SOURCE_LABEL[e.meta.source] || e.meta.source})` : ''}` };
    case 'auto_assigned': return { icon: 'wand', tone: 'violet', text: `Auto-assigned to ${e.to_name || 'an agent'}${e.meta?.strategy ? ` (${e.meta.strategy.replace('_', ' ')})` : ''}` };
    case 'assigned': return { icon: 'user', tone: 'iris', text: e.to_name ? `${who} assigned it to ${e.to_name}` : `${who} took the ticket` };
    case 'unassigned': return { icon: 'userminus', tone: 'slate', text: `${who} unassigned it${e.from_name ? ` from ${e.from_name}` : ''}` };
    case 'status_changed': return { icon: 'swap', tone: 'violet', text: `${who} moved it from ${S(e.from_value)} to ${S(e.to_value)}` };
    case 'priority_changed': return { icon: 'flag', tone: 'coral', text: `${who} changed priority from ${PRIORITY_LABEL[e.from_value] || e.from_value} to ${PRIORITY_LABEL[e.to_value] || e.to_value}` };
    case 'category_changed': return { icon: 'tag', tone: 'teal', text: `${who} changed category to ${CATEGORY_LABEL[e.to_value] || e.to_value}` };
    case 'commented': return { icon: 'message', tone: 'sky', text: `${who} replied${e.meta?.via && e.meta.via !== 'web' ? ` by ${e.meta.via}` : ''}` };
    case 'internal_note': return { icon: 'note', tone: 'amber', text: `${who} left an internal note` };
    case 'escalated': return { icon: 'siren', tone: 'rose', text: `Escalated to ${PRIORITY_LABEL[e.to_value] || e.to_value}: ${e.meta?.reason || 'deadline passed'}` };
    case 'reopened': return { icon: 'undo', tone: 'coral', text: `${who} reopened the ticket` };
    case 'rated': return { icon: 'star', tone: 'amber', text: `${who} rated the support ${e.to_value}/5` };
    case 'auto_closed': return { icon: 'archive', tone: 'slate', text: 'Closed automatically after no activity' };
    default: return { icon: 'dot', tone: 'slate', text: `${who}: ${e.type}` };
  }
}
export const EVENT_TYPES = ['created', 'auto_assigned', 'assigned', 'unassigned', 'status_changed', 'priority_changed', 'category_changed', 'commented', 'internal_note', 'escalated', 'reopened', 'rated', 'auto_closed'];
