import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Area, AreaChart, Bar, BarChart, CartesianGrid, Cell, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { AlarmClock, CheckCheck, Gauge, Hourglass, Inbox, Smile, Timer, UserX } from 'lucide-react';
import { api } from '../api.js';
import { useAuth } from '../auth.jsx';
import { useSocket } from '../socket.js';
import { ErrorState, PageLoading, PriorityBadge, SlaChip, Stars, useLoad } from '../ui.jsx';
import { CATEGORY_LABEL, PRIORITY_LABEL, STATUS_LABEL, formatMinutes } from '../lib.js';

const HEX = { sky: '#2d8fdc', violet: '#7b4fe0', amber: '#e6a117', green: '#279a5e', slate: '#8c92b5', coral: '#e5603f', rose: '#d83a73', teal: '#14a08f', iris: '#5b5bd6' };
const STATUS_HEX = { open: HEX.sky, in_progress: HEX.violet, pending: HEX.amber, resolved: HEX.green, closed: HEX.slate };
const PRIORITY_HEX = { low: HEX.teal, normal: HEX.slate, high: HEX.coral, urgent: HEX.rose };
const CATEGORY_HEX = ['#5b5bd6', '#2d8fdc', '#14a08f', '#e6a117', '#e5603f', '#d83a73'];
const tip = { background: 'var(--surface)', border: '1px solid var(--line-2)', borderRadius: 10, color: 'var(--ink)', fontSize: 13 };

// Every number on the dashboard is a link to the tickets (or page) behind it.
const href = (params) => `/tickets?${new URLSearchParams(params)}`;
// Recharts hands click handlers either the datum itself or a wrapper holding it, depending on the chart.
const pick = (d, key) => d?.[key] ?? d?.payload?.[key];

function Stat({ to, icon: Icon, tone, label, value, sub, big }) {
  return (
    <Link to={to} className={`stat stat-link tone-${tone} ${big ? 'stat-big' : ''}`}>
      <span className="stat-icon"><Icon size={big ? 22 : 18} /></span>
      <div>
        <div className="stat-label">{label}</div>
        <div className="stat-value num">{value}</div>
        {sub && <div className="stat-sub small">{sub}</div>}
      </div>
    </Link>
  );
}

