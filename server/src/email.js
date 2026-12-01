import nodemailer from 'nodemailer';
import { config, emailEnabled, inboundEnabled } from './config.js';
import { getBoss } from './jobs.js';

let transporter;
function getTransporter() {
  if (!transporter) {
    transporter = nodemailer.createTransport({
      host: config.smtp.host,
      port: config.smtp.port,
      secure: config.smtp.port === 465,
      auth: { user: config.smtp.user, pass: config.smtp.pass },
    });
  }
  return transporter;
}

const mailDomain = () => (config.smtp.user.split('@')[1] || 'supportdesk.local');

// Replies to notification emails go to  yourname+<org-slug>@gmail.com, which Gmail delivers to the same inbox.
// The inbound poller reads the +tag to know which organization the reply belongs to.
function replyToFor(slug) {
  const user = config.imap.user;
  if (!inboundEnabled() || !user.includes('@')) return undefined;
  const [local, domain] = user.split('@');
  return `${local}+${slug}@${domain}`;
}

// Sends through Brevo's HTTPS API (port 443, works on free hosting) when BREVO_API_KEY is set, otherwise through SMTP.
async function sendWithBrevo(msg) {
  const body = {
    sender: { name: 'Support Desk', email: config.mailFrom },
    to: [{ email: msg.to }],
    subject: msg.subject,
    htmlContent: msg.html || `<p>${esc(msg.text || '')}</p>`,
    textContent: msg.text,
  };
  if (msg.replyTo) body.replyTo = { email: msg.replyTo };
  const res = await fetch(`${config.brevoUrl}/v3/smtp/email`, {
    method: 'POST',
    headers: { 'api-key': config.brevoApiKey, 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(15000),
  });
  if (!res.ok) throw new Error(`Brevo rejected the email (${res.status}): ${(await res.text()).slice(0, 200)}`);
}

export async function sendNow(msg) {
  if (!emailEnabled()) {
    if (process.env.NODE_ENV === 'test') return;
    // No email configured: print the email so it is still easy to test locally.
    console.log(`\n[email:dev] To: ${msg.to}\n[email:dev] Subject: ${msg.subject}\n[email:dev] ${msg.text?.split('\n').join('\n[email:dev] ')}\n`);
    return;
  }
  if (config.brevoApiKey) return sendWithBrevo(msg);
  await getTransporter().sendMail({ from: `"Support Desk" <${config.smtp.user}>`, ...msg });
}

// Emails go through the job queue so a Gmail hiccup is retried instead of failing the request.
export async function queueEmail(msg) {
  const boss = getBoss();
  if (boss) {
    await boss.send('send-email', msg, { retryLimit: 4, retryDelay: 30, retryBackoff: true });
  } else {
    await sendNow(msg).catch((err) => console.error('[email] failed', err.message));
  }
}

const esc = (s = '') => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

function layout({ heading, bodyHtml, ctaLabel, ctaUrl, footer }) {
  return `<!doctype html><html><body style="margin:0;background:#f4f5fa;font-family:Segoe UI,Helvetica,Arial,sans-serif;color:#23263a">
  <div style="max-width:560px;margin:0 auto;padding:28px 16px">
    <div style="background:#fff;border-radius:14px;padding:28px;border:1px solid #e6e8f2">
      <h2 style="margin:0 0 14px;font-size:20px">${esc(heading)}</h2>
      <div style="font-size:15px;line-height:1.55">${bodyHtml}</div>
      ${ctaUrl ? `<p style="margin:24px 0 4px"><a href="${ctaUrl}" style="background:#5b5bd6;color:#fff;text-decoration:none;padding:11px 18px;border-radius:10px;font-weight:600;display:inline-block">${esc(ctaLabel)}</a></p>` : ''}
    </div>
    <p style="font-size:12px;color:#8b90a7;text-align:center;margin-top:14px">${footer || 'Sent by Support Desk'}</p>
  </div></body></html>`;
}

const ticketUrl = (t) => `${config.clientUrl}/tickets/${t.id}`;
const quote = (text) => `<blockquote style="margin:12px 0;padding:10px 14px;background:#f6f7fc;border-left:3px solid #9aa0ff;border-radius:6px;white-space:pre-wrap">${esc(text)}</blockquote>`;

function threadHeaders(ticket) {
  const ref = `<ticket-${ticket.id}@${mailDomain()}>`;
  return { 'In-Reply-To': ref, References: ref };
}

function base(ticket, orgSlug) {
  return { subject: `[#${ticket.number}] ${ticket.subject}`, replyTo: replyToFor(orgSlug), headers: threadHeaders(ticket) };
}

// Each helper builds one kind of notification and queues it. `org` only needs { slug }.
export const mail = {
  async ticketCreated(ticket, requester, org) {
    const text = `Hi ${requester.name},\n\nWe got your request and a team member will reply soon.\n\nTicket #${ticket.number}: ${ticket.subject}\n\nYou can reply to this email to add more details.`;
    await queueEmail({
      to: requester.email, ...base(ticket, org.slug), text,
      html: layout({
        heading: `We got your request (#${ticket.number})`,
        bodyHtml: `<p>Hi ${esc(requester.name)}, a team member will reply soon. You can reply to this email to add more details.</p>${quote(ticket.subject)}`,
        ctaLabel: 'View ticket', ctaUrl: requester.password_hash ? ticketUrl(ticket) : null,
      }),
    });
  },
  async agentReplied(ticket, requester, comment, agent, org) {
    await queueEmail({
      to: requester.email, ...base(ticket, org.slug),
      text: `${agent.name} replied to your ticket #${ticket.number}:\n\n${comment.body}\n\nReply to this email to respond.`,
      html: layout({
        heading: `${agent.name} replied to #${ticket.number}`,
        bodyHtml: `${quote(comment.body)}<p style="color:#6b7090;font-size:13px">Reply to this email to respond.</p>`,
        ctaLabel: 'View ticket', ctaUrl: requester.password_hash ? ticketUrl(ticket) : null,
      }),
    });
  },
  async customerReplied(ticket, recipient, requester, comment) {
    await queueEmail({
      to: recipient.email, subject: `[#${ticket.number}] New reply from ${requester.name}`,
      text: `${requester.name} replied on #${ticket.number} (${ticket.subject}):\n\n${comment.body}\n\n${ticketUrl(ticket)}`,
      html: layout({ heading: `${requester.name} replied on #${ticket.number}`, bodyHtml: `<p><b>${esc(ticket.subject)}</b></p>${quote(comment.body)}`, ctaLabel: 'Open ticket', ctaUrl: ticketUrl(ticket) }),
    });
  },
  async assigned(ticket, assignee, by) {
    await queueEmail({
      to: assignee.email, subject: `[#${ticket.number}] Assigned to you: ${ticket.subject}`,
      text: `${by ? by.name : 'The system'} assigned ticket #${ticket.number} to you (${ticket.priority} priority).\n\n${ticketUrl(ticket)}`,
      html: layout({ heading: `Ticket #${ticket.number} is yours`, bodyHtml: `<p><b>${esc(ticket.subject)}</b><br>Priority: ${esc(ticket.priority)}. Assigned by ${esc(by ? by.name : 'the system')}.</p>`, ctaLabel: 'Open ticket', ctaUrl: ticketUrl(ticket) }),
    });
  },
  async resolved(ticket, requester, org) {
    const rateUrl = `${config.clientUrl}/rate/${ticket.rating_token}`;
    await queueEmail({
      to: requester.email, ...base(ticket, org.slug),
      text: `Your ticket #${ticket.number} was marked resolved. How did we do? ${rateUrl}\n\nIf it isn't fixed, just reply to this email.`,
      html: layout({
        heading: `Ticket #${ticket.number} is resolved`,
        bodyHtml: `<p>We marked <b>${esc(ticket.subject)}</b> as resolved. If it isn't fixed, just reply and we'll pick it back up.</p><p>It would help us a lot to hear how it went.</p>`,
        ctaLabel: 'Rate your support', ctaUrl: rateUrl,
      }),
    });
  },
  async escalated(ticket, recipients, reason) {
    for (const r of recipients) {
      await queueEmail({
        to: r.email, subject: `Escalated: [#${ticket.number}] ${ticket.subject}`,
        text: `Ticket #${ticket.number} was escalated to ${ticket.priority}: ${reason}.\n\n${ticketUrl(ticket)}`,
        html: layout({ heading: `Ticket #${ticket.number} was escalated`, bodyHtml: `<p><b>${esc(ticket.subject)}</b></p><p>${esc(reason)}. Priority is now <b>${esc(ticket.priority)}</b>.</p>`, ctaLabel: 'Open ticket', ctaUrl: ticketUrl(ticket) }),
      });
    }
  },
  async invite(user, token, tempNote) {
    const url = `${config.clientUrl}/reset-password?token=${encodeURIComponent(token)}`;
    await queueEmail({
      to: user.email, subject: 'You have been invited to Support Desk',
      text: `Hi ${user.name}, you were added to Support Desk as ${user.role}.\n\nSet your password here (valid for 1 hour): ${url}\n${tempNote || ''}`,
      html: layout({ heading: 'Welcome to Support Desk', bodyHtml: `<p>Hi ${esc(user.name)}, you were added as <b>${esc(user.role)}</b>. Choose a password to get started. The link is valid for one hour.</p>`, ctaLabel: 'Set your password', ctaUrl: url }),
    });
  },
  async passwordReset(user, token, orgName) {
    const url = `${config.clientUrl}/reset-password?token=${encodeURIComponent(token)}`;
    await queueEmail({
      to: user.email, subject: orgName ? `Reset your password for ${orgName}` : 'Reset your Support Desk password',
      text: `Use this link to choose a new password${orgName ? ` for your ${orgName} account` : ''} (valid for 1 hour): ${url}\n\nIf you didn't ask for this, you can ignore this email.`,
      html: layout({ heading: 'Reset your password', bodyHtml: '<p>Use the button below to choose a new password. The link is valid for one hour. If you didn\u2019t ask for this, you can ignore this email.</p>', ctaLabel: 'Choose a new password', ctaUrl: url }),
    });
  },
};
