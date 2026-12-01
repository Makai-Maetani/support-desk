import { useEffect, useState } from 'react';
import { Clock, Hourglass, Repeat, ShieldCheck, Timer, Wrench, Zap } from 'lucide-react';
import { api } from '../api.js';
import { useAuth } from '../auth.jsx';
import { Avatar, ErrorState, PageLoading, Stars, useLoad } from '../ui.jsx';
import { formatMinutes, timeAgo } from '../lib.js';

const GOOD = '#279a5e', OK = '#e6a117', BAD = '#d83a73';

function ScoreRing({ score, size = 92 }) {
  const r = (size - 14) / 2, c = 2 * Math.PI * r;
  const tone = score == null ? 'var(--line-2)' : score >= 85 ? GOOD : score >= 70 ? '#2d8fdc' : score >= 55 ? OK : BAD;
  return (
    <div className="ring" style={{ width: size, height: size }} role="img" aria-label={score == null ? 'No score yet' : `Efficiency score ${score} out of 100`}>
      <svg width={size} height={size}>
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="var(--line)" strokeWidth="9" />
        {score != null && <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke={tone} strokeWidth="9" strokeLinecap="round" strokeDasharray={c} strokeDashoffset={c * (1 - score / 100)} transform={`rotate(-90 ${size / 2} ${size / 2})`} />}
      </svg>
      <div className="ring-num num"><b>{score ?? '-'}</b></div>
    </div>
  );
}

// Shows how a number compares to the team average, when we have one.
function Delta({ value, team, lowerIsBetter, unit = '' }) {
  if (value == null || team == null) return null;
  const diff = value - team;
  if (Math.abs(diff) < 0.5) return <span className="delta">on par with team</span>;
  const better = lowerIsBetter ? diff < 0 : diff > 0;
  return <span className={`delta ${better ? 'good' : 'bad'}`}>{better ? 'better' : 'worse'} than team avg{unit}</span>;
}

function Metric({ icon: Icon, tone, label, value, sub, children }) {
  return (
    <div className={`metric tone-${tone}`}>
      <span className="metric-icon"><Icon size={16} /></span>
      <div><div className="metric-label">{label}</div><div className="metric-value num">{value}</div>{sub && <div className="small muted">{sub}</div>}{children}</div>
    </div>
  );
}

function AgentDetail({ a, team, days }) {
  const reviews = useLoad(() => api(`/analytics/agents/${a.id}/reviews?days=${days}`), [a.id, days]);
  const total = a.ratedCount || 0;
  const pct = (n) => (total ? Math.round((n / total) * 100) : 0);
  return (
    <div className="panel agent-detail">
      <div className="agent-top">
        <ScoreRing score={a.score} />
        <div className="grow">
          <div className="row" style={{ gap: 10 }}><Avatar name={a.name} size={40} online={a.online} /><div><h2>{a.name}</h2><span className="muted small">{a.online ? 'Clocked in right now' : 'Not clocked in'} - {a.openNow} open tickets</span></div></div>
          <p className="muted small" style={{ marginTop: 10 }}>Efficiency score combines customer ratings (40%), SLA success (30%), speed of first reply (20%) and tickets that stay solved (10%).</p>
        </div>
      </div>

      <div className="metric-grid">
        <Metric icon={Zap} tone="green" label="Resolved" value={a.resolved} sub={`of ${a.assigned} assigned`} />
        <Metric icon={Timer} tone="teal" label="First reply" value={formatMinutes(a.avgFirstResponseMin)} sub="average"><Delta value={a.avgFirstResponseMin} team={team?.avgFirstResponseMin} lowerIsBetter /></Metric>
        <Metric icon={Hourglass} tone="amber" label="Time to resolve" value={formatMinutes(a.avgResolutionMin)} sub="average"><Delta value={a.avgResolutionMin} team={team?.avgResolutionMin} lowerIsBetter /></Metric>
        <Metric icon={Wrench} tone="violet" label="Hands-on time" value={formatMinutes(a.avgHandleMin)} sub="in progress, per ticket" />
        <Metric icon={ShieldCheck} tone="sky" label="Deadlines met" value={a.slaRate == null ? '-' : `${a.slaRate}%`}><Delta value={a.slaRate} team={team?.slaRate} unit="" /></Metric>
        <Metric icon={Repeat} tone="coral" label="Reopened" value={a.resolved ? `${a.reopenRate}%` : '-'} sub="of resolved tickets" />
        <Metric icon={Clock} tone="iris" label="Hours worked" value={`${a.hoursWorked}h`} sub={a.ticketsPerHour != null ? `${a.ticketsPerHour} resolved per hour` : null} />
      </div>

      <div className="reviews-block">
        <div className="row" style={{ justifyContent: 'space-between' }}>
          <h3>Customer reviews</h3>
          {a.avgScore && <div className="row" style={{ gap: 8 }}><Stars value={Math.round(a.avgScore)} size={18} /><b className="num">{a.avgScore}</b></div>}
        </div>
        {total ? (
          <>
            <div className="split-bar" role="img" aria-label={`${a.good} good, ${a.neutral} okay, ${a.bad} bad reviews`}>
              <span style={{ flex: a.good, background: GOOD }} /><span style={{ flex: a.neutral, background: OK }} /><span style={{ flex: a.bad, background: BAD }} />
            </div>
            <div className="split-legend small"><span><i style={{ background: GOOD }} /> Good <b>{a.good}</b> ({pct(a.good)}%)</span><span><i style={{ background: OK }} /> Okay <b>{a.neutral}</b></span><span><i style={{ background: BAD }} /> Bad <b>{a.bad}</b> ({pct(a.bad)}%)</span></div>
            {reviews.data?.reviews.filter((r) => r.comment).length > 0 && (
              <ul className="review-list">
                {reviews.data.reviews.filter((r) => r.comment).slice(0, 5).map((r) => (
                  <li key={r.ticket_id}><Stars value={r.score} size={14} /><div><p>"{r.comment}"</p><span className="muted small">{r.customer_name}, ticket #{r.number}, {timeAgo(r.created_at)}</span></div></li>
                ))}
              </ul>
            )}
          </>
        ) : <p className="muted small" style={{ marginTop: 8 }}>No reviews in this period.</p>}
      </div>
    </div>
  );
}

