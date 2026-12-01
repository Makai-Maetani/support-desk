import { useCallback, useEffect, useState } from 'react';
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { Inbox, LayoutDashboard, LogOut, Menu, Play, ScrollText, Search, Settings, Square, TrendingUp, UserCog, Users } from 'lucide-react';
import { api } from '../api.js';
import { useAuth } from '../auth.jsx';
import { useSocket } from '../socket.js';
import { Avatar, ThemeToggle, useToast } from '../ui.jsx';
import { LogoMark } from '../pages/Public.jsx';

const STAFF_NAV = [
  { to: '/dashboard', label: 'Dashboard', icon: LayoutDashboard, tone: 'iris' },
  { to: '/tickets', label: 'Tickets', icon: Inbox, tone: 'sky' },
  { to: '/performance', label: 'Performance', icon: TrendingUp, tone: 'amber' },
  { to: '/team', label: 'Team', icon: Users, tone: 'teal', admin: true },
  { to: '/audit', label: 'Audit log', icon: ScrollText, tone: 'rose', admin: true },
  { to: '/settings', label: 'Settings', icon: Settings, tone: 'violet', admin: true },
];
const CUSTOMER_NAV = [
  { to: '/tickets', label: 'My tickets', icon: Inbox, tone: 'sky' },
  { to: '/account', label: 'Account', icon: UserCog, tone: 'violet' },
];

function ClockCard() {
  const toast = useToast();
  const [work, setWork] = useState(null);
  const [, tick] = useState(0);
  const update = (w) => setWork({ ...w, fetchedAt: Date.now() });
  useEffect(() => { api('/work').then(update).catch(() => {}); }, []);
  useEffect(() => { const t = setInterval(() => tick((n) => n + 1), 30000); return () => clearInterval(t); }, []);

  async function toggle() {
    try { update(await api(`/work/${work?.session ? 'stop' : 'start'}`, { method: 'POST' })); } catch (err) { toast(err.message, { tone: 'rose' }); }
  }
  if (!work) return null;
  const on = Boolean(work.session);
  const secs = work.todaySeconds + (on ? Math.floor((Date.now() - work.fetchedAt) / 1000) : 0);
  const sessionMins = on ? Math.floor((Date.now() - new Date(work.session.started_at).getTime()) / 60000) : 0;
  const h = Math.floor(secs / 3600), m = Math.floor((secs % 3600) / 60);
  return (
    <div className={`clock-card ${on ? 'on' : ''}`}>
      <div>
        <b>{on ? 'Clocked in' : 'Not clocked in'}</b>
        <div className="small muted num">{on ? `This session ${Math.floor(sessionMins / 60)}h ${sessionMins % 60}m` : `Today ${h}h ${m}m`}</div>
      </div>
      <button className={`btn btn-sm ${on ? '' : 'btn-green'}`} onClick={toggle} aria-label={on ? 'Clock out' : 'Clock in'}>
        {on ? <><Square size={13} /> Out</> : <><Play size={13} /> In</>}
      </button>
    </div>
  );
}

export default function Shell() {
  const { user, org, logout } = useAuth();
  const toast = useToast();
  const navigate = useNavigate();
  const location = useLocation();
  const staff = user.role !== 'customer';
  const [menu, setMenu] = useState(false);
  const [q, setQ] = useState('');
  const nav = (staff ? STAFF_NAV : CUSTOMER_NAV).filter((n) => !n.admin || user.role === 'admin');

  useEffect(() => setMenu(false), [location.pathname]);

  // Live notifications while you work anywhere in the app.
  useSocket('ticket:created', useCallback((t) => {
    if (staff && location.pathname !== '/tickets') toast(`New ticket #${t.number}: ${t.subject}`, { tone: 'sky', to: `/tickets/${t.id}`, label: 'Open' });
  }, [staff, location.pathname, toast]));
  useSocket('ticket:escalated', useCallback((t) => toast(`Ticket #${t.number} was escalated: ${t.subject}`, { tone: 'rose', to: `/tickets/${t.id}`, label: 'Open' }), [toast]));
  useSocket('comment:created', useCallback((c) => {
    if (c.author_id !== user.id && !location.pathname.endsWith(`/tickets/${c.ticket_id}`)) {
      toast(`${c.author_name} replied on a ticket`, { tone: 'violet', to: `/tickets/${c.ticket_id}`, label: 'Read' });
    }
  }, [user.id, location.pathname, toast]));
  useSocket('rating:created', useCallback((r) => toast(`Ticket #${r.number} just got a ${r.score}/5 rating`, { tone: 'amber', to: `/tickets/${r.ticketId}`, label: 'View' }), [toast]));

  function search(e) {
    e.preventDefault();
    navigate(`/tickets?q=${encodeURIComponent(q)}&view=all`);
  }

  return (
    <div className="shell">
      <aside className={`sidebar ${menu ? 'open' : ''}`}>
        <div className="sidebar-top">
          <div className="brand"><LogoMark size={28} /> <span>Support Desk</span></div>
          <div className="org-name small muted">{org?.name}</div>
        </div>
        <nav className="nav" aria-label="Main">
          {nav.map(({ to, label, icon: Icon, tone }) => (
            <NavLink key={to} to={to} className={({ isActive }) => `nav-item ${isActive ? 'active' : ''}`}>
              <span className={`nav-chip tone-${tone}`}><Icon size={17} /></span>{label}
            </NavLink>
          ))}
        </nav>
        <div className="sidebar-bottom">
          {staff && <ClockCard />}
          <div className="user-card">
            <Avatar name={user.name} size={36} />
            <div className="grow"><b className="user-name">{user.name}</b><div className="small muted" style={{ textTransform: 'capitalize' }}>{user.role}</div></div>
            <button className="icon-btn" onClick={() => { logout(); navigate('/login'); }} aria-label="Log out" title="Log out"><LogOut size={17} /></button>
          </div>
        </div>
      </aside>
      <div className="main">
        <header className="topbar">
          <button className="icon-btn menu-btn" onClick={() => setMenu(!menu)} aria-label="Menu"><Menu size={20} /></button>
          {staff ? (
            <form className="topsearch" onSubmit={search} role="search">
              <Search size={16} />
              <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search tickets by subject, customer, or #number" aria-label="Search tickets" />
            </form>
          ) : <div className="grow" />}
          <ThemeToggle />
        </header>
        <main className="content"><Outlet /></main>
      </div>
      {menu && <div className="scrim" onClick={() => setMenu(false)} />}
    </div>
  );
}
