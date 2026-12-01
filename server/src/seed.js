// Fills the database with a believable demo organization ("Northwind Support") so the dashboard,
// performance page and audit log have something real to show. Safe to re-run: it replaces the demo org.
//   npm run seed

import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';
import pg from 'pg';
import { config } from './config.js';
import { migrate } from './migrate.js';
import { DEFAULT_SETTINGS, orgSettings } from './services/tickets.js';

const DEMO_PASSWORD = process.env.DEMO_PASSWORD || 'demo1234';
const NOW = Date.now();
const MIN = 60000, HOUR = 3600000, DAY = 86400000;

// Deterministic randomness: the same data every run, which makes screenshots and bugs reproducible.
let seedState = 20260101;
function R() {
  seedState |= 0; seedState = (seedState + 0x6d2b79f5) | 0;
  let t = Math.imul(seedState ^ (seedState >>> 15), 1 | seedState);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}
const rnd = (a, b) => a + (b - a) * R();
const pick = (arr) => arr[Math.floor(R() * arr.length)];
const gauss = () => Math.sqrt(-2 * Math.log(1 - R())) * Math.cos(2 * Math.PI * R());
const lognormal = (mean, sigma) => mean * Math.exp(sigma * gauss() - (sigma * sigma) / 2);
function weighted(pairs) {
  const total = pairs.reduce((s, [, w]) => s + w, 0);
  let r = R() * total;
  for (const [v, w] of pairs) { if ((r -= w) <= 0) return v; }
  return pairs[0][0];
}

const STAFF = [
  { key: 'dana', name: 'Dana Whitfield', email: 'dana@northwind.test', role: 'admin', categories: [] },
  { key: 'marcus', name: 'Marcus Lee', email: 'marcus@northwind.test', role: 'agent', categories: ['technical', 'account'], fr: 25, res: 240, reopen: 0.03, ratings: [[5, 62], [4, 28], [3, 7], [2, 3]], hours: 8.2 },
  { key: 'sofia', name: 'Sofia Ramirez', email: 'sofia@northwind.test', role: 'agent', categories: ['billing', 'account'], fr: 45, res: 360, reopen: 0.05, ratings: [[5, 50], [4, 35], [3, 10], [2, 4], [1, 1]], hours: 7.6 },
  { key: 'tomas', name: 'Tomás Okafor', email: 'tomas@northwind.test', role: 'agent', categories: ['general', 'feature_request'], fr: 170, res: 1500, reopen: 0.14, ratings: [[5, 18], [4, 24], [3, 26], [2, 19], [1, 13]], hours: 7.1 },
  { key: 'hannah', name: 'Hannah Petersen', email: 'hannah@northwind.test', role: 'agent', categories: ['technical'], fr: 90, res: 800, reopen: 0.08, ratings: [[5, 30], [4, 30], [3, 24], [2, 10], [1, 6]], hours: 5.2 },
];

const CUSTOMERS = [
  { name: 'Priya Nair', email: 'priya@example.test', password: true },
  { name: 'Jordan Blake', email: 'jordan.blake@example.test' },
  { name: 'Elena Kowalski', email: 'elena.k@example.test' },
  { name: 'Mateo Alvarez', email: 'mateo@example.test' },
  { name: 'Amara Osei', email: 'amara.osei@example.test' },
  { name: 'Liam Chen', email: 'liam.chen@example.test' },
  { name: 'Hana Yoshida', email: 'hana@example.test' },
  { name: 'Noah Fischer', email: 'noah.fischer@example.test' },
  { name: 'Chloe Dubois', email: 'chloe.d@example.test' },
  { name: 'Ravi Patel', email: 'ravi.patel@example.test' },
  { name: 'Grace Mwangi', email: 'grace@example.test' },
  { name: 'Oliver Grant', email: 'oliver.grant@example.test' },
  { name: 'Sienna Rossi', email: 'sienna@example.test' },
  { name: 'Tyler Brooks', email: 'tyler.brooks@example.test' },
];

