import { useEffect, useState } from 'react';
import { Link, useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { BellRing, CheckCircle2, Clock3, Code2, LineChart, Mail, Wand2 } from 'lucide-react';
import { api } from '../api.js';
import { useAuth } from '../auth.jsx';
import { Avatar, Badge, PageLoading, Stars, ThemeToggle } from '../ui.jsx';
import { CATEGORIES, CATEGORY_LABEL } from '../lib.js';

export const LogoMark = ({ size = 30 }) => (
  <svg width={size} height={size} viewBox="0 0 64 64" aria-hidden="true">
    <rect width="64" height="64" rx="16" fill="var(--iris)" />
    <path d="M18 22a6 6 0 0 1 6-6h16a6 6 0 0 1 6 6v13a6 6 0 0 1-6 6H33l-8 7v-7h-1a6 6 0 0 1-6-6z" fill="#fff" />
    <path d="m26 29 5 5 8-9" fill="none" stroke="var(--iris)" strokeWidth="4" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
);

function PublicLayout({ children, narrow }) {
  const { user } = useAuth();
  return (
    <div className="public">
      <header className="public-head">
        <Link to="/" className="brand"><LogoMark /> <span>Support Desk</span></Link>
        <div className="row">
          <ThemeToggle />
          {user ? <Link className="btn btn-sm" to="/">Open app</Link> : <Link className="btn btn-sm" to="/login">Log in</Link>}
        </div>
      </header>
      <main className={`public-main ${narrow ? 'narrow' : ''}`}>{children}</main>
      <footer className="public-foot">
        Built by Mak as a portfolio project. <a href="https://github.com/Makai-Maetani/support-desk" target="_blank" rel="noreferrer">Source on GitHub</a>
      </footer>
    </div>
  );
}

const FEATURES = [
  { icon: Clock3, tone: 'amber', title: 'Deadlines that matter', text: 'Every ticket gets a response and resolution deadline based on its priority, with a live countdown.' },
  { icon: Wand2, tone: 'violet', title: 'Tickets find their owner', text: 'Auto-assignment by workload, round robin, or specialty. Agents who are clocked in go first.' },
  { icon: BellRing, tone: 'rose', title: 'Escalation, automatically', text: 'Overdue tickets are bumped up a priority and the right people are told, without anyone watching a clock.' },
  { icon: Mail, tone: 'sky', title: 'Email in, email out', text: 'Customers write to one address and tickets appear. Replies stay in the same thread.' },
  { icon: Code2, tone: 'teal', title: 'Drop-in widget and API', text: 'Put a contact form on any website with one script tag, or create tickets from your own code.' },
  { icon: LineChart, tone: 'green', title: 'Honest performance numbers', text: 'Response time, resolution time, hours worked, and customer ratings for every agent.' },
];

export function Landing() {
  return (
    <PublicLayout>
      <section className="hero">
        <div className="hero-copy">
          <h1>A help desk that keeps its promises</h1>
          <p className="hero-sub">Tickets, deadlines, and the people who answer them, in one calm place. Built to show how a real support tool works under the hood.</p>
          <div className="row row-wrap">
            <Link to="/register" className="btn btn-primary">Create your organization</Link>
            <Link to="/login" className="btn">Log in or try the demo</Link>
          </div>
        </div>
        <div className="hero-mock" aria-hidden="true">
          <div className="mock-ticket">
            <div className="row row-wrap" style={{ gap: 8, marginBottom: 10 }}>
              <Badge tone="amber">Billing</Badge><Badge tone="coral">High</Badge><Badge tone="amber">2h 40m left</Badge>
            </div>
            <h3>Charged twice for my October invoice</h3>
            <div className="mock-msg">
              <Avatar name="Elena Kowalski" size={30} />
              <div><b>Elena Kowalski</b><p className="small muted">Hi, I noticed two charges of $49 on my card. Could you refund one of them?</p></div>
            </div>
            <div className="mock-msg">
              <Avatar name="Sofia Ramirez" size={30} />
              <div><b>Sofia Ramirez</b><p className="small muted">Hi Elena, I can see the duplicate. Refunding it now.</p></div>
            </div>
            <div className="mock-foot"><Badge tone="violet" dot>Auto-assigned to Sofia</Badge><Badge tone="green" dot>First reply in 12m</Badge></div>
          </div>
        </div>
      </section>
      <section className="features">
        {FEATURES.map(({ icon: Icon, tone, title, text }) => (
          <div className="feature" key={title}>
            <span className={`avatar tone-${tone}`} style={{ width: 40, height: 40, borderRadius: 12 }}><Icon size={20} /></span>
            <div><h3>{title}</h3><p className="muted">{text}</p></div>
          </div>
        ))}
      </section>
    </PublicLayout>
  );
}

const SHOW_DEMO = import.meta.env.DEV || import.meta.env.VITE_SHOW_DEMO === 'true';
const DEMOS = [
  { label: 'Admin', email: 'dana@northwind.test', hint: 'Settings, team, audit log' },
  { label: 'Agent', email: 'marcus@northwind.test', hint: 'Works tickets, sees own stats' },
  { label: 'Customer', email: 'priya@example.test', hint: 'Customer portal' },
];

export function Login() {
  const { acceptSession, user } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [form, setForm] = useState({ email: '', password: '' });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [orgs, setOrgs] = useState(null);

  useEffect(() => { if (user) navigate('/', { replace: true }); }, [user, navigate]);

  async function signIn(email, password, orgSlug) {
    setBusy(true); setError('');
    try {
      const u = await acceptSession(await api('/auth/login', { method: 'POST', body: { email, password, orgSlug } }));
      navigate(location.state?.from || (u.role === 'customer' ? '/tickets' : '/dashboard'), { replace: true });
    } catch (err) {
      // The same email can have accounts at several companies: let the person pick one.
      if (err.status === 409 && err.data?.orgs) { setOrgs(err.data.orgs); setBusy(false); return; }
      setError(err.message);
      setBusy(false);
    }
  }

  if (orgs) {
    return (
      <PublicLayout narrow>
        <div className="auth-card panel">
          <h1>Which account?</h1>
          <p className="muted" style={{ margin: '4px 0 18px' }}>{form.email} has an account at more than one organization.</p>
          <div className="demo-list">
            {orgs.map((o) => <button key={o.slug} className="demo-btn" disabled={busy} onClick={() => signIn(form.email, form.password, o.slug)}><b>{o.name}</b></button>)}
          </div>
          <p className="small" style={{ marginTop: 14 }}><button className="btn btn-sm btn-ghost" onClick={() => setOrgs(null)}>Back</button></p>
        </div>
      </PublicLayout>
    );
  }

  return (
    <PublicLayout narrow>
      <div className="auth-card panel">
        <h1>Welcome back</h1>
        <p className="muted" style={{ margin: '4px 0 22px' }}>Log in to your support desk.</p>
        {error && <div className="form-error" role="alert">{error}</div>}
        <form onSubmit={(e) => { e.preventDefault(); signIn(form.email, form.password); }}>
          <div className="field"><label htmlFor="email">Email</label>
            <input id="email" className="input" type="email" autoComplete="email" required value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} /></div>
          <div className="field"><label htmlFor="password">Password</label>
            <input id="password" className="input" type="password" autoComplete="current-password" required value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} /></div>
          <button className="btn btn-primary" style={{ width: '100%' }} disabled={busy}>{busy ? 'Logging in...' : 'Log in'}</button>
        </form>
        <div className="row" style={{ justifyContent: 'space-between', marginTop: 14 }}>
          <Link to="/forgot" className="small">Forgot your password?</Link>
          <Link to="/register" className="small">Create an organization</Link>
        </div>
        {SHOW_DEMO && (
          <div className="demo-box">
            <h3>Try a demo account</h3>
            <p className="small muted">Sample data for a fictional company called Northwind.</p>
            <div className="demo-list">
              {DEMOS.map((d) => (
                <button key={d.email} className="demo-btn" disabled={busy} onClick={() => signIn(d.email, 'demo1234')}>
                  <b>{d.label}</b><span className="small muted">{d.hint}</span>
                </button>
              ))}
            </div>
          </div>
        )}
      </div>
    </PublicLayout>
  );
}

