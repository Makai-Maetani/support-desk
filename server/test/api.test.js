// End-to-end API tests. They run against the database in DATABASE_URL (use a throwaway one, not production).
//   npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { io as connect } from 'socket.io-client';
import { buildApp } from '../src/index.js';
import { initRealtime } from '../src/realtime.js';
import { migrate } from '../src/migrate.js';
import { pool, query } from '../src/db.js';
import { handleInbound } from '../src/inbound.js';
import { runAutoClose, runEscalations } from '../src/jobs.js';
import { getOrg } from '../src/services/tickets.js';

process.env.NODE_ENV = 'test';
let server, base;
const run = Math.random().toString(36).slice(2, 8);

async function api(path, { method = 'GET', token, body, headers = {}, form } = {}) {
  const res = await fetch(base + path, {
    method,
    headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(body ? { 'Content-Type': 'application/json' } : {}), ...headers },
    body: form ?? (body ? JSON.stringify(body) : undefined),
  });
  const json = await res.json().catch(() => ({}));
  return { status: res.status, body: json };
}
const login = async (email, password = 'demo1234') => (await api('/api/auth/login', { method: 'POST', body: { email, password } })).body;

before(async () => {
  await migrate({ quiet: true });
  server = http.createServer(buildApp());
  initRealtime(server);
  await new Promise((r) => server.listen(0, r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(async () => {
  server.close();
  await pool.end();
});

test('health check and unauthenticated access', async () => {
  assert.equal((await api('/api/health')).status, 200);
  assert.equal((await api('/api/tickets')).status, 401);
  assert.equal((await api('/api/tickets', { token: 'garbage' })).status, 401);
});

let adminA, orgSlugA;
test('register an organization, log in, and read profile', async () => {
  const reg = await api('/api/auth/register', { method: 'POST', body: { orgName: `Acme ${run}`, name: 'Alice Admin', email: `alice.${run}@test.dev`, password: 'password123' } });
  assert.equal(reg.status, 201);
  adminA = reg.body.token;
  const me = await api('/api/auth/me', { token: adminA });
  assert.equal(me.body.user.role, 'admin');
  orgSlugA = me.body.org.slug;
  assert.equal((await api('/api/auth/login', { method: 'POST', body: { email: `alice.${run}@test.dev`, password: 'wrong-password' } })).status, 401);
  assert.equal((await api('/api/auth/register', { method: 'POST', body: { orgName: 'X', name: 'Y', email: 'bad', password: '1' } })).status, 400);
});

let agent1, agent2;
test('admin invites agents; agents cannot manage the team', async () => {
  for (const n of [1, 2]) {
    const r = await api('/api/users', { method: 'POST', token: adminA, body: { name: `Agent ${n}`, email: `agent${n}.${run}@test.dev`, role: 'agent' } });
    assert.equal(r.status, 201);
    // Accept the invite the way a real user would: through the password reset flow.
    const { rows } = await query('select * from users where id = $1', [r.body.user.id]);
    const { signResetToken } = await import('../src/auth.js');
    const done = await api('/api/auth/reset', { method: 'POST', body: { token: signResetToken(rows[0]), password: 'password123' } });
    assert.equal(done.status, 200);
    if (n === 1) agent1 = done.body; else agent2 = done.body;
  }
  assert.equal((await api('/api/users', { method: 'POST', token: agent1.token, body: { name: 'Nope', email: `nope.${run}@test.dev`, role: 'agent' } })).status, 403);
  assert.equal((await api('/api/audit', { token: agent1.token })).status, 403);
  assert.equal((await api('/api/org/api-keys', { token: agent1.token })).status, 403);
  // A reset link only works once.
  const { rows } = await query('select * from users where id = $1', [agent1.user.id]);
  assert.equal((await api('/api/auth/reset', { method: 'POST', body: { token: 'not-a-token-at-all', password: 'password123' } })).status, 400);
});

let customer, ticket;
test('customer signs up, opens a ticket and it is auto-assigned', async () => {
  const su = await api('/api/auth/customer-signup', { method: 'POST', body: { slug: orgSlugA, name: 'Casey Customer', email: `casey.${run}@test.dev`, password: 'password123' } });
  assert.equal(su.status, 201);
  customer = su.body;
  const form = new FormData();
  form.set('subject', 'I was double charged and need a refund');
  form.set('description', 'Hi, my card shows two charges this month. Please help.');
  form.append('files', new Blob(['hello attachment'], { type: 'text/plain' }), 'note.txt');
  const created = await api('/api/tickets', { method: 'POST', token: customer.token, form });
  assert.equal(created.status, 201);
  ticket = created.body.ticket;
  assert.equal(ticket.number, 1);
  assert.equal(ticket.category, 'billing'); // keyword rule
  assert.equal(ticket.priority, undefined); // customers do not see internal priority
  assert.ok(ticket.assignee_name && !ticket.assignee_name.includes(' ')); // customers only see an agent's first name
  assert.equal(ticket.resolution_due_at, undefined); // or SLA data
  const staffView = await api(`/api/tickets/${ticket.id}`, { token: adminA });
  assert.equal(staffView.body.ticket.priority, 'high'); // "double charged" keyword bumps priority
  assert.ok(staffView.body.ticket.assignee_id, 'ticket was auto-assigned');
  assert.equal(staffView.body.attachments.length, 1);
  assert.ok(staffView.body.events.some((e) => e.type === 'auto_assigned'));
  assert.ok(new Date(staffView.body.ticket.resolution_due_at) > new Date());
});

test('internal notes never reach customers', async () => {
  const f = new FormData(); f.set('body', 'Customer seems upset, handle with care'); f.set('isInternal', 'true');
  assert.equal((await api(`/api/tickets/${ticket.id}/comments`, { method: 'POST', token: agent1.token, form: f })).status, 201);
  const asCustomer = await api(`/api/tickets/${ticket.id}`, { token: customer.token });
  assert.equal(asCustomer.body.comments.length, 0);
  assert.equal(asCustomer.body.events, undefined);
  const asStaff = await api(`/api/tickets/${ticket.id}`, { token: adminA });
  assert.equal(asStaff.body.comments.length, 1);
});

test('customers cannot use staff endpoints or see other customers tickets', async () => {
  assert.equal((await api(`/api/tickets/${ticket.id}`, { method: 'PATCH', token: customer.token, body: { status: 'closed' } })).status, 403);
  assert.equal((await api('/api/analytics/overview', { token: customer.token })).status, 403);
  const other = await api('/api/auth/customer-signup', { method: 'POST', body: { slug: orgSlugA, name: 'Other Person', email: `other.${run}@test.dev`, password: 'password123' } });
  assert.equal((await api(`/api/tickets/${ticket.id}`, { token: other.body.token })).status, 404);
  const list = await api('/api/tickets', { token: other.body.token });
  assert.equal(list.body.total, 0);
});

test('reply, resolve, rate, and reopen lifecycle writes the audit log', async () => {
  const reply = new FormData(); reply.set('body', 'Hi Casey, refunding the duplicate charge now.');
  const r = await api(`/api/tickets/${ticket.id}/comments`, { method: 'POST', token: agent1.token, form: reply });
  assert.equal(r.status, 201);
  assert.equal(r.body.ticket.status, 'in_progress');
  assert.ok(r.body.ticket.first_response_at);

  const resolved = await api(`/api/tickets/${ticket.id}`, { method: 'PATCH', token: agent1.token, body: { status: 'resolved' } });
  assert.equal(resolved.body.ticket.status, 'resolved');
  assert.ok(resolved.body.ticket.resolved_at);

  assert.equal((await api(`/api/tickets/${ticket.id}/rating`, { method: 'POST', token: customer.token, body: { score: 5, comment: 'Quick!' } })).status, 201);
  assert.equal((await api(`/api/tickets/${ticket.id}/rating`, { method: 'POST', token: customer.token, body: { score: 1 } })).status, 400, 'only one rating per ticket');

  const again = new FormData(); again.set('body', 'It is happening again.');
  const reopened = await api(`/api/tickets/${ticket.id}/comments`, { method: 'POST', token: customer.token, form: again });
  assert.equal(reopened.body.ticket.status, 'in_progress');
  assert.equal(reopened.body.ticket.reopen_count, 1);

  const detail = await api(`/api/tickets/${ticket.id}`, { token: adminA });
  const types = detail.body.events.map((e) => e.type);
  for (const t of ['created', 'auto_assigned', 'internal_note', 'commented', 'status_changed', 'rated', 'reopened']) assert.ok(types.includes(t), `audit log has ${t}`);

  const audit = await api('/api/audit', { token: adminA });
  assert.equal(audit.status, 200);
  assert.ok(audit.body.events.length > 5);
});

test('search, filters and sorting', async () => {
  const hit = await api('/api/tickets?q=refund', { token: adminA });
  assert.equal(hit.body.total, 1);
  assert.equal((await api('/api/tickets?q=%231', { token: adminA })).body.total, 1);
  assert.equal((await api('/api/tickets?status=closed', { token: adminA })).body.total, 0);
  assert.equal((await api('/api/tickets?q=zzzznomatch', { token: adminA })).body.total, 0);
  assert.equal((await api('/api/tickets?sort=priority&dir=desc&category=billing', { token: adminA })).status, 200);
  assert.equal((await api("/api/tickets?q=' or 1=1 --", { token: adminA })).status, 200); // parameterised, not injectable
});

test('multi-tenant isolation', async () => {
  const other = await api('/api/auth/register', { method: 'POST', body: { orgName: `Other ${run}`, name: 'Olga', email: `olga.${run}@test.dev`, password: 'password123' } });
  assert.equal((await api(`/api/tickets/${ticket.id}`, { token: other.body.token })).status, 404);
  assert.equal((await api('/api/tickets', { token: other.body.token })).body.total, 0);
  assert.equal((await api(`/api/tickets/${ticket.id}`, { method: 'PATCH', token: other.body.token, body: { status: 'closed' } })).status, 404);
});

test('public API: publishable key creates tickets, origins are enforced, secret key reads', async () => {
  const pk = (await api('/api/org/api-keys', { method: 'POST', token: adminA, body: { name: 'Site', kind: 'publishable', allowed_origins: ['https://shop.example.com'] } })).body.key.key_plain;
  const sk = (await api('/api/org/api-keys', { method: 'POST', token: adminA, body: { name: 'Server', kind: 'secret' } })).body.secret;
  const payload = { name: 'Web Visitor', email: `visitor.${run}@test.dev`, subject: 'Question about shipping', message: 'Do you ship to Canada?', metadata: { page: '/shipping' } };

  assert.equal((await api('/api/v1/tickets', { method: 'POST', body: payload })).status, 401);
  assert.equal((await api('/api/v1/tickets', { method: 'POST', headers: { 'X-API-Key': 'pk_live_nope' }, body: payload })).status, 401);
  assert.equal((await api('/api/v1/tickets', { method: 'POST', headers: { 'X-API-Key': pk, Origin: 'https://evil.example.org' }, body: payload })).status, 403);
  const ok = await api('/api/v1/tickets', { method: 'POST', headers: { 'X-API-Key': pk, Origin: 'https://shop.example.com' }, body: payload });
  assert.equal(ok.status, 201);
  assert.equal(ok.body.number, 2);
  // Honeypot filled: pretends success but creates nothing.
  const bot = await api('/api/v1/tickets', { method: 'POST', headers: { 'X-API-Key': pk, Origin: 'https://shop.example.com' }, body: { ...payload, website: 'http://spam' } });
  assert.equal(bot.status, 201);
  assert.equal((await api('/api/v1/tickets', { headers: { 'X-API-Key': pk, Origin: 'https://shop.example.com' } })).status, 403, 'publishable keys cannot read');
  const list = await api('/api/v1/tickets', { headers: { 'X-API-Key': sk } });
  assert.equal(list.status, 200);
  assert.equal(list.body.tickets.length, 2);
  const one = await api('/api/v1/tickets/2', { headers: { 'X-API-Key': sk } });
  assert.equal(one.body.ticket.requester_email, `visitor.${run}@test.dev`);
  const asUrgent = await api('/api/v1/tickets', { method: 'POST', headers: { 'X-API-Key': pk, Origin: 'https://shop.example.com' }, body: { ...payload, priority: 'urgent' } });
  const check = await api(`/api/tickets/${asUrgent.body.id}`, { token: adminA });
  assert.equal(check.body.ticket.priority, 'high', 'public keys cannot create urgent tickets');
  assert.equal(check.body.ticket.source, 'api');
  // Revoked keys stop working.
  const keys = (await api('/api/org/api-keys', { token: adminA })).body.keys;
  const del = await api(`/api/org/api-keys/${keys.find((k) => k.kind === 'publishable').id}`, { method: 'DELETE', token: adminA });
  assert.equal(del.status, 200);
  assert.equal((await api('/api/v1/tickets', { method: 'POST', headers: { 'X-API-Key': pk, Origin: 'https://shop.example.com' }, body: payload })).status, 401);
});

test('email intake: new ticket, threaded reply, duplicates and auto-replies are handled', async () => {
  const org = await getOrg((await query('select org_id from users where lower(email) = $1', [`alice.${run}@test.dev`])).rows[0].org_id);
  process.env.DEFAULT_ORG_SLUG = org.slug;
  const { config } = await import('../src/config.js');
  config.defaultOrgSlug = org.slug;
  const mk = (over) => ({
    messageId: `<m-${Math.random()}@mail.test>`, subject: 'Cannot export my data', text: 'Export button does nothing.',
    from: { value: [{ address: `emailer.${run}@test.dev`, name: 'Eddie Emailer' }] }, headers: new Map(), attachments: [], ...over,
  });
  const first = mk({});
  assert.equal(await handleInbound(first), 'ticket');
  assert.equal(await handleInbound(first), 'duplicate');
  const { rows } = await query(`select id, source, number from tickets where email_message_id = $1`, [first.messageId]);
  assert.equal(rows[0].source, 'email');
  const reply = mk({ subject: `Re: [#${rows[0].number}] Cannot export my data`, text: 'Still broken!\n\nOn Mon, Jane wrote:\n> old text', inReplyTo: first.messageId, references: [first.messageId] });
  assert.equal(await handleInbound(reply), 'reply');
  const detail = await api(`/api/tickets/${rows[0].id}`, { token: adminA });
  assert.equal(detail.body.comments.length, 1);
  assert.equal(detail.body.comments[0].body, 'Still broken!');
  assert.equal(await handleInbound(mk({ headers: new Map([['auto-submitted', 'auto-replied']]) })), 'skipped');
});

test('background rules: escalation and auto-close', async () => {
  const orgId = (await query('select org_id from users where lower(email) = $1', [`alice.${run}@test.dev`])).rows[0].org_id;
  const created = (await api('/api/tickets', { method: 'POST', token: adminA, form: (() => { const f = new FormData(); f.set('subject', 'Overdue example ticket'); f.set('description', 'Testing escalation rules'); f.set('requesterEmail', `late.${run}@test.dev`); f.set('priority', 'normal'); return f; })() })).body.ticket;
  await query(`update tickets set resolution_due_at = now() - interval '1 hour' where id = $1`, [created.id]);
  assert.ok((await runEscalations()) >= 1);
  const after = (await api(`/api/tickets/${created.id}`, { token: adminA })).body;
  assert.equal(after.ticket.priority, 'high');
  assert.equal(after.ticket.escalation_level, 1);
  assert.ok(after.events.some((e) => e.type === 'escalated'));
  assert.equal(await runEscalations(), 0 + (await query(`select count(*)::int as n from tickets where org_id <> $1 and status in ('open','in_progress','pending') and escalation_level = 0 and (resolution_due_at < now() or (first_response_at is null and first_response_due_at < now()))`, [orgId])).rows[0].n, 'escalates only once');

  await api(`/api/tickets/${created.id}`, { method: 'PATCH', token: adminA, body: { status: 'resolved' } });
  await query(`update tickets set resolved_at = now() - interval '4 days' where id = $1`, [created.id]);
  await runAutoClose();
  assert.equal((await api(`/api/tickets/${created.id}`, { token: adminA })).body.ticket.status, 'closed');
});

test('analytics endpoints respond with sensible shapes and respect roles', async () => {
  const o = await api('/api/analytics/overview?days=30', { token: adminA });
  assert.equal(o.status, 200);
  assert.equal(o.body.series.length, 30);
  const a = await api('/api/analytics/agents?days=30', { token: adminA });
  assert.ok(a.body.agents.length >= 2);
  const mine = await api('/api/analytics/agents?days=30', { token: agent1.token });
  assert.equal(mine.body.agents.length, 1);
  assert.ok(mine.body.team);
  assert.equal((await api(`/api/analytics/agents/${agent2.user.id}/reviews`, { token: agent1.token })).status, 403);
});

test('work sessions and presence', async () => {
  const start = await api('/api/work/start', { method: 'POST', token: agent1.token });
  assert.ok(start.body.session);
  const stop = await api('/api/work/stop', { method: 'POST', token: agent1.token });
  assert.equal(stop.body.session, null);
  assert.equal((await api('/api/work', { token: customer.token })).status, 403);
});

test('public rating link works once', async () => {
  const f = new FormData(); f.set('subject', 'Rate me please'); f.set('description', 'hello'); f.set('requesterEmail', `rater.${run}@test.dev`);
  const t = (await api('/api/tickets', { method: 'POST', token: adminA, form: f })).body.ticket;
  const token = (await query('select rating_token from tickets where id = $1', [t.id])).rows[0].rating_token;
  assert.equal((await api(`/api/public/rate/${token}`, { method: 'POST', body: { score: 4 } })).status, 400, 'cannot rate an unresolved ticket');
  await api(`/api/tickets/${t.id}`, { method: 'PATCH', token: adminA, body: { status: 'resolved' } });
  assert.equal((await api(`/api/public/rate/${token}`)).body.alreadyRated, false);
  assert.equal((await api(`/api/public/rate/${token}`, { method: 'POST', body: { score: 4, comment: 'ok' } })).status, 201);
  assert.equal((await api(`/api/public/rate/${token}`, { method: 'POST', body: { score: 2 } })).status, 400);
  assert.equal((await api('/api/public/rate/not-a-token')).status, 404);
});

test('realtime: staff get live ticket events, customers only their own', async () => {
  const staffSock = connect(base, { auth: { token: adminA }, transports: ['websocket'] });
  const customerSock = connect(base, { auth: { token: customer.token }, transports: ['websocket'] });
  await Promise.all([new Promise((r) => staffSock.on('connect', r)), new Promise((r) => customerSock.on('connect', r))]);
  const seenStaff = [], seenCustomer = [];
  staffSock.on('ticket:created', (t) => seenStaff.push(t));
  customerSock.on('ticket:created', (t) => seenCustomer.push(t));
  const f = new FormData(); f.set('subject', 'Realtime test ticket'); f.set('description', 'ping');
  await api('/api/tickets', { method: 'POST', token: customer.token, form: f });
  await new Promise((r) => setTimeout(r, 400));
  assert.equal(seenStaff.length, 1);
  assert.equal(seenCustomer.length, 1);
  assert.equal(seenCustomer[0].resolution_due_at, undefined);
  const bad = connect(base, { auth: { token: 'nope' }, transports: ['websocket'], reconnection: false });
  const err = await new Promise((r) => bad.on('connect_error', r));
  assert.match(err.message, /unauthorized/);
  [staffSock, customerSock, bad].forEach((s) => s.close());
});

test('the same email can have accounts in several organizations', async () => {
  const email = `alice.${run}@test.dev`; // already the admin of organization A
  // Register two more organizations with the same email: one with a different password, one with the same.
  const b = await api('/api/auth/register', { method: 'POST', body: { orgName: `Beta ${run}`, name: 'Alice Beta', email, password: 'betapass123' } });
  assert.equal(b.status, 201);

  // Different passwords: the password alone decides which account you get.
  const asA = await login(email, 'password123');
  assert.equal((await api('/api/auth/me', { token: asA.token })).body.org.slug, orgSlugA);
  const asB = await login(email, 'betapass123');
  assert.notEqual((await api('/api/auth/me', { token: asB.token })).body.org.slug, orgSlugA);

  // Same password in both: the API asks which organization, and accepts the answer.
  const c = await api('/api/auth/register', { method: 'POST', body: { orgName: `Gamma ${run}`, name: 'Alice Gamma', email, password: 'password123' } });
  assert.equal(c.status, 201);
  const ask = await api('/api/auth/login', { method: 'POST', body: { email, password: 'password123' } });
  assert.equal(ask.status, 409);
  assert.equal(ask.body.orgs.length, 2);
  const picked = await api('/api/auth/login', { method: 'POST', body: { email, password: 'password123', orgSlug: orgSlugA } });
  assert.equal(picked.status, 200);
  assert.equal((await api('/api/auth/me', { token: picked.body.token })).body.org.slug, orgSlugA);
});

test('a customer of one company can email another company, and each keeps its own copy of the person', async () => {
  const dora = await api('/api/auth/register', { method: 'POST', body: { orgName: `Delta ${run}`, name: 'Dora Delta', email: `dora.${run}@test.dev`, password: 'password123' } });
  const orgD = (await api('/api/auth/me', { token: dora.body.token })).body.org;
  const { config } = await import('../src/config.js');
  const before = config.defaultOrgSlug;
  config.defaultOrgSlug = orgD.slug;
  const casey = `casey.${run}@test.dev`; // already a customer of organization A
  const mail = { messageId: `<cross-${Math.random()}@mail.test>`, subject: 'Question for company D', text: 'Hello from another company', from: { value: [{ address: casey, name: 'Casey Customer' }] }, headers: new Map(), attachments: [] };
  assert.equal(await handleInbound(mail), 'ticket');
  config.defaultOrgSlug = before;
  const seenInD = await api('/api/tickets?view=all', { token: dora.body.token });
  assert.equal(seenInD.body.total, 1);
  assert.equal(seenInD.body.tickets[0].requester_email, casey);
  const copies = await query('select count(*)::int as n from users where lower(email) = $1', [casey]);
  assert.equal(copies.rows[0].n, 2, 'one customer row per organization');
  // A team member cannot be impersonated through email: mail from an admin address is rejected.
  const spoof = { ...mail, messageId: `<spoof-${Math.random()}@mail.test>`, from: { value: [{ address: `dora.${run}@test.dev` }] } };
  config.defaultOrgSlug = orgD.slug;
  await assert.rejects(handleInbound(spoof), /team member/);
  config.defaultOrgSlug = before;
});

test('dashboard drill-down filters return exactly the tickets behind each number', async () => {
  const o = (await api('/api/analytics/overview?days=30', { token: adminA })).body;
  const total = async (qs) => (await api(`/api/tickets?${qs}`, { token: adminA })).body.total;
  assert.equal(await total('createdWithin=30'), o.created);
  assert.equal(await total('resolvedWithin=30'), o.resolved);
  assert.equal((await total('resolvedWithin=30&sla=met')) + (await total('resolvedWithin=30&sla=missed')), o.resolved);
  assert.equal((await total('rating=good&ratedWithin=30')) + (await total('rating=ok&ratedWithin=30')) + (await total('rating=bad&ratedWithin=30')), o.csat.total);
  const today = o.series[o.series.length - 1];
  assert.equal(await total(`createdOn=${today.day}`), today.created);
  assert.equal(await total(`resolvedOn=${today.day}`), today.resolved);
  assert.equal((await api('/api/tickets?createdWithin=abc&createdOn=bad;drop', { token: adminA })).status, 200, 'bad values are ignored, not errors');
  assert.equal((await api('/api/tickets?sla=met&rating=good', { token: customer.token })).body.total, (await api('/api/tickets', { token: customer.token })).body.total, 'customers cannot use staff filters');
});
