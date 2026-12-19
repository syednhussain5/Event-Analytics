import { useState } from 'react';
import { api } from '../api';
import { useUser } from '../App.jsx';

export default function Login() {
  const { login } = useUser();
  const [mode, setMode] = useState('login');
  const [form, setForm] = useState({ name: '', email: '', password: '' });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });

  async function submit(e) {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      const data = await api(`/auth/${mode}`, { method: 'POST', body: mode === 'login' ? { email: form.email, password: form.password } : form });
      login(data.user, data.token);
    } catch (err) {
      setError(err.message === 'Invalid credentials' ? 'That email and password don\'t match an account.' : err.message);
      setBusy(false);
    }
  }

  return (
    <div className="auth">
      <div className="auth-poster">
        <span className="brand-mark big" aria-hidden="true" />
        <h1>EventFlow</h1>
        <p>See which events need help, why, and what to do about it, with an AI copilot that reads your own numbers.</p>
      </div>
      <form className="auth-form form" onSubmit={submit}>
        <h2>{mode === 'login' ? 'Log in' : 'Create an organizer account'}</h2>
        {mode === 'register' && <label>Name<input value={form.name} onChange={set('name')} required /></label>}
        <label>Email<input type="email" value={form.email} onChange={set('email')} required autoComplete="email" /></label>
        <label>Password<input type="password" value={form.password} onChange={set('password')} required minLength={6} autoComplete={mode === 'login' ? 'current-password' : 'new-password'} /></label>
        {error && <div className="error-note">{error}</div>}
        <button className="btn primary wide" disabled={busy}>{busy ? 'Please wait' : mode === 'login' ? 'Log in' : 'Create account'}</button>
        <button type="button" className="link-btn" onClick={() => { setMode(mode === 'login' ? 'register' : 'login'); setError(''); }}>
          {mode === 'login' ? 'New here? Create an account' : 'Already have an account? Log in'}
        </button>
        {mode === 'login' && <p className="hint">Demo data: run <code>npm run seed</code> in the backend, then log in as demo@eventflow.dev.</p>}
      </form>
    </div>
  );
}