export function Register() {
  const { acceptSession } = useAuth();
  const navigate = useNavigate();
  const [form, setForm] = useState({ orgName: '', name: '', email: '', password: '' });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });

  async function submit(e) {
    e.preventDefault(); setBusy(true); setError('');
    try {
      await acceptSession(await api('/auth/register', { method: 'POST', body: form }));
      navigate('/dashboard', { replace: true });
    } catch (err) { setError(err.message); setBusy(false); }
  }
  return (
    <PublicLayout narrow>
      <div className="auth-card panel">
        <h1>Create your support desk</h1>
        <p className="muted" style={{ margin: '4px 0 22px' }}>You will be the admin. You can invite your team afterwards.</p>
        {error && <div className="form-error" role="alert">{error}</div>}
        <form onSubmit={submit}>
          <div className="field"><label htmlFor="org">Company name</label><input id="org" className="input" required minLength={2} value={form.orgName} onChange={set('orgName')} /></div>
          <div className="field"><label htmlFor="name">Your name</label><input id="name" className="input" required minLength={2} autoComplete="name" value={form.name} onChange={set('name')} /></div>
          <div className="field"><label htmlFor="email">Work email</label><input id="email" className="input" type="email" required autoComplete="email" value={form.email} onChange={set('email')} /></div>
          <div className="field"><label htmlFor="pw">Password</label><input id="pw" className="input" type="password" required minLength={8} autoComplete="new-password" value={form.password} onChange={set('password')} /><span className="hint">At least 8 characters.</span></div>
          <button className="btn btn-primary" style={{ width: '100%' }} disabled={busy}>{busy ? 'Creating...' : 'Create organization'}</button>
        </form>
      </div>
    </PublicLayout>
  );
}

