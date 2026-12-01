// Tests your Gmail settings without starting the whole app:   npm run check:email
// It tries to log in to SMTP (sending) and IMAP (reading) and tells you what went wrong in plain words.
import nodemailer from 'nodemailer';
import { ImapFlow } from 'imapflow';
import { config, emailEnabled, inboundEnabled } from './config.js';

const ok = (m) => console.log(`  OK    ${m}`);
const bad = (m) => console.log(`  FAIL  ${m}`);
const hint = (err) => {
  const msg = String(err.message || err);
  if (/535|Invalid login|AUTHENTICATIONFAILED|Application-specific password|Invalid credentials/i.test(msg + (err.response || '')))
    return 'Gmail rejected the login. Use a 16-character App Password (Google Account > Security > 2-Step Verification > App passwords), not your normal password.';
  if (/ENOTFOUND|ECONNREFUSED|ETIMEDOUT/i.test(msg)) return 'Could not reach the mail server. Check your internet connection or firewall.';
  if (/IMAP.*disabled|not enabled/i.test(msg)) return 'IMAP is turned off. In Gmail: Settings > See all settings > Forwarding and POP/IMAP > Enable IMAP.';
  return msg;
};

if (config.brevoApiKey) {
  console.log('\nSending (Brevo API)');
  const headers = { 'api-key': config.brevoApiKey, Accept: 'application/json', 'Content-Type': 'application/json' };
  try {
    const acct = await fetch(`${config.brevoUrl}/v3/account`, { headers });
    if (!acct.ok) throw new Error(acct.status === 401 ? 'Brevo says the API key is not valid. Generate a new one under SMTP & API.' : `Brevo returned ${acct.status}`);
    ok('API key accepted');
    const senders = await (await fetch(`${config.brevoUrl}/v3/senders`, { headers })).json();
    const mine = (senders.senders || []).find((s) => s.email.toLowerCase() === config.mailFrom.toLowerCase());
    if (!config.mailFrom) bad('MAIL_FROM is not set. Put your verified sender address in server/.env');
    else if (!mine) bad(`${config.mailFrom} is not a sender in Brevo yet. Add it under Senders and click the link Brevo emails you.`);
    else if (!mine.active) bad(`${config.mailFrom} is in Brevo but not verified. Click the verification link Brevo emailed you.`);
    else {
      ok(`sender ${config.mailFrom} is verified`);
      const { sendNow } = await import('./email.js');
      await sendNow({ to: config.mailFrom, subject: 'Support Desk test email', text: 'If you can read this, outgoing email through Brevo works.' });
      ok('test email sent to yourself (it may take a minute and can land in spam)');
    }
  } catch (err) { bad(hint(err)); }
} else {
console.log('\nSending (SMTP)');
if (!emailEnabled()) bad('SMTP_USER / SMTP_PASS are not set in server/.env');
else {
  try {
    const t = nodemailer.createTransport({ host: config.smtp.host, port: config.smtp.port, secure: config.smtp.port === 465, auth: { user: config.smtp.user, pass: config.smtp.pass } });
    await t.verify();
    ok(`logged in as ${config.smtp.user}`);
    await t.sendMail({ from: `"Support Desk" <${config.smtp.user}>`, to: config.smtp.user, subject: 'Support Desk test email', text: 'If you can read this, outgoing email works.' });
    ok('test email sent to yourself (check the inbox in a moment)');
  } catch (err) { bad(hint(err)); }
}
}

console.log('\nReading (IMAP)');
if (!inboundEnabled()) bad('IMAP_USER / IMAP_PASS (or the SMTP ones) are not set in server/.env');
else {
  const client = new ImapFlow({ host: config.imap.host, port: config.imap.port, secure: true, auth: { user: config.imap.user, pass: config.imap.pass }, logger: false });
  try {
    await client.connect();
    const lock = await client.getMailboxLock('INBOX');
    try {
      const unseen = (await client.search({ seen: false })) || [];
      ok(`logged in, inbox opened, ${unseen.length} unread message(s)`);
    } finally { lock.release(); }
    const [local, domain] = config.imap.user.split('@');
    console.log(`\n  Customers can email ${config.imap.user}`);
    console.log(`  or ${local}+<org-slug>@${domain} to reach a specific organization.`);
  } catch (err) { bad(hint(err)); }
  finally { await client.logout().catch(() => {}); }
}
console.log('');
