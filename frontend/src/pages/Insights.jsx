import { useEffect, useState } from 'react';
import { Bar, BarChart, CartesianGrid, Line, LineChart, ReferenceDot, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { api } from '../api';
import { useCopilot } from '../components/Layout.jsx';
import { Loading } from '../components/ui.jsx';

const REC_TITLES = { best_day: 'Best day', best_category: 'Best category', best_timing: 'Best time of day', engagement: 'Engagement', demographics: 'Audience' };
const DAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
const INTENT_LABEL = {
  low_registrations: 'Low registrations', low_conversion: 'Views not converting', promotion: 'Promotion', scheduling: 'Scheduling',
  audience: 'Audience', new_event: 'New event', crisis: 'Something went wrong', capacity: 'Capacity', performance: 'Performance', no_show: 'No-shows', draft: 'Writing', general: 'General',
};

export default function Insights() {
  const { ask } = useCopilot();
  const [recs, setRecs] = useState(null);
  const [recError, setRecError] = useState('');
  const [anomalies, setAnomalies] = useState(null);
  const [usage, setUsage] = useState(null);

  useEffect(() => {
    api('/insights/recommendations').then(setRecs).catch((e) => setRecError(e.message));
    api('/insights/anomalies').then(setAnomalies).catch(() => setAnomalies({ error: true }));
    api('/assistant/stats').then(setUsage).catch(() => {});
  }, []);

  const dayData = recs?.best_day?.data ? DAYS.filter((d) => recs.best_day.data[d]).map((d) => ({ day: d.slice(0, 3), avg: Number(recs.best_day.data[d].avg_participants.toFixed(1)) })) : [];
  const catData = recs?.best_category?.data ? Object.entries(recs.best_category.data).map(([k, v]) => ({ category: k, avg: Number(v.avg_participants.toFixed(1)) })).sort((a, b) => b.avg - a.avg) : [];

  return (
    <div className="page">
      <header className="page-head">
        <h1>Insights</h1>
        <p>Patterns from all your events, from the ML service.</p>
      </header>

      {recError && <div className="error-note">{recError}. Start the ML service (python app.py in ml-service) to see recommendations.</div>}
      {!recs && !recError && <Loading label="Analysing your events" />}

      {recs && (
        <section>
          <ul className="rec-list">
            {Object.entries(recs).map(([k, r]) => (
              <li key={k}>
                <span className="rec-kind">{REC_TITLES[k] || k}</span>
                <span className="rec-main"><b>{r.recommendation}</b><span className="muted">{r.details}</span></span>
                <span className={`conf ${r.confidence}`}>{r.confidence} confidence</span>
              </li>
            ))}
          </ul>
          <button className="btn ghost" onClick={() => ask('Plan my next event using these insights')}>Plan my next event with Copilot</button>
        </section>
      )}

      {recs && (
        <section className="two-col">
          <div className="panel">
            <h2>Average registrations by weekday</h2>
            <ResponsiveContainer width="100%" height={220}>
              <BarChart data={dayData} margin={{ left: -20 }}>
                <XAxis dataKey="day" tick={{ fontSize: 12 }} tickLine={false} axisLine={false} />
                <YAxis tick={{ fontSize: 12 }} tickLine={false} axisLine={false} />
                <Tooltip cursor={{ fill: 'rgba(27,31,59,0.05)' }} />
                <Bar dataKey="avg" name="Avg registrations" fill="#1B1F3B" radius={[3, 3, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
          <div className="panel">
            <h2>Average registrations by category</h2>
            <ResponsiveContainer width="100%" height={220}>
              <BarChart data={catData} layout="vertical" margin={{ left: 20 }}>
                <XAxis type="number" tick={{ fontSize: 12 }} tickLine={false} axisLine={false} />
                <YAxis type="category" dataKey="category" tick={{ fontSize: 12 }} tickLine={false} axisLine={false} width={90} />
                <Tooltip cursor={{ fill: 'rgba(27,31,59,0.05)' }} />
                <Bar dataKey="avg" name="Avg registrations" fill="#F2A81D" radius={[0, 3, 3, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </section>
      )}

      <section className="panel">
        <h2>Unusual activity days</h2>
        {!anomalies && <Loading />}
        {anomalies?.error && <p className="muted">Anomaly detection needs the ML service.</p>}
        {anomalies?.message && <p className="muted">{anomalies.message}</p>}
        {anomalies?.series?.length > 0 && (
          <>
            <ResponsiveContainer width="100%" height={220}>
              <LineChart data={anomalies.series} margin={{ left: -20, right: 8 }}>
                <CartesianGrid stroke="#E3E7EE" vertical={false} />
                <XAxis dataKey="date" tick={{ fontSize: 11 }} tickFormatter={(d) => d.slice(5)} tickLine={false} axisLine={false} minTickGap={30} />
                <YAxis tick={{ fontSize: 11 }} tickLine={false} axisLine={false} />
                <Tooltip />
                <Line type="monotone" dataKey="activity" name="Views and registrations" stroke="#1B1F3B" strokeWidth={1.6} dot={false} />
                {anomalies.anomalies.map((a) => <ReferenceDot key={a.date} x={a.date} y={a.activity} r={6} fill={a.type === 'spike' ? '#F2A81D' : '#C2412D'} stroke="#fff" />)}
              </LineChart>
            </ResponsiveContainer>
            <p className="small muted">
              Typical day: {anomalies.baseline_daily_activity} actions. {anomalies.anomalies.length
                ? `${anomalies.anomalies.length} unusual day(s), marked on the chart. Spikes often follow a share in a big group; find out what happened and repeat it.`
                : 'No unusual days in the last 60 days.'}
            </p>
          </>
        )}
      </section>

      {usage && usage.questions > 0 && (
        <section className="panel">
          <h2>How you use Copilot</h2>
          <div className="stat-strip inline">
            <div><span className="v">{usage.questions}</span><span className="l">questions asked</span></div>
            <div><span className="v">{usage.helpful + usage.not_helpful ? `${Math.round((usage.helpful / (usage.helpful + usage.not_helpful)) * 100)}%` : '—'}</span><span className="l">rated helpful</span></div>
            <div><span className="v">{usage.avg_latency_ms ? `${(usage.avg_latency_ms / 1000).toFixed(1)}s` : '—'}</span><span className="l">average answer time</span></div>
            <div><span className="v">{usage.llm_answers ? `${Math.round((usage.llm_answers_grounded / usage.llm_answers) * 100)}%` : '—'}</span><span className="l">AI answers with every number verified</span></div>
          </div>
          <ul className="intent-list">
            {usage.intents.map((i) => <li key={i.intent}><span>{INTENT_LABEL[i.intent] || i.intent}</span><b>{i.count}</b></li>)}
          </ul>
        </section>
      )}
    </div>
  );
}
