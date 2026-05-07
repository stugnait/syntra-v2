'use client';

import { Suspense } from 'react';
import { useState } from 'react';
import { useSearchParams } from 'next/navigation';

const API = process.env.NEXT_PUBLIC_API_URL || '';

async function apiRequest(path, { method = 'GET', body } = {}) {
  const response = await fetch(`${API}${path}`, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(payload?.error || `HTTP ${response.status}`);
  return payload;
}

function LoginForm() {
  const params = useSearchParams();
  const next = params.get('next') || '/app';
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  async function submit(event) {
    event.preventDefault();
    setError('');
    setLoading(true);
    try {
      const payload = await apiRequest('/api/auth/login/', {
        method: 'POST',
        body: { username, email: '', password },
      });
      window.localStorage.setItem('cs2-demo-token', payload.token);
      window.location.href = next;
    } catch (exc) {
      setError(exc.message);
    } finally {
      setLoading(false);
    }
  }

  return (
      <main className="auth-route">
        <a className="cs-brand" href="/"><span>S</span><b>SYNTRA</b></a>
        <form className="auth-route-card" onSubmit={submit}>
          <h1>Welcome back</h1>
          <p>Continue your CS2 review workspace.</p>
          <label className="field">
            <span>Username</span>
            <input value={username} onChange={(event) => setUsername(event.target.value)} autoComplete="username" />
          </label>
          <label className="field">
            <span>Password</span>
            <input value={password} onChange={(event) => setPassword(event.target.value)} type="password" autoComplete="current-password" />
          </label>
          <button className="cs-btn primary" disabled={loading} type="submit">{loading ? 'Logging in...' : 'Log in'}</button>
          <a className="cs-btn ghost" href={`/register?next=${encodeURIComponent(next)}`}>Create account</a>
          {error ? <div className="error">{error}</div> : null}
        </form>
      </main>
  );
}

export default function LoginPage() {
  return (
      <Suspense fallback={<main className="auth-route"><section className="auth-route-card"><h1>Welcome back</h1></section></main>}>
        <LoginForm />
      </Suspense>
  );
}