const T = (category, subject, body, priority) => ({ category, subject, body, priority });
const TEMPLATES = [
  T('billing', 'Charged twice for my October invoice', "Hi, I noticed two charges of $49 on my card for October. Could you refund one of them? The order reference ends in 4417."),
  T('billing', 'Need receipts for my expense report', 'Could you send me PDF receipts for the last three months? My finance team needs them by Friday.'),
  T('billing', 'How do I update my credit card?', "My card expired and I can't find where to change the payment method. Where is that setting?"),
  T('billing', 'Refund request for the annual plan', 'I upgraded to the annual plan by mistake yesterday and would like to go back to monthly billing. Is a refund possible?'),
  T('billing', 'Invoice shows the wrong company name', 'Our invoices list the old company name. Can you update it to "Brightside Studio LLC" and reissue the last one?'),
  T('account', "Can't log in after changing my email", 'I changed my email address last week and now the login page says my account does not exist. I still have the old inbox.', 'high'),
  T('account', "Two-factor codes aren't arriving", "I'm not getting the SMS code when I try to sign in. I've waited ten minutes and tried three times."),
  T('account', 'Please delete my account and data', 'I would like my account and all associated data deleted. Please confirm once it is done.'),
  T('account', 'How do I add a teammate to my workspace?', "We just hired someone and I can't figure out how to give them access. Is there a seat limit on my plan?"),
  T('account', 'Locked out after too many attempts', "I mistyped my password a few times and now I'm locked out. I have a client demo in an hour.", 'high'),
  T('technical', 'Dashboard stuck on the loading spinner', 'Since this morning the dashboard just shows a spinner. I tried Chrome and Firefox and cleared my cache.'),
  T('technical', 'CSV export is missing the last column', 'When I export my report to CSV the "Region" column is cut off. It was fine last week.'),
  T('technical', 'Getting a 500 error when saving settings', 'Every time I click Save on the notification settings page I get "500 Internal Server Error".'),
  T('technical', 'Mobile app crashes when I open notifications', 'On my iPhone the app closes immediately when I tap the bell icon. Version 4.2.1, iOS 17.'),
  T('technical', 'Slack integration stopped posting', "Our #alerts channel hasn't received any messages since Tuesday even though alerts are firing in the app."),
  T('technical', 'Search results are very slow today', 'Searching for anything takes 15-20 seconds to return. It is normally instant.'),
  T('technical', 'Our whole team sees a blank page', 'Production is down for everyone on our team since 9am. The app loads a white page and the console shows a failed request.', 'urgent'),
  T('technical', 'Webhook deliveries are failing with timeouts', 'Our endpoint returns 200 within a second, but your dashboard says deliveries are timing out. Example event id evt_81f2.'),
  T('feature_request', 'Dark mode for the dashboard?', 'I work late and the dashboard is very bright. Any plans for a dark theme?', 'low'),
  T('feature_request', 'Would be great to schedule weekly reports', 'I send the same report to my team every Monday. Could the app email it automatically?', 'low'),
  T('feature_request', 'Bulk edit for tags please', 'I have 300 items to retag and doing it one by one is painful. A bulk edit option would save hours.', 'low'),
  T('feature_request', 'Can you add SSO with Okta?', 'Our security team requires SSO. Do you support Okta, or is it on the roadmap?'),
  T('general', 'Question about your data retention policy', 'How long do you keep our data after we cancel? Our compliance team is asking.'),
  T('general', 'Do you offer discounts for nonprofits?', "We're a small nonprofit running on donations. Is there a discounted plan available?", 'low'),
  T('general', 'Where can I find the API documentation?', "I'm looking for the REST API docs and rate limits. The link in the footer goes to a 404."),
  T('general', 'Can I get a demo for my team of 40?', 'We are evaluating tools for a team of about 40. Could someone walk us through the admin features?'),
  T('general', 'Feedback on the new onboarding flow', "I just went through onboarding. It was mostly smooth, but step 3 asked for information I didn't have yet."),
];