export function CustomerSignup() {
  const { slug } = useParams();
  const { acceptSession } = useAuth();
  const navigate = useNavigate();
  const [org, setOrg] = useState(null);
  const [form, setForm] = useState({ name: '', email: '', password: '' });
  const [error, setError] = useState('');
  const [info, setInfo] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => { api(`/public/orgs/${slug}`).then((r) => setOrg(r.org)).catch((e) => setError(e.message)); }, [slug]);
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });

  async function submit(e) {
    e.preventDefault(); setBusy(true); setError('');
    try {
      const data = await api('/auth/customer-signup', { method: 'POST', body: { ...form, slug } });
      if (data.token) { await acceptSession(data); navigate('/tickets', { replace: true }); } else { setInfo(data.message); setBusy(false); }
    } catch (err) { setError(err.message); setBusy(false); }
  }
  return (
    <PublicLayout narrow>
      <div className="auth-card panel">
        <h1>{org ? `Create your ${org.name} account` : 'Create your account'}</h1>
        <p className="muted" style={{ margin: '4px 0 22px' }}>Track your tickets and reply in one place.</p>
        {error && <div className="form-error" role="alert">{error}</div>}
        {info ? <div className="form-ok">{info}</div> : (
          <form onSubmit={submit}>
            <div className="field"><label htmlFor="n">Your name</label><input id="n" className="input" required minLength={2} value={form.name} onChange={set('name')} /></div>
            <div className="field"><label htmlFor="e">Email</label><input id="e" className="input" type="email" required value={form.email} onChange={set('email')} /></div>
            <div className="field"><label htmlFor="p">Password</label><input id="p" className="input" type="password" required minLength={8} autoComplete="new-password" value={form.password} onChange={set('password')} /></div>
            <button className="btn btn-primary" style={{ width: '100%' }} disabled={busy || !org}>{busy ? 'Creating...' : 'Create account'}</button>
          </form>
        )}
        <p className="small muted" style={{ marginTop: 14 }}>Just have a question? <Link to={`/help/${slug}`}>Send a message without an account</Link>.</p>
      </div>
    </PublicLayout>
  );
}

