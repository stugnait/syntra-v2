'use client';

import { Suspense, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';

const API = process.env.NEXT_PUBLIC_API_URL || '';
const TEAL = 'oklch(0.72 0.17 195)';
const TEAL_DIM = 'oklch(0.72 0.17 195 / 0.12)';

async function apiRequest(path, { method = 'GET', body, token } = {}) {
  const normalizedPath = path.startsWith('/') ? path : `/${path}`;
  const base = String(API || '').trim().replace(/\/$/, '');
  const targets = [];

  if (base) {
    targets.push(`${base}${normalizedPath}`);
  } else {
    targets.push(normalizedPath);
    targets.push(`http://127.0.0.1:8000${normalizedPath}`);
    targets.push(`http://localhost:8000${normalizedPath}`);
  }

  let lastNetworkError = null;

  for (const target of targets) {
    try {
      const response = await fetch(target, {
        method,
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: body ? JSON.stringify(body) : undefined,
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(payload?.error || `HTTP ${response.status}`);
      return payload;
    } catch (error) {
      const isNetworkError = error instanceof TypeError || /Failed to fetch|NetworkError/i.test(String(error?.message || ''));
      if (!isNetworkError) throw error;
      lastNetworkError = error;
    }
  }

  throw new Error(lastNetworkError?.message || 'Failed to fetch');
}

function resolveNextPath(rawNext) {
  const fallback = '/app';
  const value = String(rawNext || '').trim();

  if (!value) return fallback;

  if (value.startsWith('/') && !value.startsWith('//')) {
    if (value.startsWith('/login') || value.startsWith('/register')) return fallback;
    return value;
  }

  try {
    const parsed = new URL(value, window.location.origin);
    if (parsed.origin !== window.location.origin) return fallback;
    const nextPath = `${parsed.pathname}${parsed.search}${parsed.hash}`;
    if (!nextPath.startsWith('/') || nextPath.startsWith('/login') || nextPath.startsWith('/register')) return fallback;
    return nextPath;
  } catch {
    return fallback;
  }
}

function LoginForm() {
  const router = useRouter();
  const params = useSearchParams();
  const next = useMemo(() => resolveNextPath(params.get('next')), [params]);
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [checkingAuth, setCheckingAuth] = useState(true);

  useEffect(() => {
    const savedToken = window.localStorage.getItem('cs2-demo-token');
    if (!savedToken) {
      setCheckingAuth(false);
      return;
    }

    apiRequest('/api/auth/me/', { token: savedToken })
      .then(() => window.location.replace(next))
      .catch(() => {
        window.localStorage.removeItem('cs2-demo-token');
        setCheckingAuth(false);
      });
  }, [next]);

  async function handleSubmit(event) {
    event.preventDefault();
    setError('');
    if (!username || !password) {
      setError('Please fill in all fields.');
      return;
    }
    setLoading(true);
    try {
      const payload = await apiRequest('/api/auth/login/', {
        method: 'POST',
        body: { username, password },
      });
      if (!payload?.token) throw new Error('Login succeeded but token is missing.');
      try {
        window.localStorage.setItem('cs2-demo-token', payload.token);
      } catch {
        // Keep going even if storage is temporarily unavailable.
      }
      await apiRequest('/api/auth/me/', { token: payload.token });
      router.replace(next);
      window.setTimeout(() => window.location.replace(next), 80);
    } catch (exc) {
      setError(exc.message || 'Login failed.');
    } finally {
      setLoading(false);
    }
  }

  if (checkingAuth) {
    return <main className="min-h-screen bg-background" />;
  }

  return (
    <div className="min-h-screen bg-background flex">
      <aside className="hidden lg:flex flex-col justify-between w-[48%] border-r border-border p-12 relative overflow-hidden">
        <div
          className="pointer-events-none absolute inset-0"
          style={{
            backgroundImage:
              'linear-gradient(oklch(0.26 0.006 240 / 0.3) 1px, transparent 1px), linear-gradient(90deg, oklch(0.26 0.006 240 / 0.3) 1px, transparent 1px)',
            backgroundSize: '48px 48px',
          }}
          aria-hidden
        />
        <div
          className="pointer-events-none absolute bottom-1/3 left-1/2 -translate-x-1/2 w-80 h-80 rounded-full blur-3xl opacity-[0.09]"
          style={{ background: TEAL }}
          aria-hidden
        />

        <Link href="/" className="relative z-10 text-sm font-semibold tracking-tight text-foreground">
          SYN<span style={{ color: TEAL }}>TRA</span>
        </Link>

        <div className="relative z-10 animate-in fade-in slide-in-from-bottom-4 duration-500">
          <div className="border border-border rounded-sm p-5 bg-card max-w-sm mb-8">
            <p className="text-xs text-muted-foreground uppercase tracking-widest mb-3">Last session</p>
            <div className="flex items-center justify-between mb-4">
              <span className="text-foreground font-semibold text-sm font-mono">Mirage - Round 14</span>
              <span className="text-xs px-2 py-0.5 rounded-sm font-mono" style={{ background: TEAL_DIM, color: TEAL }}>
                W 13-9
              </span>
            </div>
            <div className="flex gap-5">
              {[
                { label: 'Rating', value: '1.24' },
                { label: 'ADR', value: '88' },
                { label: 'KAST', value: '76%' },
              ].map((stat) => (
                <div key={stat.label}>
                  <p className="text-xs text-muted-foreground mb-0.5">{stat.label}</p>
                  <p className="text-sm font-mono font-medium" style={{ color: TEAL }}>
                    {stat.value}
                  </p>
                </div>
              ))}
            </div>
          </div>
          <p className="text-2xl font-semibold text-foreground tracking-tight leading-snug text-balance">
            The scoreboard shows the result.
            <br />
            Syntra explains the round.
          </p>
        </div>
      </aside>

      <main className="flex flex-1 flex-col justify-center items-center px-6 py-16">
        <div className="w-full max-w-sm animate-in fade-in slide-in-from-bottom-3 duration-400">
          <Link href="/" className="lg:hidden block mb-10 text-sm font-semibold tracking-tight text-foreground">
            SYN<span style={{ color: TEAL }}>TRA</span>
          </Link>

          <h1 className="text-2xl font-semibold text-foreground tracking-tight mb-2">Sign in</h1>
          <p className="text-sm text-muted-foreground mb-8">
            {"Don't have an account? "}
            <Link
              href={`/register?next=${encodeURIComponent(next)}`}
              className="text-foreground underline underline-offset-4 hover:no-underline transition-all"
            >
              Register
            </Link>
          </p>

          <form onSubmit={handleSubmit} className="space-y-4" noValidate>
            <div>
              <label htmlFor="username" className="block text-xs text-muted-foreground mb-1.5 uppercase tracking-wider">
                Username
              </label>
              <input
                id="username"
                type="text"
                autoComplete="username"
                required
                value={username}
                onChange={(event) => setUsername(event.target.value)}
                placeholder="vex"
                className="w-full px-3.5 py-2.5 bg-input border border-border rounded-sm text-sm text-foreground placeholder:text-muted-foreground focus:outline-none focus:border-accent transition-all duration-150"
              />
            </div>

            <div>
              <label htmlFor="password" className="block text-xs text-muted-foreground mb-1.5 uppercase tracking-wider">
                Password
              </label>
              <input
                id="password"
                type="password"
                autoComplete="current-password"
                required
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                placeholder="Password"
                className="w-full px-3.5 py-2.5 bg-input border border-border rounded-sm text-sm text-foreground placeholder:text-muted-foreground focus:outline-none focus:border-accent transition-all duration-150"
              />
            </div>

            {error ? <p className="text-xs text-destructive animate-in fade-in duration-200">{error}</p> : null}

            <button
              type="submit"
              disabled={loading}
              className="w-full px-4 py-2.5 text-sm font-medium bg-foreground text-background rounded-sm hover:bg-accent hover:text-accent-foreground transition-all duration-200 disabled:opacity-50 disabled:cursor-not-allowed mt-2"
            >
              {loading ? 'Signing in...' : 'Sign in'}
            </button>
          </form>

          <div className="mt-8 flex items-center gap-3">
            <span className="flex-1 h-px bg-border" />
            <span className="text-xs text-muted-foreground">or</span>
            <span className="flex-1 h-px bg-border" />
          </div>

          <Link
            href={`/register?intent=faceit&next=${encodeURIComponent('/app/integrations/faceit')}`}
            className="mt-4 w-full px-4 py-2.5 text-sm font-medium border border-border text-foreground rounded-sm hover:border-muted-foreground transition-all duration-200 flex items-center justify-center gap-2"
          >
            <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden>
              <rect x="1" y="1" width="14" height="14" rx="2" stroke="currentColor" strokeWidth="1.5" />
              <path d="M4 8h8M8 4v8" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
            </svg>
            Continue with FACEIT
          </Link>
        </div>
      </main>
    </div>
  );
}

export default function LoginPage() {
  return (
    <Suspense fallback={<main className="min-h-screen bg-background" />}>
      <LoginForm />
    </Suspense>
  );
}
