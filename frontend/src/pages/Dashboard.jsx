import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Bar as RBar, BarChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { api, fmt } from '../api';
import { useUser } from '../App.jsx';
import { useCopilot } from '../components/Layout.jsx';
import { BOTTLENECK_LABEL, Bar, ErrorNote, Loading, Score, StatusTag } from '../components/ui.jsx';

const QUESTION = {
  no_reach: (t) => `Nobody has seen "${t}" yet. How do I get it in front of people?`,
  at_risk: (t) => `Registrations for "${t}" are low. What should I do?`,
  low_conversion: (t) => `People view "${t}" but don't register. Why, and how do I fix it?`,
  final_week: (t) => `Write a last-call message for "${t}"`,
  clash: () => 'Two of my events are very close together. Should I move one?',
};

export default function Dashboard() {
  const { user } = useUser();
  const { ask } = useCopilot();
  const [stats, setStats] = useState(null);
  const [health, setHealth] = useState(null);
  const [alerts, setAlerts] = useState([]);
  const [error, setError] = useState('');

  useEffect(() => {
    Promise.all([api('/analytics/dashboard'), api('/insights/health'), api('/insights/alerts')])
      .then(([s, h, a]) => { setStats(s); setHealth(h); setAlerts(a.alerts); })
      .catch((e) => setError(e.message));
  }, []);

  if (error) return <ErrorNote error={error} />;
  if (!stats || !health) return <Loading />;

  const upcoming = health.events.filter((e) => e.upcoming).sort((a, b) => a.daysLeft - b.daysLeft);
  const conversion = stats.totalViews ? ((stats.totalParticipants / stats.totalViews) * 100).toFixed(1) : '0';
  const byId = Object.fromEntries(health.events.map((e) => [e.id, e]));

  return (
    <div className="page">
      <header className="page-head">
        <h1>Hello, {user?.name?.split(' ')[0]}</h1>
        <p>{upcoming.length} upcoming event{upcoming.length === 1 ? '' : 's'}{alerts.length ? `, ${alerts.length} need${alerts.length === 1 ? 's' : ''} your attention` : ', all on track'}.</p>
      </header>

      <section className="attention">
        <h2>Needs attention</h2>
        {alerts.length === 0 ? (
          <p className="muted">Nothing needs action right now. Your upcoming events are on track.</p>
        ) : (
          <ul className="alert-list">
            {alerts.map((a, i) => (
              <li key={i} className={`alert ${a.severity}`}>
                <div>
                  <strong>{a.title}</strong>
                  <p>{a.message}</p>
                </div>
                <div className="alert-actions">
                  <button className="btn primary sm" onClick={() => ask(QUESTION[a.type]?.(byId[a.eventId]?.title) || a.title)}>Ask Copilot</button>
                  {a.eventId && <Link className="btn ghost sm" to={`/events/${a.eventId}`}>Open event</Link>}
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section>
        <div className="section-head">
          <h2>Coming up</h2>
          <Link to="/events" className="link-btn">All events</Link>
        </div>
        {upcoming.length === 0 ? (
          <p className="muted">No upcoming events. <Link to="/events">Create one</Link> to start tracking it.</p>
        ) : (
          <ol className="lineup">
            {upcoming.map((e) => (
              <li key={e.id}>
                <Link to={`/events/${e.id}`} className="lineup-row">
                  <span className="datebox"><span className="d">{fmt.day(e.start_date)}</span><span className="m">{fmt.weekday(e.start_date)}, {fmt.month(e.start_date)}</span></span>
                  <span className="lineup-title">
                    <span className="t">{e.title}</span>
                    <span className="sub">{e.category}, in {e.daysLeft} day{e.daysLeft === 1 ? '' : 's'}{e.status !== 'healthy' ? `. ${BOTTLENECK_LABEL[e.bottleneck]}` : ''}</span>
                  </span>
                  <span className="lineup-progress">
                    <span className="nums"><b>{e.registrations}</b> registered, {e.projectedRegistrations} projected of {e.target}</span>
                    <Bar value={e.projectedRegistrations} max={e.target} status={e.status} />
                  </span>
                  <span className="lineup-score"><Score value={e.score} status={e.status} /><StatusTag status={e.status} /></span>
                </Link>
              </li>
            ))}
          </ol>
        )}
      </section>

      <section className="stat-strip" aria-label="Totals">
        <div><span className="v">{fmt.num(stats.totalEvents)}</span><span className="l">events</span></div>
        <div><span className="v">{fmt.num(stats.totalParticipants)}</span><span className="l">registrations</span></div>
        <div><span className="v">{fmt.num(stats.totalViews)}</span><span className="l">page views</span></div>
        <div><span className="v">{conversion}%</span><span className="l">of views register</span></div>
      </section>

      <section className="two-col">
        <div className="panel">
          <h2>Events by category</h2>
          <ResponsiveContainer width="100%" height={220}>
            <BarChart data={stats.eventsByCategory.map((c) => ({ ...c, count: Number(c.count) }))} margin={{ left: -20 }}>
              <XAxis dataKey="category" tick={{ fontSize: 12 }} tickLine={false} axisLine={false} />
              <YAxis allowDecimals={false} tick={{ fontSize: 12 }} tickLine={false} axisLine={false} />
              <Tooltip cursor={{ fill: 'rgba(27,31,59,0.05)' }} />
              <RBar dataKey="count" name="Events" fill="#1B1F3B" radius={[3, 3, 0, 0]} />
            </BarChart>
          </ResponsiveContainer>
        </div>
        <div className="panel">
          <h2>Recently created</h2>
          <table className="table">
            <tbody>
              {stats.recentEvents.map((e) => (
                <tr key={e.id}>
                  <td><Link to={`/events/${e.id}`}>{e.title}</Link><div className="muted small">{fmt.date(e.start_date)}</div></td>
                  <td className="num">{e.participant_count} registered</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
