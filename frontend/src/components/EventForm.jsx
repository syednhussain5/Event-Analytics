import { useState } from 'react';

const CATEGORIES = ['Technology', 'Workshop', 'Career', 'Networking', 'Cultural', 'Sports', 'General'];
const toLocal = (d) => (d ? new Date(new Date(d).getTime() - new Date(d).getTimezoneOffset() * 60000).toISOString().slice(0, 16) : '');

export default function EventForm({ initial, onSubmit, submitLabel }) {
  const [form, setForm] = useState({
    title: initial?.title || '',
    description: initial?.description || '',
    category: initial?.category || 'Technology',
    start_date: toLocal(initial?.start_date),
    end_date: toLocal(initial?.end_date),
    location: initial?.location || '',
  });
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });

  async function submit(e) {
    e.preventDefault();
    if (new Date(form.end_date) <= new Date(form.start_date)) return setError('The end time must be after the start time.');
    setSaving(true);
    try {
      await onSubmit({ ...form, start_date: new Date(form.start_date).toISOString(), end_date: new Date(form.end_date).toISOString() });
    } catch (err) {
      setError(err.message);
      setSaving(false);
    }
  }

  return (
    <form className="form" onSubmit={submit}>
      <label>Title<input value={form.title} onChange={set('title')} required maxLength={255} /></label>
      <label>Description
        <textarea value={form.description} onChange={set('description')} rows={4} placeholder="Who it's for, what they'll get, agenda, speaker" />
        <small>{form.description.length} characters. Events with a clear agenda and benefits usually convert better.</small>
      </label>
      <div className="form-row">
        <label>Category
          <select value={form.category} onChange={set('category')}>{CATEGORIES.map((c) => <option key={c}>{c}</option>)}</select>
        </label>
        <label>Location<input value={form.location} onChange={set('location')} placeholder="Venue or online link" /></label>
      </div>
      <div className="form-row">
        <label>Starts<input type="datetime-local" value={form.start_date} onChange={set('start_date')} required /></label>
        <label>Ends<input type="datetime-local" value={form.end_date} onChange={set('end_date')} required /></label>
      </div>
      {error && <div className="error-note">{error}</div>}
      <div className="form-actions"><button className="btn primary" disabled={saving}>{saving ? 'Saving' : submitLabel}</button></div>
    </form>
  );
}
