import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { Area, Bar as RBar, BarChart, ComposedChart, Line, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { api, download, fmt } from '../api';
import { useCopilot } from '../components/Layout.jsx';
import EventForm from '../components/EventForm.jsx';
import { BOTTLENECK_LABEL, ErrorNote, Loading, Modal, Score, StatusTag } from '../components/ui.jsx';

const AGE_ORDER = ['Under 20', '20-25', '26-30', 'Over 30'];
const METHOD_LABEL = {
  booking_curve_isotonic: 'Booking-curve model trained on your past events',
  linear_pace: 'Linear pace (not enough past events for the booking curve yet)',
  historical_average_pace: 'Your average registration pace (not enough data for a model yet)',
};

export default function EventDetail() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { ask } = useCopilot();
  const [event, setEvent] = useState(null);
  const [stats, setStats] = useState(null);
  const [health, setHealth] = useState(null);
  const [funnel, setFunnel] = useState(null);
  const [forecast, setForecast] = useState(null);
  const [modal, setModal] = useState(null);
  const [error, setError] = useState('');
  const [note, setNote] = useState('');

  const load = async () => {
    try {
      const [ev, an, h] = await Promise.all([api(`/events/${id}`), api(`/analytics/event/${id}`), api('/insights/health')]);
      setEvent(ev);
      setStats(an);
      const mine = h.events.find((e) => String(e.id) === String(id));
      setHealth(mine || null);
      if (mine) {
        api(`/insights/events/${id}/funnel`).then(setFunnel).catch(() => {});
        api(`/insights/events/${id}/forecast`).then(setForecast).catch(() => setForecast({ error: 'Forecast unavailable. Is the ML service running?' }));
      }
    } catch (e) {
      setError(e.message);
    }
  };
  useEffect(() => { load(); /* eslint-disable-next-line */ }, [id]);

  if (error) return <div className="page"><ErrorNote error={error} /><Link to="/events">Back to events</Link></div>;
  if (!event || !stats) return <Loading />;

  const isMine = Boolean(health);
  const ages = AGE_ORDER.map((g) => ({ group: g, count: Number(stats.ageDistribution.find((a) => a.age_group === g)?.count || 0) }));
  const forecastData = forecast && !forecast.error ? [
    ...forecast.history.map((p) => ({ date: p.date, actual: p.registrations })),
    ...forecast.projection.map((p) => ({ date: p.date, predicted: p.predicted })),
  ] : [];
  if (forecastData.length && forecast.history.length) {
    // Join the two lines at today's value
    const lastActual = forecast.history[forecast.history.length - 1];
    const idx = forecastData.findIndex((p) => p.date === lastActual.date);
    if (idx >= 0) forecastData[idx].predicted = lastActual.registrations;
  }

  async function remove() {
    if (!window.confirm(`Delete "${event.title}" and all its registrations? This can't be undone.`)) return;
    await api(`/events/${id}`, { method: 'DELETE' });
    navigate('/events');
  }

  return (
    <div className="page">
      <Link to="/events" className="link-btn back">All events</Link>
      <header className="event-head">
        <div className="datebox big"><span className="d">{fmt.day(event.start_date)}</span><span className="m">{fmt.month(event.start_date)} {new Date(event.start_date).getFullYear()}</span></div>
        <div className="event-head-main">
          <h1 className="poster-title">{event.title}</h1>
          <p className="muted">{fmt.dateTime(event.start_date)}, {event.location || 'location not set'}. {event.category}. Organized by {event.organizer_name}.</p>
          <div className="head-actions">
            {isMine && <button className="btn primary" onClick={() => ask(`How is "${event.title}" doing and what should I do next?`)}>Ask Copilot about this event</button>}
            <button className="btn ghost" onClick={() => setModal('register')}>Add participant</button>
            {isMine && <button className="btn ghost" onClick={() => download(`/insights/events/${id}/participants.csv`, `${event.title}-participants.csv`).catch((e) => setNote(e.message))}>Export CSV</button>}
            {isMine && <button className="btn ghost" onClick={() => setModal('edit')}>Edit</button>}
            {isMine && <button className="btn danger-ghost" onClick={remove}>Delete</button>}
          </div>
          {note && <div className="ok-note">{note}</div>}
        </div>
        {health && (
          <div className="health-block">
            <Score value={health.score} status={health.status} size="xl" />
            <StatusTag status={health.status} />
            <dl className="breakdown">
              <dt>Reach</dt><dd>{health.breakdown.reach}/40</dd>
              <dt>Conversion</dt><dd>{health.breakdown.conversion}/30</dd>
              <dt>Momentum</dt><dd>{health.breakdown.momentum}/30</dd>
            </dl>
            {health.status !== 'healthy' && <p className="small">Biggest issue: {BOTTLENECK_LABEL[health.bottleneck].toLowerCase()}.</p>}
          </div>
        )}
      </header>

      {event.description && <p className="description">{event.description}</p>}

      <section className="stat-strip">
        <div><span className="v">{stats.views}</span><span className="l">views</span></div>
        <div><span className="v">{stats.registrations}</span><span className="l">registrations</span></div>
        <div><span className="v">{funnel ? `${funnel.conversionRate}%` : '—'}</span><span className="l">of views register</span></div>
        <div><span className="v">{health ? (health.upcoming ? health.daysLeft : 'Done') : '—'}</span><span className="l">{health?.upcoming ? 'days to go' : 'status'}</span></div>
      </section>

      {isMine && (
        <section className="panel">
          <div className="section-head">
            <h2>Registration forecast</h2>
            {forecast && !forecast.error && forecast.status === 'upcoming' && (
              <span className="forecast-figure">
                <b>{forecast.predicted_final}</b> expected by the start, likely between {forecast.interval.low} and {forecast.interval.high}
              </span>
            )}
          </div>
          {!forecast && <Loading label="Running forecast" />}
          {forecast?.error && <p className="muted">{forecast.error}</p>}
          {forecast && !forecast.error && (
            <>
              <ResponsiveContainer width="100%" height={240}>
                <ComposedChart data={forecastData} margin={{ left: -20, right: 8 }}>
                  <XAxis dataKey="date" tick={{ fontSize: 11 }} tickFormatter={(d) => d.slice(5)} tickLine={false} axisLine={false} minTickGap={24} />
                  <YAxis allowDecimals={false} tick={{ fontSize: 11 }} tickLine={false} axisLine={false} />
                  <Tooltip />
                  <Area type="monotone" dataKey="actual" name="Registered" stroke="#1B1F3B" fill="rgba(27,31,59,0.10)" strokeWidth={2} />
                  <Line type="monotone" dataKey="predicted" name="Forecast" stroke="#C98500" strokeDasharray="5 4" strokeWidth={2} dot={false} />
                </ComposedChart>
              </ResponsiveContainer>
              <p className="small muted">{METHOD_LABEL[forecast.method] || forecast.method}{forecast.trained_on_events ? ` (${forecast.trained_on_events} events)` : ''}.{forecast.confidence === 'low' ? ' Early days: treat this as a rough guide.' : ''}</p>
            </>
          )}
        </section>
      )}

      <section className="two-col">
        <div className="panel">
          <h2>Activity in the last 7 days</h2>
          {stats.activityOverTime.length === 0 ? <p className="muted">No activity in the last week.</p> : (
            <ResponsiveContainer width="100%" height={200}>
              <BarChart data={stats.activityOverTime.map((a) => ({ date: fmt.date(a.date), count: Number(a.count) }))} margin={{ left: -20 }}>
                <XAxis dataKey="date" tick={{ fontSize: 11 }} tickLine={false} axisLine={false} />
                <YAxis allowDecimals={false} tick={{ fontSize: 11 }} tickLine={false} axisLine={false} />
                <Tooltip cursor={{ fill: 'rgba(27,31,59,0.05)' }} />
                <RBar dataKey="count" name="Actions" fill="#1B1F3B" radius={[3, 3, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          )}
        </div>
        <div className="panel">
          <h2>Participant ages</h2>
          {stats.registrations === 0 ? <p className="muted">No participants yet.</p> : (
            <ResponsiveContainer width="100%" height={200}>
              <BarChart data={ages} layout="vertical" margin={{ left: 10 }}>
                <XAxis type="number" allowDecimals={false} tick={{ fontSize: 11 }} tickLine={false} axisLine={false} />
                <YAxis type="category" dataKey="group" tick={{ fontSize: 12 }} tickLine={false} axisLine={false} width={70} />
                <Tooltip cursor={{ fill: 'rgba(27,31,59,0.05)' }} />
                <RBar dataKey="count" name="Participants" fill="#F2A81D" radius={[0, 3, 3, 0]} />
              </BarChart>
            </ResponsiveContainer>
          )}
        </div>
      </section>

      {modal === 'edit' && (
        <Modal title="Edit event" onClose={() => setModal(null)}>
          <EventForm initial={event} submitLabel="Save changes" onSubmit={async (data) => { await api(`/events/${id}`, { method: 'PUT', body: data }); setModal(null); load(); }} />
        </Modal>
      )}
      {modal === 'register' && (
        <Modal title="Add participant" onClose={() => setModal(null)}>
          <RegisterForm onSubmit={async (data) => { await api(`/events/${id}/register`, { method: 'POST', body: data }); setModal(null); setNote(`Added ${data.name}.`); load(); }} />
        </Modal>
      )}
    </div>
  );
}

function RegisterForm({ onSubmit }) {
  const [form, setForm] = useState({ name: '', email: '', age: '' });
  const [error, setError] = useState('');
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });
  return (
    <form className="form" onSubmit={async (e) => {
      e.preventDefault();
      try { await onSubmit({ ...form, age: form.age ? Number(form.age) : null }); } catch (err) { setError(err.message); }
    }}>
      <label>Name<input value={form.name} onChange={set('name')} required /></label>
      <label>Email<input type="email" value={form.email} onChange={set('email')} required /></label>
      <label>Age<input type="number" min="5" max="120" value={form.age} onChange={set('age')} /></label>
      {error && <div className="error-note">{error}</div>}
      <div className="form-actions"><button className="btn primary">Add participant</button></div>
    </form>
  );
}