const AGENT_REPLIES = [
  "Hi {c}, thanks for reaching out. I'm looking into this now and will update you shortly.",
  'Thanks {c}. Could you tell me which browser you are using and roughly when this started? That will help me narrow it down.',
  "Hello {c}, I can see what happened on our side. I'm working on a fix and will confirm as soon as it's done.",
  "Hi {c}, I've checked your account and found the cause. Give me a few minutes to correct it.",
  'Thanks for the details, {c}. I have passed this to the right person and I am following it myself.',
];
const PENDING_ASKS = [
  'Could you send a screenshot of what you see on your end? It will help me confirm the cause.',
  'Can you confirm the email address on the account so I can double check the right one?',
  'Does this still happen if you try in a private window? Let me know and I will go from there.',
];
const CUSTOMER_FOLLOWUPS = [
  "Thanks, I'm on Chrome 126 and it started around 9am.",
  'Just tried again and I get the same result.',
  'Sorry for the delay. Here is the information you asked for.',
  'Yes, still the same on my side. The screenshot is attached.',
];
const RESOLUTIONS = [
  'All fixed on our end. Please refresh and let me know if anything still looks off.',
  "I've issued the refund. It should show up in 3-5 business days. Anything else I can help with?",
  "That's working again now. Sorry for the trouble!",
  "I've updated your account. You should see the change right away.",
  'Good question. The steps are under Settings > Team > Invite. Let me know if you get stuck.',
  'Done! I also added a note to your account so this does not happen again.',
];
const INTERNAL_NOTES = [
  'Checked the logs: timeout from the billing provider around 09:14 UTC.',
  'Customer is on the annual plan, refund is within policy.',
  'If this happens again I will escalate to engineering.',
  'Looks similar to a ticket from last week. Same root cause I think.',
  'Waiting on engineering to confirm the deploy that fixed this.',
];
const REOPEN_MESSAGES = ['Hmm, it is happening again today.', 'This did not fully fix it, one part is still broken.', 'It worked for a day but now it is back.'];
const GOOD_RATING_COMMENTS = ['Fast and friendly, thank you!', 'Sorted in minutes.', 'Really clear explanation.', 'Great help, thanks!', null, null, null];
const OK_RATING_COMMENTS = ['Got there in the end.', null, null];
const BAD_RATING_COMMENTS = ['Took too long to get a reply.', 'I had to explain the problem three times.', 'The issue came back after a day.', 'Felt like nobody was reading my messages.'];

const firstName = (name) => name.split(' ')[0];
const ESCALATE = { low: 'normal', normal: 'high', high: 'urgent', urgent: 'urgent' };
const SLA_FALLBACK = orgSettings({ settings: DEFAULT_SETTINGS }).sla;

