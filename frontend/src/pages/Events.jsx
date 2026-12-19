import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { api, fmt } from '../api';
import EventForm from '../components/EventForm.jsx';
import { ErrorNote, Loading, Modal, Score } from '../components/ui.jsx';

export default function Events() {
  const navigate = useNavigate();
  const [events, setEvents] = useState(null);
  const [health, setHealth] = useState({});
  const [scope, setScope] = useState('mine');
  const [when, setWhen] = useState('upcoming');
  const [query, setQuery] = useState('');
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState('');

  const load = () => Promise.all([api('/events'), api('/insights/health')])
    .then(([all, h]) => { setEvents(all); setHealth(Object.fromEntries(h.events.map((e) => [e.id, e]))); })
    .catch((e) => setError(e.message));
  useEffect(() => { load(); }, []);

  const list = useMemo(() => {
    if (!events) return [];
    const now = new Date();
    return events
      .filter((e) => (scope === 'mine' ? health[e.id] : true))
      .filter((e) => (when === 'all' ? true : when === 'upcoming' ? new Date(e.start_date) > now : new Date(e.start_date) <= now))
      .filter((e) => `${e.title} ${e.category} ${e.location}`.toLowerCase().includes(query.toLowerCase()))
      .sort((a, b) => (when === 'upcoming' ? new Date(a.start_date) - new Date(b.start_date) : new Date(b.start_date) - new Date(a.start_date)));
  }, [events, health, scope, when, query]);

  if (error) return <ErrorNote error={error} />;
  if (!events) return <Loading />;

  return (
    <div className="page">
      <header className="page-head row">
        <div>
          <h1>Events</h1>
          <p>{list.length} shown</p>
        </div>
        <button className="btn primary" onClick={() => setCreating(true)}>Create event</button>
      </header>

      <div className="filters">
        <div className="segmented" role="group" aria-label="Whose events">
          {[['mine', 'My events'], ['all', 'All organizers']].map(([v, l]) => <button key={v} className={scope === v ? 'on' : ''} onClick={() => setScope(v)}>{l}</button>)}
        </div>
        <div className="segmented" role="group" aria-label="When">
          {[['upcoming', 'Upcoming'], ['past', 'Past'], ['all', 'All']].map(([v, l]) => <button key={v} className={when === v ? 'on' : ''} onClick={() => setWhen(v)}>{l}</button>)}
        </div>
        <input className="search" placeholder="Search title, category or place" value={query} onChange={(e) => setQuery(e.target.value)} aria-label="Search events" />
      </div>

      {list.length === 0 ? (
        <p className="muted">No events match. Change the filters or create an event.</p>
      ) : (
        <table className="table events-table">
          <thead><tr><th>Event</th><th>Date</th><th>Category</th><th className="num">Registered</th><th className="num">Health</th></tr></thead>
          <tbody>
            {list.map((e) => {
              const h = health[e.id];
              return (
                <tr key={e.id} onClick={() => navigate(`/events/${e.id}`)} className="clickable">
                  <td><Link to={`/events/${e.id}`} onClick={(ev) => ev.stopPropagation()}>{e.title}</Link><div className="muted small">{e.location}{scope === 'all' ? ` · ${e.organizer_name}` : ''}</div></td>
                  <td>{fmt.dateTime(e.start_date)}</td>
                  <td>{e.category}</td>
                  <td className="num">{e.participant_count}</td>
                  <td className="num">{h ? <Score value={h.score} status={h.status} size="sm" /> : <span className="muted">—</span>}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}

      {creating && (
        <Modal title="Create event" onClose={() => setCreating(false)}>
          <EventForm submitLabel="Create event" onSubmit={async (data) => { const ev = await api('/events', { method: 'POST', body: data }); navigate(`/events/${ev.id}`); }} />
        </Modal>
      )}
    </div>
  );
}