export default function Performance() {
  const { user } = useAuth();
  const admin = user.role === 'admin';
  const [days, setDays] = useState(30);
  const [selected, setSelected] = useState(null);
  const { data, error, reload } = useLoad(() => api(`/analytics/agents?days=${days}`), [days]);

  useEffect(() => { if (data && (!selected || !data.agents.find((a) => a.id === selected))) setSelected(data.agents[0]?.id ?? null); }, [data]); // eslint-disable-line

  if (error) return <div className="page"><ErrorState error={error} onRetry={() => reload()} /></div>;
  if (!data) return <PageLoading />;
  const current = data.agents.find((a) => a.id === selected);

  return (
    <div className="page">
      <div className="page-head">
        <div><h1>{admin ? 'Team performance' : 'Your performance'}</h1><p className="muted">{admin ? 'How fast and how well each person is helping customers.' : 'How your numbers compare with the rest of the team.'}</p></div>
        <div className="seg" role="group" aria-label="Time range">
          {[7, 30, 90].map((n) => <button key={n} className={days === n ? 'on' : ''} onClick={() => setDays(n)}>{n} days</button>)}
        </div>
      </div>

      {data.agents.length === 0 ? <div className="panel"><div className="empty"><h3>No activity yet</h3><p>Numbers appear once agents start resolving tickets.</p></div></div> : (
        <>
          {admin && (
            <div className="panel">
              <div className="table-wrap">
                <table className="table leaderboard">
                  <thead><tr><th>#</th><th>Agent</th><th>Score</th><th>Resolved</th><th>First reply</th><th>Time to resolve</th><th>Deadlines met</th><th>Ratings</th><th>Hours</th></tr></thead>
                  <tbody>
                    {data.agents.map((a, i) => (
                      <tr key={a.id} className={`clickable ${a.id === selected ? 'selected' : ''}`} onClick={() => setSelected(a.id)} tabIndex={0} onKeyDown={(e) => e.key === 'Enter' && setSelected(a.id)}>
                        <td className="num muted">{i + 1}</td>
                        <td><div className="row" style={{ gap: 10 }}><Avatar name={a.name} size={30} online={a.online} /><b>{a.name}</b></div></td>
                        <td><div className="row" style={{ gap: 8 }}><div className="bar-track"><span style={{ width: `${a.score ?? 0}%` }} /></div><b className="num">{a.score ?? '-'}</b></div></td>
                        <td className="num">{a.resolved}</td>
                        <td className="num">{formatMinutes(a.avgFirstResponseMin)}</td>
                        <td className="num">{formatMinutes(a.avgResolutionMin)}</td>
                        <td className="num">{a.slaRate == null ? '-' : `${a.slaRate}%`}</td>
                        <td><span className="num text-green">{a.good}</span> / <span className="num text-rose">{a.bad}</span> <span className="muted small">good / bad</span></td>
                        <td className="num">{a.hoursWorked}h</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
          {current && <AgentDetail a={current} team={data.team} days={days} />}
        </>
      )}
    </div>
  );
}