function buildTicket(staffByKey, customers) {
  const tpl = pick(TEMPLATES);
  const customer = pick(customers);
  const source = customer.password ? 'web' : weighted([['web', 30], ['email', 45], ['api', 25]]);
  let priority = tpl.priority || weighted([['low', 20], ['normal', 52], ['high', 20], ['urgent', 8]]);

  const mix = {
    technical: [['marcus', 45], ['sofia', 12], ['tomas', 25], ['hannah', 18]],
    billing: [['sofia', 50], ['tomas', 20], ['marcus', 15], ['hannah', 15]],
    account: [['marcus', 38], ['sofia', 30], ['tomas', 17], ['hannah', 15]],
  }[tpl.category] || [['tomas', 35], ['sofia', 25], ['marcus', 20], ['hannah', 20]];
  const agent = staffByKey[weighted(mix)];

  // More tickets on weekdays; a few land in the last couple of hours so some are still unanswered.
  let created = NOW - Math.pow(R(), 1.35) * 45 * DAY;
  while ([0, 6].includes(new Date(created).getUTCDay()) && R() < 0.7) created -= DAY;
  created = Math.floor(created);
  const unassigned = NOW - created < 2 * HOUR && R() < 0.35;

  const speed = { urgent: 0.4, high: 0.7, normal: 1, low: 1.7 }[priority];
  const ev = [];
  const comments = [];
  const requester = customer;
  const addEv = (type, at, actor, from, to, meta = {}) => ev.push({ type, at, actor, from, to, meta });
  addEv('created', created, requester, null, null, { source, priority, category: tpl.category });

  let status = 'open', firstResponse = null, resolvedAt = null, closedAt = null, reopen = 0, escalation = 0;
  let firstResolvedAt = null;
  let assignee = null;
  if (!unassigned) {
    assignee = agent;
    addEv('auto_assigned', created + 15000, null, null, agent.id, { strategy: 'least_loaded' });
  }

  let done = false;
  const step = (at, fn) => {
    if (done || !assignee || at > NOW) { done = true; return false; }
    fn(at);
    return true;
  };
  const agentSays = (at, body, internal = false) => comments.push({ author: assignee, body, internal, at });
  const customerSays = (at, body) => comments.push({ author: requester, body, internal: false, at });
  const move = (at, actor, from, to) => { addEv('status_changed', at, actor, from, to); status = to; };

  let cursor = created;
  if (assignee) {
    const frAt = created + assignee.fr * speed * lognormal(1, 0.7) * MIN;
    step(frAt, (at) => {
      firstResponse = at; cursor = at;
      agentSays(at, pick(AGENT_REPLIES).replace('{c}', firstName(requester.name)));
      addEv('commented', at, assignee, null, null, { via: 'web' });
      move(at, assignee, 'open', 'in_progress');
    });
  }
  if (!done && R() < 0.35) {
    const askAt = cursor + rnd(10, 60) * MIN;
    step(askAt, (at) => { cursor = at; agentSays(at, pick(PENDING_ASKS)); addEv('commented', at, assignee, null, null, { via: 'web' }); move(at, assignee, 'in_progress', 'pending'); });
    const backAt = cursor + rnd(30, 600) * MIN;
    step(backAt, (at) => { cursor = at; customerSays(at, pick(CUSTOMER_FOLLOWUPS)); addEv('commented', at, requester, null, null, { via: source === 'email' ? 'email' : 'web' }); move(at, requester, 'pending', 'in_progress'); });
  }
  if (!done && R() < 0.4) {
    const noteAt = cursor + rnd(5, 90) * MIN;
    step(noteAt, (at) => { cursor = at; agentSays(at, pick(INTERNAL_NOTES), true); addEv('internal_note', at, assignee, null, null, { via: 'web' }); });
  }

  // A few tickets stall with the slower agents, which is what lets the escalation rule show up in the data.
  const stalls = ['tomas', 'hannah'].includes(assignee?.key) && R() < 0.11;
  if (!done && !stalls) {
    const resAt = cursor + assignee.res * speed * lognormal(1, 0.6) * MIN;
    step(resAt, (at) => {
      cursor = at; resolvedAt = at; firstResolvedAt = at;
      agentSays(at, pick(RESOLUTIONS)); addEv('commented', at, assignee, null, null, { via: 'web' });
      move(at, assignee, 'in_progress', 'resolved');
    });
    if (resolvedAt && R() < assignee.reopen) {
      const backAt = resolvedAt + rnd(1, 30) * HOUR;
      step(backAt, (at) => {
        customerSays(at, pick(REOPEN_MESSAGES)); addEv('commented', at, requester, null, null, { via: 'web' });
        addEv('reopened', at, requester); move(at, requester, 'resolved', 'in_progress');
        reopen = 1; resolvedAt = null; cursor = at;
      });
      const again = cursor + rnd(20, 240) * MIN;
      step(again, (at) => {
        cursor = at; resolvedAt = at;
        agentSays(at, 'Thanks for flagging that. I found the cause and fixed it properly this time.'); addEv('commented', at, assignee, null, null, { via: 'web' });
        move(at, assignee, 'in_progress', 'resolved');
      });
    }
  }

  // Escalation fires the first time a ticket is still open past its deadline.
  let finalPriority = priority;
  const dueMin = SLA_FALLBACK[priority].resolution;
  const dueAt = created + dueMin * MIN;
  const endOfLife = firstResolvedAt ?? NOW;
  if (endOfLife > dueAt && !unassigned) {
    const at = dueAt + 60000;
    finalPriority = ESCALATE[priority];
    if (finalPriority !== priority) addEv('priority_changed', at, null, priority, finalPriority);
    addEv('escalated', at, null, priority, finalPriority, { reason: 'The resolution deadline passed' });
    escalation = 1;
  }

  let rating = null;
  if (status === 'resolved' && resolvedAt) {
    const autoCloseAt = resolvedAt + 3 * DAY;
    if (R() < 0.72) {
      const at = resolvedAt + rnd(1, 40) * HOUR;
      if (at <= NOW) {
        const score = weighted(assignee.ratings);
        const comment = score >= 4 ? pick(GOOD_RATING_COMMENTS) : score === 3 ? pick(OK_RATING_COMMENTS) : pick(BAD_RATING_COMMENTS);
        rating = { at, score, comment };
        addEv('rated', at, requester, null, score);
      }
    }
    if (autoCloseAt <= NOW) {
      closedAt = autoCloseAt;
      addEv('status_changed', autoCloseAt, null, 'resolved', 'closed');
      addEv('auto_closed', autoCloseAt, null);
      status = 'closed';
    }
  }

  const sla = SLA_FALLBACK[finalPriority];
  const times = [...ev.map((e) => e.at), ...comments.map((c) => c.at)];
  return {
    customer, source, subject: tpl.subject, description: tpl.body, category: tpl.category, priority: finalPriority,
    status, assignee, created, firstResponse, resolvedAt, closedAt, reopen, escalation,
    frDue: created + sla.first_response * MIN, resDue: created + sla.resolution * MIN,
    updated: Math.max(...times), ev, comments, rating,
  };
}

