'use client';

import { useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';

const API = process.env.NEXT_PUBLIC_API_URL || '';
const ACTIVE_REVIEW_TARGET_STORAGE_KEY = 'cs2-active-review-target';
const ACTIVE_REVIEW_JOB_ID_STORAGE_KEY = 'cs2-active-review-job-id';
const AUTH_TOKEN_STORAGE_KEY = 'cs2-demo-token';

const STAGE_ORDER = [
  'queued',
  'loading_demoparser2',
  'opening_demo',
  'reading_header',
  'extracting_events',
  'extracting_ticks',
  'building_radar_frames',
  'attaching_zones',
  'building_dashboard',
  'finding_map_image',
  'finalizing',
  'done',
];

const STAGE_META = {
  queued: { eyebrow: 'Queued', title: 'Booking parser slot', description: 'Preparing the pipeline and reserving the parser job.', accent: 'var(--demo-loader-cyan)' },
  loading_demoparser2: { eyebrow: 'Parser', title: 'Warming up demoparser2', description: 'Booting the parser runtime for the heavy lift.', accent: 'var(--demo-loader-violet)' },
  opening_demo: { eyebrow: 'File access', title: 'Opening the demo container', description: 'Mounting the raw `.dem` so extraction can begin.', accent: 'var(--demo-loader-gold)' },
  reading_header: { eyebrow: 'Metadata', title: 'Reading match header', description: 'Collecting map, tickrate, and core match metadata.', accent: 'var(--demo-loader-cyan)' },
  extracting_events: { eyebrow: 'Events', title: 'Extracting kills, damage, utility', description: 'Turning raw game actions into a structured event timeline.', accent: 'var(--demo-loader-pink)' },
  extracting_ticks: { eyebrow: 'Timeline', title: 'Building the tick stream', description: 'Shaping the replay timeline for later round playback.', accent: 'var(--demo-loader-cyan)' },
  building_radar_frames: { eyebrow: 'Replay', title: 'Composing radar frames', description: 'Generating the positional layer for round-by-round playback.', accent: 'var(--demo-loader-violet)' },
  attaching_zones: { eyebrow: 'Zones', title: 'Attaching tactical zones', description: 'Binding parsed movement and deaths to map control regions.', accent: 'var(--demo-loader-gold)' },
  building_dashboard: { eyebrow: 'Stats', title: 'Building player and round summaries', description: 'Condensing raw parsed data into the dashboard and review cards.', accent: 'var(--demo-loader-cyan)' },
  finding_map_image: { eyebrow: 'Map assets', title: 'Syncing the map visuals', description: 'Matching the replay to the right map layer.', accent: 'var(--demo-loader-violet)' },
  finalizing: { eyebrow: 'Finalize', title: 'Packing the review workspace', description: 'Final pass before we open the review experience.', accent: 'var(--demo-loader-pink)' },
  done: { eyebrow: 'Ready', title: 'Review workspace is ready', description: 'Parsing finished cleanly. Opening the match review next.', accent: 'var(--demo-loader-cyan)' },
  error: { eyebrow: 'Issue', title: 'Parsing stopped', description: 'The pipeline hit an error. You can return and upload again.', accent: 'var(--demo-loader-pink)' },
};

function readStoredToken() {
  if (typeof window === 'undefined') return '';

  try {
    return window.localStorage.getItem(AUTH_TOKEN_STORAGE_KEY) || '';
  } catch {
    return '';
  }
}

async function apiRequest(path, { token, method = 'GET', body, headers = {} } = {}) {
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
          ...(body instanceof FormData ? {} : { 'Content-Type': 'application/json' }),
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
          ...headers,
        },
        body: body instanceof FormData ? body : body ? JSON.stringify(body) : undefined,
      });

      let payload = null;

      try {
        payload = await response.json();
      } catch {
        payload = {};
      }

      if (!response.ok) {
        throw new Error(payload?.error || `HTTP ${response.status}`);
      }

      return payload;
    } catch (error) {
      const isNetworkError = error instanceof TypeError || /Failed to fetch|NetworkError/i.test(String(error?.message || ''));
      if (!isNetworkError) throw error;
      lastNetworkError = error;
    }
  }

  throw new Error(lastNetworkError?.message || 'Failed to fetch');
}

function persistActiveReviewTarget(jobId) {
  if (typeof window === 'undefined') return;

  try {
    window.sessionStorage.setItem(ACTIVE_REVIEW_TARGET_STORAGE_KEY, String(jobId || ''));
    window.sessionStorage.setItem(ACTIVE_REVIEW_JOB_ID_STORAGE_KEY, String(jobId || ''));
  } catch {
    // Ignore storage errors.
  }
}

function stageIndex(stageKey) {
  const index = STAGE_ORDER.indexOf(stageKey);
  return index >= 0 ? index : 0;
}

function toneForStage(status, stageKey) {
  if (status === 'done') return 'done';
  if (status === 'error') return 'error';
  if (stageKey === 'attaching_zones' || stageKey === 'building_dashboard') return 'surge';
  if (stageKey === 'extracting_events' || stageKey === 'extracting_ticks') return 'pulse';
  return 'spin';
}

