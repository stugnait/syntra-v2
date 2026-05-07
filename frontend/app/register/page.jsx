'use client';

import { Suspense } from 'react';
import { useMemo, useState } from 'react';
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

function RegisterForm() {
  const params = useSearchParams();
  const intent = params.get('intent') || '';
  const next = params.get('next') || '/app';
  const [username, setUsername] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const subtext = useMemo(() => {
    if (intent === 'upload') return 'Create an account to save your demo and open the parsed review.';
    if (intent === 'faceit') return 'Create an account to connect FACEIT and import matches.';
    return 'Create your CS2 review workspace.';
  }, [intent]);

  async function submit(event) {
    event.preventDefault();
    setError('');
    setLoading(true);
    try {
      const payload = await apiRequest('/api/auth/register/', {
        method: 'POST',
        body: { username, email, password },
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
          <h1>Create your SYNTRA account</h1>
          <p>{subtext}</p>
          <label className="field">
            <span>Username</span>
            <input value={username} onChange={(event) => setUsername(event.target.value)} autoComplete="username" />
          </label>
          <label className="field">
            <span>Email optional</span>
            <input value={email} onChange={(event) => setEmail(event.target.value)} autoComplete="email" />
          </label>
          <label className="field">
            <span>Password</span>
            <input value={password} onChange={(event) => setPassword(event.target.value)} type="password" autoComplete="new-password" />
          </label>
          <button className="cs-btn primary" disabled={loading} type="submit">{loading ? 'Creating...' : 'Create account'}</button>
          <a className="cs-btn ghost" href={`/login?next=${encodeURIComponent(next)}`}>I already have an account</a>
          {error ? <div className="error">{error}</div> : null}
        </form>
      </main>
  );
}

export default function RegisterPage() {
  return (
      <Suspense fallback={<main className="auth-route"><section className="auth-route-card"><h1>Create your Syntra account</h1></section></main>}>
        <RegisterForm />
      </Suspense>
  );
}