async function insertMany(client, table, cols, rows) {
  for (let i = 0; i < rows.length; i += 200) {
    const chunk = rows.slice(i, i + 200);
    const params = [];
    const values = chunk.map((row) => `(${row.map((v) => { params.push(v); return `$${params.length}`; }).join(',')})`);
    await client.query(`insert into ${table} (${cols.join(',')}) values ${values.join(',')}`, params);
  }
}

async function main() {
  if (!config.databaseUrl) throw new Error('DATABASE_URL is not set.');
  await migrate({ quiet: true });
  const client = new pg.Client({ connectionString: config.directDatabaseUrl });
  await client.connect();
  const hash = await bcrypt.hash(DEMO_PASSWORD, 10);
  try {
    await client.query('begin');
    await client.query(`delete from organizations where slug = 'northwind'`);
    await client.query(`delete from users where lower(email) = any($1)`, [[...STAFF, ...CUSTOMERS].map((u) => u.email)]);
    const org = (await client.query(
      `insert into organizations (name, slug, settings) values ('Northwind Support', 'northwind', $1) returning id`, [DEFAULT_SETTINGS])).rows[0];

    const staffByKey = {};
    for (const s of STAFF) {
      const { rows } = await client.query(
        `insert into users (org_id, email, name, password_hash, role, categories, created_at) values ($1,$2,$3,$4,$5,$6,$7) returning id`,
        [org.id, s.email, s.name, hash, s.role, s.categories, new Date(NOW - 80 * DAY)]);
      staffByKey[s.key] = { ...s, id: rows[0].id };
    }
    const customers = [];
    for (const c of CUSTOMERS) {
      const { rows } = await client.query(
        `insert into users (org_id, email, name, password_hash, role, created_at) values ($1,$2,$3,$4,'customer',$5) returning id`,
        [org.id, c.email, c.name, c.password ? hash : null, new Date(NOW - 60 * DAY)]);
      customers.push({ ...c, id: rows[0].id });
    }
    const agents = Object.values(staffByKey).filter((s) => s.role === 'agent');
    // Give Priya, the demo customer with a login, a few tickets of her own.
    const built = Array.from({ length: 140 }, () => buildTicket(staffByKey, customers));
    built.sort((a, b) => a.created - b.created);

    let attachCount = 0;
    for (let i = 0; i < built.length; i++) {
      const t = built[i];
      const number = i + 1;
      const { rows } = await client.query(
        `insert into tickets (org_id, number, subject, description, status, priority, category, source, requester_id, assignee_id,
           first_response_due_at, resolution_due_at, first_response_at, resolved_at, closed_at, escalation_level, reopen_count,
           rating_token, email_message_id, metadata, created_at, updated_at)
         values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22) returning id`,
        [org.id, number, t.subject, t.description, t.status, t.priority, t.category, t.source, t.customer.id, t.assignee?.id ?? null,
          new Date(t.frDue), new Date(t.resDue), t.firstResponse && new Date(t.firstResponse), t.resolvedAt && new Date(t.resolvedAt),
          t.closedAt && new Date(t.closedAt), t.escalation, t.reopen, crypto.randomBytes(18).toString('hex'),
          t.source === 'email' ? `<seed-${number}@mail.example.test>` : null,
          t.source === 'api' ? { page: pick(['/pricing', '/dashboard', '/checkout', '/settings']), browser: pick(['Chrome 126', 'Safari 17', 'Firefox 127']) } : {},
          new Date(t.created), new Date(t.updated)]);
      const id = rows[0].id;
      t.ev.sort((a, b) => a.at - b.at);
      await insertMany(client, 'ticket_events', ['ticket_id', 'org_id', 'actor_id', 'type', 'from_value', 'to_value', 'meta', 'created_at'],
        t.ev.map((e) => [id, org.id, e.actor?.id ?? null, e.type, e.from == null ? null : String(e.from), e.to == null ? null : String(e.to), e.meta, new Date(e.at)]));
      if (t.comments.length) {
        await insertMany(client, 'comments', ['ticket_id', 'author_id', 'body', 'is_internal', 'via', 'created_at'],
          t.comments.map((c) => [id, c.author.id, c.body, c.internal, c.author.role === 'customer' && t.source === 'email' ? 'email' : 'web', new Date(c.at)]));
      }
      if (t.rating) {
        await client.query('insert into csat_ratings (ticket_id, org_id, agent_id, score, comment, created_at) values ($1,$2,$3,$4,$5,$6)',
          [id, org.id, t.assignee.id, t.rating.score, t.rating.comment, new Date(t.rating.at)]);
      }
      if (t.category === 'technical' && attachCount < 4) {
        attachCount++;
        const log = Buffer.from(`2026-11-02T09:14:07Z ERROR request failed status=500 path=/api/settings\n2026-11-02T09:14:08Z WARN retrying (1/3)\n`);
        await client.query(
          `insert into attachments (ticket_id, uploader_id, filename, mime_type, size, data) values ($1,$2,'error-log.txt','text/plain',$3,$4)`,
          [id, t.customer.id, log.length, log]);
      }
    }
    await client.query('update organizations set ticket_counter = $2 where id = $1', [org.id, built.length]);

    // Clock-in history so "hours worked" has data. Marcus and Sofia are clocked in right now.
    const sessions = [];
    for (const a of agents) {
      for (let d = 1; d <= 45; d++) {
        const day = new Date(NOW - d * DAY);
        if ([0, 6].includes(day.getUTCDay())) continue;
        if (a.key === 'hannah' && R() < 0.4) continue; // part-time
        const start = new Date(Date.UTC(day.getUTCFullYear(), day.getUTCMonth(), day.getUTCDate(), 15, 0, 0) + rnd(-40, 50) * MIN);
        const end = new Date(start.getTime() + (a.hours + rnd(-0.7, 0.7)) * HOUR);
        sessions.push([a.id, start, end]);
      }
    }
    await insertMany(client, 'work_sessions', ['user_id', 'started_at', 'ended_at'], sessions);
    await insertMany(client, 'work_sessions', ['user_id', 'started_at'], [
      [staffByKey.marcus.id, new Date(NOW - 3.2 * HOUR)], [staffByKey.sofia.id, new Date(NOW - 2.1 * HOUR)],
    ]);

    const pk = 'pk_live_' + crypto.randomBytes(24).toString('hex');
    await client.query(
      `insert into api_keys (org_id, name, kind, key_prefix, key_hash, key_plain) values ($1,'Demo website widget','publishable',$2,$3,$4)`,
      [org.id, pk.slice(0, 12), crypto.createHash('sha256').update(pk).digest('hex'), pk]);
    await client.query('commit');

    console.log(`\nSeeded Northwind Support: ${built.length} tickets, ${customers.length} customers, ${STAFF.length} staff.\n`);
    console.log('Demo logins (password for all: ' + DEMO_PASSWORD + ')');
    console.log('  admin     dana@northwind.test');
    console.log('  agent     marcus@northwind.test   (also sofia@, tomas@, hannah@)');
    console.log('  customer  priya@example.test\n');
    console.log('Publishable key for the widget demo:\n  ' + pk + '\n');
  } catch (err) {
    await client.query('rollback').catch(() => {});
    throw err;
  } finally {
    await client.end();
  }
}

main().catch((err) => { console.error('Seed failed:', err); process.exit(1); });