export function Forgot() {
  const [email, setEmail] = useState('');
  const [msg, setMsg] = useState('');
  const [error, setError] = useState('');
  async function submit(e) {
    e.preventDefault(); setError('');
    try { setMsg((await api('/auth/forgot', { method: 'POST', body: { email } })).message); } catch (err) { setError(err.message); }
  }
  return (
    <PublicLayout narrow>
      <div className="auth-card panel">
        <h1>Reset your password</h1>
        <p className="muted" style={{ margin: '4px 0 22px' }}>Enter your email and we will send you a link.</p>
        {error && <div className="form-error" role="alert">{error}</div>}
        {msg ? <div className="form-ok">{msg}</div> : (
          <form onSubmit={submit}>
            <div className="field"><label htmlFor="e">Email</label><input id="e" className="input" type="email" required value={email} onChange={(e) => setEmail(e.target.value)} /></div>
            <button className="btn btn-primary" style={{ width: '100%' }}>Send reset link</button>
          </form>
        )}
        <p className="small" style={{ marginTop: 14 }}><Link to="/login">Back to log in</Link></p>
      </div>
    </PublicLayout>
  );
}

export function ResetPassword() {
  const [params] = useSearchParams();
  const { acceptSession } = useAuth();
  const navigate = useNavigate();
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  async function submit(e) {
    e.preventDefault(); setError('');
    try {
      const u = await acceptSession(await api('/auth/reset', { method: 'POST', body: { token: params.get('token') || '', password } }));
      navigate(u.role === 'customer' ? '/tickets' : '/dashboard', { replace: true });
    } catch (err) { setError(err.message); }
  }
  return (
    <PublicLayout narrow>
      <div className="auth-card panel">
        <h1>Choose a new password</h1>
        <p className="muted" style={{ margin: '4px 0 22px' }}>You will be logged in right after.</p>
        {error && <div className="form-error" role="alert">{error}</div>}
        <form onSubmit={submit}>
          <div className="field"><label htmlFor="p">New password</label><input id="p" className="input" type="password" required minLength={8} autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} /><span className="hint">At least 8 characters.</span></div>
          <button className="btn btn-primary" style={{ width: '100%' }}>Save password</button>
        </form>
      </div>
    </PublicLayout>
  );
}

