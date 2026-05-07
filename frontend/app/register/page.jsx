'use client';

import { Suspense, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';

const API = process.env.NEXT_PUBLIC_API_URL || '';
const TEAL = 'oklch(0.72 0.17 195)';
const TEAL_DIM = 'oklch(0.72 0.17 195 / 0.12)';

const features = [
  'Radar replay - pause and inspect every fight',
  'Player stats - rating, ADR, KAST per round',
  'Zone heatmaps - see where control breaks',
  'AI reports - grounded in parsed match facts',
  'FACEIT sync - matches flow in automatically',
];

const plans = [
  { label: 'Free', price: '$0', desc: 'Manual upload + basic stats' },
  { label: 'Starter', price: '$5', desc: 'Radar replay + FACEIT imports', highlight: true },
  { label: 'Pro', price: '$20', desc: 'AI analysis + custom zones' },
];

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

function RegisterForm() {
  const router = useRouter();
  const params = useSearchParams();
  const intent = params.get('intent') || '';
  const next = useMemo(() => resolveNextPath(params.get('next')), [params]);
  const [form, setForm] = useState({ username: '', email: '', password: '', confirm: '' });
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [checkingAuth, setCheckingAuth] = useState(true);

  const subtitle = useMemo(() => {
    if (intent === 'upload') return 'Create an account to save your demo and open the parsed review.';
    if (intent === 'faceit') return 'Create an account to connect FACEIT and import matches.';
    return 'Create your CS2 review workspace.';
  }, [intent]);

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

  function update(field) {
    return (event) => setForm((prev) => ({ ...prev, [field]: event.target.value }));
  }

  async function handleSubmit(event) {
    event.preventDefault();
    setError('');
    if (!form.username || !form.password || !form.confirm) {
      setError('Please fill in username and password fields.');
      return;
    }
    if (form.password !== form.confirm) {
      setError('Passwords do not match.');
      return;
    }
    setLoading(true);
    try {
      const payload = await apiRequest('/api/auth/register/', {
        method: 'POST',
        body: { username: form.username, email: form.email, password: form.password },
      });
      if (!payload?.token) throw new Error('Registration succeeded but token is missing.');
      try {
        window.localStorage.setItem('cs2-demo-token', payload.token);
      } catch {
        // Keep going even if storage is temporarily unavailable.
      }
      await apiRequest('/api/auth/me/', { token: payload.token });
      router.replace(next);
      window.setTimeout(() => window.location.replace(next), 80);
    } catch (exc) {
      setError(exc.message || 'Registration failed.');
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
          className="pointer-events-none absolute top-1/3 left-1/2 -translate-x-1/2 w-80 h-80 rounded-full blur-3xl opacity-[0.09]"
          style={{ background: TEAL }}
          aria-hidden
        />

        <Link href="/" className="relative z-10 text-sm font-semibold tracking-tight text-foreground">
          SYN<span style={{ color: TEAL }}>TRA</span>
        </Link>

        <div className="relative z-10 animate-in fade-in slide-in-from-bottom-4 duration-500">
          <ul className="space-y-4 mb-10" aria-label="Syntra features">
            {features.map((item, index) => (
              <li
                key={item}
                className="flex items-start gap-3 animate-in fade-in slide-in-from-left-2 duration-400"
                style={{ animationDelay: `${index * 60}ms` }}
              >
                <svg width="14" height="14" viewBox="0 0 14 14" fill="none" className="mt-0.5 shrink-0" aria-hidden>
                  <path d="M2 7l3.5 3.5L12 3" stroke={TEAL} strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
                <span className="text-sm text-muted-foreground leading-relaxed">{item}</span>
              </li>
            ))}
          </ul>

          <div className="flex gap-3 mb-10">
            {plans.map((plan) => (
              <div
                key={plan.label}
                className="flex-1 border rounded-sm px-3 py-3"
                style={{
                  borderColor: plan.highlight ? 'oklch(0.72 0.17 195 / 0.45)' : 'oklch(0.26 0.006 240)',
                  background: plan.highlight ? TEAL_DIM : 'transparent',
                }}
              >
                <p className="text-xs font-mono text-muted-foreground mb-0.5">{plan.label}</p>
                <p className="text-base font-semibold text-foreground" style={plan.highlight ? { color: TEAL } : {}}>
                  {plan.price}
                </p>
                <p className="text-[10px] text-muted-foreground mt-0.5 leading-snug">{plan.desc}</p>
              </div>
            ))}
          </div>

          <p className="text-2xl font-semibold text-foreground tracking-tight leading-snug text-balance">
            Your next fix is already
            <br />
            inside your last demo.
          </p>
        </div>
      </aside>

      <main className="flex flex-1 flex-col justify-center items-center px-6 py-16">
        <div className="w-full max-w-sm animate-in fade-in slide-in-from-bottom-3 duration-400">
          <Link href="/" className="lg:hidden block mb-10 text-sm font-semibold tracking-tight text-foreground">
            SYN<span style={{ color: TEAL }}>TRA</span>
          </Link>

          <h1 className="text-2xl font-semibold text-foreground tracking-tight mb-2">Create account</h1>
          <p className="text-sm text-muted-foreground mb-2">
            Already have an account?{' '}
            <Link
              href={`/login?next=${encodeURIComponent(next)}`}
              className="text-foreground underline underline-offset-4 hover:no-underline transition-all"
            >
              Sign in
            </Link>
          </p>
          <p className="text-sm text-muted-foreground mb-8">{subtitle}</p>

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
                value={form.username}
                onChange={update('username')}
                placeholder="vex"
                className="w-full px-3.5 py-2.5 bg-input border border-border rounded-sm text-sm text-foreground placeholder:text-muted-foreground focus:outline-none focus:border-accent transition-all duration-150"
              />
            </div>

            <div>
              <label htmlFor="email" className="block text-xs text-muted-foreground mb-1.5 uppercase tracking-wider">
                Email optional
              </label>
              <input
                id="email"
                type="email"
                autoComplete="email"
                value={form.email}
                onChange={update('email')}
                placeholder="you@example.com"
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
                autoComplete="new-password"
                required
                value={form.password}
                onChange={update('password')}
                placeholder="Password"
                className="w-full px-3.5 py-2.5 bg-input border border-border rounded-sm text-sm text-foreground placeholder:text-muted-foreground focus:outline-none focus:border-accent transition-all duration-150"
              />
            </div>

            <div>
              <label htmlFor="confirm" className="block text-xs text-muted-foreground mb-1.5 uppercase tracking-wider">
                Confirm password
              </label>
              <input
                id="confirm"
                type="password"
                autoComplete="new-password"
                required
                value={form.confirm}
                onChange={update('confirm')}
                placeholder="Confirm password"
                className="w-full px-3.5 py-2.5 bg-input border border-border rounded-sm text-sm text-foreground placeholder:text-muted-foreground focus:outline-none focus:border-accent transition-all duration-150"
              />
            </div>

            {error ? <p className="text-xs text-destructive animate-in fade-in duration-200">{error}</p> : null}

            <button
              type="submit"
              disabled={loading}
              className="w-full px-4 py-2.5 text-sm font-medium bg-foreground text-background rounded-sm hover:bg-accent hover:text-accent-foreground transition-all duration-200 disabled:opacity-50 disabled:cursor-not-allowed mt-2"
            >
              {loading ? 'Creating account...' : 'Start analysis'}
            </button>

            <p className="text-xs text-muted-foreground text-center leading-relaxed">
              By creating an account you agree to our Terms and Privacy Policy.
            </p>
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

export default function RegisterPage() {
  return (
    <Suspense fallback={<main className="min-h-screen bg-background" />}>
      <RegisterForm />
    </Suspense>
  );
}