export default function DemoProcessingView({ jobId }) {
  const router = useRouter();
  const [token, setToken] = useState(() => readStoredToken());
  const [job, setJob] = useState({
    jobId,
    status: 'queued',
    progress: 2,
    stage: 'queued',
    fileName: '',
    errorMessage: '',
  });
  const [error, setError] = useState('');

  useEffect(() => {
    const nextToken = readStoredToken();
    setToken(nextToken);

    if (!nextToken) {
      router.replace('/app');
    }
  }, [router]);

  useEffect(() => {
    if (!token || !jobId) return;

    let cancelled = false;

    const syncJob = async () => {
      try {
        const payload = await apiRequest(`/api/demos/${jobId}/status/`, { token });
        if (cancelled) return;

        setJob(payload);
        setError('');

        if (payload.status === 'done') {
          persistActiveReviewTarget(payload.jobId || jobId);
          window.setTimeout(() => router.replace('/app/review'), 700);
        }

        if (payload.status === 'error') {
          setError(payload.errorMessage || 'Parse failed');
        }
      } catch (exc) {
        if (cancelled) return;
        setError(exc.message || 'Failed to fetch parser status');
      }
    };

    syncJob();
    const timer = window.setInterval(syncJob, 900);

    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [jobId, router, token]);

  const stageKey = job.status === 'error' ? 'error' : job.status === 'done' ? 'done' : STAGE_META[job.stage] ? job.stage : 'queued';
  const stageMeta = STAGE_META[stageKey] || STAGE_META.queued;
  const currentStageIndex = stageIndex(job.status === 'done' ? 'done' : job.stage);
  const displayProgress = Math.max(4, Math.min(100, Number(job.progress) || 4));
  const orbitTone = toneForStage(job.status, stageKey);
  const stageTimeline = useMemo(() => (
    STAGE_ORDER.filter((item) => item !== 'done').map((key, index) => ({
      key,
      index,
      ...STAGE_META[key],
      state: job.status === 'error'
        ? index < currentStageIndex
          ? 'done'
          : index === currentStageIndex
            ? 'error'
            : 'idle'
        : index < currentStageIndex
          ? 'done'
          : index === currentStageIndex
            ? 'active'
            : 'idle',
    }))
  ), [currentStageIndex, job.status]);

  return (
    <main className="demo-loader-shell" aria-busy={job.status !== 'done'} aria-live="polite">
      <div className="demo-loader-noise" aria-hidden="true" />
      <div className="demo-loader-beam beam-a" aria-hidden="true" />
      <div className="demo-loader-beam beam-b" aria-hidden="true" />

      <section className="demo-loader-panel">
        <div className="demo-loader-copy">
          <p className="demo-loader-kicker">Demo pipeline</p>
          <h1>{stageMeta.title}</h1>
          <p className="demo-loader-lead">{stageMeta.description}</p>

          <div className="demo-loader-progress-card">
            <div className="demo-loader-progress-head">
              <div>
                <span>Progress</span>
                <strong>{displayProgress}%</strong>
              </div>
              <div>
                <span>Status</span>
                <strong>{job.status === 'done' ? 'Review ready' : job.status === 'error' ? 'Needs retry' : stageMeta.eyebrow}</strong>
              </div>
              <div>
                <span>File</span>
                <strong>{job.fileName || 'Uploading demo'}</strong>
              </div>
            </div>

            <div className="demo-loader-bar">
              <i style={{ width: `${displayProgress}%`, background: stageMeta.accent }} />
            </div>

            <div className="demo-loader-stage-grid">
              {stageTimeline.map((item) => (
                <article key={item.key} className={`demo-loader-stage ${item.state}`}>
                  <span>{String(item.index + 1).padStart(2, '0')}</span>
                  <b>{item.title}</b>
                  <small>{item.eyebrow}</small>
                </article>
              ))}
            </div>
          </div>

          {error ? <p className="demo-loader-error">{error}</p> : null}

          <div className="demo-loader-actions">
            <button type="button" className="ghost-btn" onClick={() => router.push('/app')}>
              Back to workspace
            </button>
            <button type="button" className="primary-btn" onClick={() => router.push('/app/review')} disabled={job.status !== 'done'}>
              Open review
            </button>
          </div>
        </div>

        <div className="demo-loader-visual">
          <div className={`demo-loader-orbit ${orbitTone}`}>
            <div className="demo-loader-ring ring-a" />
            <div className="demo-loader-ring ring-b" />
            <div className="demo-loader-ring ring-c" />
            <div className="demo-loader-core">
              <span>{stageMeta.eyebrow}</span>
              <strong>{displayProgress}%</strong>
            </div>
            <div className="demo-loader-particle particle-a" />
            <div className="demo-loader-particle particle-b" />
            <div className="demo-loader-particle particle-c" />
          </div>

          <div className="demo-loader-mini-panel">
            <p>Current stage</p>
            <strong>{job.stage || 'queued'}</strong>
            <span>{job.status === 'done' ? 'Launching the review workspace next.' : 'Stay here for a second, the loader will move on its own.'}</span>
          </div>
        </div>
      </section>
    </main>
  );
}