// The hosted contact form: anyone can send a message without logging in.
export function HelpCenter() {
  const { slug } = useParams();
  const [org, setOrg] = useState(null);
  const [form, setForm] = useState({ name: '', email: '', subject: '', message: '', category: '', website: '' });
  const [done, setDone] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => { api(`/public/orgs/${slug}`).then((r) => setOrg(r.org)).catch((e) => setError(e.message)); }, [slug]);
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });

  async function submit(e) {
    e.preventDefault(); setBusy(true); setError('');
    try {
      const body = { ...form }; if (!body.category) delete body.category;
      setDone(await api(`/public/orgs/${slug}/tickets`, { method: 'POST', body }));
    } catch (err) { setError(err.message); }
    setBusy(false);
  }
  if (!org && !error) return <PublicLayout narrow><PageLoading /></PublicLayout>;
  return (
    <PublicLayout narrow>
      <div className="auth-card panel wide">
        {done ? (
          <div style={{ textAlign: 'center', padding: '12px 0' }}>
            <CheckCircle2 size={44} color="var(--green)" />
            <h1 style={{ marginTop: 10 }}>We got your message</h1>
            <p className="muted" style={{ margin: '8px 0 18px' }}>{done.number ? `Your ticket number is #${done.number}. ` : ''}We emailed you a confirmation and will reply there.</p>
            <Link to={`/join/${slug}`} className="btn">Create an account to track it</Link>
          </div>
        ) : (
          <>
            <h1>{org ? `How can ${org.name} help?` : 'Help center'}</h1>
            <p className="muted" style={{ margin: '4px 0 22px' }}>Tell us what is going on and a team member will reply by email.</p>
            {error && <div className="form-error" role="alert">{error}</div>}
            {org && (
              <form onSubmit={submit}>
                <div className="grid-2">
                  <div className="field"><label htmlFor="n">Your name</label><input id="n" className="input" required minLength={2} value={form.name} onChange={set('name')} /></div>
                  <div className="field"><label htmlFor="e">Email</label><input id="e" className="input" type="email" required value={form.email} onChange={set('email')} /></div>
                </div>
                <div className="field"><label htmlFor="c">Topic</label>
                  <select id="c" className="select" value={form.category} onChange={set('category')}>
                    <option value="">Not sure</option>
                    {CATEGORIES.map((c) => <option key={c} value={c}>{CATEGORY_LABEL[c]}</option>)}
                  </select></div>
                <div className="field"><label htmlFor="s">Subject</label><input id="s" className="input" required minLength={3} value={form.subject} onChange={set('subject')} /></div>
                <div className="field"><label htmlFor="m">Details</label><textarea id="m" className="textarea" required minLength={3} value={form.message} onChange={set('message')} /></div>
                <input className="hp" tabIndex={-1} autoComplete="off" aria-hidden="true" name="website" value={form.website} onChange={set('website')} />
                <button className="btn btn-primary" disabled={busy}>{busy ? 'Sending...' : 'Send message'}</button>
              </form>
            )}
          </>
        )}
      </div>
    </PublicLayout>
  );
}

// Opened from the "your ticket was resolved" email.
export function Rate() {
  const { token } = useParams();
  const [info, setInfo] = useState(null);
  const [score, setScore] = useState(0);
  const [comment, setComment] = useState('');
  const [state, setState] = useState('form');
  const [error, setError] = useState('');
  useEffect(() => { api(`/public/rate/${token}`).then(setInfo).catch((e) => setError(e.message)); }, [token]);

  async function submit(e) {
    e.preventDefault();
    if (!score) return setError('Pick a number of stars first.');
    try { await api(`/public/rate/${token}`, { method: 'POST', body: { score, comment: comment || undefined } }); setState('done'); } catch (err) { setError(err.message); }
  }
  return (
    <PublicLayout narrow>
      <div className="auth-card panel">
        {!info && !error && <PageLoading />}
        {info && (state === 'done' || info.alreadyRated) ? (
          <div style={{ textAlign: 'center' }}><CheckCircle2 size={44} color="var(--green)" /><h1 style={{ marginTop: 10 }}>Thank you</h1><p className="muted" style={{ marginTop: 6 }}>Your feedback helps the team get better.</p></div>
        ) : info && (
          <form onSubmit={submit}>
            <h1>How did we do?</h1>
            <p className="muted" style={{ margin: '6px 0 18px' }}>Ticket #{info.number}: {info.subject}{info.agent ? `. ${info.agent} helped you.` : ''}</p>
            {error && <div className="form-error" role="alert">{error}</div>}
            <div style={{ marginBottom: 16 }}><Stars value={score} onChange={setScore} size={38} /></div>
            <div className="field"><label htmlFor="c">Anything you would like to add? <span className="muted">(optional)</span></label><textarea id="c" className="textarea" value={comment} onChange={(e) => setComment(e.target.value)} maxLength={1000} /></div>
            <button className="btn btn-primary">Send feedback</button>
          </form>
        )}
        {!info && error && <div className="form-error">{error}</div>}
      </div>
    </PublicLayout>
  );
}

export function NotFound() {
  return (
    <PublicLayout narrow>
      <div className="auth-card panel" style={{ textAlign: 'center' }}>
        <h1>Page not found</h1>
        <p className="muted" style={{ margin: '8px 0 18px' }}>That link does not lead anywhere.</p>
        <Link className="btn btn-primary" to="/">Go home</Link>
      </div>
    </PublicLayout>
  );
}
