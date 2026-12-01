import { ImapFlow } from 'imapflow';
import { simpleParser } from 'mailparser';
import { config, inboundEnabled } from './config.js';
import { query } from './db.js';
import { stripQuotedReply } from './rules.js';
import { addComment, createTicket, findOrCreateCustomer, getOrg } from './services/tickets.js';

const MAX_FILE = 5 * 1024 * 1024;
export const inboundStatus = { lastPoll: null, lastError: null, lastProcessed: 0 };

// Which organization is this email for? The reply-to address looks like  support+acme@gmail.com  ("acme" is the slug).
async function resolveOrg(parsed) {
  const addresses = [parsed.to, parsed.cc].flatMap((x) => (x ? [].concat(x).flatMap((a) => a.value) : [])).map((a) => a.address?.toLowerCase());
  const delivered = String(parsed.headers.get('delivered-to') || '').toLowerCase();
  const [local] = config.imap.user.toLowerCase().split('@');
  for (const addr of [...addresses, delivered]) {
    const m = addr?.match(new RegExp(`^${local.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\+([a-z0-9-]+)@`));
    if (m) {
      const { rows } = await query('select id from organizations where slug = $1', [m[1]]);
      if (rows[0]) return getOrg(rows[0].id);
    }
  }
  if (config.defaultOrgSlug) {
    const { rows } = await query('select id from organizations where slug = $1', [config.defaultOrgSlug]);
    if (rows[0]) return getOrg(rows[0].id);
  }
  return null;
}

// Is this email a reply to an existing ticket?
async function findThread(parsed, orgId) {
  const refs = [parsed.inReplyTo, ...[].concat(parsed.references || [])].filter(Boolean);
  for (const ref of refs) {
    const m = ref.match(/ticket-(\d+)@/);
    if (m) {
      const { rows } = await query('select id from tickets where id = $1 and org_id = $2', [Number(m[1]), orgId]);
      if (rows[0]) return rows[0].id;
    }
  }
  if (refs.length) {
    const { rows } = await query(
      `select t.id from tickets t where t.org_id = $1 and t.email_message_id = any($2)
       union select c.ticket_id from comments c join tickets t on t.id = c.ticket_id where t.org_id = $1 and c.email_message_id = any($2) limit 1`,
      [orgId, refs],
    );
    if (rows[0]) return rows[0].id ?? rows[0].ticket_id;
  }
  const subj = parsed.subject?.match(/\[#(\d+)\]/);
  if (subj) {
    const { rows } = await query('select id from tickets where org_id = $1 and number = $2', [orgId, Number(subj[1])]);
    if (rows[0]) return rows[0].id;
  }
  return null;
}

function isAutomated(parsed) {
  const h = (k) => String(parsed.headers.get(k) || '').toLowerCase();
  const from = parsed.from?.value?.[0]?.address?.toLowerCase() || '';
  return (
    (h('auto-submitted') && h('auto-submitted') !== 'no') ||
    ['bulk', 'junk', 'list'].includes(h('precedence')) ||
    from === config.smtp.user.toLowerCase() ||
    /^(no-?reply|mailer-daemon|postmaster)@/.test(from)
  );
}

export async function handleInbound(parsed) {
  const messageId = parsed.messageId;
  if (!messageId || isAutomated(parsed)) return 'skipped';

  const dup = await query(
    'select 1 from tickets where email_message_id = $1 union select 1 from comments where email_message_id = $1',
    [messageId],
  );
  if (dup.rows.length) return 'duplicate';

  const org = await resolveOrg(parsed);
  if (!org) return 'no-org';

  const sender = parsed.from?.value?.[0];
  if (!sender?.address) return 'no-sender';
  const body = stripQuotedReply(parsed.text || '') || '(empty message)';
  const files = (parsed.attachments || [])
    .filter((a) => a.size && a.size <= MAX_FILE && !a.related)
    .slice(0, 5)
    .map((a) => ({ filename: a.filename || 'attachment', mime: a.contentType, buffer: a.content }));

  const requester = await findOrCreateCustomer({ orgId: org.id, email: sender.address, name: sender.name });
  const ticketId = await findThread(parsed, org.id);

  if (ticketId) {
    const { rows } = await query('select requester_id from tickets where id = $1', [ticketId]);
    if (rows[0]?.requester_id === requester.id) {
      await addComment({ org, ticketId, author: requester, body, via: 'email', emailMessageId: messageId, files });
      return 'reply';
    }
  }
  await createTicket({
    org, requester, subject: parsed.subject || '(no subject)', description: body, source: 'email', emailMessageId: messageId, files,
  });
  return 'ticket';
}

export async function pollInbox() {
  if (!inboundEnabled()) return { skipped: true };
  const client = new ImapFlow({
    host: config.imap.host, port: config.imap.port, secure: true,
    auth: { user: config.imap.user, pass: config.imap.pass }, logger: false,
  });
  let processed = 0;
  try {
    await client.connect();
    const lock = await client.getMailboxLock('INBOX');
    try {
      const uids = (await client.search({ seen: false }, { uid: true })) || [];
      for (const uid of uids.slice(0, 25)) {
        const msg = await client.fetchOne(uid, { source: true }, { uid: true });
        try {
          const result = await handleInbound(await simpleParser(msg.source));
          if (result === 'ticket' || result === 'reply') processed++;
        } catch (err) {
          console.error('[inbound] could not process message', uid, err.message);
        }
        await client.messageFlagsAdd(uid, ['\\Seen'], { uid: true });
      }
    } finally {
      lock.release();
    }
    inboundStatus.lastError = null;
  } catch (err) {
    inboundStatus.lastError = err.message;
    console.error('[inbound] poll failed:', err.message);
  } finally {
    inboundStatus.lastPoll = new Date().toISOString();
    inboundStatus.lastProcessed = processed;
    await client.logout().catch(() => {});
  }
  return { processed };
}