function Attention({ title, to, tickets, empty }) {
  return (
    <div className="panel">
      <div className="panel-head"><h3><Link to={to} className="head-link">{title}</Link></h3><Link to={to} className="view-all">View all</Link></div>
      <div className="panel-body">
        {!tickets.length && <p className="muted small">{empty}</p>}
        <ul className="attention-list">
          {tickets.map((t) => (
            <li key={t.id}>
              <Link to={`/tickets/${t.id}`} className="attention-row">
                <span className="num muted">#{t.number}</span>
                <span className="grow attention-subject">{t.subject}</span>
                <PriorityBadge priority={t.priority} />
                <SlaChip ticket={t} />
              </Link>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}

export default function Dashboard() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const hoverDay = useRef(null);
  const [days, setDays] = useState(30);
  const stats = useLoad(() => api(`/analytics/overview?days=${days}`), [days]);
  const attention = useLoad(async () => {
    const [overdue, unassigned] = await Promise.all([
      api('/tickets?overdue=1&sort=due&dir=asc&pageSize=5'),
      api('/tickets?assignee=unassigned&status=open,in_progress,pending&sort=created_at&dir=asc&pageSize=5'),
    ]);
    return { overdue: overdue.tickets, unassigned: unassigned.tickets };
  }, []);

  // Refresh quietly when tickets change anywhere, but not more than once every second or so.
  const timer = useRef(null);
  const refresh = useCallback(() => {
    clearTimeout(timer.current);
    timer.current = setTimeout(() => { stats.reload(true); attention.reload(true); }, 800);
  }, [stats, attention]);
  useSocket('ticket:created', refresh);
  useSocket('ticket:updated', refresh);
  useEffect(() => () => clearTimeout(timer.current), []);

  if (stats.error) return <div className="page"><ErrorState error={stats.error} onRetry={() => stats.reload()} /></div>;
  if (!stats.data) return <PageLoading />;
  const d = stats.data;
  const hour = new Date().getHours();
  const greeting = hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening';
  const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
  const go = (params) => navigate(href(params));
  const csatPct = d.csat.total ? Math.round((d.csat.good / d.csat.total) * 100) : null;

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1>{greeting}, {user.name.split(' ')[0]}</h1>
          <p className="summary">
            {d.overdueNow > 0 ? <><b className="text-rose">{plural(d.overdueNow, 'ticket')}</b> {d.overdueNow === 1 ? 'is' : 'are'} past the deadline</> : <>Nothing is past its deadline</>}
            {d.unassignedNow > 0 ? <>, and <b className="text-amber">{plural(d.unassignedNow, 'ticket')}</b> {d.unassignedNow === 1 ? 'is' : 'are'} waiting for an agent.</> : <>, and every open ticket has an owner.</>}
          </p>
        </div>
        <div className="seg" role="group" aria-label="Time range">
          {[7, 30, 90].map((n) => <button key={n} className={days === n ? 'on' : ''} onClick={() => setDays(n)}>{n} days</button>)}
        </div>
      </div>

      <div className="stat-grid">
        <Stat big to={href({ view: 'active' })} icon={Inbox} tone="sky" label="Open now" value={d.openNow} sub={`${d.created} created in ${days} days`} />
        <Stat big to={href({ view: 'overdue' })} icon={AlarmClock} tone={d.overdueNow ? 'rose' : 'green'} label="Past deadline" value={d.overdueNow} sub={d.overdueNow ? 'Escalated automatically' : 'All on track'} />
        <Stat big to={href({ view: 'all', resolvedWithin: days })} icon={CheckCheck} tone="green" label="Resolved" value={d.resolved} sub={`in the last ${days} days`} />
        <Stat big to={href({ view: 'all', resolvedWithin: days, sla: 'met' })} icon={Gauge} tone="violet" label="SLA met" value={d.slaRate == null ? '-' : `${d.slaRate}%`} sub="of resolved tickets" />
      </div>
      <div className="stat-grid small-stats">
        <Stat to="/performance" icon={Timer} tone="teal" label="Avg first response" value={formatMinutes(d.avgFirstResponseMin)} sub="see by agent" />
        <Stat to="/performance" icon={Hourglass} tone="amber" label="Avg resolution" value={formatMinutes(d.avgResolutionMin)} sub="see by agent" />
        <Stat to={href({ view: 'unassigned' })} icon={UserX} tone="coral" label="Unassigned" value={d.unassignedNow} />
        <Stat to="/performance" icon={Smile} tone="iris" label="Customer rating" value={d.csat.avg ? `${d.csat.avg} / 5` : '-'} sub={csatPct != null ? `${csatPct}% happy, ${d.csat.total} reviews` : 'No reviews yet'} />
      </div>

      <div className="dash-grid">
        <div className="panel dash-wide clickable-chart">
          <div className="panel-head"><div><h3>Created and resolved</h3><p className="chart-hint">Hover a day, then click a dot to see those tickets</p></div>
            <div className="legend"><Link to={href({ view: 'all', createdWithin: days })}><i style={{ background: HEX.sky }} /> Created</Link><Link to={href({ view: 'all', resolvedWithin: days })}><i style={{ background: HEX.green }} /> Resolved</Link></div></div>
          <div className="panel-body chart-box">
            <ResponsiveContainer width="100%" height={250}>
              <AreaChart data={d.series} margin={{ left: -18, right: 8, top: 8 }}
                onMouseMove={(state) => { hoverDay.current = state?.activeLabel ?? d.series[Number(state?.activeTooltipIndex)]?.day ?? hoverDay.current; }}>
                <defs>
                  <linearGradient id="gc" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor={HEX.sky} stopOpacity={0.28} /><stop offset="100%" stopColor={HEX.sky} stopOpacity={0} /></linearGradient>
                  <linearGradient id="gr" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor={HEX.green} stopOpacity={0.28} /><stop offset="100%" stopColor={HEX.green} stopOpacity={0} /></linearGradient>
                </defs>
                <CartesianGrid vertical={false} strokeDasharray="3 4" />
                <XAxis dataKey="day" tickFormatter={(v) => v.slice(5)} tickLine={false} axisLine={false} minTickGap={24} />
                <YAxis allowDecimals={false} tickLine={false} axisLine={false} />
                <Tooltip contentStyle={tip} />
                <Area type="monotone" dataKey="created" name="Created" stroke={HEX.sky} strokeWidth={2.5} fill="url(#gc)"
                  activeDot={{ r: 7, onClick: () => hoverDay.current && go({ view: 'all', createdOn: hoverDay.current }) }} />
                <Area type="monotone" dataKey="resolved" name="Resolved" stroke={HEX.green} strokeWidth={2.5} fill="url(#gr)"
                  activeDot={{ r: 7, onClick: () => hoverDay.current && go({ view: 'all', resolvedOn: hoverDay.current }) }} />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="panel clickable-chart">
          <div className="panel-head"><div><h3>All tickets by status</h3><p className="chart-hint">Click a slice or a name</p></div></div>
          <div className="panel-body">
            <ResponsiveContainer width="100%" height={170}>
              <PieChart>
                <Pie data={d.byStatus.map((x) => ({ status: x.key, name: STATUS_LABEL[x.key], value: x.value }))} dataKey="value" innerRadius={48} outerRadius={78} paddingAngle={3} stroke="none"
                  onClick={(slice) => pick(slice, 'status') && go({ view: 'all', status: pick(slice, 'status') })}>
                  {d.byStatus.map((x) => <Cell key={x.key} fill={STATUS_HEX[x.key]} />)}
                </Pie>
                <Tooltip contentStyle={tip} />
              </PieChart>
            </ResponsiveContainer>
            <ul className="key-list">
              {d.byStatus.map((x) => <li key={x.key}><Link to={href({ view: 'all', status: x.key })}><i style={{ background: STATUS_HEX[x.key] }} />{STATUS_LABEL[x.key]}<b className="num">{x.value}</b></Link></li>)}
            </ul>
          </div>
        </div>

        <div className="panel clickable-chart">
          <div className="panel-head"><div><h3>Open by priority</h3><p className="chart-hint">Click a bar to open those tickets</p></div></div>
          <div className="panel-body chart-box">
            <ResponsiveContainer width="100%" height={190}>
              <BarChart data={['urgent', 'high', 'normal', 'low'].map((k) => ({ name: PRIORITY_LABEL[k], priority: k, value: d.byPriority.find((p) => p.key === k)?.value || 0 }))} layout="vertical" margin={{ left: 8, right: 16 }}>
                <XAxis type="number" hide allowDecimals={false} />
                <YAxis type="category" dataKey="name" tickLine={false} axisLine={false} width={60} />
                <Tooltip contentStyle={tip} cursor={{ fill: 'transparent' }} />
                <Bar dataKey="value" name="Tickets" radius={[0, 8, 8, 0]} barSize={20} onClick={(bar) => pick(bar, 'priority') && go({ view: 'active', priority: pick(bar, 'priority') })}>
                  {['urgent', 'high', 'normal', 'low'].map((k) => <Cell key={k} fill={PRIORITY_HEX[k]} />)}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="panel clickable-chart">
          <div className="panel-head"><div><h3>What people ask about</h3><p className="chart-hint">Click a bar to open those tickets</p></div></div>
          <div className="panel-body chart-box">
            <ResponsiveContainer width="100%" height={190}>
              <BarChart data={d.byCategory.map((c) => ({ name: CATEGORY_LABEL[c.key] || c.key, category: c.key, value: c.value }))} margin={{ left: -24, right: 4 }}>
                <XAxis dataKey="name" tickLine={false} axisLine={false} interval={0} tick={{ fontSize: 11 }} />
                <YAxis allowDecimals={false} tickLine={false} axisLine={false} />
                <Tooltip contentStyle={tip} cursor={{ fill: 'transparent' }} />
                <Bar dataKey="value" name="Tickets" radius={[8, 8, 0, 0]} onClick={(bar) => pick(bar, 'category') && go({ view: 'all', category: pick(bar, 'category'), createdWithin: days })}>
                  {d.byCategory.map((c, i) => <Cell key={c.key} fill={CATEGORY_HEX[i % CATEGORY_HEX.length]} />)}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="panel">
          <div className="panel-head"><h3>Customer ratings</h3></div>
          <div className="panel-body">
            {d.csat.total ? (
              <>
                <div className="row" style={{ marginBottom: 12 }}><Stars value={Math.round(d.csat.avg)} /><b className="num">{d.csat.avg}</b><span className="muted small">from {d.csat.total} reviews</span></div>
                <div className="split-bar">
                  <Link to={href({ view: 'all', rating: 'good', ratedWithin: days })} aria-label={`${d.csat.good} good reviews`} style={{ flex: d.csat.good, background: HEX.green }} />
                  <Link to={href({ view: 'all', rating: 'ok', ratedWithin: days })} aria-label={`${d.csat.neutral} okay reviews`} style={{ flex: d.csat.neutral, background: HEX.amber }} />
                  <Link to={href({ view: 'all', rating: 'bad', ratedWithin: days })} aria-label={`${d.csat.bad} bad reviews`} style={{ flex: d.csat.bad, background: HEX.rose }} />
                </div>
                <div className="split-legend small">
                  <Link to={href({ view: 'all', rating: 'good', ratedWithin: days })}><i style={{ background: HEX.green }} /> Good (4-5) <b>{d.csat.good}</b></Link>
                  <Link to={href({ view: 'all', rating: 'ok', ratedWithin: days })}><i style={{ background: HEX.amber }} /> Okay (3) <b>{d.csat.neutral}</b></Link>
                  <Link to={href({ view: 'all', rating: 'bad', ratedWithin: days })}><i style={{ background: HEX.rose }} /> Bad (1-2) <b>{d.csat.bad}</b></Link>
                </div>
              </>
            ) : <p className="muted small">Ratings show up here after customers respond to the "how did we do?" email.</p>}
          </div>
        </div>
      </div>

      {attention.data && (
        <div className="attention-grid">
          <Attention title="Past their deadline" to={href({ view: 'overdue' })} tickets={attention.data.overdue} empty="Nothing is overdue. Nice." />
          <Attention title="Waiting for an agent" to={href({ view: 'unassigned' })} tickets={attention.data.unassigned} empty="Every open ticket has an owner." />
        </div>
      )}
    </div>
  );
}
