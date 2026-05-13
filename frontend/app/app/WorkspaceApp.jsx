'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import ZoneEditor from "../components/ZoneEditor";
import RouteLoading from '../components/RouteLoading';

const API = process.env.NEXT_PUBLIC_API_URL || '';
const CANVAS_SIZE = 1024;
const EMPTY_CALIBRATION = { imageCrop: null, offset: { x: 0, y: 0 }, zoom: 1 };
const ACTIVE_REVIEW_STORAGE_KEY = 'cs2-active-review';
const ACTIVE_REVIEW_TARGET_STORAGE_KEY = 'cs2-active-review-target';
const ACTIVE_REVIEW_JOB_ID_STORAGE_KEY = 'cs2-active-review-job-id';

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

function num(value, fallback = 0) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function imageSize(image) {
  return {
    width: image?.naturalWidth || image?.width || CANVAS_SIZE,
    height: image?.naturalHeight || image?.height || CANVAS_SIZE,
  };
}

function readActiveReviewSnapshot() {
  if (typeof window === 'undefined') return null;

  try {
    const raw = window.sessionStorage.getItem(ACTIVE_REVIEW_STORAGE_KEY);
    if (!raw) return null;

    const parsed = JSON.parse(raw);

    // Старі версії пробували зберігати весь parsed result у sessionStorage.
    // Для реальних дем це 10-30+ MB, тому браузер часто мовчки не дає це зберегти.
    // Новий формат зберігає тільки jobId/meta, а повний result відновлюється через API.
    if (!parsed || typeof parsed !== 'object' || parsed.hasFullData === false || !parsed.data) {
      return null;
    }

    return parsed;
  } catch {
    return null;
  }
}

function jobIdFrom(value) {
  if (!value) return '';
  if (typeof value === 'string') return value;
  return String(value.jobId || value.id || '');
}

function normalizeJobId(value) {
  return String(value || '').trim().toLowerCase().replace(/-/g, '');
}

function sameJobId(left, right) {
  const a = normalizeJobId(left);
  const b = normalizeJobId(right);
  return Boolean(a && b && a === b);
}

function writeActiveReviewSnapshot(snapshot) {
  if (typeof window === 'undefined') return;

  const jobId = jobIdFrom(snapshot?.job);

  if (jobId) {
    writeActiveReviewJobId(jobId);
  }

  const compactSnapshot = {
    hasFullData: false,
    job: snapshot?.job
        ? {
          jobId,
          fileName: snapshot.job.fileName || snapshot?.data?.fileName || '',
          status: snapshot.job.status || 'done',
          source: snapshot.job.source || 'manual',
          createdAt: snapshot.job.createdAt || '',
          updatedAt: snapshot.job.updatedAt || '',
          summary: snapshot.job.summary || {
            mapName: snapshot?.data?.mapName || '',
            score: snapshot?.data?.score || null,
          },
        }
        : null,
    data: null,
  };

  try {
    window.sessionStorage.setItem(ACTIVE_REVIEW_STORAGE_KEY, JSON.stringify(compactSnapshot));
  } catch {
    // Ignore storage errors in private mode / quota-limited environments.
  }
}

function clearActiveReviewSnapshot() {
  if (typeof window === 'undefined') return;

  try {
    window.sessionStorage.removeItem(ACTIVE_REVIEW_STORAGE_KEY);
  } catch {
    // Ignore storage errors.
  }
}

function readActiveReviewTarget() {
  if (typeof window === 'undefined') return '';

  try {
    return window.sessionStorage.getItem(ACTIVE_REVIEW_TARGET_STORAGE_KEY) || '';
  } catch {
    return '';
  }
}

function writeActiveReviewTarget(jobId) {
  if (typeof window === 'undefined') return;

  try {
    window.sessionStorage.setItem(ACTIVE_REVIEW_TARGET_STORAGE_KEY, String(jobId || ''));
  } catch {
    // Ignore storage errors.
  }
}

function clearActiveReviewTarget() {
  if (typeof window === 'undefined') return;

  try {
    window.sessionStorage.removeItem(ACTIVE_REVIEW_TARGET_STORAGE_KEY);
  } catch {
    // Ignore storage errors.
  }
}

function readActiveReviewJobId() {
  if (typeof window === 'undefined') return '';

  try {
    return window.sessionStorage.getItem(ACTIVE_REVIEW_JOB_ID_STORAGE_KEY) || '';
  } catch {
    return '';
  }
}

function writeActiveReviewJobId(jobId) {
  if (typeof window === 'undefined') return;

  try {
    window.sessionStorage.setItem(ACTIVE_REVIEW_JOB_ID_STORAGE_KEY, String(jobId || ''));
  } catch {
    // Ignore storage errors.
  }
}

function clearActiveReviewJobId() {
  if (typeof window === 'undefined') return;

  try {
    window.sessionStorage.removeItem(ACTIVE_REVIEW_JOB_ID_STORAGE_KEY);
  } catch {
    // Ignore storage errors.
  }
}

function useImage(src) {
  const [image, setImage] = useState(null);

  useEffect(() => {
    if (!src) {
      setImage(null);
      return;
    }

    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => setImage(img);
    img.onerror = () => setImage(null);
    img.src = src;
  }, [src]);

  return image;
}

function normalizeCrop(crop, image) {
  const { width, height } = imageSize(image);
  const source = crop || { x: 0, y: 0, w: width, h: height };
  const x = clamp(num(source.x), 0, Math.max(0, width - 1));
  const y = clamp(num(source.y), 0, Math.max(0, height - 1));
  const w = clamp(num(source.w, width), 1, Math.max(1, width - x));
  const h = clamp(num(source.h, height), 1, Math.max(1, height - y));
  return { x, y, w, h };
}

function normalizeCalibration(calibration, image) {
  const source = calibration || EMPTY_CALIBRATION;
  return {
    imageCrop: normalizeCrop(source.imageCrop, image),
    offset: { x: num(source.offset?.x, 0), y: num(source.offset?.y, 0) },
    zoom: clamp(num(source.zoom, 1), 0.25, 4),
  };
}

function sideColor(side) {
  const normalized = String(side || '').toLowerCase();
  if (normalized === 'ct') return '#63a8ff';
  if (normalized === 't') return '#f5b84b';
  return '#d6d6d6';
}

function normalizeSide(side) {
  const normalized = String(side || '').toLowerCase();
  if (normalized === 'ct' || normalized === 'counter-terrorist' || normalized === 'counterterrorist' || normalized === '3' || normalized === '3.0') return 'ct';
  if (normalized === 't' || normalized === 'terrorist' || normalized === '2' || normalized === '2.0') return 't';
  return '';
}

function nadeColor(type) {
  const t = String(type || '').toLowerCase();
  if (t.includes('smoke')) return '#9fb0c7';
  if (t.includes('flash')) return '#fff2a8';
  if (t.includes('molotov') || t.includes('incendiary')) return '#ff6f3c';
  if (t.includes('he')) return '#7ee787';
  return '#d6d6d6';
}

function rgbTuple(hex) {
  const value = String(hex || '#d6d6d6').replace('#', '');
  const normalized = value.length === 3 ? value.split('').map((char) => char + char).join('') : value.padEnd(6, '0');
  return [
    parseInt(normalized.slice(0, 2), 16),
    parseInt(normalized.slice(2, 4), 16),
    parseInt(normalized.slice(4, 6), 16),
  ];
}

function grenadeLifetimeTicks(type, tickrate) {
  const t = String(type || '').toLowerCase();
  if (t.includes('smoke')) return Math.round(tickrate * 18);
  if (t.includes('molotov') || t.includes('incendiary')) return Math.round(tickrate * 7);
  if (t.includes('flash')) return Math.round(tickrate * 0.8);
  if (t.includes('he')) return Math.round(tickrate * 0.8);
  return Math.round(tickrate * 1.2);
}

function createDefaultViewState() {
  return { zoom: 1, panX: 0, panY: 0 };
}

function constrainViewState(viewState) {
  const zoom = clamp(num(viewState?.zoom, 1), 1, 4);
  const scaledSize = CANVAS_SIZE * zoom;
  const edgeBuffer = CANVAS_SIZE * 0.04;
  const overscroll = zoom > 1
    ? Math.max(edgeBuffer, (scaledSize - CANVAS_SIZE) * 0.28 + CANVAS_SIZE * 0.08)
    : edgeBuffer;
  const minPan = CANVAS_SIZE - scaledSize - overscroll;
  const maxPan = overscroll;

  return {
    zoom,
    panX: clamp(num(viewState?.panX, 0), minPan, maxPan),
    panY: clamp(num(viewState?.panY, 0), minPan, maxPan),
  };
}

function applyViewTransform(point, viewState) {
  return {
    x: point.x * viewState.zoom + viewState.panX,
    y: point.y * viewState.zoom + viewState.panY,
  };
}

function getFallbackBounds(roundFrames, roundGrenades) {
  const points = [];

  for (const frame of roundFrames || []) {
    for (const player of frame.players || []) {
      points.push([player.x, player.y]);
    }
  }

  for (const track of roundGrenades || []) {
    for (const point of track.points || []) {
      points.push([point.x, point.y]);
    }
  }

  if (!points.length) {
    return { minX: -3000, maxX: 3000, minY: -3000, maxY: 3000 };
  }

  const xs = points.map((point) => point[0]);
  const ys = points.map((point) => point[1]);
  const minX = Math.min(...xs);
  const maxX = Math.max(...xs);
  const minY = Math.min(...ys);
  const maxY = Math.max(...ys);
  const padX = Math.max(400, (maxX - minX) * 0.08);
  const padY = Math.max(400, (maxY - minY) * 0.08);

  return {
    minX: minX - padX,
    maxX: maxX + padX,
    minY: minY - padY,
    maxY: maxY + padY,
  };
}

function applyPostTransform(point, calibration) {
  const center = CANVAS_SIZE / 2;
  return {
    x: (point.x - center) * calibration.zoom + center + calibration.offset.x,
    y: (point.y - center) * calibration.zoom + center + calibration.offset.y,
  };
}

function createProjector(mapData, fallbackBounds) {
  const hasMapMeta =
      mapData &&
      Number.isFinite(Number(mapData.pos_x)) &&
      Number.isFinite(Number(mapData.pos_y)) &&
      Number.isFinite(Number(mapData.scale));

  return function project(x, y) {
    if (hasMapMeta) {
      const scale = Number(mapData.scale) || 1;

      return {
        x: (Number(x) - Number(mapData.pos_x)) / scale,
        y: (Number(mapData.pos_y) - Number(y)) / scale,
      };
    }

    const fw = Math.max(1, fallbackBounds.maxX - fallbackBounds.minX);
    const fh = Math.max(1, fallbackBounds.maxY - fallbackBounds.minY);

    return {
      x: ((Number(x) - fallbackBounds.minX) / fw) * CANVAS_SIZE,
      y: CANVAS_SIZE - ((Number(y) - fallbackBounds.minY) / fh) * CANVAS_SIZE,
    };
  };
}

function getFrameKey(player) {
  return String(player?.steamId || player?.steamid || player?.name || 'unknown');
}

function getTickBounds(frames) {
  if (!frames?.length) {
    return { startTick: 0, endTick: 0 };
  }

  return {
    startTick: Number(frames[0]?.tick || 0),
    endTick: Number(frames[frames.length - 1]?.tick || frames[0]?.tick || 0),
  };
}

function findFrameIndexAtTick(frames, tick) {
  if (!frames?.length) return 0;

  let left = 0;
  let right = frames.length - 1;

  while (left <= right) {
    const mid = Math.floor((left + right) / 2);
    if (Number(frames[mid]?.tick || 0) <= tick) left = mid + 1;
    else right = mid - 1;
  }

  return clamp(right, 0, frames.length - 1);
}

function lerp(a, b, t) {
  return num(a) + (num(b) - num(a)) * t;
}

function lerpAngleDeg(a, b, t) {
  const start = num(a, 0);
  const end = num(b, start);
  const delta = ((end - start + 540) % 360) - 180;
  return start + delta * t;
}

function getRealtimeFrame(frames, playbackTick) {
  if (!frames?.length) return { tick: 0, players: [], alpha: 0, baseIndex: 0 };
  if (frames.length === 1) return { ...frames[0], alpha: 0, baseIndex: 0 };

  const baseIndex = findFrameIndexAtTick(frames, playbackTick);
  const current = frames[baseIndex];
  const next = frames[Math.min(baseIndex + 1, frames.length - 1)] || current;
  const currentTick = Number(current?.tick || 0);
  const nextTick = Number(next?.tick || currentTick);
  const alpha = nextTick > currentTick ? clamp((playbackTick - currentTick) / (nextTick - currentTick), 0, 1) : 0;

  const currentPlayers = new Map((current.players || []).map((player) => [getFrameKey(player), player]));
  const nextPlayers = new Map((next.players || []).map((player) => [getFrameKey(player), player]));
  const keys = new Set([...currentPlayers.keys(), ...nextPlayers.keys()]);
  const players = [];

  for (const key of keys) {
    const a = currentPlayers.get(key);
    const b = nextPlayers.get(key);
    const source = a || b;

    if (!source) continue;

    const nearest = alpha < 0.5 ? a || b : b || a;

    players.push({
      ...source,
      ...nearest,
      x: a && b ? lerp(a.x, b.x, alpha) : num(source.x),
      y: a && b ? lerp(a.y, b.y, alpha) : num(source.y),
      z: a && b ? lerp(a.z, b.z, alpha) : num(source.z),
      yaw: a && b ? lerpAngleDeg(a.yaw, b.yaw, alpha) : num(source.yaw, 0),
    });
  }

  return { tick: playbackTick, players, alpha, baseIndex };
}

function formatReplayTime(seconds) {
  const total = Math.max(0, Number(seconds) || 0);
  const minutes = Math.floor(total / 60);
  const secs = Math.floor(total % 60);
  const tenths = Math.floor((total % 1) * 10);
  return `${minutes}:${String(secs).padStart(2, '0')}.${tenths}`;
}

function formatSeconds(value) {
  const total = Math.max(0, Number(value) || 0);
  const minutes = Math.floor(total / 60);
  const seconds = Math.floor(total % 60);

  return `${minutes}:${String(seconds).padStart(2, '0')}`;
}

function fmt(value, digits = 0, fallback = '-') {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return fallback;
  return digits > 0 ? parsed.toFixed(digits) : String(Math.round(parsed));
}

function fmtDate(value) {
  if (!value) return '-';
  return new Date(value).toLocaleDateString('uk-UA', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  });
}

function fmtTimeDate(value) {
  if (!value) return '-';
  return new Date(value).toLocaleString('uk-UA', {
    hour: '2-digit',
    minute: '2-digit',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  });
}

function metricTone(value, good = 1, bad = 0.8) {
  const n = Number(value);
  if (!Number.isFinite(n)) return 'neutral';
  if (n >= good) return 'good';
  if (n <= bad) return 'bad';
  return 'warn';
}

function scoreTone(scoreText) {
  const [left, right] = String(scoreText || '').split(':').map((item) => Number(item));
  if (!Number.isFinite(left) || !Number.isFinite(right)) return 'neutral';
  if (left > right) return 'good';
  if (left < right) return 'bad';
  return 'warn';
}

function roundWinnerSide(value) {
  const numeric = Number(value);
  if (Number.isFinite(numeric)) {
    if (numeric === 3) return 'ct';
    if (numeric === 2) return 't';
  }

  const text = String(value || '').toLowerCase();
  if (text === 'ct' || text.includes('counter') || text === '3' || text === '3.0') return 'ct';
  if (text.includes('ct')) return 'ct';
  if (text === 't' || text.startsWith('terror') || text.includes('terror') || text === '2' || text === '2.0') return 't';
  return '';
}

function playerIdentity(player) {
  return String(player?.steamId || player?.steamid || player?.name || '').toLowerCase();
}

function playerSteam(player) {
  return String(player?.steamId || player?.steamid || '').trim();
}

function defaultPlayerName(data, activeJob) {
  const targetSteam = String(activeJob?.targetSteamId || data?.targetSteamId || '').trim();
  const players = data?.players || [];
  if (targetSteam) {
    const matched = players.find((player) => playerSteam(player) === targetSteam);
    if (matched?.name) return matched.name;
  }
  return players[0]?.name || '';
}

function teamKeyForPlayer(data, playerName) {
  const roster = teamRosterFromFrames(data);
  const wanted = String(playerName || '').toLowerCase();
  const player = (data?.players || []).find((candidate) => {
    return String(candidate.name || '').toLowerCase() === wanted || playerIdentity(candidate) === wanted;
  });
  if (!player) return 'team_a';
  return roster.get(playerIdentity(player)) || 'team_a';
}

function firstLiveFrame(data) {
  return Object.keys(data?.framesByRound || {})
      .sort((a, b) => Number(a) - Number(b))
      .flatMap((roundKey) => data.framesByRound?.[roundKey] || [])
      .find((frame) => {
        const players = frame.players || [];
        const sides = new Set(players.map((player) => String(player.side || '').toLowerCase()));
        return players.length >= 6 && sides.has('ct') && sides.has('t');
      });
}

function teamRosterFromFrames(data) {
  const frame = firstLiveFrame(data);
  const roster = new Map();
  for (const player of frame?.players || []) {
    const key = playerIdentity(player);
    const side = String(player.side || '').toLowerCase();
    if (!key) continue;
    if (side === 'ct') roster.set(key, 'team_a');
    if (side === 't') roster.set(key, 'team_b');
  }
  return roster;
}

function teamSidesForRound(data, roster, roundNum) {
  const round = (data?.rounds || []).find((item) => Number(item.roundNum || item.round || 0) === Number(roundNum));
  if (round?.teamSides?.team_a && round?.teamSides?.team_b && round.teamSides.team_a !== round.teamSides.team_b) {
    return round.teamSides;
  }

  const counters = {
    team_a: { ct: 0, t: 0 },
    team_b: { ct: 0, t: 0 },
  };
  for (const frame of data?.framesByRound?.[roundNum] || []) {
    for (const player of frame.players || []) {
      const team = roster.get(playerIdentity(player));
      const side = String(player.side || '').toLowerCase();
      if (team && (side === 'ct' || side === 't')) counters[team][side] += 1;
    }
  }

  const sideFor = (team) => {
    const total = counters[team].ct + counters[team].t;
    if (!total) return '';
    return counters[team].ct > counters[team].t ? 'ct' : 't';
  };
  const teamA = sideFor('team_a');
  const teamB = sideFor('team_b');
  if (teamA && teamB && teamA !== teamB) return { team_a: teamA, team_b: teamB };
  if (teamA && !teamB) return { team_a: teamA, team_b: teamA === 'ct' ? 't' : 'ct' };
  if (!teamA && teamB) return { team_a: teamB === 'ct' ? 't' : 'ct', team_b: teamB };

  return {};
}

function scoreWinnerTeam(round, sides, winnerSide) {
  if (round?.winnerTeam === 'team_a' || round?.winnerTeam === 'team_b') return round.winnerTeam;
  if (!winnerSide || !sides?.team_a || !sides?.team_b || sides.team_a === sides.team_b) return '';
  if (sides.team_a === winnerSide) return 'team_a';
  if (sides.team_b === winnerSide) return 'team_b';
  return '';
}

function shouldStopAtScore(score) {
  return Math.max(score.team_a, score.team_b) >= 13;
}

function computedMatchScore(data) {
  const roster = teamRosterFromFrames(data);
  if (roster.size) {
    const teamScore = { team_a: 0, team_b: 0 };
    const rounds = [...(data?.rounds || [])].sort((a, b) => Number(a.roundNum || a.round || 0) - Number(b.roundNum || b.round || 0));
    for (const round of rounds) {
      if (shouldStopAtScore(teamScore)) break;
      const roundNum = Number(round.roundNum || round.round || 0);
      const winnerSide = roundWinnerSide(round.winner || round.winningSide || round.winnerSide);
      const sides = teamSidesForRound(data, roster, roundNum);
      const winnerTeam = scoreWinnerTeam(round, sides, winnerSide);
      if (winnerTeam) teamScore[winnerTeam] += 1;
    }
    return {
      ct: teamScore.team_a,
      t: teamScore.team_b,
      team_a: teamScore.team_a,
      team_b: teamScore.team_b,
      label: `${teamScore.team_a}:${teamScore.team_b}`,
    };
  }

  const score = { ct: 0, t: 0 };
  for (const round of data?.rounds || []) {
    if (Math.max(score.ct, score.t) >= 13) break;
    const side = roundWinnerSide(round.winner || round.winningSide);
    if (side) score[side] += 1;
  }
  if (score.ct || score.t) return { ...score, team_a: score.ct, team_b: score.t, label: `${score.ct}:${score.t}` };
  return null;
}

function matchScore(data) {
  const computed = computedMatchScore(data);
  if (computed) return computed;

  const serverScore = data?.score;
  if (serverScore?.label) {
    const left = Number(serverScore.team_a ?? serverScore.ct ?? 0);
    const right = Number(serverScore.team_b ?? serverScore.t ?? 0);
    return {
      ct: left,
      t: right,
      team_a: left,
      team_b: right,
      label: serverScore.label,
    };
  }

  return { ct: 0, t: 0, team_a: 0, team_b: 0, label: '0:0' };
}

function formatWeaponName(value) {
  const text = String(value || '').trim();
  if (!text) return '';
  return text
      .replace(/^weapon_/, '')
      .replace(/^item_/, '')
      .replace(/_/g, ' ')
      .replace(/\b\w/g, (char) => char.toUpperCase());
}

function shortWeaponName(value) {
  const text = formatWeaponName(value);
  if (!text) return '';
  return text
      .replace('High Explosive Grenade', 'HE')
      .replace('Hegrenade', 'HE')
      .replace('Incgrenade', 'Inc')
      .replace('Flashbang', 'Flash')
      .replace('Smokegrenade', 'Smoke')
      .replace('Molotov', 'Molly')
      .slice(0, 14);
}

function weaponClass(value) {
  const weapon = String(value || '').toLowerCase();
  if (!weapon) return 'pistol';
  if (weapon.includes('awp') || weapon.includes('ssg') || weapon.includes('scar') || weapon.includes('g3sg1')) return 'sniper';
  if (weapon.includes('ak') || weapon.includes('m4') || weapon.includes('famas') || weapon.includes('galil') || weapon.includes('aug') || weapon.includes('sg553')) return 'rifle';
  if (weapon.includes('mac') || weapon.includes('mp') || weapon.includes('ump') || weapon.includes('bizon') || weapon.includes('p90')) return 'smg';
  if (weapon.includes('nova') || weapon.includes('mag') || weapon.includes('xm') || weapon.includes('sawedoff')) return 'shotgun';
  if (weapon.includes('deagle') || weapon.includes('usp') || weapon.includes('glock') || weapon.includes('p2000') || weapon.includes('five') || weapon.includes('tec') || weapon.includes('cz') || weapon.includes('p250') || weapon.includes('revolver') || weapon.includes('dual')) return 'pistol';
  if (weapon.includes('flash') || weapon.includes('smoke') || weapon.includes('molotov') || weapon.includes('inc') || weapon.includes('he')) return 'grenade';
  if (weapon.includes('knife') || weapon.includes('bayonet')) return 'knife';
  if (weapon.includes('c4')) return 'c4';
  return 'rifle';
}

function weaponIconSlug(value, side = '') {
  const weapon = String(value || '').toLowerCase().replace(/^weapon_/, '');
  const normalizedSide = normalizeSide(side);

  if (!weapon) return normalizedSide === 'ct' ? 'usp_silencer' : 'glock';

  const aliasMap = {
    'm4a1-s': 'm4a1_silencer',
    'm4a1s': 'm4a1_silencer',
    'usp-s': 'usp_silencer',
    'usps': 'usp_silencer',
    'p2000': 'hkp2000',
    'mp5': 'mp5sd',
    'mp5-sd': 'mp5sd',
    'sg553': 'sg556',
    'galil': 'galilar',
    'five-seven': 'fiveseven',
    'five seven': 'fiveseven',
    'cz75': 'cz75a',
    'cz75-auto': 'cz75a',
    'tec-9': 'tec9',
    'mac-10': 'mac10',
    'mag-7': 'mag7',
    'sawed-off': 'sawedoff',
    'xm1014': 'xm1014',
    'molly': 'molotov',
    'molotov grenade': 'molotov',
    'inc': 'incgrenade',
    'incendiary': 'incgrenade',
    'smoke': 'smokegrenade',
    'flash': 'flashbang',
    'he': 'hegrenade',
    'frag': 'hegrenade',
    'knife_t': 'knife_t',
    'knife ct': 'knife',
  };

  const compact = weapon.replace(/[\s-]+/g, '_');
  return aliasMap[weapon] || aliasMap[compact] || compact;
}

function weaponIconPath(value, side = '') {
  const slug = weaponIconSlug(value, side);
  const variant = weaponClass(value);
  const folder = variant === 'grenade' ? 'grenades' : 'weapons';
  return `/radar-icons/${folder}/${slug}.svg`;
}

function fallbackWeaponIconPath(value, side = '') {
  const variant = weaponClass(value);
  if (variant === 'grenade') return `/radar-icons/grenades/${weaponIconSlug(value, side)}.svg`;
  if (variant === 'knife') return `/radar-icons/weapons/${normalizeSide(side) === 't' ? 'knife_t' : 'knife'}.svg`;
  if (variant === 'pistol') return `/radar-icons/weapons/${normalizeSide(side) === 'ct' ? 'usp_silencer' : 'glock'}.svg`;
  if (variant === 'c4') return '/radar-icons/weapons/c4.svg';
  return `/radar-icons/weapons/${normalizeSide(side) === 'ct' ? 'm4a1_silencer' : 'ak47'}.svg`;
}

function WeaponIcon({ weapon, side = '', muted = false, className = '' }) {
  const variant = weaponClass(weapon);
  const label = shortWeaponName(weapon) || 'Weapon';
  const [src, setSrc] = useState(() => weaponIconPath(weapon, side));

  useEffect(() => {
    setSrc(weaponIconPath(weapon, side));
  }, [weapon, side]);

  return (
      <span className={`weapon-icon ${variant} ${side || ''} ${muted ? 'muted' : ''} ${className}`.trim()} title={label}>
        <img
            src={src}
            alt={label}
            onError={(event) => {
              const fallback = fallbackWeaponIconPath(weapon, side);
              if (event.currentTarget.src.endsWith(fallback)) return;
              setSrc(fallback);
            }}
        />
      </span>
  );
}

function isBulletWeapon(value) {
  const weapon = String(value || '').toLowerCase();
  if (!weapon) return false;

  return ![
    'knife',
    'bayonet',
    'molotov',
    'incendiary',
    'inferno',
    'hegrenade',
    'flashbang',
    'smoke',
    'decoy',
    'grenade',
    'c4',
    'taser',
    'zeus',
    'world',
    'burn',
    'fire',
  ].some((token) => weapon.includes(token));
}

function eventRound(row) {
  return Number(row?.roundNum || row?.roundNumber || row?.round_num || row?.round || 0);
}

function eventTick(row) {
  return Number(row?.tick || row?.game_tick || row?.event_tick || 0);
}

function eventName(row, ...keys) {
  for (const key of keys) {
    if (row?.[key]) return String(row[key]);
  }
  return '';
}

function findPlayerByName(players, wantedName) {
  const wanted = String(wantedName || '').trim().toLowerCase();
  if (!wanted) return null;
  return (players || []).find((player) => String(player?.name || '').trim().toLowerCase() === wanted) || null;
}

function resolvePlayerSideAtTick(data, selectedRound, tick, playerName) {
  const name = String(playerName || '').trim();
  if (!name) return '';

  const roundFrames = data?.framesByRound?.[selectedRound] || [];
  if (roundFrames.length) {
    const frame = getRealtimeFrame(roundFrames, tick);
    const framePlayer = findPlayerByName(frame.players, name);
    const frameSide = normalizeSide(framePlayer?.side);
    if (frameSide) return frameSide;
  }

  const roster = teamRosterFromFrames(data);
  const dataPlayer = findPlayerByName(data?.players, name);
  const roundSides = teamSidesForRound(data, roster, selectedRound);
  const rosterTeam = dataPlayer ? roster.get(playerIdentity(dataPlayer)) : '';
  const rosterSide = normalizeSide(rosterTeam ? roundSides?.[rosterTeam] : '');
  if (rosterSide) return rosterSide;

  return normalizeSide(dataPlayer?.side);
}

function eventSecondsIntoRound(row) {
  const gameTime = Number(row?.game_time);
  const roundStartTime = Number(row?.round_start_time);
  if (Number.isFinite(gameTime) && Number.isFinite(roundStartTime)) {
    return Math.max(0, gameTime - roundStartTime);
  }
  return null;
}

function roundClockLabel(row, fallbackTick, tickrate, startTick) {
  const elapsed = eventSecondsIntoRound(row);
  const elapsedSeconds = Number.isFinite(elapsed)
      ? elapsed
      : Math.max(0, (Number(fallbackTick || 0) - Number(startTick || 0)) / Math.max(1, Number(tickrate || 64)));
  const freezeAwareRoundLength = elapsedSeconds > 100 ? 155 : 115;
  return formatSeconds(Math.max(0, freezeAwareRoundLength - elapsedSeconds));
}

function boolFlag(row, ...keys) {
  for (const key of keys) {
    const value = row?.[key];
    if (typeof value === 'boolean') return value;
    if (typeof value === 'number') return value !== 0;
    if (typeof value === 'string') {
      const normalized = value.trim().toLowerCase();
      if (['true', '1', 'yes'].includes(normalized)) return true;
      if (['false', '0', 'no', ''].includes(normalized)) return false;
    }
  }
  return false;
}

function killModifierIcons(kill) {
  const icons = [];

  if (kill.headshot) icons.push({ key: 'headshot', src: '/radar-icons/deathnotice/icon_headshot.svg', label: 'Headshot' });
  if (kill.throughSmoke) icons.push({ key: 'smoke', src: '/radar-icons/deathnotice/smoke_kill.svg', label: 'Smoke kill' });
  if (kill.wallbang) icons.push({ key: 'penetrate', src: '/radar-icons/deathnotice/penetrate.svg', label: 'Wallbang' });
  if (kill.noscope) icons.push({ key: 'noscope', src: '/radar-icons/deathnotice/noscope.svg', label: 'Noscope' });
  if (kill.blindKill) icons.push({ key: 'blind', src: '/radar-icons/deathnotice/blind_kill.svg', label: 'Blind kill' });
  if (kill.revenge) icons.push({ key: 'revenge', src: '/radar-icons/deathnotice/revenge.svg', label: 'Revenge' });
  if (kill.domination) icons.push({ key: 'domination', src: '/radar-icons/deathnotice/domination.svg', label: 'Domination' });
  if (kill.suicide) icons.push({ key: 'suicide', src: '/radar-icons/deathnotice/icon_suicide.svg', label: 'Suicide' });

  return icons;
}

function radarUtilityIconPath(type) {
  const value = String(type || '').toLowerCase();
  if (value.includes('smoke')) return '/radar-icons/mapoverview/png_smoke_png.png';
  if (value.includes('flash')) return '/radar-icons/mapoverview/png_flash_png.png';
  if (value.includes('molotov') || value.includes('inc')) return '/radar-icons/mapoverview/png_molotov_png.png';
  if (value.includes('he')) return '/radar-icons/mapoverview/png_he_png.png';
  if (value.includes('decoy')) return '/radar-icons/mapoverview/png_decoy_png.png';
  return '';
}

function blindEventsForTick(data, selectedRound, playbackTick, tickrate) {
  const active = new Map();
  for (const row of data?.events?.blinds || []) {
    if (eventRound(row) !== Number(selectedRound)) continue;
    const duration = Number(row?.blind_duration ?? row?.flash_duration ?? 0);
    if (!Number.isFinite(duration) || duration <= 0) continue;
    const start = eventTick(row);
    const end = start + duration * tickrate;
    if (Number(playbackTick || 0) < start || Number(playbackTick || 0) > end) continue;

    const victim = eventName(row, 'user_name', 'victim_name', 'player_name', 'name');
    if (!victim) continue;
    const remaining = Math.max(0, (end - Number(playbackTick || 0)) / Math.max(1, tickrate));
    const total = Math.max(duration, 0.1);
    const existing = active.get(victim);

    if (!existing || remaining > existing.remaining) {
      active.set(victim, { remaining, total });
    }
  }
  return active;
}

function killfeedForTick(data, selectedRound, playbackTick) {
  const roundFrames = data?.framesByRound?.[selectedRound] || [];
  const { startTick } = getTickBounds(roundFrames);
  const tickrate = Math.max(1, Number(data?.tickrate || 64));
  return (data?.events?.kills || [])
      .filter((row) => eventRound(row) === Number(selectedRound) && eventTick(row) <= Number(playbackTick || 0))
      .sort((a, b) => eventTick(b) - eventTick(a))
      .slice(0, 5)
      .map((row) => {
        const tick = eventTick(row);
        const attacker = eventName(row, 'attacker_name', 'attacker', 'attackerName') || 'Unknown';
        const victim = eventName(row, 'user_name', 'victim_name', 'victim', 'victimName', 'player_name') || 'Unknown';

        return {
          tick,
          attacker,
          attackerSide: resolvePlayerSideAtTick(data, selectedRound, tick, attacker),
          victim,
          victimSide: resolvePlayerSideAtTick(data, selectedRound, tick, victim),
          weapon: shortWeaponName(row.weapon || row.weapon_name || row.weaponName) || 'kill',
          weaponRaw: row.weapon || row.weapon_name || row.weaponName || 'kill',
          headshot: boolFlag(row, 'headshot', 'is_headshot', 'head_shot'),
          throughSmoke: boolFlag(row, 'thrusmoke', 'through_smoke', 'throughSmoke'),
          wallbang: boolFlag(row, 'penetrated', 'wallbang', 'penetrate'),
          noscope: boolFlag(row, 'noscope', 'no_scope'),
          blindKill: boolFlag(row, 'attackerblind', 'blindkill', 'blind_kill'),
          revenge: boolFlag(row, 'revenge'),
          domination: boolFlag(row, 'dominated', 'domination'),
          suicide: boolFlag(row, 'suicide'),
          clock: roundClockLabel(row, tick, tickrate, startTick),
        };
      });
}

function weaponFiresForTick(data, selectedRound, playbackTick, tickrate) {
  const windowTicks = Math.max(3, tickrate * 0.14);
  return (data?.events?.weaponFires || [])
      .filter((row) => {
        const tick = eventTick(row);
        return eventRound(row) === Number(selectedRound) &&
            tick <= Number(playbackTick || 0) &&
            tick >= Number(playbackTick || 0) - windowTicks;
      })
      .slice(-36);
}

function bulletHitsForTick(data, selectedRound, playbackTick, tickrate) {
  const windowTicks = Math.max(4, tickrate * 0.2);
  return (data?.events?.damages || [])
      .filter((row) => {
        const tick = eventTick(row);
        const attacker = eventName(row, 'attacker_name', 'attacker', 'attackerName', 'player_name');
        const victim = eventName(row, 'user_name', 'victim_name', 'victim', 'victimName', 'player_name');
        const weapon = row.weapon || row.weapon_name || row.weaponName;

        return eventRound(row) === Number(selectedRound) &&
            tick <= Number(playbackTick || 0) &&
            tick >= Number(playbackTick || 0) - windowTicks &&
            attacker &&
            victim &&
            attacker !== victim &&
            isBulletWeapon(weapon);
      })
      .slice(-18);
}

function scoreForRoundTick(round, playbackTick) {
  if (!round) return null;
  const ended = Number(round.end || 0) > 0 && Number(playbackTick || 0) >= Number(round.end || 0);
  return ended ? (round.scoreAfter || round.scoreBefore) : (round.scoreBefore || round.scoreAfter);
}

function fallbackScoreForRoundTick(data, selectedRound, playbackTick) {
  const roster = teamRosterFromFrames(data);
  if (!roster.size) return null;

  const score = { team_a: 0, team_b: 0 };
  for (const round of data?.rounds || []) {
    const roundNum = Number(round.roundNum || round.round || 0);
    if (!roundNum || roundNum > Number(selectedRound)) break;

    const before = { ...score, label: `${score.team_a}:${score.team_b}` };
    const winnerSide = roundWinnerSide(round.winner || round.winningSide || round.winnerSide);
    const sides = teamSidesForRound(data, roster, roundNum);
    const winnerTeam = scoreWinnerTeam(round, sides, winnerSide);

    if (winnerTeam && !shouldStopAtScore(score)) score[winnerTeam] += 1;

    const after = { ...score, label: `${score.team_a}:${score.team_b}` };
    if (roundNum === Number(selectedRound)) {
      const ended = Number(round.end || 0) > 0 && Number(playbackTick || 0) >= Number(round.end || 0);
      return ended ? after : before;
    }
  }

  return { ...score, label: `${score.team_a}:${score.team_b}` };
}

function mapTitle(mapName) {
  return String(mapName || 'unknown').replace(/^de_/, '').replace(/^cs_/, '').replace(/^\w/, (char) => char.toUpperCase());
}

function shortName(name, max = 14) {
  const text = String(name || 'Player');
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

function statBar(value, max = 2) {
  const n = Math.max(0, Math.min(max, Number(value) || 0));
  return `${(n / max) * 100}%`;
}

function groupDemosByDate(demos) {
  const groups = new Map();
  for (const demo of demos || []) {
    const key = fmtDate(demo.createdAt);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(demo);
  }
  return [...groups.entries()].map(([date, items]) => {
    const wins = items.filter((demo) => scoreTone(demo.summary?.score?.label) === 'good').length;
    const losses = items.filter((demo) => scoreTone(demo.summary?.score?.label) === 'bad').length;
    const avgKd = items.reduce((sum, demo) => sum + Number(demo.summary?.averages?.kd || 0), 0) / Math.max(1, items.length);
    const avgAdr = items.reduce((sum, demo) => sum + Number(demo.summary?.averages?.adr || 0), 0) / Math.max(1, items.length);
    const avgKills = items.reduce((sum, demo) => sum + Number(demo.summary?.averages?.kills || 0), 0) / Math.max(1, items.length);
    return { date, items, wins, losses, avgKd, avgAdr, avgKills };
  });
}

function buildTeamBuckets(data, povPlayerName = '') {
  const players = data?.players || [];
  const roster = teamRosterFromFrames(data);
  const povTeam = teamKeyForPlayer(data, povPlayerName);
  const buckets = { opponents: [], team: [] };

  for (const player of players) {
    const team = roster.get(playerIdentity(player));
    if (team && team === povTeam) buckets.team.push(player);
    else if (team) buckets.opponents.push(player);
  }

  if (!buckets.opponents.length || !buckets.team.length) {
    const midpoint = Math.ceil(players.length / 2);
    return {
      opponents: players.slice(0, midpoint),
      team: players.slice(midpoint),
    };
  }

  return buckets;
}

function buildMatchAverages(data) {
  const players = data?.players || [];
  const rounds = Math.max(1, data?.rounds?.length || data?.rows?.rounds || 1);
  const totals = players.reduce((acc, player) => {
    acc.kills += Number(player.kills || 0);
    acc.deaths += Number(player.deaths || 0);
    acc.damage += Number(player.damage || 0);
    acc.rating2 += Number(player.rating2 || player.rating || 0);
    acc.kast += Number(player.kast || 0);
    acc.utilityDamage += Number(player.utilityDamage || 0);
    acc.flashAssists += Number(player.flashAssists || 0);
    acc.enemiesFlashed += Number(player.enemiesFlashed || 0);
    acc.untradedDeaths += Number(player.untradedDeaths || 0);
    acc.tradeKills += Number(player.tradeKills || 0);
    acc.openingKills += Number(player.openingKills || 0);
    acc.openingDeaths += Number(player.openingDeaths || 0);
    return acc;
  }, {
    kills: 0,
    deaths: 0,
    damage: 0,
    rating2: 0,
    kast: 0,
    utilityDamage: 0,
    flashAssists: 0,
    enemiesFlashed: 0,
    untradedDeaths: 0,
    tradeKills: 0,
    openingKills: 0,
    openingDeaths: 0,
  });

  return {
    kd: Number((totals.kills / Math.max(1, totals.deaths)).toFixed(2)),
    adr: Number((totals.damage / Math.max(1, players.length) / rounds).toFixed(1)),
    rating2: Number((totals.rating2 / Math.max(1, players.length)).toFixed(2)),
    kast: Number((totals.kast / Math.max(1, players.length)).toFixed(1)),
    utilityDamage: Number(totals.utilityDamage.toFixed(0)),
    flashAssists: Number(totals.flashAssists.toFixed(0)),
    enemiesFlashed: Number(totals.enemiesFlashed.toFixed(0)),
    untradedDeaths: Number(totals.untradedDeaths.toFixed(0)),
    tradeKills: Number(totals.tradeKills.toFixed(0)),
    openingDuelWinrate: Number((totals.openingKills / Math.max(1, totals.openingKills + totals.openingDeaths) * 100).toFixed(1)),
  };
}

function statusMeta(status) {
  const normalized = String(status || '').toLowerCase();
  if (normalized === 'done') return { label: 'Ready for review', tone: 'done', helper: 'Parsed and available as a match workspace.' };
  if (normalized === 'error') return { label: 'Needs attention', tone: 'error', helper: 'Parser stopped. Open the row to inspect the error or upload again.' };
  if (normalized === 'processing') return { label: 'Processing', tone: 'processing', helper: 'Demo is being parsed. Refresh the queue to update progress.' };
  if (normalized === 'queued') return { label: 'Queued', tone: 'queued', helper: 'Waiting for the parser to start.' };
  return { label: status || 'Unknown', tone: 'neutral', helper: 'Status is not available yet.' };
}

function sourceLabel(source) {
  const normalized = String(source || '').toLowerCase();
  if (normalized === 'faceit') return 'FACEIT';
  if (normalized === 'manual') return 'Manual upload';
  return source || 'Manual upload';
}

function deriveReviewSignals(data, averages = {}) {
  const players = data?.players || [];
  const rounds = data?.rounds || [];
  const zoneRows = data?.zoneStatsRows || [];
  const topPlayer = [...players].sort((left, right) => Number(right.rating2 || 0) - Number(left.rating2 || 0))[0];
  const lowKast = [...players].sort((left, right) => Number(left.kast || 100) - Number(right.kast || 100))[0];
  const utilityLeader = [...players].sort((left, right) => Number(right.utilityDamage || 0) - Number(left.utilityDamage || 0))[0];
  const riskyZone = [...zoneRows].sort((left, right) => Number(right.deaths || 0) - Number(left.deaths || 0))[0];
  const firstReviewRound =
      rounds.find((round) => Number(round.roundNum || round.round || 0) > 0 && roundWinnerSide(round.winner || round.winningSide)) ||
      rounds[0];

  return [
    topPlayer ? {
      label: 'Performance anchor',
      value: `${topPlayer.name || 'Player'} ${fmt(topPlayer.rating2, 2)}`,
      action: 'Open player table',
      target: 'players',
    } : null,
    lowKast ? {
      label: 'Review candidate',
      value: `${lowKast.name || 'Player'} KAST ${fmt(lowKast.kast, 0)}%`,
      action: 'Check deaths and trades',
      target: 'players',
    } : null,
    riskyZone ? {
      label: 'Hot zone',
      value: `${riskyZone.zoneName || riskyZone.name || 'Zone'} ${fmt(riskyZone.deaths, 0)} deaths`,
      action: 'Open zones',
      target: 'zones',
    } : null,
    {
      label: 'Next review step',
      value: firstReviewRound ? `Round ${firstReviewRound.roundNum || firstReviewRound.round || 1}` : `Avg ADR ${fmt(averages.adr, 1)}`,
      action: 'Inspect timeline',
      target: 'rounds',
    },
    utilityLeader ? {
      label: 'Utility layer',
      value: `${utilityLeader.name || 'Player'} ${fmt(utilityLeader.utilityDamage, 0)} damage`,
      action: 'Open utility',
      target: 'utility',
    } : null,
  ].filter(Boolean);
}

function roundSummary(round, index) {
  const roundNum = Number(round?.roundNum || round?.round || index + 1);
  const winner = roundWinnerSide(round?.winner || round?.winningSide || round?.winnerSide);
  const reason = round?.reason || round?.endReason || round?.winReason || 'Round events parsed from demo';
  return {
    roundNum,
    winner,
    reason,
    score: round?.scoreAfter?.label || round?.scoreBefore?.label || '',
  };
}

function aggregateZones(rows = []) {
  const map = new Map();

  for (const row of rows) {
    const zoneId = row.zoneId || row.zoneName || row.name;
    if (!zoneId) continue;

    if (!map.has(zoneId)) {
      map.set(zoneId, {
        zoneId,
        zoneName: row.zoneName || row.name || 'Unknown zone',
        zoneColor: row.zoneColor || '#64748b',
        seconds: 0,
        visits: 0,
        kills: 0,
        deaths: 0,
        rounds: new Set(),
        players: new Set(),
      });
    }

    const current = map.get(zoneId);
    current.seconds += Number(row.seconds || 0);
    current.visits += Number(row.visits || 0);
    current.kills += Number(row.kills || 0);
    current.deaths += Number(row.deaths || 0);
    if (row.round) current.rounds.add(Number(row.round));
    if (row.player) current.players.add(row.player);
  }

  return Array.from(map.values())
      .map((row) => ({
        ...row,
        seconds: Number(row.seconds.toFixed(2)),
        kd: Number((row.kills / Math.max(1, row.deaths)).toFixed(2)),
        roundsVisited: row.rounds.size,
        roundList: [...row.rounds].sort((left, right) => left - right),
        players: [...row.players],
      }))
      .sort((left, right) => right.deaths - left.deaths || right.seconds - left.seconds);
}

function buildRoundEventRows(data) {
  const rounds = data?.rounds || [];
  const kills = (data?.events?.kills || []).slice().sort((left, right) => Number(left.tick || 0) - Number(right.tick || 0));
  const killsByRound = new Map();

  for (const kill of kills) {
    const roundNum = Number(kill.round_num || kill.round || kill.roundNumber || kill.total_rounds_played + 1 || 0);
    if (!roundNum) continue;
    if (!killsByRound.has(roundNum)) killsByRound.set(roundNum, []);
    killsByRound.get(roundNum).push(kill);
  }

  return rounds.map((round, index) => {
    const summary = roundSummary(round, index);
    const roundKills = killsByRound.get(summary.roundNum) || [];
    const openingKill = roundKills[0] || null;
    const openingAttacker = openingKill ? String(openingKill.attacker_name || openingKill.attacker || openingKill.attackerName || '') : '';
    const openingVictim = openingKill ? String(openingKill.user_name || openingKill.victim_name || openingKill.victim || '') : '';
    const openingSide = openingKill ? roundWinnerSide(openingKill.attacker_side || openingKill.attacker_team_num || openingKill.attacker_team || openingKill.attacker_team_name) : '';
    const swingLost = Boolean(openingSide && summary.winner && openingSide !== summary.winner);
    const tags = [
      summary.roundNum === 1 || summary.roundNum === 13 ? 'Pistol' : '',
      openingKill ? 'Opening kill' : '',
      swingLost ? 'Lost advantage' : '',
      roundKills.length >= 8 ? 'Scrappy' : '',
    ].filter(Boolean);

    return {
      ...summary,
      openingAttacker,
      openingVictim,
      openingSide,
      killCount: roundKills.length,
      tags,
      swingLost,
      hasOpeningKill: Boolean(openingKill),
    };
  });
}

function projectedYawAngle(x, y, yaw, projectToScreen) {
  const start = projectToScreen(x, y);
  const radians = (num(yaw) * Math.PI) / 180;
  const probeDistance = 120;
  const probe = projectToScreen(
      num(x) + Math.cos(radians) * probeDistance,
      num(y) + Math.sin(radians) * probeDistance
  );

  return {
    start,
    angle: Math.atan2(probe.y - start.y, probe.x - start.x),
  };
}

function drawGrid(ctx, withLabel = true) {
  ctx.fillStyle = '#10131a';
  ctx.fillRect(0, 0, CANVAS_SIZE, CANVAS_SIZE);
  ctx.strokeStyle = 'rgba(255,255,255,0.08)';
  ctx.lineWidth = 1;

  for (let i = 0; i <= CANVAS_SIZE; i += 64) {
    ctx.beginPath();
    ctx.moveTo(i, 0);
    ctx.lineTo(i, CANVAS_SIZE);
    ctx.stroke();

    ctx.beginPath();
    ctx.moveTo(0, i);
    ctx.lineTo(CANVAS_SIZE, i);
    ctx.stroke();
  }

  if (withLabel) {
    ctx.fillStyle = 'rgba(255,255,255,0.65)';
    ctx.font = '24px Inter, system-ui';
    ctx.fillText('Map image не знайдена - показую координатну сітку', 32, 54);
  }
}

function drawPlayer(ctx, player, projected, facingAngle = 0, overlay = null) {
  const color = sideColor(player.side);
  const alive = player.health > 0 && player.isAlive !== false;
  const weapon = shortWeaponName(player.activeWeapon || player.active_weapon_name || player.weapon);
  const hp = clamp(Number(player.health) || 0, 0, 100);
  const armor = clamp(Number(player.armor) || 0, 0, 100);
  const labelScale = 1.25;
  const selected = overlay?.selected;

  ctx.beginPath();
  ctx.arc(projected.x, projected.y, selected ? 14 : 12, 0, Math.PI * 2);
  ctx.fillStyle = color;
  ctx.globalAlpha = alive ? 1 : 0.5;
  ctx.fill();
  ctx.lineWidth = selected ? 3 : 2;
  ctx.strokeStyle = selected ? 'rgba(245, 248, 255, 0.96)' : 'rgba(9,11,15,0.9)';
  ctx.stroke();
  ctx.globalAlpha = 1;

  if (selected) {
    ctx.beginPath();
    ctx.arc(projected.x, projected.y, 20, 0, Math.PI * 2);
    ctx.strokeStyle = 'rgba(255,255,255,0.52)';
    ctx.lineWidth = 2;
    ctx.stroke();
  }

  if (alive && overlay?.blind) {
    const ratio = clamp(overlay.blind.remaining / Math.max(0.1, overlay.blind.total), 0, 1);
    ctx.beginPath();
    ctx.arc(projected.x, projected.y, 20, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * ratio);
    ctx.strokeStyle = 'rgba(255,255,255,0.94)';
    ctx.lineWidth = 3;
    ctx.stroke();

    ctx.fillStyle = 'rgba(255,255,255,0.98)';
    ctx.font = `${Math.round(11 * labelScale)}px Inter, system-ui`;
    ctx.textAlign = 'center';
    ctx.fillText(overlay.blind.remaining.toFixed(1), projected.x, projected.y - 24);

    if (overlay.blindIcon) {
      const size = 16;
      ctx.drawImage(overlay.blindIcon, projected.x - size / 2, projected.y - 42, size, size);
    }
  }

  if (alive) {
    ctx.save();
    ctx.translate(projected.x, projected.y);
    ctx.rotate(facingAngle);

    ctx.beginPath();
    ctx.moveTo(18, 0);
    ctx.lineTo(3, -8);
    ctx.lineTo(3, 8);
    ctx.closePath();
    ctx.fillStyle = color;
    ctx.fill();

    ctx.restore();
  }

  ctx.fillStyle = 'rgba(255,255,255,0.96)';
  ctx.font = `${Math.round(13 * labelScale)}px Inter, system-ui`;
  ctx.textAlign = 'center';
  ctx.fillText(String(player.name || 'Player').slice(0, 14), projected.x, projected.y - 18);

  if (!alive) return;

  const hudWidth = weapon ? 88 : 56;
  const hudX = projected.x - hudWidth / 2;
  const hudY = projected.y + 18;
  const healthTone = hp > 50 ? '#f7d566' : hp > 20 ? '#ffb347' : '#ff6b6b';

  ctx.beginPath();
  ctx.roundRect(hudX, hudY, hudWidth, 22, 6);
  ctx.fillStyle = 'rgba(18,22,28,0.92)';
  ctx.fill();
  ctx.strokeStyle = 'rgba(255,255,255,0.14)';
  ctx.lineWidth = 1;
  ctx.stroke();

  ctx.beginPath();
  ctx.roundRect(hudX + 4, hudY + 4, Math.max(12, (hudWidth - 8) * (hp / 100)), 5, 4);
  ctx.fillStyle = healthTone;
  ctx.fill();

  ctx.fillStyle = '#ffffff';
  ctx.font = `${Math.round(11 * labelScale)}px Inter, system-ui`;
  ctx.textAlign = 'left';
  ctx.fillText(String(Math.round(hp)), hudX + 8, hudY + 16);

  if (armor > 0) {
    ctx.beginPath();
    ctx.moveTo(hudX + 31, hudY + 8);
    ctx.lineTo(hudX + 35, hudY + 11);
    ctx.lineTo(hudX + 33, hudY + 17);
    ctx.lineTo(hudX + 29, hudY + 17);
    ctx.lineTo(hudX + 27, hudY + 11);
    ctx.closePath();
    ctx.fillStyle = 'rgba(255,255,255,0.85)';
    ctx.fill();
  }

  if (weapon) {
    ctx.fillStyle = nadeColor(weapon);
    ctx.font = `${Math.round(10 * labelScale)}px Inter, system-ui`;
    ctx.textAlign = 'right';
    ctx.fillText(weapon, hudX + hudWidth - 7, hudY + 16);
  }

  if (overlay?.showZones && player.zoneName && player.zoneName !== 'Unknown') {
    ctx.beginPath();
    ctx.roundRect(projected.x - 52, projected.y + 46, 104, 18, 5);
    ctx.fillStyle = 'rgba(0,0,0,0.56)';
    ctx.fill();
    ctx.fillStyle = player.zoneColor || 'rgba(255,255,255,0.9)';
    ctx.font = `${Math.round(10 * labelScale)}px Inter, system-ui`;
    ctx.textAlign = 'center';
    ctx.fillText(String(player.zoneName).slice(0, 14), projected.x, projected.y + 59);
  }
}

function drawGrenadeTrajectory(ctx, track, playbackTick, tickrate, projectToScreen, viewState = createDefaultViewState()) {
  const detonationTick = Number(
      track.endTick ||
      track.startTick ||
      track.points?.[track.points?.length - 1]?.tick ||
      0
  );
  const fadeTicks = Math.max(1, Math.round(tickrate * 3));
  const ticksAfterDetonation = Math.max(0, Number(playbackTick || 0) - detonationTick);

  const inAir = playbackTick < detonationTick;
  if (!inAir && ticksAfterDetonation > fadeTicks) return null;
  const visibleUntil = inAir ? playbackTick : detonationTick;
  const pathAlpha = inAir ? 1 : clamp(1 - ticksAfterDetonation / fadeTicks, 0, 1);

  const visiblePoints = (track.points || []).filter(
      (point) => Number(point.tick || 0) <= visibleUntil
  );

  if (visiblePoints.length < 1) return null;

  const color = nadeColor(track.type);
  const [r, g, b] = rgbTuple(color);

  if (visiblePoints.length >= 2) {
    ctx.save();
    for (let index = 1; index < visiblePoints.length; index += 1) {
      const previousPoint = visiblePoints[index - 1];
      const currentPoint = visiblePoints[index];
      const start = projectToScreen(previousPoint.x, previousPoint.y);
      const end = projectToScreen(currentPoint.x, currentPoint.y);
      const segmentAgeRatio = visiblePoints.length <= 1 ? 1 : index / (visiblePoints.length - 1);
      const segmentAlpha = pathAlpha * (0.28 + segmentAgeRatio * 0.72);

      ctx.beginPath();
      ctx.moveTo(start.x, start.y);
      ctx.lineTo(end.x, end.y);
      ctx.lineWidth = Math.max(1.5, 2.2 * viewState.zoom);
      ctx.strokeStyle = `rgba(${r}, ${g}, ${b}, ${segmentAlpha.toFixed(3)})`;
      ctx.stroke();
    }

    for (let i = 0; i < visiblePoints.length; i += 1) {
      const point = visiblePoints[i];
      const projected = projectToScreen(point.x, point.y);
      const pointAlpha = pathAlpha * (0.35 + (i / Math.max(1, visiblePoints.length - 1)) * 0.65);

      ctx.beginPath();
      ctx.arc(projected.x, projected.y, Math.max(1.6, 2 * viewState.zoom), 0, Math.PI * 2);
      ctx.fillStyle = `rgba(${r}, ${g}, ${b}, ${pointAlpha.toFixed(3)})`;
      ctx.fill();
    }
    ctx.restore();
  }

  const lastPoint = visiblePoints[visiblePoints.length - 1];
  const lastProjected = projectToScreen(lastPoint.x, lastPoint.y);

  if (inAir) {
    ctx.save();

    ctx.beginPath();
    ctx.arc(lastProjected.x, lastProjected.y, Math.max(5, 6 * viewState.zoom), 0, Math.PI * 2);
    ctx.fillStyle = `rgba(${r}, ${g}, ${b}, ${pathAlpha.toFixed(3)})`;
    ctx.fill();

    ctx.beginPath();
    ctx.arc(lastProjected.x, lastProjected.y, Math.max(9, 10 * viewState.zoom), 0, Math.PI * 2);
    ctx.strokeStyle = `rgba(${r}, ${g}, ${b}, ${(pathAlpha * 0.45).toFixed(3)})`;
    ctx.lineWidth = Math.max(1.5, 2 * viewState.zoom);
    ctx.stroke();

    if (visiblePoints.length >= 2) {
      const prevPoint = visiblePoints[visiblePoints.length - 2];
      const prevProjected = projectToScreen(prevPoint.x, prevPoint.y);
      const dx = lastProjected.x - prevProjected.x;
      const dy = lastProjected.y - prevProjected.y;
      const len = Math.hypot(dx, dy) || 1;
      const nx = dx / len;
      const ny = dy / len;

      ctx.beginPath();
      ctx.moveTo(lastProjected.x, lastProjected.y);
      ctx.lineTo(
          lastProjected.x + nx * Math.max(10, 14 * viewState.zoom),
          lastProjected.y + ny * Math.max(10, 14 * viewState.zoom)
      );
      ctx.strokeStyle = `rgba(${r}, ${g}, ${b}, ${(pathAlpha * 0.8).toFixed(3)})`;
      ctx.lineWidth = Math.max(2, 2.2 * viewState.zoom);
      ctx.stroke();
    }

    ctx.restore();
  }

  return inAir ? lastProjected : null;
}

function drawSmokeEffect(ctx, center, progress, zoom, remainingSeconds = 0, durationSeconds = 18) {
  const radius = (18 + progress * 30) * zoom;

  const gradient = ctx.createRadialGradient(center.x, center.y, radius * 0.18, center.x, center.y, radius);
  gradient.addColorStop(0, 'rgba(208,218,232,0.42)');
  gradient.addColorStop(0.55, 'rgba(143,154,169,0.30)');
  gradient.addColorStop(1, 'rgba(65,75,90,0.06)');

  ctx.beginPath();
  ctx.arc(center.x, center.y, radius, 0, Math.PI * 2);
  ctx.fillStyle = gradient;
  ctx.fill();

  ctx.beginPath();
  ctx.arc(center.x, center.y, radius * 0.82, 0, Math.PI * 2);
  ctx.strokeStyle = 'rgba(220,228,236,0.22)';
  ctx.lineWidth = Math.max(1.5, 2 * zoom);
  ctx.stroke();

  const timerRatio = clamp(remainingSeconds / Math.max(0.5, durationSeconds), 0, 1);
  ctx.beginPath();
  ctx.arc(center.x, center.y, radius * 0.98, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * timerRatio);
  ctx.strokeStyle = 'rgba(236,244,255,0.88)';
  ctx.lineWidth = Math.max(2, 2.4 * zoom);
  ctx.stroke();

  ctx.fillStyle = 'rgba(243,248,255,0.96)';
  ctx.font = `${Math.max(10, 11 * zoom)}px Inter, system-ui`;
  ctx.textAlign = 'center';
  ctx.fillText(Math.max(0, remainingSeconds).toFixed(1), center.x, center.y + 4);
}

function drawMolotovEffect(ctx, center, progress, zoom) {
  const baseRadius = (15 + progress * 12) * zoom;
  const petals = 7;

  ctx.save();
  ctx.translate(center.x, center.y);
  for (let i = 0; i < petals; i += 1) {
    const angle = (Math.PI * 2 * i) / petals + progress * 1.4;
    const distance = baseRadius * (0.24 + ((i % 2) * 0.1));
    const fx = Math.cos(angle) * distance;
    const fy = Math.sin(angle) * distance;
    const flameRadius = (7 + (i % 3) * 2 + progress * 3) * zoom;
    const flame = ctx.createRadialGradient(fx, fy, 1, fx, fy, flameRadius);
    flame.addColorStop(0, 'rgba(255,250,210,0.96)');
    flame.addColorStop(0.38, 'rgba(255,199,88,0.86)');
    flame.addColorStop(0.75, 'rgba(255,120,44,0.56)');
    flame.addColorStop(1, 'rgba(255,70,0,0.04)');

    ctx.beginPath();
    ctx.arc(fx, fy, flameRadius, 0, Math.PI * 2);
    ctx.fillStyle = flame;
    ctx.fill();
  }

  const core = ctx.createRadialGradient(0, 0, 0, 0, 0, baseRadius * 0.95);
  core.addColorStop(0, 'rgba(255,254,235,0.95)');
  core.addColorStop(0.45, 'rgba(255,210,106,0.75)');
  core.addColorStop(1, 'rgba(255,137,42,0.10)');
  ctx.beginPath();
  ctx.arc(0, 0, baseRadius, 0, Math.PI * 2);
  ctx.fillStyle = core;
  ctx.fill();
  ctx.restore();
}

function drawHEEffect(ctx, center, ageRatio, zoom) {
  const radius = (8 + ageRatio * 34) * zoom;

  ctx.beginPath();
  ctx.arc(center.x, center.y, radius, 0, Math.PI * 2);
  ctx.strokeStyle = `rgba(126, 231, 135, ${0.65 * (1 - ageRatio)})`;
  ctx.lineWidth = Math.max(1.5, 2.5 * zoom);
  ctx.stroke();

  ctx.beginPath();
  ctx.arc(center.x, center.y, Math.max(4, 7 * zoom), 0, Math.PI * 2);
  ctx.fillStyle = `rgba(126, 231, 135, ${0.45 * (1 - ageRatio)})`;
  ctx.fill();
}

function drawFlashEffect(ctx, center, ageRatio, zoom) {
  const alpha = 1 - ageRatio;
  const radius = (12 + ageRatio * 56) * zoom;

  const flash = ctx.createRadialGradient(center.x, center.y, 0, center.x, center.y, radius);
  flash.addColorStop(0, `rgba(255,255,255,${0.95 * alpha})`);
  flash.addColorStop(0.24, `rgba(255,248,210,${0.86 * alpha})`);
  flash.addColorStop(0.52, `rgba(255,242,184,${0.45 * alpha})`);
  flash.addColorStop(1, 'rgba(255, 241, 160, 0.02)');

  ctx.beginPath();
  ctx.arc(center.x, center.y, radius, 0, Math.PI * 2);
  ctx.fillStyle = flash;
  ctx.fill();

  for (let i = 0; i < 8; i += 1) {
    const angle = (Math.PI * 2 * i) / 8 + ageRatio * 0.35;
    ctx.beginPath();
    ctx.moveTo(center.x + Math.cos(angle) * radius * 0.15, center.y + Math.sin(angle) * radius * 0.15);
    ctx.lineTo(center.x + Math.cos(angle) * radius, center.y + Math.sin(angle) * radius);
    ctx.strokeStyle = `rgba(255,255,255,${0.28 * alpha})`;
    ctx.lineWidth = Math.max(1.2, 1.5 * zoom);
    ctx.stroke();
  }

  ctx.beginPath();
  ctx.arc(center.x, center.y, radius * 0.58, 0, Math.PI * 2);
  ctx.strokeStyle = `rgba(255,255,255,${0.72 * alpha})`;
  ctx.lineWidth = Math.max(1.5, 2 * zoom);
  ctx.stroke();
}

function drawGrenadeEffect(ctx, track, playbackTick, tickrate, projectToScreen, viewState) {
  const detonationTick = Number(track.endTick || track.startTick || track.points?.[track.points?.length - 1]?.tick || 0);
  if (!detonationTick || playbackTick < detonationTick) return;

  const lifetime = grenadeLifetimeTicks(track.type, tickrate);
  const ageTicks = playbackTick - detonationTick;
  if (ageTicks > lifetime) return;

  const progress = clamp(ageTicks / Math.max(1, lifetime), 0, 1);
  const lastPoint = track.points?.[track.points.length - 1];
  if (!lastPoint) return;

  const center = projectToScreen(lastPoint.x, lastPoint.y);
  const type = String(track.type || '').toLowerCase();
  const remainingSeconds = Math.max(0, (lifetime - ageTicks) / Math.max(1, tickrate));
  const durationSeconds = Math.max(0.1, lifetime / Math.max(1, tickrate));

  if (type.includes('smoke')) {
    drawSmokeEffect(ctx, center, Math.min(1, progress * 1.4), viewState.zoom, remainingSeconds, durationSeconds);
    return;
  }

  if (type.includes('molotov') || type.includes('incendiary')) {
    drawMolotovEffect(ctx, center, progress, viewState.zoom);
    return;
  }

  if (type.includes('he')) {
    drawHEEffect(ctx, center, progress, viewState.zoom);
    return;
  }

  if (type.includes('flash')) {
    drawFlashEffect(ctx, center, progress, viewState.zoom);
  }
}

function drawShotBursts(ctx, shots, frame, projectToScreen, viewState) {
  if (!shots.length) return;
  const players = frame?.players || [];

  for (const shot of shots) {
    let x = Number(shot.X ?? shot.x);
    let y = Number(shot.Y ?? shot.y);
    let yaw = Number(shot.yaw ?? shot.player_yaw);
    const shooter = eventName(shot, 'user_name', 'player_name', 'attacker_name', 'name');

    if ((!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(yaw)) && shooter) {
      const player = players.find((candidate) => candidate.name === shooter);
      if (player) {
        if (!Number.isFinite(x)) x = Number(player.x);
        if (!Number.isFinite(y)) y = Number(player.y);
        if (!Number.isFinite(yaw)) yaw = Number(player.yaw);
      }
    }

    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(yaw)) continue;

    const { start, angle } = projectedYawAngle(x, y, yaw, projectToScreen);
    const end = {
      x: start.x + Math.cos(angle) * Math.max(12, 18 * viewState.zoom),
      y: start.y + Math.sin(angle) * Math.max(12, 18 * viewState.zoom),
    };
    const side = normalizeSide(findPlayerByName(players, shooter)?.side);
    const glow = side === 'ct' ? '99, 168, 255' : side === 't' ? '245, 184, 75' : '255, 236, 153';

    ctx.save();
    ctx.beginPath();
    ctx.moveTo(start.x, start.y);
    ctx.lineTo(end.x, end.y);
    ctx.strokeStyle = `rgba(${glow}, 0.92)`;
    ctx.lineWidth = Math.max(1.8, 2.8 * viewState.zoom);
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(start.x, start.y, Math.max(2.5, 3.2 * viewState.zoom), 0, Math.PI * 2);
    ctx.fillStyle = `rgba(${glow}, 0.98)`;
    ctx.fill();

    ctx.beginPath();
    ctx.arc(start.x, start.y, Math.max(5, 7 * viewState.zoom), 0, Math.PI * 2);
    ctx.fillStyle = `rgba(${glow}, 0.18)`;
    ctx.fill();
    ctx.restore();
  }
}

function drawHitTracers(ctx, hits, roundFrames, projectToScreen, viewState) {
  if (!hits.length || !roundFrames.length) return;

  for (const hit of hits) {
    const tick = eventTick(hit);
    const hitFrame = getRealtimeFrame(roundFrames, tick);
    const attackerName = eventName(hit, 'attacker_name', 'attacker', 'attackerName', 'player_name');
    const victimName = eventName(hit, 'user_name', 'victim_name', 'victim', 'victimName', 'player_name');
    const attacker = findPlayerByName(hitFrame.players, attackerName);
    const victim = findPlayerByName(hitFrame.players, victimName);
    if (!attacker) continue;

    const start = projectToScreen(attacker.x, attacker.y);
    const hitX = Number(hit.X ?? hit.x);
    const hitY = Number(hit.Y ?? hit.y);
    const end = Number.isFinite(hitX) && Number.isFinite(hitY)
        ? projectToScreen(hitX, hitY)
        : victim
            ? projectToScreen(victim.x, victim.y)
            : null;

    if (!end) continue;

    const side = normalizeSide(attacker.side);
    const glow = side === 'ct' ? '99, 168, 255' : side === 't' ? '245, 184, 75' : '255, 236, 153';

    ctx.save();
    ctx.beginPath();
    ctx.moveTo(start.x, start.y);
    ctx.lineTo(end.x, end.y);
    ctx.strokeStyle = `rgba(${glow}, 0.78)`;
    ctx.lineWidth = Math.max(1.25, 1.9 * viewState.zoom);
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(end.x, end.y, Math.max(3, 4.5 * viewState.zoom), 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(255, 245, 210, 0.95)';
    ctx.fill();

    ctx.beginPath();
    ctx.arc(end.x, end.y, Math.max(6, 9 * viewState.zoom), 0, Math.PI * 2);
    ctx.strokeStyle = `rgba(${glow}, 0.42)`;
    ctx.lineWidth = Math.max(1, 1.6 * viewState.zoom);
    ctx.stroke();
    ctx.restore();
  }
}

function DemoCanvas({
                      data,
                      selectedRound,
                      playbackTick,
                      showTrails,
                      showGrenades,
                      showZones,
                      showDamage,
                      mapCalibration,
                      viewState,
                      currentScore,
                      selectedPlayer,
                    }) {
  const canvasRef = useRef(null);
  const mapSrc = data?.hasMapImage ? `${API}/api/maps/${data.mapName}/` : null;
  const image = useImage(mapSrc);
  const flashRadarIcon = useImage('/radar-icons/mapoverview/png_flash_png.png');
  const smokeRadarIcon = useImage('/radar-icons/mapoverview/png_smoke_png.png');
  const molotovRadarIcon = useImage('/radar-icons/mapoverview/png_molotov_png.png');
  const heRadarIcon = useImage('/radar-icons/mapoverview/png_he_png.png');
  const decoyRadarIcon = useImage('/radar-icons/mapoverview/png_decoy_png.png');
  const flashedStatusIcon = useImage('/radar-icons/mapoverview/icon-flashed_png.png');
  const roundFrames = data?.framesByRound?.[selectedRound] || [];
  const roundGrenades = data?.grenadesByRound?.[selectedRound] || [];
  const tickrate = Math.max(1, Number(data?.tickrate || 64));
  const frame = getRealtimeFrame(roundFrames, playbackTick);
  const weaponFires = weaponFiresForTick(data, selectedRound, playbackTick, tickrate);
  const bulletHits = bulletHitsForTick(data, selectedRound, playbackTick, tickrate);
  const blindStates = blindEventsForTick(data, selectedRound, playbackTick, tickrate);
  const calibration = normalizeCalibration(mapCalibration, image);
  const radarIcons = {
    flashbang: flashRadarIcon,
    smoke: smokeRadarIcon,
    molotov: molotovRadarIcon,
    hegrenade: heRadarIcon,
    decoy: decoyRadarIcon,
    flashed: flashedStatusIcon,
  };

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const ctx = canvas.getContext('2d', { alpha: false });
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, CANVAS_SIZE, CANVAS_SIZE);
    ctx.fillStyle = '#0c1017';
    ctx.fillRect(0, 0, CANVAS_SIZE, CANVAS_SIZE);

    ctx.save();
    ctx.setTransform(viewState.zoom, 0, 0, viewState.zoom, viewState.panX, viewState.panY);

    if (image) {
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(image, 0, 0, CANVAS_SIZE, CANVAS_SIZE);

      ctx.fillStyle = 'rgba(0,0,0,0.14)';
      ctx.fillRect(0, 0, CANVAS_SIZE, CANVAS_SIZE);
    } else {
      drawGrid(ctx, false);
    }

    ctx.restore();

    if (!image) {
      ctx.fillStyle = 'rgba(255,255,255,0.65)';
      ctx.font = '18px Inter, system-ui';
      ctx.fillText('Map image не знайдена - показую координатну сітку', 24, 30);
    }

    const fallbackBounds = getFallbackBounds(roundFrames, roundGrenades);
    const projectBase = createProjector(data?.mapData, fallbackBounds);
    const projectToScreen = (x, y) => applyViewTransform(projectBase(x, y), viewState);

    if (showTrails && roundFrames.length) {
      const minTrailTick = playbackTick - tickrate * 2.4;
      const history = roundFrames.filter(
          (historicalFrame) => Number(historicalFrame.tick) >= minTrailTick && Number(historicalFrame.tick) <= playbackTick
      );

      const trails = new Map();

      for (const historicalFrame of history) {
        for (const player of historicalFrame.players || []) {
          const key = getFrameKey(player);
          if (!trails.has(key)) trails.set(key, { side: player.side, points: [] });
          trails.get(key).points.push(projectToScreen(player.x, player.y));
        }
      }

      for (const player of frame.players || []) {
        const key = getFrameKey(player);
        if (!trails.has(key)) trails.set(key, { side: player.side, points: [] });
        trails.get(key).points.push(projectToScreen(player.x, player.y));
      }

      for (const trail of trails.values()) {
        if (trail.points.length < 2) continue;

        ctx.beginPath();
        trail.points.forEach((point, index) => {
          if (index === 0) ctx.moveTo(point.x, point.y);
          else ctx.lineTo(point.x, point.y);
        });
        ctx.lineWidth = 3;
        ctx.strokeStyle = `${sideColor(trail.side)}88`;
        ctx.stroke();
      }
    }

    if (showGrenades) {
      for (const track of roundGrenades || []) {
        const lastVisible = drawGrenadeTrajectory(ctx, track, playbackTick, tickrate, projectToScreen, viewState);

        if (lastVisible) {
          const icon = radarIcons[
              String(track.type || '').toLowerCase().includes('smoke') ? 'smoke' :
                  String(track.type || '').toLowerCase().includes('flash') ? 'flashbang' :
                      String(track.type || '').toLowerCase().includes('molotov') || String(track.type || '').toLowerCase().includes('inc') ? 'molotov' :
                          String(track.type || '').toLowerCase().includes('he') ? 'hegrenade' :
                              String(track.type || '').toLowerCase().includes('decoy') ? 'decoy' :
                                  ''
              ];

          if (icon) {
            const size = Math.max(18, 22 * viewState.zoom);
            ctx.drawImage(icon, lastVisible.x - size / 2, lastVisible.y - size / 2, size, size);
          } else {
            ctx.beginPath();
            ctx.arc(lastVisible.x, lastVisible.y, Math.max(4, 5 * viewState.zoom), 0, Math.PI * 2);
            ctx.fillStyle = nadeColor(track.type);
            ctx.fill();
          }
        }

        drawGrenadeEffect(ctx, track, playbackTick, tickrate, projectToScreen, viewState);
      }
    }

    if (showDamage) {
      drawShotBursts(ctx, weaponFires, frame, projectToScreen, viewState);
      drawHitTracers(ctx, bulletHits, roundFrames, projectToScreen, viewState);
    }

    for (const player of frame.players || []) {
      const projected = projectToScreen(player.x, player.y);
      const facing = projectedYawAngle(player.x, player.y, player.yaw, projectToScreen);
      drawPlayer(ctx, player, projected, facing.angle, {
        blind: blindStates.get(player.name),
        blindIcon: flashedStatusIcon,
        selected: String(selectedPlayer || '').trim().toLowerCase() === String(player.name || '').trim().toLowerCase(),
        showZones,
      });
    }

    const { startTick } = getTickBounds(roundFrames);
    const roundSeconds = (playbackTick - startTick) / tickrate;

    ctx.fillStyle = 'rgba(0,0,0,0.62)';
    ctx.fillRect(16, CANVAS_SIZE - 70, 450, 52);
    ctx.fillStyle = '#fff';
    ctx.font = '16px Inter, system-ui';
    ctx.textAlign = 'left';
    ctx.fillText(
        `Round ${selectedRound} - score ${currentScore?.label || '-'} - ${formatReplayTime(roundSeconds)} - tick ${Math.round(playbackTick || 0)}`,
        28,
        CANVAS_SIZE - 39
    );

    ctx.fillStyle = '#9fb2c8';
    ctx.font = '13px Inter, system-ui';
    ctx.fillText(
        `zoom ${viewState.zoom.toFixed(2)}x - scroll = zoom - trails ${showTrails ? 'on' : 'off'} - grenades ${showGrenades ? 'on' : 'off'} - zones ${showZones ? 'on' : 'off'}`,
        28,
        CANVAS_SIZE - 20
    );
  }, [
    data,
    selectedRound,
    playbackTick,
    showTrails,
    showGrenades,
    showZones,
    showDamage,
    image,
    roundFrames,
    roundGrenades,
    weaponFires,
    bulletHits,
    blindStates,
    mapCalibration,
    viewState,
    currentScore,
    selectedPlayer,
  ]);

  return <canvas className="map-canvas" ref={canvasRef} width={CANVAS_SIZE} height={CANVAS_SIZE} />;
}

function teamSideLabel(side) {
  return normalizeSide(side) === 'ct' ? 'Counter-Terrorists' : normalizeSide(side) === 't' ? 'Terrorists' : 'Unknown side';
}

function playerMoneyLabel(player) {
  const value = Number(player?.money ?? player?.cash ?? player?.account ?? player?.equipmentValue ?? 800);
  return `$${Number.isFinite(value) ? Math.max(0, Math.round(value)) : 800}`;
}

function playerWeaponLabel(player) {
  return shortWeaponName(player?.activeWeapon || player?.active_weapon_name || player?.weapon || 'pistol').toUpperCase();
}

function playerSecondaryWeapon(player, side = '') {
  const activeWeapon = String(player?.activeWeapon || player?.active_weapon_name || player?.weapon || '').toLowerCase();
  if (weaponClass(activeWeapon) === 'pistol') return normalizeSide(side) === 'ct' ? 'usp-s' : 'glock-18';
  return activeWeapon || (normalizeSide(side) === 'ct' ? 'm4a1-s' : 'ak-47');
}

function scoreForTeamKey(score, teamKey) {
  if (!score) return 0;
  return Number(score?.[teamKey] ?? (teamKey === 'team_a' ? score?.team_a ?? score?.ct : score?.team_b ?? score?.t) ?? 0);
}

function buildRadarTeamPanels(data, frame, selectedRound, score) {
  const roster = teamRosterFromFrames(data);
  const roundSides = teamSidesForRound(data, roster, selectedRound);
  const framePlayers = frame?.players || [];

  const panels = ['team_a', 'team_b'].map((teamKey) => {
    const side = normalizeSide(roundSides?.[teamKey]);
    const players = framePlayers
        .filter((player) => roster.get(playerIdentity(player)) === teamKey)
        .sort((a, b) => {
          const aliveDiff = Number(b.health > 0 && b.isAlive !== false) - Number(a.health > 0 && a.isAlive !== false);
          if (aliveDiff) return aliveDiff;
          return String(a.name || '').localeCompare(String(b.name || ''));
        });

    return {
      key: teamKey,
      label: teamKey === 'team_a' ? 'Team A' : 'Team B',
      side,
      sideLabel: teamSideLabel(side),
      score: scoreForTeamKey(score, teamKey),
      players,
    };
  });

  return panels.sort((a, b) => {
    const order = { ct: 0, t: 1, '': 2 };
    return (order[a.side] ?? 3) - (order[b.side] ?? 3);
  });
}

function buildRoundTimelineMarkers(data, selectedRound, startTick, endTick) {
  const span = Math.max(1, endTick - startTick);
  const kills = (data?.events?.kills || [])
      .filter((row) => eventRound(row) === Number(selectedRound))
      .map((row, index) => ({
        key: `kill-${eventTick(row)}-${index}`,
        type: 'kill',
        position: clamp(((eventTick(row) - startTick) / span) * 100, 0, 100),
      }));

  return kills;
}

function roundChipTone(round) {
  return roundWinnerSide(round?.winner || round?.winningSide || round?.winnerSide);
}

function RadarPlayerLoadoutRow({ player, side, selected, onSelect }) {
  const alive = Number(player.health || 0) > 0 && player.isAlive !== false;
  const hp = Math.max(0, Math.round(Number(player.health || 0)));
  const armorState = playerArmorState(player);
  const mainWeapon = player.activeWeapon || player.active_weapon_name || player.weapon || '';
  const equipmentValue = playerEquipmentValue(player);

  return (
      <button
          type="button"
          className={`radar-hud-player-row ${side || 'unknown'} ${alive ? '' : 'dead'} ${selected ? 'selected' : ''}`.trim()}
          onClick={() => onSelect?.(player.name)}
      >
        <div className={`radar-hud-hp ${side || 'unknown'}`} style={{ '--hp': `${hp}%` }}>
          <span>{alive ? hp : 'X'}</span>
        </div>
        <div className="radar-hud-player-copy">
          <strong>{shortName(player.name, 16)}</strong>
          <small>{playerMoneyLabel(player)}</small>
        </div>
        <div className="radar-hud-player-meta">
          <span>{mainWeapon ? playerWeaponLabel(player) : 'N/A'}</span>
          <small>{equipmentValue !== null ? `$${equipmentValue}` : armorState === 'helmet' ? 'Armor + Helmet' : armorState === 'armor' ? 'Armor' : alive ? 'No armor data' : 'Dead'}</small>
        </div>
      </button>
  );
}

function RadarTeamPanel({ team, selectedPlayer, onSelectPlayer }) {
  return (
      <section className={`radar-team-panel ${team.side || 'unknown'}`}>
        <div className="radar-team-panel-head">
          <div>
            <span>{team.sideLabel}</span>
            <b>{team.label}</b>
          </div>
          <strong>{team.score}</strong>
        </div>
        <div className="radar-team-panel-meta">
          <span>{team.alive}/{Math.max(1, team.players.length)} alive</span>
          <span>{Number.isFinite(team.totalMoney) ? `$${team.totalMoney}` : 'Money N/A'}</span>
          <span>{team.totalEquipment !== null ? `Eq $${team.totalEquipment}` : 'Eq N/A'}</span>
        </div>
        <div className="radar-team-panel-list">
          {team.players.map((player) => (
              <RadarPlayerLoadoutRow
                  key={getFrameKey(player)}
                  player={player}
                  side={team.side}
                  selected={String(selectedPlayer || '').trim().toLowerCase() === String(player.name || '').trim().toLowerCase()}
                  onSelect={onSelectPlayer}
              />
          ))}
        </div>
      </section>
  );
}

function RadarBroadcastHUD({ teams, selectedRound, roundClock, roundSeconds, playbackTick }) {
  return (
      <header className="radar-broadcast-hud">
        <div className="radar-broadcast-scorebug">
          {teams.map((team) => (
              <section key={team.key} className={`radar-scorebug-team ${team.side || 'unknown'}`}>
                <div className="radar-scorebug-team-copy">
                  <span>{team.sideLabel}</span>
                  <b>{team.label}</b>
                  <small>{team.totalEquipment !== null ? `Equipment $${team.totalEquipment}` : 'Equipment N/A'}</small>
                </div>
                <strong>{team.score}</strong>
              </section>
          ))}
        </div>
        <div className="radar-broadcast-round">
          <span>Round {selectedRound}</span>
          <b>{roundClock}</b>
          <small>{formatReplayTime(roundSeconds)} • tick {Math.round(playbackTick || 0)}</small>
        </div>
      </header>
  );
}

function RadarRoundSelector({ rounds, selectedRound, onChangeRound, selectedRoundData }) {
  const selectedSummary = selectedRoundData ? roundSummary(selectedRoundData, 0) : null;

  return (
      <section className="radar-round-selector">
        <button
            type="button"
            className="round-nav"
            onClick={() => onChangeRound(rounds[Math.max(0, rounds.findIndex((round) => Number(round.roundNum) === Number(selectedRound)) - 1)]?.roundNum || selectedRound)}
            disabled={rounds.findIndex((round) => Number(round.roundNum) === Number(selectedRound)) <= 0}
        >
          {'<'}
        </button>
        <div className="radar-round-strip-list">
          {rounds.map((round, index) => {
            const roundNum = Number(round.roundNum);
            const tone = roundChipTone(round);
            const summary = roundSummary(round, index);
            const scoreAfter = summary.score || 'Score N/A';
            return (
                <div key={round.roundNum} className="round-chip-wrap">
                  <button
                      type="button"
                      className={`round-chip ${roundNum === Number(selectedRound) ? 'active' : ''} ${tone || 'unknown'}`.trim()}
                      title={`Round ${roundNum} • ${summary.winner?.toUpperCase() || 'N/A'} • ${scoreAfter} • ${summary.reason}`}
                      onClick={() => onChangeRound(round.roundNum)}
                  >
                    <span>{round.roundNum}</span>
                    <i />
                  </button>
                  {index === 11 ? <span className="round-halftime">Swap</span> : null}
                </div>
            );
          })}
        </div>
        <button
            type="button"
            className="round-nav"
            onClick={() => onChangeRound(rounds[Math.min(rounds.length - 1, rounds.findIndex((round) => Number(round.roundNum) === Number(selectedRound)) + 1)]?.roundNum || selectedRound)}
            disabled={rounds.findIndex((round) => Number(round.roundNum) === Number(selectedRound)) >= rounds.length - 1}
        >
          {'>'}
        </button>
        <div className="radar-round-summary">
          <span>{selectedSummary ? `Winner: ${selectedSummary.winner?.toUpperCase() || 'N/A'}` : 'Round summary unavailable'}</span>
          <small>{selectedSummary?.reason || 'Open the rounds page for more context.'}</small>
        </div>
      </section>
  );
}

function RadarEventFeed({ events, playbackTick, onJumpToTick, onSelectPlayer }) {
  const visibleEvents = [...(events || [])]
      .filter((event) => event.tick <= Number(playbackTick || 0))
      .slice(-7)
      .reverse();

  return (
      <div className="radar-event-feed">
        <div className="radar-event-feed-head">
          <span>Event feed</span>
          <small>Click an event to jump</small>
        </div>
        <div className="radar-event-feed-list">
          {visibleEvents.length ? visibleEvents.map((event) => (
              <button
                  type="button"
                  key={event.key}
                  className={`radar-event-row ${event.type}`.trim()}
                  onClick={() => {
                    onJumpToTick?.(event.tick);
                    if (event.attacker) onSelectPlayer?.(event.attacker);
                  }}
              >
                <time>{event.clock}</time>
                {event.type === 'kill' ? (
                    <>
                      <span className={`side-${event.attackerSide || 'unknown'}`}>{shortName(event.attacker, 11)}</span>
                      <b>
                        <WeaponIcon weapon={event.weaponRaw} side={event.attackerSide || ''} className="killfeed-weapon" />
                      </b>
                      <span className={`side-${event.victimSide || 'unknown'}`}>{shortName(event.victim, 11)}</span>
                    </>
                ) : (
                    <>
                      <span>{event.icon || 'EVT'}</span>
                      <b>{event.label}</b>
                    </>
                )}
              </button>
          )) : <div className="radar-event-empty">No events yet in this round.</div>}
        </div>
      </div>
  );
}

function RadarMapViewport({
  data,
  selectedRound,
  playbackTick,
  showTrails,
  showGrenades,
  showZones,
  showDamage,
  mapCalibration,
  viewState,
  currentScore,
  selectedPlayer,
  liveFrame,
  onSelectPlayer,
  onWheelCapture,
  onDoubleClick,
  onPointerDown,
  onPointerMove,
  onPointerUp,
  onPointerCancel,
  canvasWrapRef,
  isDraggingMap,
  events,
  onJumpToTick,
}) {
  const overlayPlayers = useMemo(
      () => buildRadarOverlayPlayers(data, liveFrame, selectedRound, viewState),
      [data, liveFrame, selectedRound, viewState]
  );

  return (
      <section className="radar-map-stage">
        <div
            ref={canvasWrapRef}
            className={`canvas-wrap radar-canvas-shell radar-map-viewport zoomable ${isDraggingMap ? 'dragging' : ''}`}
            onWheelCapture={onWheelCapture}
            onDoubleClick={onDoubleClick}
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerUp}
            onPointerCancel={onPointerCancel}
        >
          <DemoCanvas
              data={data}
              selectedRound={selectedRound}
              playbackTick={playbackTick}
              showTrails={showTrails}
              showGrenades={showGrenades}
              showZones={showZones}
              showDamage={showDamage}
              mapCalibration={mapCalibration}
              viewState={viewState}
              currentScore={currentScore}
              selectedPlayer={selectedPlayer}
          />

          <div className="radar-map-player-overlay">
            {overlayPlayers.map((player) => (
                <button
                    type="button"
                    key={player.key}
                    className={`radar-overlay-player ${player.side || 'unknown'} ${player.alive ? '' : 'dead'} ${String(selectedPlayer || '').trim().toLowerCase() === String(player.name || '').trim().toLowerCase() ? 'selected' : ''}`.trim()}
                    style={{ left: `${(player.x / CANVAS_SIZE) * 100}%`, top: `${(player.y / CANVAS_SIZE) * 100}%` }}
                    onClick={(event) => {
                      event.stopPropagation();
                      onSelectPlayer?.(player.name);
                    }}
                >
                  <span>{shortName(player.name, 10)}</span>
                  <small>{player.health}</small>
                </button>
            ))}
          </div>

          <RadarEventFeed events={events} playbackTick={playbackTick} onJumpToTick={onJumpToTick} onSelectPlayer={onSelectPlayer} />
        </div>
      </section>
  );
}

function RadarOverlayToggles({ showTrails, setShowTrails, showGrenades, setShowGrenades, showZones, setShowZones, showDamage, setShowDamage, onReset }) {
  return (
      <div className="radar-overlay-toggles">
        <button type="button" onClick={onReset}>Reset view</button>
        <label className={showTrails ? 'active' : ''}>
          <input type="checkbox" checked={showTrails} onChange={(event) => setShowTrails(event.target.checked)} />
          Trails
        </label>
        <label className={showGrenades ? 'active' : ''}>
          <input type="checkbox" checked={showGrenades} onChange={(event) => setShowGrenades(event.target.checked)} />
          Nades
        </label>
        <label className={showZones ? 'active' : ''}>
          <input type="checkbox" checked={showZones} onChange={(event) => setShowZones(event.target.checked)} />
          Zones
        </label>
        <label className={showDamage ? 'active' : ''}>
          <input type="checkbox" checked={showDamage} onChange={(event) => setShowDamage(event.target.checked)} />
          Damage
        </label>
      </div>
  );
}

function RadarTimeline({ startTick, endTick, playbackTick, setPlaybackTick, setPlaying, markers, playing, speed, setSpeed, roundSeconds, onReset, onJumpToTick }) {
  return (
      <footer className="radar-replay-timeline">
        <div className="radar-replay-controls">
          <button
              type="button"
              className="play"
              onClick={() => setPlaying((value) => !value)}
              disabled={startTick === endTick}
          >
            {playing ? 'Pause' : 'Play'}
          </button>
          <div className="speed-pills">
            {[0.5, 1, 2, 4].map((value) => (
                <button
                    key={value}
                    type="button"
                    className={speed === value ? 'active' : ''}
                    onClick={() => setSpeed(value)}
                >
                  x{value}
                </button>
            ))}
          </div>
          <button type="button" className="ghost-btn" onClick={onReset}>Reset</button>
        </div>

        <div className="radar-timeline-main">
          <div className="radar-timeline-meta">
            <span>{formatReplayTime(roundSeconds)}</span>
            <b>{replayClockFromSeconds(roundSeconds)}</b>
          </div>
          <div className="radar-timeline-shell">
            <input
                type="range"
                min={startTick}
                max={endTick || startTick}
                value={clamp(playbackTick || startTick, startTick, endTick || startTick)}
                onChange={(event) => {
                  setPlaybackTick(Number(event.target.value));
                  setPlaying(false);
                }}
            />
            <div className="radar-timeline-markers rich">
              {markers.map((marker) => (
                  <button
                      type="button"
                      key={marker.key}
                      className={`marker ${marker.type}`.trim()}
                      style={{ left: `${marker.position}%` }}
                      title={marker.label || marker.clock || marker.type}
                      onClick={() => {
                        onJumpToTick?.(marker.tick);
                        setPlaying(false);
                      }}
                  />
              ))}
            </div>
          </div>
        </div>
      </footer>
  );
}

function replayClockFromSeconds(roundSeconds) {
  const freezeAwareRoundLength = roundSeconds > 100 ? 155 : 115;
  return formatSeconds(Math.max(0, freezeAwareRoundLength - roundSeconds));
}

function playerArmorState(player) {
  const armor = Number(player?.armor || 0);
  if (!Number.isFinite(armor) || armor <= 0) return 'none';
  if (player?.helmet === true || player?.hasHelmet === true || player?.has_helmet === true) return 'helmet';
  return 'armor';
}

function playerEquipmentValue(player) {
  const value = Number(player?.equipmentValue);
  return Number.isFinite(value) ? Math.max(0, Math.round(value)) : null;
}

function buildRadarEconomyPanels(teamPanels) {
  return (teamPanels || []).map((team) => {
    const players = team.players || [];
    const totalMoney = players.reduce((sum, player) => sum + Number((player?.money ?? player?.cash ?? player?.account ?? 0) || 0), 0);
    const equipmentValues = players.map((player) => playerEquipmentValue(player)).filter((value) => Number.isFinite(value));
    const totalEquipment = equipmentValues.length ? equipmentValues.reduce((sum, value) => sum + value, 0) : null;
    const alive = players.filter((player) => Number(player.health || 0) > 0 && player.isAlive !== false).length;

    return {
      ...team,
      totalMoney,
      totalEquipment,
      alive,
      lossBonus: null,
      timeouts: null,
    };
  });
}

function buildRadarReplayEvents(data, selectedRound, startTick, tickrate) {
  const kills = (data?.events?.kills || [])
      .filter((row) => eventRound(row) === Number(selectedRound))
      .map((row, index) => {
        const tick = eventTick(row);
        const attacker = eventName(row, 'attacker_name', 'attacker', 'attackerName') || 'Unknown';
        const victim = eventName(row, 'user_name', 'victim_name', 'victim', 'victimName', 'player_name') || 'Unknown';
        const attackerSide = resolvePlayerSideAtTick(data, selectedRound, tick, attacker);
        const victimSide = resolvePlayerSideAtTick(data, selectedRound, tick, victim);
        return {
          key: `kill-${tick}-${index}`,
          tick,
          type: 'kill',
          clock: roundClockLabel(row, tick, tickrate, startTick),
          label: `${attacker} > ${victim}`,
          attacker,
          attackerSide,
          victim,
          victimSide,
          weaponRaw: row.weapon || row.weapon_name || row.weaponName || 'kill',
          modifiers: killModifierIcons({
            headshot: boolFlag(row, 'headshot', 'is_headshot', 'head_shot'),
            throughSmoke: boolFlag(row, 'thrusmoke', 'through_smoke', 'throughSmoke'),
            wallbang: boolFlag(row, 'penetrated', 'wallbang', 'penetrate'),
            noscope: boolFlag(row, 'noscope', 'no_scope'),
            blindKill: boolFlag(row, 'attackerblind', 'blindkill', 'blind_kill'),
            revenge: boolFlag(row, 'revenge'),
            domination: boolFlag(row, 'dominated', 'domination'),
            suicide: boolFlag(row, 'suicide'),
          }),
        };
      });

  const bombRows = [
    ...((data?.events?.bomb_planted || []).filter((row) => eventRound(row) === Number(selectedRound)).map((row, index) => ({
      key: `plant-${eventTick(row)}-${index}`,
      tick: eventTick(row),
      type: 'plant',
      clock: roundClockLabel(row, eventTick(row), tickrate, startTick),
      label: `${eventName(row, 'user_name', 'player_name', 'name') || 'Player'} planted`,
      icon: 'C4',
    }))),
    ...((data?.events?.bomb_defused || []).filter((row) => eventRound(row) === Number(selectedRound)).map((row, index) => ({
      key: `defuse-${eventTick(row)}-${index}`,
      tick: eventTick(row),
      type: 'defuse',
      clock: roundClockLabel(row, eventTick(row), tickrate, startTick),
      label: `${eventName(row, 'user_name', 'player_name', 'name') || 'Player'} defused`,
      icon: 'DEF',
    }))),
  ];

  const nadeRows = (data?.grenadesByRound?.[selectedRound] || []).map((track, index) => ({
    key: `nade-${track.startTick || track.endTick || index}`,
    tick: Number(track.startTick || track.endTick || 0),
    type: 'nade',
    clock: roundClockLabel(track, Number(track.startTick || track.endTick || 0), tickrate, startTick),
    label: `${String(track.type || 'Grenade').toUpperCase()} thrown`,
    grenadeType: track.type || 'grenade',
    icon: radarUtilityIconPath(track.type),
  }));

  return [...kills, ...bombRows, ...nadeRows]
      .filter((row) => Number.isFinite(row.tick))
      .sort((left, right) => left.tick - right.tick);
}

function buildRichRoundTimelineMarkers(data, selectedRound, startTick, endTick, tickrate) {
  const span = Math.max(1, endTick - startTick);
  return buildRadarReplayEvents(data, selectedRound, startTick, tickrate).map((row) => ({
    ...row,
    position: clamp(((row.tick - startTick) / span) * 100, 0, 100),
  }));
}

function buildRadarOverlayPlayers(data, frame, selectedRound, viewState) {
  const roundFrames = data?.framesByRound?.[selectedRound] || [];
  const roundGrenades = data?.grenadesByRound?.[selectedRound] || [];
  const fallbackBounds = getFallbackBounds(roundFrames, roundGrenades);
  const projectBase = createProjector(data?.mapData, fallbackBounds);

  return (frame?.players || []).map((player) => {
    const projected = applyViewTransform(projectBase(player.x, player.y), viewState);
    return {
      key: getFrameKey(player),
      name: player.name,
      side: normalizeSide(player.side),
      x: projected.x,
      y: projected.y,
      health: Math.max(0, Math.round(Number(player.health || 0))),
      alive: Number(player.health || 0) > 0 && player.isAlive !== false,
      weapon: shortWeaponName(player.activeWeapon || player.active_weapon_name || player.weapon || ''),
    };
  });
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

function planKey(billing) {
  return billing?.plan?.key || 'free';
}

function featureEnabled(billing, key) {
  return Boolean(billing?.features?.[key]);
}

function usageLabel(billing) {
  const used = Number(billing?.usage?.demosUsed || 0);
  const limit = billing?.plan?.monthlyDemoLimit;
  if (limit === null || typeof limit === 'undefined') return `${used} / unlimited demos this month`;
  return `${used} / ${limit} demos this month`;
}

function usagePercent(billing) {
  const used = Number(billing?.usage?.demosUsed || 0);
  const limit = Number(billing?.plan?.monthlyDemoLimit || 0);
  if (!limit) return 100;
  return clamp((used / limit) * 100, 0, 100);
}

function UpgradePanel({ title, text, requiredPlan = 'pro', onUpgrade }) {
  return (
      <section className="panel upgrade-panel">
        <p className="eyebrow">Upgrade</p>
        <h2>{title}</h2>
        <p className="muted">{text}</p>
        <button className="primary" type="button" onClick={() => onUpgrade?.(requiredPlan)}>
          Upgrade to {requiredPlan === 'pro' ? 'Pro' : 'Starter'}
        </button>
      </section>
  );
}

function BillingPanel({ token, billing, onBillingChange }) {
  const [plans, setPlans] = useState([]);
  const [loadingPlan, setLoadingPlan] = useState('');
  const [error, setError] = useState('');
  const current = planKey(billing);

  useEffect(() => {
    apiRequest('/api/billing/plans/')
        .then((payload) => setPlans(payload.plans || []))
        .catch(() => {});
  }, []);

  async function checkout(nextPlan) {
    if (!token || !nextPlan || nextPlan === current) return;
    setError('');
    setLoadingPlan(nextPlan);

    try {
      const payload = await apiRequest('/api/billing/checkout/', {
        token,
        method: 'POST',
        body: { plan: nextPlan, clientReturnUrl: window.location.origin },
      });
      const checkoutUrl = payload.payment?.checkoutUrl;
      if (checkoutUrl) {
        window.open(checkoutUrl, '_blank', 'noopener,noreferrer');
      }
      const fresh = await apiRequest('/api/billing/me/', { token });
      onBillingChange?.(fresh);
    } catch (exc) {
      setError(exc.message);
    } finally {
      setLoadingPlan('');
    }
  }

  return (
      <section className="panel billing-panel">
        <div className="billing-head">
          <div>
            <p className="eyebrow">Plan</p>
            <h2>{billing?.plan?.name || 'Free'}</h2>
          </div>
          <span className={`plan-pill ${current}`}>{billing?.plan?.displayPrice || '$0/mo'}</span>
        </div>

        <div className="usage-meter">
          <div>
            <span>{usageLabel(billing)}</span>
            <b>{billing?.features?.unlimitedDemos ? 'Unlimited' : `${billing?.usage?.demosRemaining ?? 0} left`}</b>
          </div>
          <i><em style={{ width: `${usagePercent(billing)}%` }} /></i>
        </div>

        <div className="plan-actions">
          {plans.filter((plan) => plan.key !== 'free').map((plan) => (
              <button
                  key={plan.key}
                  type="button"
                  disabled={loadingPlan === plan.key || current === plan.key}
                  onClick={() => checkout(plan.key)}
              >
                {current === plan.key ? 'Current' : loadingPlan === plan.key ? 'Opening...' : `${plan.name} ${plan.displayPrice}`}
              </button>
          ))}
        </div>

        {error ? <div className="error">{error}</div> : null}
      </section>
  );
}

function LandingAuthScreen({ onAuth }) {
  const [mode, setMode] = useState('login');
  const [username, setUsername] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  async function submit(event) {
    event.preventDefault();
    setError('');
    setLoading(true);

    try {
      const payload = await apiRequest(`/api/auth/${mode === 'login' ? 'login' : 'register'}/`, {
        method: 'POST',
        body: { username, email, password },
      });

      window.localStorage.setItem('cs2-demo-token', payload.token);
      onAuth(payload.token, payload.user, payload.billing);
    } catch (exc) {
      setError(exc.message);
    } finally {
      setLoading(false);
    }
  }

  return (
      <main className="marketing-page">
        <header className="marketing-header">
          <a className="marketing-logo" href="#top" aria-label="syntra home">
            <span>syntra</span>
          </a>

          <nav className="marketing-nav" aria-label="Landing navigation">
            <a href="#product">Product</a>
            <a href="#how-it-works">How it works</a>
            <a href="#analytics">Analytics</a>
            <a href="#pricing">Pricing</a>
            <a href="#faq">FAQ</a>
          </nav>

          <div className="marketing-header-actions">
            <a className="landing-btn landing-btn-secondary" href="#faceit">Sync FACEIT</a>
            <a className="landing-btn landing-btn-primary" href="#auth-panel">Upload demo</a>
          </div>
        </header>

        <section className="landing-hero-section" id="top">
          <div className="landing-hero-copy">
            <p className="eyebrow">CS2 demo review for serious players</p>
            <h1>Turn every CS2 demo into a clear tactical review</h1>
            <p className="landing-lede">
              Upload a .dem file or sync your FACEIT matches. Syntra parses rounds,
              player stats, zones, utility and radar movement, then turns the data into
              practical match and player analysis.
            </p>

            <div className="landing-actions">
              <a className="landing-btn landing-btn-primary" href="#auth-panel">Analyze my demo</a>
              <a className="landing-btn landing-btn-secondary" href="#product">View sample report</a>
            </div>

            <div className="landing-mini-metrics">
              <span>Upload .dem</span>
              <span>FACEIT import</span>
              <span>Radar replay</span>
              <span>AI match notes</span>
            </div>
          </div>

          <div className="hero-product-preview" aria-label="Syntra product preview">
            <div className="preview-window preview-dashboard">
              <div className="preview-bar">
                <span />
                <span />
                <span />
                <b>Match report</b>
              </div>
              <div className="preview-score-row">
                <div><small>Team A</small><strong>13</strong></div>
                <span>vs</span>
                <div><small>Team B</small><strong>10</strong></div>
                <aside><small>Key round</small><b>Round 18</b></aside>
              </div>
              <div className="preview-dashboard-grid">
                <div className="preview-player-table">
                  {[
                    ['vex', '1.32', '91', '78%', '1.41'],
                    ['mono', '1.18', '84', '74%', '1.12'],
                    ['kira', '1.05', '76', '71%', '0.96'],
                    ['frost', '0.92', '64', '62%', '0.82'],
                  ].map(([name, rating, adr, kast, kd]) => (
                      <div key={name}>
                        <b>{name}</b>
                        <span>{rating}</span>
                        <span>{adr}</span>
                        <span>{kast}</span>
                        <span>{kd}</span>
                      </div>
                  ))}
                </div>

                <div className="preview-radar-card">
                  <div className="radar-map">
                    <i className="radar-path path-one" />
                    <i className="radar-path path-two" />
                    <span className="radar-player ct p1" />
                    <span className="radar-player ct p2" />
                    <span className="radar-player t p3" />
                    <span className="radar-player t p4" />
                  </div>
                </div>

                <div className="preview-heatmap-card">
                  <div className="heatmap-zone z1" />
                  <div className="heatmap-zone z2" />
                  <div className="heatmap-zone z3" />
                  <div className="heatmap-zone z4" />
                </div>
              </div>
            </div>
          </div>
        </section>

        <section className="landing-section problem-section">
          <div className="section-heading">
            <h2>Most demo reviews stop at the scoreboard</h2>
            <p>
              Kills and deaths explain what happened. They rarely explain why it happened.
              Syntra shows where rounds broke, which zones created losses, who won openings,
              who died untraded, and whether utility actually created value.
            </p>
          </div>

          <div className="problem-grid">
            <article>
              <b>Stats without context</b>
              <p>Rating, ADR and KAST matter more when connected to rounds, sides and positions.</p>
            </article>
            <article>
              <b>Rounds are hard to review manually</b>
              <p>Radar replay lets you inspect spacing, trades, rotations and grenade timing.</p>
            </article>
            <article>
              <b>Teams repeat the same mistakes</b>
              <p>Zone heatmaps expose where players lose space, take bad duels or arrive late.</p>
            </article>
          </div>
        </section>

        <section className="landing-section product-section" id="product">
          <div className="product-copy">
            <p className="eyebrow">Product</p>
            <h2>One dashboard for the whole match</h2>
            <p>
              See the match from every angle: player performance, team comparison, round outcomes,
              side splits and key indicators in one calm workspace built for review sessions.
            </p>
            <a className="landing-btn landing-btn-secondary" href="#auth-panel">Open dashboard preview</a>
          </div>

          <div className="dashboard-showcase">
            <div className="showcase-score">
              <span>Team A</span>
              <strong>13</strong>
              <b>vs</b>
              <strong>10</strong>
              <span>Team B</span>
            </div>
            <div className="showcase-table">
              <div className="showcase-table-head">
                <span>Player</span><span>Rating 2.0</span><span>ADR</span><span>KAST</span><span>Impact</span><span>K/D</span>
              </div>
              {[
                ['vex', '1.32', '91.4', '78%', '1.42', '1.41'],
                ['mono', '1.18', '84.0', '74%', '1.16', '1.12'],
                ['kira', '1.05', '76.6', '71%', '0.98', '0.96'],
                ['frost', '0.92', '64.1', '62%', '0.81', '0.82'],
              ].map((row) => (
                  <div className="showcase-table-row" key={row[0]}>
                    {row.map((cell) => <span key={cell}>{cell}</span>)}
                  </div>
              ))}
            </div>
            <div className="showcase-chart">
              {[42, 68, 54, 76, 62, 88, 70].map((height, index) => (
                  <i key={index} style={{ height: `${height}%` }} />
              ))}
            </div>
            <div className="highlight-card">
              <small>Highlight</small>
              <b>Key round: Round 18</b>
              <p>First kill secured, mid control lost before the site hit.</p>
            </div>
          </div>
        </section>

        <section className="landing-section pipeline-section" id="how-it-works">
          <div className="section-heading compact">
            <p className="eyebrow">Workflow</p>
            <h2>From raw demo to actionable review</h2>
          </div>

          <div className="pipeline">
            {[
              ['Upload or sync', 'Upload a .dem manually or import recent FACEIT matches.'],
              ['Parse every round', 'Syntra extracts players, ticks, kills, damage, grenades, sides and movement.'],
              ['Build tactical stats', 'Rating, ADR, KAST, impact, opening duels, trades, utility and zone metrics are calculated automatically.'],
              ['Replay the match', 'Radar view shows positioning, grenade paths, deaths and movement by round.'],
              ['Generate analysis', 'AI turns the facts into match and player notes: what went wrong, what worked, and what to fix next.'],
            ].map(([title, text], index) => (
                <article key={title}>
                  <span>{String(index + 1).padStart(2, '0')}</span>
                  <b>{title}</b>
                  <p>{text}</p>
                </article>
            ))}
          </div>

          <a className="landing-btn landing-btn-primary" href="#auth-panel">Start with one demo</a>
        </section>

        <section className="landing-section analytics-section" id="analytics">
          <div className="section-heading compact">
            <p className="eyebrow">Analytics</p>
            <h2>Graphs built for review, not decoration</h2>
          </div>

          <div className="analytics-grid">
            <article className="analytics-card">
              <div className="bar-graph">
                {['vex', 'mono', 'kira', 'frost'].map((name, index) => (
                    <div key={name}>
                      <span>{name}</span>
                      <i style={{ height: `${88 - index * 12}%` }} />
                      <i style={{ height: `${72 - index * 8}%` }} />
                      <i style={{ height: `${78 - index * 5}%` }} />
                    </div>
                ))}
              </div>
              <h3>Player Performance Graph</h3>
              <p>Compare players by impact, not just kills. Spot who creates openings, who survives useful rounds and who needs positional review.</p>
            </article>

            <article className="analytics-card">
              <div className="mini-map-heat">
                <span className="zone hot a" />
                <span className="zone warm b" />
                <span className="zone cool c" />
                <span className="zone hot d" />
              </div>
              <h3>Zone Heatmap</h3>
              <p>Find the areas where rounds collapse. Review deaths, time spent and repeated mistakes by zone.</p>
            </article>

            <article className="analytics-card">
              <div className="round-timeline">
                {['W', 'L', 'W', 'W', 'L', 'L', 'W', 'C', 'E', 'W', 'L', 'W'].map((item, index) => (
                    <span key={`${item}-${index}`} className={item === 'L' ? 'loss' : item === 'W' ? 'win' : 'event'}>{item}</span>
                ))}
              </div>
              <h3>Round Timeline</h3>
              <p>See momentum clearly: lost advantages, key rounds, weak halves and patterns across the match.</p>
            </article>

            <article className="analytics-card">
              <div className="utility-bars">
                {[82, 64, 48, 72].map((width, index) => (
                    <div key={index}><i style={{ width: `${width}%` }} /><i style={{ width: `${Math.max(22, width - 28)}%` }} /></div>
                ))}
              </div>
              <h3>Utility Value</h3>
              <p>Separate useful utility from thrown utility. Track whether grenades created damage, space or trade opportunities.</p>
            </article>
          </div>
        </section>

        <section className="landing-section radar-showcase-section">
          <div className="radar-showcase-copy">
            <p className="eyebrow">Radar replay</p>
            <h2>Replay rounds like a tactical coach</h2>
            <p>
              Watch players move through the round, inspect grenade trajectories, pause key fights
              and understand spacing before the scoreboard tells the final story.
            </p>
            <div className="feature-pills">
              {['Round selector', 'Playback speed', 'Player trails', 'Grenade paths', 'CT/T color coding', 'Health and player labels'].map((item) => (
                  <span key={item}>{item}</span>
              ))}
            </div>
            <a className="landing-btn landing-btn-primary" href="#auth-panel">Watch radar replay</a>
          </div>

          <div className="large-radar-preview">
            <div className="radar-round-list">
              {[16, 17, 18, 19, 20].map((round) => <span key={round}>R{round}</span>)}
            </div>
            <div className="radar-stage">
              <i className="radar-lane lane-a" />
              <i className="radar-lane lane-b" />
              <i className="grenade-arc arc-a" />
              <i className="grenade-arc arc-b" />
              <span className="radar-player ct coach-a" />
              <span className="radar-player ct coach-b" />
              <span className="radar-player t coach-c" />
              <span className="radar-player t coach-d" />
            </div>
          </div>
        </section>

        <section className="landing-section ai-section">
          <div className="section-heading compact">
            <p className="eyebrow">AI analysis</p>
            <h2>AI notes that stay grounded in match facts</h2>
            <p>
              Syntra does not guess. It uses parsed facts from the demo: team stats,
              openings, trades, utility, zones, key rounds and player metrics.
              The result is a review you can actually use after the match.
            </p>
          </div>

          <div className="ai-panels">
            <article>
              <span>Match analysis</span>
              <p>Team A lost too many opening duels and failed to trade several deaths around mid. The key round was Round 18, where the team got the first kill but lost map control before the site hit.</p>
            </article>
            <article>
              <span>Player analysis</span>
              <p>This player had solid ADR but low KAST, which suggests impact without enough round conversion. Review untraded deaths and positions in the most-played zone.</p>
            </article>
          </div>

          <a className="landing-btn landing-btn-primary" href="#auth-panel">Generate my analysis</a>
        </section>

        <section className="landing-section faceit-section" id="faceit">
          <div>
            <p className="eyebrow">FACEIT sync</p>
            <h2>Bring your FACEIT history into one review space</h2>
            <p>
              Connect your FACEIT nickname and import recent matches automatically.
              No manual file hunting, no scattered notes, no separate workflow for each demo.
            </p>
            <a className="landing-btn landing-btn-secondary" href="#auth-panel">Connect FACEIT</a>
          </div>

          <div className="faceit-flow">
            {['FACEIT nickname', 'Match history', '.dem import', 'Parsed report'].map((item) => (
                <span key={item}>{item}</span>
            ))}
          </div>
        </section>

        <section className="landing-section pricing-section" id="pricing">
          <div className="section-heading compact">
            <p className="eyebrow">Pricing</p>
            <h2>Choose how deep you want to review</h2>
          </div>

          <div className="pricing-grid">
            {[
              ['Free', 'For trying the workflow.', ['Manual demo upload', 'Basic stats', 'Demo history'], 'Start free'],
              ['Starter', 'For players who review regularly.', ['More demo uploads', 'Radar replay', 'FACEIT imports', 'Dashboard tools'], 'Upgrade to Starter'],
              ['Pro', 'For serious players, teams and coaches.', ['AI match analysis', 'AI player analysis', 'Custom zones', 'Advanced review workflow'], 'Upgrade to Pro'],
            ].map(([name, text, features, cta]) => (
                <article className={name === 'Pro' ? 'pricing-card featured' : 'pricing-card'} key={name}>
                  <h3>{name}</h3>
                  <p>{text}</p>
                  <ul>
                    {features.map((feature) => <li key={feature}>{feature}</li>)}
                  </ul>
                  <a className={name === 'Pro' ? 'landing-btn landing-btn-primary' : 'landing-btn landing-btn-secondary'} href="#auth-panel">{cta}</a>
                </article>
            ))}
          </div>
        </section>

        <section className="landing-section final-cta" id="auth-panel">
          <div>
            <h2>Your next improvement is probably already inside your last demo</h2>
            <p>Upload one match and see the rounds, zones and decisions that actually changed the result.</p>
            <div className="landing-actions">
              <a className="landing-btn landing-btn-primary" href="#access-form">Analyze a demo now</a>
              <a className="landing-btn landing-btn-secondary" href="#faceit">Sync FACEIT instead</a>
            </div>
          </div>

          <form className="auth-card landing-auth-card" id="access-form" onSubmit={submit}>
            <p className="eyebrow">Workspace access</p>
            <h2>{mode === 'login' ? 'Sign in to syntra' : 'Create syntra account'}</h2>
            <p className="muted small">Use the same workspace for uploads, FACEIT sync, saved demos and reports.</p>

            <label className="field">
              <span>Username</span>
              <input
                  value={username}
                  onChange={(event) => setUsername(event.target.value)}
                  placeholder="igor"
                  autoComplete="username"
              />
            </label>

            {mode === 'register' ? (
                <label className="field">
                  <span>Email optional</span>
                  <input
                      value={email}
                      onChange={(event) => setEmail(event.target.value)}
                      placeholder="you@example.com"
                      autoComplete="email"
                  />
                </label>
            ) : null}

            <label className="field">
              <span>Password</span>
              <input
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                  type="password"
                  placeholder="********"
                  autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
              />
            </label>

            <button className="primary" disabled={loading} type="submit">
              {loading ? 'Loading...' : mode === 'login' ? 'Login' : 'Register'}
            </button>

            <button
                className="link-btn"
                type="button"
                onClick={() => {
                  setMode(mode === 'login' ? 'register' : 'login');
                  setError('');
                }}
            >
              {mode === 'login' ? 'Need an account? Register' : 'Already have an account? Login'}
            </button>

            {error ? <div className="error">{error}</div> : null}
          </form>
        </section>

        <section className="landing-section faq-section" id="faq">
          <div className="section-heading compact">
            <p className="eyebrow">FAQ</p>
            <h2>Built around your existing review flow</h2>
          </div>
          <div className="faq-grid">
            <article><b>Can I upload manually?</b><p>Yes. Start with a single .dem file and keep every parsed report in match history.</p></article>
            <article><b>Does FACEIT replace uploads?</b><p>No. It adds a faster import path for recent matches when you do not want to hunt for files.</p></article>
            <article><b>What makes AI analysis useful?</b><p>It is grounded in parsed match facts, not generic advice.</p></article>
          </div>
        </section>

        <footer className="marketing-footer">
          <div className="marketing-logo"><span>syntra</span></div>
          <nav>
            <a href="#product">Product</a>
            <a href="#pricing">Pricing</a>
            <a href="#privacy">Privacy</a>
            <a href="#terms">Terms</a>
            <a href="#contact">Contact</a>
          </nav>
          <p>Syntra helps CS2 players and teams review demos with structured stats, radar replay and tactical analysis.</p>
        </footer>
      </main>
  );
}

function SyntraReferenceLanding({ onAuth }) {
  const [mode, setMode] = useState('login');
  const [username, setUsername] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  async function submit(event) {
    event.preventDefault();
    setError('');
    setLoading(true);

    try {
      const payload = await apiRequest(`/api/auth/${mode === 'login' ? 'login' : 'register'}/`, {
        method: 'POST',
        body: { username, email, password },
      });

      window.localStorage.setItem('cs2-demo-token', payload.token);
      onAuth(payload.token, payload.user, payload.billing);
    } catch (exc) {
      setError(exc.message);
    } finally {
      setLoading(false);
    }
  }

  const utilityRows = [
    ['Flash', 78, 'purple'],
    ['Smoke', 62, 'violet'],
    ['HE', 45, 'amber'],
    ['Molly', 31, 'red'],
  ];

  return (
      <main className="syntra-landing">
        <header className="syntra-header">
          <a className="syntra-brand" href="#top" aria-label="SYNTRA">
            <span className="syntra-mark">S</span>
            <b>SYNTRA</b>
          </a>

          <nav className="syntra-nav" aria-label="SYNTRA navigation">
            <a href="#features">Features</a>
            <a href="#analytics">Analytics</a>
            <a href="#pricing">Pricing</a>
            <a href="#faq">FAQ</a>
          </nav>

          <div className="syntra-actions">
            <a className="syntra-btn ghost" href="#syntra-access">Sign In</a>
            <a className="syntra-btn primary" href="#syntra-access">Connect FACEIT</a>
          </div>
        </header>

        <section className="syntra-hero" id="top">
          <div className="syntra-hero-copy">
            <p className="syntra-kicker">Automated CS2 performance intelligence</p>
            <h1>Analyze Every Match. <span>Fix Every Mistake.</span></h1>
            <p>
              SYNTRA automatically syncs your FACEIT and Steam matches, downloads demos,
              and converts raw gameplay into tactical intelligence, visual heatmaps,
              and AI coaching reports.
            </p>

            <div className="syntra-hero-actions">
              <a className="syntra-btn primary large" href="#syntra-access">Connect FACEIT</a>
              <a className="syntra-btn ghost large" href="#command-center">Watch Demo Report</a>
            </div>

            <div className="syntra-note">No manual uploads • Fully automated • AI powered</div>
          </div>

          <div className="syntra-hero-product">
            <div className="syntra-browser">
              <div className="browser-top">
                <span className="dot red" />
                <span className="dot yellow" />
                <span className="dot green" />
                <b>syntra.gg/dashboard</b>
                <em>Live</em>
              </div>

              <div className="hero-profile">
                <span>NS</span>
                <div>
                  <b>NightStalker</b>
                  <small>Lvl 9 • 2,847 ELO</small>
                </div>
                <small>Last sync<br />2 min ago</small>
              </div>

              <div className="hero-stat-grid">
                <article><small>Aim score</small><b>87.4</b><em>+3.2</em></article>
                <article><small>Utility eff.</small><b>74.1</b><em>+1.8</em></article>
                <article><small>Win rate</small><b>68%</b><em>+5%</em></article>
              </div>

              <div className="hero-product-grid">
                <article className="kill-zone-card">
                  <small>Mirage • Kill zones</small>
                  <div className="syntra-heatmap">
                    <span className="heat red a" />
                    <span className="heat red b" />
                    <span className="heat red c" />
                    <span className="heat red d" />
                    <span className="heat orange e" />
                    <span className="heat orange f" />
                    <span className="heat green g" />
                  </div>
                </article>
                <article className="hero-ai-card">
                  <small>AI insights</small>
                  <ul>
                    <li>Pistol rounds</li>
                    <li>Entry timing</li>
                    <li>A-site utility</li>
                    <li>Clutch rate</li>
                  </ul>
                </article>
              </div>

              <div className="recent-match-strip">
                <small>Recent matches</small>
                {[
                  ['W', 'Mirage', '13-9', 'A', '+23'],
                  ['L', 'Inferno', '8-13', 'B+', '-14'],
                  ['W', 'Nuke', '13-6', 'A+', '+27'],
                ].map(([result, map, score, grade, delta]) => (
                    <div key={map}>
                      <b className={result === 'W' ? 'win' : 'loss'}>{result}</b>
                      <span>{map}</span>
                      <span>{score}</span>
                      <em>{grade}</em>
                      <strong>{delta}</strong>
                    </div>
                ))}
              </div>
            </div>

            <div className="floating-chip ai">AI active<br /><b>Analyzing...</b></div>
            <div className="floating-chip sync">FACEIT sync<br /><b>Real-time</b></div>
          </div>
        </section>

        <section className="syntra-metrics">
          {[
            ['10,000+', 'Demo rounds processed'],
            ['25+', 'Tactical metrics'],
            ['100%', 'FACEIT auto sync'],
            ['94%', 'AI match accuracy'],
          ].map(([value, label]) => (
              <article key={label}>
                <span />
                <b>{value}</b>
                <small>{label}</small>
              </article>
          ))}
        </section>

        <section className="syntra-section steps-section">
          <p className="section-kicker">How it works</p>
          <h2>Tactical Analysis in <span>3 Automated Steps</span></h2>
          <div className="syntra-steps">
            {[
              ['01', 'One-click setup', 'Connect Your Accounts', 'Sync your Steam and FACEIT profile in one click. SYNTRA handles all OAuth authentication securely - no passwords stored.'],
              ['02', 'Fully automated', 'We Process Every Match', 'SYNTRA detects new games automatically, downloads demo recordings, and extracts full gameplay telemetry - kills, deaths, grenades, positioning.'],
              ['03', 'AI-generated', 'Receive Tactical Reports', 'Get AI-generated analytics, weak-point detection, heatmap visualizations, and personalized performance recommendations after every match.'],
            ].map(([num, pill, title, text]) => (
                <article key={num}>
                  <small>{num}</small>
                  <i />
                  <em>{pill}</em>
                  <b>{title}</b>
                  <p>{text}</p>
                </article>
            ))}
          </div>
        </section>

        <section className="syntra-section feature-section" id="features">
          <h2>Everything You Need to <span>Dominate</span></h2>
          <div className="feature-grid">
            <article>
              <i className="purple" />
              <b>Match Intelligence</b>
              <p>Deep per-match breakdown of every KDA, HS%, KAST, and impact rating.</p>
              <div className="mini-stat-lines">
                {['K', 'D', 'A'].map((label, index) => (
                    <div key={label}><span>{label}</span><i style={{ width: `${82 - index * 18}%` }} /></div>
                ))}
                <strong>HS% <em>61%</em></strong>
              </div>
            </article>

            <article>
              <i className="cyan" />
              <b>Heatmap Visualization</b>
              <p>See exactly where you die and kill across every map with kill-zone overlays.</p>
              <div className="tile-heatmap">
                {Array.from({ length: 20 }).map((_, index) => <span key={index} className={`t${index % 5}`} />)}
              </div>
            </article>

            <article>
              <i className="amber" />
              <b>Utility Efficiency</b>
              <p>Track flash hit rates, smoke accuracy, and grenade damage per round.</p>
              <div className="utility-meter">
                {utilityRows.map(([label, value, tone]) => (
                    <div key={label}>
                      <span>{label}</span>
                      <i><em className={tone} style={{ width: `${value}%` }} /></i>
                      <b>{value}%</b>
                    </div>
                ))}
              </div>
            </article>

            <article>
              <i className="red" />
              <b>Duel Breakdown</b>
              <p>Win rate against specific archetypes - AWPers, lurkers, entry fraggers.</p>
              <div className="duel-bars">
                {[80, 73, 33].map((value, index) => (
                    <div key={index}><i style={{ width: `${value}%` }} /><b>{value}%</b></div>
                ))}
              </div>
            </article>

            <article>
              <i className="green" />
              <b>Progress Tracking</b>
              <p>Long-term ELO, rating curves, and skill trajectory over 30, 60, 90 days.</p>
              <div className="line-chart-mock"><span /></div>
            </article>

            <article>
              <i className="purple" />
              <b>AI Coaching</b>
              <p>Personalized recommendations generated by AI after every single match.</p>
              <ul className="ai-bullets">
                <li>Pistol round survivability</li>
                <li>Push timings on Mirage A</li>
                <li>Mid control superiority</li>
              </ul>
            </article>
          </div>
        </section>

        <section className="syntra-section command-section" id="analytics">
          <h2>Your Tactical <span>Command Center</span></h2>
          <p>Everything you need to understand your performance - all in one place, always in sync.</p>
          <div className="command-window" id="command-center">
            <div className="browser-top">
              <span className="dot red" />
              <span className="dot yellow" />
              <span className="dot green" />
              <b>syntra.gg/dashboard</b>
              <em>FACEIT synced</em>
            </div>
            <aside>
              {['Overview', 'AI Reports', 'Utility'].map((item, index) => <span key={item} className={index === 0 ? 'active' : ''}>{item}</span>)}
            </aside>
            <section className="command-main">
              {[
                ['FACEIT level', '9', 'Level 10 in reach'],
                ['Aim score', '87.4', '+3.2 this week'],
                ['K/D ratio', '1.42', 'Above avg'],
                ['Win rate', '68%', 'Last 20 matches'],
              ].map(([label, value, sub]) => (
                  <article className="command-kpi" key={label}>
                    <small>{label}</small>
                    <b>{value}</b>
                    <span>{sub}</span>
                  </article>
              ))}
              <article className="skill-radar"><small>Skill radar</small><i /></article>
              <article className="command-matches">
                <small>Recent matches</small>
                {['Mirage 13-9', 'Inferno 8-13', 'Nuke 13-6', 'Overpass 13-11'].map((item) => <span key={item}>{item}</span>)}
              </article>
              <article className="latest-ai">
                <small>Latest AI findings</small>
                <span>Weak pistol rounds</span>
                <span>Improve A-site timing</span>
                <span>Strong rifle duels</span>
              </article>
            </section>
          </div>
        </section>

        <section className="syntra-section why-section">
          <h2>SYNTRA doesn't just show stats - <span>it tells you why you lose.</span></h2>
          <div className="why-grid">
            <div className="ai-finding-list">
              {[
                ['Pistol Round Weakness', 'You lose 71% of pistol rounds as T-side. Your eco-save percentage is 14% - far below the 35% pro average.', 'red'],
                ['A-Site Entry Timing', 'Your A-site pushes peak 4.2s after round start - 1.8s slower than top-ELO players. Enemies pre-position against you.', 'amber'],
                ['Smoke Utility Opportunity', 'You throw CT and Jungle smokes only 32% of A-hits. Consistent smokes would reduce your death count by an estimated 3-5 per match.', 'cyan'],
                ['Superior Mid Control', 'Your mid control rate is 78% - in the top 12% of your ELO bracket.', 'green'],
              ].map(([title, text, tone]) => (
                  <article className={tone} key={title}>
                    <b>{title}</b>
                    <p>{text}</p>
                  </article>
              ))}
            </div>
            <article className="large-heatmap-panel">
              <small>Kill-zone heatmap</small>
              <h3>Mirage - Last 20 Matches</h3>
              <div className="syntra-heatmap big">
                <span className="heat red a" />
                <span className="heat red b" />
                <span className="heat red c" />
                <span className="heat red d" />
                <span className="heat orange e" />
                <span className="heat orange f" />
                <span className="heat green g" />
              </div>
            </article>
          </div>
        </section>

        <section className="syntra-section pricing-reference" id="pricing">
          <h2>Simple, <span>Transparent</span> Pricing</h2>
          <p>Start free. Upgrade when you're ready to go deeper.</p>
          <div className="reference-pricing-grid">
            {[
              ['Free', '$0', 'forever', 'Get started with core analytics.', ['5 demo analyses per month', 'Basic match statistics', 'Match history (last 10)', 'Map performance overview', 'FACEIT integration', 'Manual sync'], 'Get Started'],
              ['Pro', '$12', 'per month', 'Unlimited analysis. Full AI power.', ['Unlimited demo analyses', 'AI coaching reports', 'Advanced kill-zone heatmaps', 'Utility efficiency tracking', 'Weakness detection engine', 'Duel breakdown analytics', 'Progress tracking (90 days)', 'Priority FACEIT sync', 'Export reports (PDF)'], 'Start Free Trial'],
              ['Team', '$39', 'per month', 'For squads that want to win together.', ['Everything in Pro', 'Up to 10 players', 'Team tactical analysis', 'Coach dashboard view', 'Cross-player heatmap overlay', 'Team strategy recommendations', 'Priority support', 'API access'], 'Contact Us'],
            ].map(([name, price, period, text, features, cta]) => (
                <article className={name === 'Pro' ? 'reference-price-card popular' : 'reference-price-card'} key={name}>
                  {name === 'Pro' ? <span className="popular-pill">Most Popular</span> : null}
                  <h3>{name}</h3>
                  <p>{text}</p>
                  <div className="price-row"><b>{price}</b><span>{period}</span></div>
                  <a className={name === 'Pro' ? 'syntra-btn primary' : 'syntra-btn ghost'} href="#syntra-access">{cta}</a>
                  <ul>
                    {features.map((feature) => <li key={feature}>{feature}</li>)}
                  </ul>
                </article>
            ))}
          </div>
        </section>

        <section className="syntra-section faq-reference" id="faq">
          <p className="section-kicker">FAQ</p>
          <h2>Common <span>Questions</span></h2>
          <div className="reference-faq-list">
            {[
              'How does SYNTRA connect to my accounts?',
              'Does SYNTRA store my demo files?',
              'How long does analysis take after a match?',
              'Is SYNTRA available for ESEA or other platforms?',
              'Can I use SYNTRA without FACEIT?',
              'What CS2 game modes are supported?',
              'Is my data private and secure?',
            ].map((item) => (
                <details key={item}>
                  <summary>{item}</summary>
                  <p>SYNTRA keeps the workflow simple and secure while turning your match data into review-ready reports.</p>
                </details>
            ))}
          </div>
        </section>

        <section className="syntra-access-section" id="syntra-access">
          <div className="access-orb">
            <span>NS</span>
          </div>
          <h2>Welcome, <span>NightStalker</span></h2>
          <p>Initialize your competitive profile and enter the tactical dashboard.</p>

          <form className="syntra-access-form" onSubmit={submit}>
            <label className="field">
              <span>Username</span>
              <input value={username} onChange={(event) => setUsername(event.target.value)} placeholder="nightstalker" autoComplete="username" />
            </label>
            {mode === 'register' ? (
                <label className="field">
                  <span>Email optional</span>
                  <input value={email} onChange={(event) => setEmail(event.target.value)} placeholder="you@example.com" autoComplete="email" />
                </label>
            ) : null}
            <label className="field">
              <span>Password</span>
              <input value={password} onChange={(event) => setPassword(event.target.value)} type="password" placeholder="********" autoComplete={mode === 'login' ? 'current-password' : 'new-password'} />
            </label>
            <button className="syntra-btn primary" disabled={loading} type="submit">
              {loading ? 'Initializing...' : mode === 'login' ? 'Continue' : 'Create profile'}
            </button>
            <button className="syntra-btn ghost" type="button" onClick={() => { setMode(mode === 'login' ? 'register' : 'login'); setError(''); }}>
              {mode === 'login' ? 'Create account' : 'I already have an account'}
            </button>
            {error ? <div className="error">{error}</div> : null}
          </form>
        </section>
      </main>
  );
}

function AuthScreen({ onAuth }) {
  const [mode, setMode] = useState('login');
  const [username, setUsername] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  async function submit(event) {
    event.preventDefault();
    setError('');
    setLoading(true);

    try {
      const payload = await apiRequest(`/api/auth/${mode === 'login' ? 'login' : 'register'}/`, {
        method: 'POST',
        body: { username, email, password },
      });

      window.localStorage.setItem('cs2-demo-token', payload.token);
      onAuth(payload.token, payload.user, payload.billing);
    } catch (exc) {
      setError(exc.message);
    } finally {
      setLoading(false);
    }
  }

  return (
      <main className="auth-screen">
        <form className="auth-card" onSubmit={submit}>
          <p className="eyebrow">CS2 Demo Analyzer</p>
          <h1>{mode === 'login' ? 'Увійди в акаунт' : 'Створи акаунт'}</h1>
          <p className="muted">Поки все на SQLite. Кожен юзер бачить тільки свої демки у вкладці Demos.</p>

          <label className="field">
            <span>Username</span>
            <input
                value={username}
                onChange={(event) => setUsername(event.target.value)}
                placeholder="igor"
                autoComplete="username"
            />
          </label>

          {mode === 'register' ? (
              <label className="field">
                <span>Email, можна пустий</span>
                <input
                    value={email}
                    onChange={(event) => setEmail(event.target.value)}
                    placeholder="you@example.com"
                    autoComplete="email"
                />
              </label>
          ) : null}

          <label className="field">
            <span>Password</span>
            <input
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                type="password"
                placeholder="******"
                autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
            />
          </label>

          <button className="primary" disabled={loading} type="submit">
            {loading ? 'Loading...' : mode === 'login' ? 'Login' : 'Register'}
          </button>

          <button
              className="link-btn"
              type="button"
              onClick={() => {
                setMode(mode === 'login' ? 'register' : 'login');
                setError('');
              }}
          >
            {mode === 'login' ? 'Нема акаунта? Register' : 'Вже є акаунт? Login'}
          </button>

          {error ? <div className="error">{error}</div> : null}
        </form>
      </main>
  );
}

function UploadCard({ token, billing, onDone, onUploaded, refreshDemos, refreshBilling }) {
  const router = useRouter();
  const [file, setFile] = useState(null);
  const [tickStep, setTickStep] = useState(64);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const remaining = billing?.usage?.demosRemaining;
  const uploadBlocked = remaining === 0 && !billing?.features?.unlimitedDemos;
  const uploadFacts = [
    { label: 'Plan', value: billing?.plan?.name || 'Free' },
    { label: 'Uploads left', value: billing?.features?.unlimitedDemos ? 'Unlimited' : usageLabel(billing) },
    { label: 'Replay mode', value: tickStep === 32 ? 'Smooth' : tickStep === 64 ? 'Balanced' : 'Light' },
  ];

  async function upload(event) {
    event.preventDefault();
    setError('');

    if (uploadBlocked) {
      setError('Monthly demo limit reached. Upgrade your plan to upload more demos.');
      return;
    }

    if (!file) {
      setError('Вибери .dem файл');
      return;
    }

    const formData = new FormData();
    formData.append('file', file);
    formData.append('tickStep', String(tickStep));

    try {
      setSubmitting(true);
      const payload = await apiRequest('/api/demos/upload/', {
        token,
        method: 'POST',
        body: formData,
      });

      onUploaded?.(payload);
      refreshDemos?.();
      refreshBilling?.();
      router.push(`/app/processing/${payload.jobId}`);
    } catch (exc) {
      setSubmitting(false);
      setError(exc.message);
    }
  }

  return (
      <form className="upload-card" onSubmit={upload}>
        <div className="workspace-feature-hero upload-hero">
          <div>
            <p className="eyebrow">Upload</p>
            <h1>Drop in a demo and turn it into a review workspace.</h1>
            <p className="muted">We save the file to your account, parse rounds and player stats, then open the match inside review once processing finishes.</p>
          </div>
          <div className="workspace-chip-grid">
            {uploadFacts.map((item) => (
                <div className="workspace-chip-card" key={item.label}>
                  <span>{item.label}</span>
                  <b>{item.value}</b>
                </div>
            ))}
          </div>
        </div>
        <p className="eyebrow">Upload</p>
        <h1 className="upload-form-title">Upload demo</h1>
        <div className="limit-note">
          <span>{usageLabel(billing)}</span>
          <b>{billing?.plan?.name || 'Free'}</b>
        </div>
        <p className="muted">The file is saved to your account and appears in Matches after parsing.</p>

        <label className="file-box">
          <input type="file" accept=".dem" onChange={(event) => setFile(event.target.files?.[0] || null)} />
          <span>{file ? file.name : 'Вибрати .dem файл'}</span>
        </label>

        <div className="workspace-note-card">
          <p className="eyebrow">After upload</p>
          <ul className="insight-list compact">
            <li>Match lands in `Matches` with status tracking.</li>
            <li>Review opens rounds, players, utility and radar playback.</li>
            <li>Zone and AI tools unlock based on your current plan.</li>
          </ul>
        </div>

        <label className="field">
          <span>Tick step для радару</span>
          <select value={tickStep} onChange={(event) => setTickStep(Number(event.target.value))} disabled={submitting}>
            <option value={32}>32 - плавніше, важче</option>
            <option value={64}>64 - нормальний MVP режим</option>
            <option value={128}>128 - легше, менш плавно</option>
          </select>
        </label>

        <button className="primary-btn" disabled={submitting || uploadBlocked} type="submit">
          {submitting ? 'Launching processing view...' : 'Upload & parse'}
        </button>


        {error ? <div className="error">{error}</div> : null}
      </form>
  );
}

function FaceitCard({ token, billing, refreshDemos, refreshBilling, onUpgrade }) {
  const [nickname, setNickname] = useState('');
  const [payload, setPayload] = useState(null);
  const [loading, setLoading] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  const primary = payload?.primaryIdentity;
  const matches = payload?.matches || [];
  const activeMatches = matches.filter((match) => ['downloading', 'queued', 'parsing'].includes(match.status));
  const canImport = featureEnabled(billing, 'faceitImport');

  const loadFaceit = useCallback(async () => {
    if (!token) return;
    const nextPayload = await apiRequest('/api/integrations/faceit/', { token });
    setPayload(nextPayload);
  }, [token]);

  useEffect(() => {
    loadFaceit().catch(() => {});
  }, [loadFaceit]);

  useEffect(() => {
    if (!syncing) return;

    const timer = window.setInterval(async () => {
      try {
        await loadFaceit();
        refreshDemos?.();
        refreshBilling?.();
      } catch {
        // keep polling quiet; visible errors come from direct actions
      }
    }, 1800);

    return () => window.clearInterval(timer);
  }, [syncing, loadFaceit, refreshDemos, refreshBilling]);

  async function linkFaceit(event) {
    event.preventDefault();
    setError('');
    setMessage('');
    setLoading(true);

    try {
      const linked = await apiRequest('/api/integrations/faceit/link/', {
        token,
        method: 'POST',
        body: { nickname },
      });
      setPayload((current) => ({
        ...(current || {}),
        primaryIdentity: linked.identity,
        identities: [linked.identity],
      }));
      setNickname(linked.identity?.faceitNickname || nickname);
      setMessage('FACEIT linked.');
    } catch (exc) {
      setError(exc.message);
    } finally {
      setLoading(false);
    }
  }

  async function syncFaceit() {
    setError('');
    setMessage('');
    if (!canImport) {
      setError('FACEIT imports require Starter or Pro.');
      return;
    }
    setSyncing(true);

    try {
      const started = await apiRequest('/api/integrations/faceit/sync/', {
        token,
        method: 'POST',
        body: { limit: 5 },
      });
      setMessage(started.message || 'FACEIT sync started.');
      await loadFaceit();
      refreshDemos?.();
      refreshBilling?.();
    } catch (exc) {
      setSyncing(false);
      setError(exc.message);
    }
  }

  useEffect(() => {
    if (syncing && matches.length && !activeMatches.length) {
      setSyncing(false);
    }
  }, [syncing, matches.length, activeMatches.length]);

  return (
      <section className="panel faceit-card">
        <p className="eyebrow">FACEIT</p>
        <h2>{primary ? primary.faceitNickname || 'Linked' : 'Connect account'}</h2>
        <p className="muted small">
          {primary?.steamId ? `SteamID ${primary.steamId}` : 'Import recent FACEIT demos without manual upload.'}
        </p>

        <form onSubmit={linkFaceit} className="faceit-form">
          <label className="field">
            <span>FACEIT nickname</span>
            <input
                value={nickname}
                onChange={(event) => setNickname(event.target.value)}
                placeholder="nickname"
                disabled={loading || syncing}
            />
          </label>
          <button className="primary" type="submit" disabled={loading || syncing || !nickname.trim()}>
            {loading ? 'Linking...' : primary ? 'Relink' : 'Link FACEIT'}
          </button>
        </form>

        <button className="secondary wide" type="button" onClick={syncFaceit} disabled={!primary || syncing || !canImport}>
          {syncing ? 'Syncing...' : 'Sync last 5 matches'}
        </button>
        {!canImport ? (
            <button className="secondary wide" type="button" onClick={() => onUpgrade?.('starter')}>
              Unlock FACEIT imports
            </button>
        ) : null}

        {matches.length ? (
            <div className="faceit-status-list">
              {matches.slice(0, 4).map((match) => (
                  <div key={`${match.externalMatchId}-${match.demoIndex}`}>
                    <div className="faceit-match-copy">
                      <b>{match.mapName || match.externalMatchId}</b>
                      {match.errorMessage ? <small>{match.errorMessage}</small> : null}
                    </div>
                    <span
                        className={`status ${match.status === 'done' ? 'ok' : match.status === 'error' ? 'danger' : 'warn'}`}
                        title={match.errorMessage || match.status}
                    >
                    {match.status}
                  </span>
                  </div>
              ))}
            </div>
        ) : null}

        {message ? <div className="success">{message}</div> : null}
        {error ? <div className="error">{error}</div> : null}
      </section>
  );
}

function DemosTab({ token, demos, loading, onRefresh, onOpenDemo, onDeleteDemo }) {
  const [deletingId, setDeletingId] = useState('');
  const [deleteError, setDeleteError] = useState('');
  const grouped = useMemo(() => groupDemosByDate(demos), [demos]);

  async function deleteDemo(demo) {
    if (!demo?.jobId || deletingId) return;

    const confirmed = window.confirm(`Delete "${demo.fileName}" from dashboard and demos list?`);
    if (!confirmed) return;

    setDeletingId(demo.jobId);
    setDeleteError('');

    try {
      await apiRequest(`/api/demos/${demo.jobId}/`, {
        token,
        method: 'DELETE',
      });
      onDeleteDemo?.(demo.jobId);
      await onRefresh?.();
    } catch (exc) {
      setDeleteError(exc.message);
    } finally {
      setDeletingId('');
    }
  }

  return (
      <section className="demo-history">
        <div className="demo-history-head">
          <div>
            <p className="eyebrow">My demos</p>
            <h2>Match history</h2>
          </div>
          <button onClick={onRefresh} disabled={loading}>{loading ? 'Loading...' : 'Refresh'}</button>
        </div>

        {deleteError ? <div className="error">{deleteError}</div> : null}

        {!demos.length ? (
            <Empty title="Demos" text="Upload a demo, wait for parsing, and it will appear here as a match row." compact />
        ) : (
            <div className="demo-day-list">
              {grouped.map((group) => (
                  <section className="demo-day" key={group.date}>
                    <header className="demo-day-header">
                      <div>
                        <b>{group.date}</b>
                        <span>{group.items.length} match{group.items.length === 1 ? '' : 'es'} - <strong className="good">{group.wins}W</strong> <strong className="bad">{group.losses}L</strong></span>
                      </div>
                      <div className="demo-day-kpis">
                        <span>Avg K/D <b className={metricTone(group.avgKd, 1.05, 0.85)}>{fmt(group.avgKd, 2)}</b></span>
                        <span>ADR <b className={metricTone(group.avgAdr, 80, 60)}>{fmt(group.avgAdr, 0)}</b></span>
                        <span>AVG kills <b>{fmt(group.avgKills, 0)}</b></span>
                      </div>
                    </header>

                    <div className="demo-table">
                      <div className="demo-row demo-row-head">
                        <span>Map</span>
                        <span>Time</span>
                        <span>Score</span>
                        <span>K / D / A</span>
                        <span>HLTV 2.1</span>
                        <span>ADR</span>
                        <span>Players</span>
                        <span />
                      </div>

                      {group.items.map((demo) => {
                        const top = demo.summary?.topPlayers?.[0] || {};
                        const score = demo.summary?.score?.label || '0:0';
                        const ready = demo.status === 'done';

                        return (
                            <article className="demo-row" key={demo.jobId}>
                              <button
                                  type="button"
                                  className="demo-map-cell"
                                  disabled={!ready}
                                  onClick={() => onOpenDemo(demo.jobId)}
                              >
                                <i className={`map-badge map-${String(demo.summary?.mapName || '').replace('de_', '')}`} />
                                <strong>{mapTitle(demo.summary?.mapName)}</strong>
                              </button>

                              <span className="demo-muted">{fmtTimeDate(demo.createdAt)}</span>

                              <span className={`score-pill ${scoreTone(score)}`}>
                                {score}
                              </span>

                              <span className="demo-strong">
                                {top.kills ?? '-'} / {top.deaths ?? '-'} / {top.assists ?? '-'}
                              </span>

                              <span className="rating-cell">
                                <i style={{ width: statBar(top.rating2, 2) }} />
                                <b>{top.rating2 ?? '-'}</b>
                              </span>

                              <span className={metricTone(top.adr, 80, 60)}>{top.adr ?? '-'}</span>
                              <span className="demo-muted">{demo.summary?.players || 0}</span>

                              <span className="demo-row-actions">
                                <button type="button" disabled={!ready} onClick={() => onOpenDemo(demo.jobId)}>
                                  Open
                                </button>
                                <button
                                    type="button"
                                    className="danger-btn"
                                    onClick={() => deleteDemo(demo)}
                                    disabled={deletingId === demo.jobId}
                                >
                                  {deletingId === demo.jobId ? '...' : 'Delete'}
                                </button>
                              </span>
                            </article>
                        );
                      })}
                    </div>
                  </section>
              ))}
            </div>
        )}
      </section>
  );

}

function projectGamePointToRadar(data, x, y) {
  const mapData = data?.mapData || {};
  const posX = Number(mapData.pos_x ?? mapData.posX);
  const posY = Number(mapData.pos_y ?? mapData.posY);
  const scale = Number(mapData.scale);

  if (!Number.isFinite(posX) || !Number.isFinite(posY) || !Number.isFinite(scale) || scale <= 0) {
    return null;
  }

  return {
    x: (Number(x) - posX) / scale,
    y: (posY - Number(y)) / scale,
  };
}

function getPolygonCenter(points) {
  if (!points?.length) return null;

  let sumX = 0;
  let sumY = 0;

  for (const [x, y] of points) {
    sumX += Number(x);
    sumY += Number(y);
  }

  return {
    x: sumX / points.length,
    y: sumY / points.length,
  };
}

function clamp01(value) {
  return Math.max(0, Math.min(1, Number(value) || 0));
}

function hexToRgb(hex) {
  const clean = String(hex || '').replace('#', '');

  if (clean.length !== 6) {
    return { r: 255, g: 255, b: 255 };
  }

  return {
    r: parseInt(clean.slice(0, 2), 16),
    g: parseInt(clean.slice(2, 4), 16),
    b: parseInt(clean.slice(4, 6), 16),
  };
}

function mixColor(a, b, t) {
  const safe = clamp01(t);
  const c1 = hexToRgb(a);
  const c2 = hexToRgb(b);

  return {
    r: Math.round(c1.r + (c2.r - c1.r) * safe),
    g: Math.round(c1.g + (c2.g - c1.g) * safe),
    b: Math.round(c1.b + (c2.b - c1.b) * safe),
  };
}

const HEAT_SCALE = [
  { stop: 0.0, color: '#1e3a8a' },
  { stop: 0.2, color: '#06b6d4' },
  { stop: 0.4, color: '#22c55e' },
  { stop: 0.6, color: '#facc15' },
  { stop: 0.8, color: '#f97316' },
  { stop: 1.0, color: '#ef4444' },
];

const HEATMAP_MODES = {
  time: { label: 'Time', title: 'Час у зонах' },
  deaths: { label: 'Deaths', title: 'Death heat' },
  kills: { label: 'Kills', title: 'Kill heat' },
  visits: { label: 'Visits', title: 'Visits heat' },
};

function getHeatRgb(intensity) {
  const safe = clamp01(intensity);

  for (let i = 0; i < HEAT_SCALE.length - 1; i += 1) {
    const left = HEAT_SCALE[i];
    const right = HEAT_SCALE[i + 1];

    if (safe >= left.stop && safe <= right.stop) {
      const localT = (safe - left.stop) / Math.max(0.0001, right.stop - left.stop);
      return mixColor(left.color, right.color, localT);
    }
  }

  return hexToRgb(HEAT_SCALE[HEAT_SCALE.length - 1].color);
}

function heatSolidColor(intensity) {
  const { r, g, b } = getHeatRgb(intensity);
  return `rgb(${r}, ${g}, ${b})`;
}

function heatFillByIntensity(intensity, active = false) {
  const safe = clamp01(intensity);
  const { r, g, b } = getHeatRgb(safe);
  const alpha = active ? 0.88 : safe < 0.05 ? 0.08 : safe < 0.2 ? 0.18 : safe < 0.4 ? 0.28 : safe < 0.6 ? 0.42 : safe < 0.8 ? 0.56 : 0.72;
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

function heatStrokeByIntensity(intensity, active = false) {
  if (active) return '#ffffff';
  const safe = clamp01(intensity);
  const { r, g, b } = getHeatRgb(safe);
  return `rgba(${r}, ${g}, ${b}, ${0.55 + safe * 0.35})`;
}

function heatLabelBg(intensity, active = false) {
  if (active) return 'rgba(0, 0, 0, 0.9)';
  const safe = clamp01(intensity);
  if (safe >= 0.75) return 'rgba(0, 0, 0, 0.82)';
  if (safe >= 0.45) return 'rgba(2, 6, 23, 0.8)';
  return 'rgba(15, 23, 42, 0.76)';
}

function heatLabelText(intensity) {
  return clamp01(intensity) >= 0.55 ? '#ffffff' : '#e5eefc';
}

function getHeatValue(zone, mode) {
  if (mode === 'deaths') return Number(zone.deaths || 0);
  if (mode === 'kills') return Number(zone.kills || 0);
  if (mode === 'visits') return Number(zone.visits || 0);
  return Number(zone.seconds || 0);
}

function formatHeatValue(value, mode) {
  return mode === 'time' ? formatSeconds(value) : String(Math.round(Number(value) || 0));
}

function ZoneTimeHeatmap({ data, aggregatedZones, zoneShapes, filteredRows, loading }) {
  const [mode, setMode] = useState('time');
  const [hoveredZoneId, setHoveredZoneId] = useState('');
  const [selectedZoneId, setSelectedZoneId] = useState('');

  const zoneMap = useMemo(() => {
    const map = new Map();

    for (const zone of aggregatedZones || []) {
      map.set(zone.zoneId, zone);
    }

    return map;
  }, [aggregatedZones]);

  const preparedZones = useMemo(() => {
    return (zoneShapes || [])
        .filter((zone) => Array.isArray(zone.polygon) && zone.polygon.length >= 3)
        .map((zone) => {
          const stats = zoneMap.get(zone.id) || null;

          return {
            ...zone,
            seconds: Number(stats?.seconds || 0),
            visits: Number(stats?.visits || 0),
            kills: Number(stats?.kills || 0),
            deaths: Number(stats?.deaths || 0),
            kd: Number(stats?.kd || 0),
            roundsVisited: Number(stats?.roundsVisited || 0),
            percent: Number(stats?.percent || 0),
          };
        });
  }, [zoneShapes, zoneMap]);

  const maxValue = Math.max(1, ...preparedZones.map((zone) => getHeatValue(zone, mode)));

  const sortedZones = useMemo(() => {
    return preparedZones
        .slice()
        .sort((a, b) => getHeatValue(b, mode) - getHeatValue(a, mode));
  }, [preparedZones, mode]);

  const activeZoneId = hoveredZoneId || selectedZoneId;

  const selectedZone = useMemo(() => {
    if (!selectedZoneId) return null;
    return preparedZones.find((zone) => zone.id === selectedZoneId) || null;
  }, [preparedZones, selectedZoneId]);

  const selectedZoneRounds = useMemo(() => {
    if (!selectedZoneId) return [];

    return (filteredRows || [])
        .filter((row) => row.zoneId === selectedZoneId)
        .slice()
        .sort((a, b) => Number(a.round) - Number(b.round));
  }, [filteredRows, selectedZoneId]);

  if (!data) return null;

  return (
      <section className="zone-heatmap-panel">
        <div className="panel-title compact">
          <div>
            <p className="eyebrow">Zone heatmap</p>
            <h2>{HEATMAP_MODES[mode]?.title || 'Heatmap'}</h2>
          </div>

          <span className={preparedZones.length ? 'status ok' : 'status warn'}>
          {preparedZones.filter((zone) => getHeatValue(zone, mode) > 0).length} active zones
        </span>
        </div>

        <div className="zone-mode-switch">
          {Object.entries(HEATMAP_MODES).map(([key, item]) => (
              <button
                  key={key}
                  type="button"
                  className={mode === key ? 'active' : ''}
                  onClick={() => {
                    setMode(key);
                    setHoveredZoneId('');
                  }}
              >
                {item.label}
              </button>
          ))}
        </div>

        {loading ? (
            <p className="muted">Завантажую полігони зон...</p>
        ) : !preparedZones.length ? (
            <div className="zone-empty">
              <b>Нема полігонів для heatmap</b>
              <p>
                Перевір, що зони збережені і GET <code>/api/zones/{data.mapName}/</code> повертає масив зон.
              </p>
            </div>
        ) : (
            <div className="zone-heatmap-layout">
              <div className="zone-map-wrap">
                <img
                    src={`${API}/api/maps/${data.mapName}/`}
                    alt={data.mapName}
                    className="zone-map-image"
                />

                <svg
                    className="zone-map-overlay"
                    viewBox="0 0 1024 1024"
                    preserveAspectRatio="xMidYMid meet"
                    onMouseLeave={() => setHoveredZoneId('')}
                >
                  {preparedZones.map((zone) => {
                    const projectedPoints = zone.polygon
                        .map(([x, y]) => projectGamePointToRadar(data, x, y))
                        .filter(Boolean);

                    if (projectedPoints.length < 3) return null;

                    const points = projectedPoints.map((point) => `${point.x},${point.y}`).join(' ');
                    const centerGame = getPolygonCenter(zone.polygon);
                    const center = centerGame ? projectGamePointToRadar(data, centerGame.x, centerGame.y) : null;
                    const value = getHeatValue(zone, mode);
                    const intensity = value / maxValue;
                    const isActive = activeZoneId === zone.id;
                    const isSelected = selectedZoneId === zone.id;

                    return (
                        <g
                            key={zone.id}
                            className="zone-svg-group"
                            onMouseEnter={() => setHoveredZoneId(zone.id)}
                            onMouseLeave={() => setHoveredZoneId('')}
                            onClick={() => setSelectedZoneId((current) => current === zone.id ? '' : zone.id)}
                        >
                          <polygon
                              points={points}
                              fill={heatFillByIntensity(intensity, isActive)}
                              stroke={heatStrokeByIntensity(intensity, isActive)}
                              strokeWidth={isActive ? 4 : intensity > 0.75 ? 3 : intensity > 0.35 ? 2.2 : 1.5}
                              className={isActive ? 'zone-polygon active' : 'zone-polygon'}
                          />

                          {center && value > 0 ? (
                              <g className="zone-label-layer">
                                <rect
                                    x={center.x - 48}
                                    y={center.y - 22}
                                    width={96}
                                    height={44}
                                    rx={10}
                                    fill={heatLabelBg(intensity, isActive)}
                                    stroke={isSelected ? '#ffffff' : heatStrokeByIntensity(intensity, isActive)}
                                    strokeWidth={isSelected ? 2 : 1.2}
                                />
                                <text
                                    x={center.x}
                                    y={center.y - 6}
                                    textAnchor="middle"
                                    fontSize={isActive ? '12' : '11'}
                                    fill={heatLabelText(intensity)}
                                    style={{ fontWeight: 900 }}
                                >
                                  {String(zone.name).slice(0, 12)}
                                </text>
                                <text
                                    x={center.x}
                                    y={center.y + 11}
                                    textAnchor="middle"
                                    fontSize="10"
                                    fill={heatSolidColor(intensity)}
                                    style={{ fontWeight: 800 }}
                                >
                                  {formatHeatValue(value, mode)} - KD {zone.kd}
                                </text>
                              </g>
                          ) : null}
                        </g>
                    );
                  })}
                </svg>
              </div>

              <div className="zone-heatmap-legend">
                <div className="zone-heatmap-legend-title">
                  <b>Топ зони</b>
                  <span>Режим: {HEATMAP_MODES[mode]?.label}. Hover/click по зоні або списку.</span>
                </div>

                <div className="zone-heat-scale">
                  <span>Low</span>
                  <div className="zone-heat-scale-bar" />
                  <span>High</span>
                </div>

                <div className="zone-heatmap-legend-list">
                  {sortedZones
                      .filter((zone) => getHeatValue(zone, mode) > 0)
                      .slice(0, 16)
                      .map((zone) => {
                        const value = getHeatValue(zone, mode);
                        const intensity = value / maxValue;
                        const isActive = activeZoneId === zone.id;
                        const isSelected = selectedZoneId === zone.id;

                        return (
                            <article
                                className={isSelected ? 'zone-heatmap-item selected' : isActive ? 'zone-heatmap-item active' : 'zone-heatmap-item'}
                                key={zone.id}
                                onMouseEnter={() => setHoveredZoneId(zone.id)}
                                onMouseLeave={() => setHoveredZoneId('')}
                                onClick={() => setSelectedZoneId((current) => current === zone.id ? '' : zone.id)}
                            >
                              <div className="zone-heatmap-item-top">
                        <span className="zone-name-cell">
                          <i style={{ background: heatSolidColor(intensity) }} />
                          {zone.name}
                        </span>
                                <b>{formatHeatValue(value, mode)}</b>
                              </div>

                              <div className="zone-heatmap-bar">
                                <i
                                    style={{
                                      width: `${intensity * 100}%`,
                                      background: `linear-gradient(90deg, ${heatSolidColor(Math.max(0.08, intensity * 0.45))}, ${heatSolidColor(intensity)})`,
                                    }}
                                />
                              </div>

                              <small>
                                time: {formatSeconds(zone.seconds)} - visits: {zone.visits} - K: {zone.kills} - D: {zone.deaths} - KD {zone.kd}
                              </small>
                            </article>
                        );
                      })}
                </div>

                {selectedZone ? (
                    <div className="zone-selected-panel">
                      <div className="zone-selected-head">
                        <div>
                          <p className="eyebrow">Selected zone</p>
                          <h3>{selectedZone.name}</h3>
                        </div>

                        <button type="button" onClick={() => setSelectedZoneId('')}>Close</button>
                      </div>

                      <div className="zone-selected-stats">
                        <span>Time <b>{formatSeconds(selectedZone.seconds)}</b></span>
                        <span>Kills <b>{selectedZone.kills}</b></span>
                        <span>Deaths <b>{selectedZone.deaths}</b></span>
                        <span>KD <b>{selectedZone.kd}</b></span>
                        <span>Visits <b>{selectedZone.visits}</b></span>
                        <span>Rounds <b>{selectedZone.roundsVisited}</b></span>
                      </div>

                      <div className="zone-rounds-list">
                        <div className="zone-rounds-title">
                          <b>Раунди, де була ця зона</b>
                          <span>{selectedZoneRounds.length}</span>
                        </div>

                        {!selectedZoneRounds.length ? (
                            <p className="muted small">По фільтрах нема раундів для цієї зони.</p>
                        ) : (
                            selectedZoneRounds.map((row, index) => (
                                <article className="zone-round-row" key={`${row.zoneId}-${row.round}-${index}`}>
                                  <div>
                                    <b>Round {row.round}</b>
                                    <span>{row.side ? row.side.toUpperCase() : '?'}</span>
                                  </div>

                                  <div>
                                    <span>{formatSeconds(row.seconds)}</span>
                                    <span>{row.visits} visits</span>
                                    <span>K {row.kills}</span>
                                    <span>D {row.deaths}</span>
                                    <span>KD {row.kd}</span>
                                  </div>
                                </article>
                            ))
                        )}
                      </div>
                    </div>
                ) : null}
              </div>
            </div>
        )}
      </section>
  );
}

function ZoneAnalytics({ data, player }) {
  const playerName = player?.name;
  const [roundFilter, setRoundFilter] = useState('all');
  const [sideFilter, setSideFilter] = useState('all');
  const [zoneShapes, setZoneShapes] = useState([]);
  const [zoneShapesLoading, setZoneShapesLoading] = useState(false);

  const rows = data?.zoneStatsRows || [];

  useEffect(() => {
    let cancelled = false;

    async function loadZoneShapes() {
      if (!data?.mapName) {
        setZoneShapes([]);
        return;
      }

      setZoneShapesLoading(true);

      try {
        const payload = await apiRequest(`/api/zones/${data.mapName}/`);

        if (!cancelled) {
          setZoneShapes(payload?.zones || []);
        }
      } catch {
        if (!cancelled) {
          setZoneShapes([]);
        }
      } finally {
        if (!cancelled) {
          setZoneShapesLoading(false);
        }
      }
    }

    loadZoneShapes();

    return () => {
      cancelled = true;
    };
  }, [data?.mapName]);

  const rounds = useMemo(() => {
    return Array.from(new Set(rows.map((row) => row.round)))
        .filter(Boolean)
        .sort((a, b) => Number(a) - Number(b));
  }, [rows]);

  const filteredRows = useMemo(() => {
    return rows.filter((row) => {
      if (playerName && row.player !== playerName) return false;
      if (roundFilter !== 'all' && Number(row.round) !== Number(roundFilter)) return false;
      if (sideFilter !== 'all' && String(row.side || '').toLowerCase() !== sideFilter) return false;
      return true;
    });
  }, [rows, playerName, roundFilter, sideFilter]);

  const aggregatedZones = useMemo(() => {
    const map = new Map();

    for (const row of filteredRows) {
      if (!map.has(row.zoneId)) {
        map.set(row.zoneId, {
          zoneId: row.zoneId,
          zoneName: row.zoneName,
          zoneType: row.zoneType,
          zoneColor: row.zoneColor,
          seconds: 0,
          visits: 0,
          kills: 0,
          deaths: 0,
          rounds: new Set(),
          kd: 0,
          percent: 0,
        });
      }

      const target = map.get(row.zoneId);
      target.seconds += Number(row.seconds || 0);
      target.visits += Number(row.visits || 0);
      target.kills += Number(row.kills || 0);
      target.deaths += Number(row.deaths || 0);
      target.rounds.add(row.round);
    }

    const values = Array.from(map.values());
    const totalSeconds = values.reduce((sum, row) => sum + row.seconds, 0);

    return values
        .map((row) => ({
          ...row,
          seconds: Number(row.seconds.toFixed(2)),
          roundsVisited: row.rounds.size,
          kd: Number((row.kills / Math.max(1, row.deaths)).toFixed(2)),
          percent: Number(((row.seconds / Math.max(0.001, totalSeconds)) * 100).toFixed(1)),
        }))
        .sort((a, b) => b.seconds - a.seconds);
  }, [filteredRows]);

  const deathHeat = useMemo(() => {
    return aggregatedZones
        .filter((zone) => zone.deaths > 0)
        .slice()
        .sort((a, b) => b.deaths - a.deaths);
  }, [aggregatedZones]);

  const maxDeaths = Math.max(1, ...deathHeat.map((zone) => zone.deaths));

  if (!data) return null;

  return (
      <section className="panel">
        <div className="panel-title">
          <div>
            <p className="eyebrow">Zone analytics</p>
            <h2>Зони для {playerName || 'гравця'}</h2>
          </div>

          <span className={aggregatedZones.length ? 'status ok' : 'status warn'}>
          {aggregatedZones.length} zones
        </span>
        </div>

        <div className="zone-filters">
          <label>
            <span>Round</span>
            <select value={roundFilter} onChange={(event) => setRoundFilter(event.target.value)}>
              <option value="all">All rounds</option>
              {rounds.map((round) => (
                  <option key={round} value={round}>Round {round}</option>
              ))}
            </select>
          </label>

          <label>
            <span>Side</span>
            <select value={sideFilter} onChange={(event) => setSideFilter(event.target.value)}>
              <option value="all">All sides</option>
              <option value="t">T</option>
              <option value="ct">CT</option>
            </select>
          </label>
        </div>

        {!aggregatedZones.length ? (
            <div className="zone-empty">
              <b>Зональна статистика ще не порахована</b>
              <p>Натисни Recalculate zones або перезалий демку після збереження файлу зон.</p>
            </div>
        ) : (
            <>
              <div className="zone-summary-grid">
                {aggregatedZones.slice(0, 4).map((zone) => (
                    <article className="zone-summary-card" key={zone.zoneId}>
                      <div>
                        <i style={{ background: zone.zoneColor || '#64748b' }} />
                        <b>{zone.zoneName}</b>
                      </div>

                      <strong>{formatSeconds(zone.seconds)}</strong>

                      <span>{zone.percent}% часу - {zone.visits} visits - K/D {zone.kd}</span>
                    </article>
                ))}
              </div>

              <ZoneTimeHeatmap
                  data={data}
                  aggregatedZones={aggregatedZones}
                  zoneShapes={zoneShapes}
                  filteredRows={filteredRows}
                  loading={zoneShapesLoading}
              />

              {deathHeat.length ? (
                  <section className="zone-heat-panel">
                    <div className="panel-title compact">
                      <div>
                        <p className="eyebrow">Death heat</p>
                        <h2>Де найчастіше помирає</h2>
                      </div>
                    </div>

                    <div className="zone-heat-list">
                      {deathHeat.slice(0, 10).map((zone) => (
                          <article className="zone-heat-row" key={zone.zoneId}>
                            <div className="zone-heat-info">
                      <span className="zone-name-cell">
                        <i style={{ background: zone.zoneColor || '#64748b' }} />
                        {zone.zoneName}
                      </span>

                              <b>{zone.deaths} deaths</b>
                            </div>

                            <div className="zone-heat-bar">
                              <i style={{ width: `${(zone.deaths / maxDeaths) * 100}%` }} />
                            </div>

                            <small>kills: {zone.kills} - time: {formatSeconds(zone.seconds)} - K/D {zone.kd}</small>
                          </article>
                      ))}
                    </div>
                  </section>
              ) : null}

              <div className="table-wrap">
                <table>
                  <thead>
                  <tr>
                    <th>Zone</th>
                    <th>Time</th>
                    <th>%</th>
                    <th>Visits</th>
                    <th>Rounds</th>
                    <th>K</th>
                    <th>D</th>
                    <th>K/D</th>
                  </tr>
                  </thead>

                  <tbody>
                  {aggregatedZones.map((zone) => (
                      <tr key={zone.zoneId}>
                        <td>
                      <span className="zone-name-cell">
                        <i style={{ background: zone.zoneColor || '#64748b' }} />
                        {zone.zoneName}
                      </span>
                        </td>
                        <td>{formatSeconds(zone.seconds)}</td>
                        <td>{zone.percent}%</td>
                        <td>{zone.visits}</td>
                        <td>{zone.roundsVisited}</td>
                        <td>{zone.kills}</td>
                        <td>{zone.deaths}</td>
                        <td>{zone.kd}</td>
                      </tr>
                  ))}
                  </tbody>
                </table>
              </div>
            </>
        )}
      </section>
  );
}

function AccountStatsTab({ token }) {
  const [payload, setPayload] = useState(null);
  const [selectedPlayer, setSelectedPlayer] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const players = payload?.players || [];
  const selected =
      payload?.selectedPlayer &&
      (!selectedPlayer ||
          payload.selectedPlayer.playerName === selectedPlayer ||
          payload.selectedPlayer.steamId === selectedPlayer)
          ? payload.selectedPlayer
          : players.find((player) => player.playerName === selectedPlayer || player.steamId === selectedPlayer);

  async function loadStats(playerKey = selectedPlayer) {
    setLoading(true);
    setError('');

    try {
      const query = playerKey ? `?player=${encodeURIComponent(playerKey)}` : '';
      const nextPayload = await apiRequest(`/api/account/player-stats/${query}`, { token });
      setPayload(nextPayload);

      const nextSelected = nextPayload.selectedPlayer;
      if (nextSelected) {
        setSelectedPlayer(nextSelected.steamId || nextSelected.playerName);
      }
    } catch (exc) {
      setError(exc.message);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    if (token) loadStats('');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token]);

  async function changePlayer(event) {
    const nextValue = event.target.value;
    setSelectedPlayer(nextValue);
    await loadStats(nextValue);
  }

  if (!payload && loading) {
    return <Empty title="Account stats" text="Loading player profile..." compact />;
  }

  if (!players.length) {
    return (
        <section className="panel account-stats-panel">
          <div className="panel-title">
            <div>
              <p className="eyebrow">Account stats</p>
              <h2>Профіль гравця</h2>
            </div>
            <button onClick={() => loadStats('')} disabled={loading}>{loading ? 'Loading...' : 'Refresh'}</button>
          </div>
          {error ? <div className="error">{error}</div> : null}
          <Empty title="Ще немає статистики" text="Завантаж демку, дочекайся парсингу, і тут збереться загальна статистика по кожному гравцю з твоїх демок." compact />
        </section>
    );
  }

  const averages = selected?.averages || {};
  const totals = selected?.totals || {};
  const current = selected?.periods?.current15 || {};
  const previous = selected?.periods?.previous15 || {};
  const trend = (key) => {
    if (!previous?.matches) return '-';
    const diff = Number(current?.[key] || 0) - Number(previous?.[key] || 0);
    return `${diff >= 0 ? '+' : ''}${diff.toFixed(key === 'adr' || key === 'kast' ? 1 : 2)}`;
  };

  return (
      <div className="account-stats-layout">
        <section className="hero-card account-profile-card">
          <div>
            <p className="eyebrow">Account stats</p>
            <h2>{selected?.playerName || 'Player profile'}</h2>
            <p className="muted">
              {selected?.matches || 0} matches - {selected?.roundsPlayed || 0} rounds - last seen {selected?.lastSeenAt ? new Date(selected.lastSeenAt).toLocaleDateString() : '-'}
            </p>
          </div>

          <div className="account-stats-actions">
            <select value={selectedPlayer} onChange={changePlayer}>
              {players.map((player) => (
                  <option key={player.steamId || player.playerName} value={player.steamId || player.playerName}>
                    {player.playerName} - {player.matches} matches
                  </option>
              ))}
            </select>
            <button onClick={() => loadStats(selectedPlayer)} disabled={loading}>{loading ? 'Loading...' : 'Refresh'}</button>
          </div>
        </section>

        {error ? <div className="error">{error}</div> : null}

        <section className="stats-grid six">
          <div><b>{averages.rating2 ?? '-'}</b><span>Rating 2.0</span></div>
          <div><b>{averages.kd ?? '-'}</b><span>K/D</span></div>
          <div><b>{averages.adr ?? '-'}</b><span>ADR</span></div>
          <div><b>{averages.kast != null ? `${averages.kast}%` : '-'}</b><span>KAST</span></div>
          <div><b>{averages.headshotRate != null ? `${averages.headshotRate}%` : '-'}</b><span>Headshots</span></div>
          <div><b>{averages.accuracy != null ? `${averages.accuracy}%` : '-'}</b><span>Accuracy</span></div>
          <div><b>{totals.kills || 0}</b><span>Kills</span></div>
          <div><b>{totals.deaths || 0}</b><span>Deaths</span></div>
          <div><b>{totals.assists || 0}</b><span>Assists</span></div>
          <div><b>{totals.utilityDamage || 0}</b><span>Utility damage</span></div>
          <div><b>{totals.enemiesFlashed || 0}</b><span>Enemies flashed</span></div>
          <div><b>{averages.untradedDeathRate != null ? `${averages.untradedDeathRate}%` : '-'}</b><span>Untraded deaths</span></div>
        </section>

        <section className="panel account-period-panel">
          <div className="panel-title">
            <div>
              <p className="eyebrow">Progress</p>
              <h2>Останні 15 матчів vs попередні 15</h2>
            </div>
          </div>

          <div className="account-period-grid">
            {[
              ['rating2', 'Rating 2.0'],
              ['kd', 'K/D'],
              ['adr', 'ADR'],
              ['kast', 'KAST'],
              ['killsPerRound', 'Kills per round'],
            ].map(([key, label]) => (
                <article key={key} className="account-period-card">
                  <b>{label}</b>
                  <div>
                    <strong>{current?.[key] ?? '-'}</strong>
                    <span>previous {previous?.[key] ?? '-'}</span>
                  </div>
                  <small className={String(trend(key)).startsWith('-') ? 'down' : 'up'}>{trend(key)}</small>
                </article>
            ))}
          </div>
        </section>

        <section className="panel">
          <div className="panel-title">
            <div>
              <p className="eyebrow">Recent matches</p>
              <h2>Історія гравця</h2>
            </div>
          </div>

          <div className="table-wrap">
            <table>
              <thead>
              <tr>
                <th>Date</th>
                <th>Map</th>
                <th>K/D/A</th>
                <th>Rating</th>
                <th>ADR</th>
                <th>KAST</th>
                <th>HS</th>
                <th>Accuracy</th>
                <th>Utility</th>
              </tr>
              </thead>
              <tbody>
              {(selected?.recentMatches || []).map((match) => (
                  <tr key={match.jobId}>
                    <td>{new Date(match.createdAt).toLocaleDateString()}</td>
                    <td>{match.mapName}</td>
                    <td>{match.kills}/{match.deaths}/{match.assists}</td>
                    <td>{match.rating2}</td>
                    <td>{match.adr}</td>
                    <td>{match.kast}%</td>
                    <td>{match.headshotRate}%</td>
                    <td>{match.accuracy}%</td>
                    <td>{match.utilityDamage}</td>
                  </tr>
              ))}
              </tbody>
            </table>
          </div>
        </section>
      </div>
  );
}

function Dashboard({ data, token, activeJob, onRecalculated }) {
  const [selectedPlayer, setSelectedPlayer] = useState('');
  const [detailMode, setDetailMode] = useState('overview');
  const [recalculatingZones, setRecalculatingZones] = useState(false);
  const [zoneRecalcMessage, setZoneRecalcMessage] = useState('');
  const [zoneRecalcError, setZoneRecalcError] = useState('');

  const players = data?.players || [];
  const player = players.find((candidate) => candidate.name === selectedPlayer) || players[0];

  useEffect(() => {
    const nextDefault = defaultPlayerName(data, activeJob);
    if (!selectedPlayer && nextDefault) {
      setSelectedPlayer(nextDefault);
    }
  }, [data, activeJob, selectedPlayer]);

  async function recalculateZones() {
    setZoneRecalcMessage('');
    setZoneRecalcError('');

    const jobId = activeJob?.jobId || activeJob?.id;

    if (!jobId) {
      setZoneRecalcError('Нема jobId. Відкрий демку через вкладку Demos або завантаж її заново.');
      return;
    }

    setRecalculatingZones(true);

    try {
      const payload = await apiRequest(`/api/demos/${jobId}/recalculate-zones/`, {
        token,
        method: 'POST',
        body: {},
      });

      const nextResult =
          payload.result ||
          payload.demo?.result ||
          payload.job?.result ||
          payload.data?.result ||
          null;

      if (nextResult) {
        onRecalculated?.(nextResult);
        setZoneRecalcMessage('Zones recalculated. Dashboard оновлено.');
      } else {
        setZoneRecalcMessage('Zones recalculated, але backend не повернув result. Відкрий демку заново з Demos.');
      }
    } catch (exc) {
      setZoneRecalcError(exc.message);
    } finally {
      setRecalculatingZones(false);
    }
  }

  if (!data) {
    return <Empty title="Dashboard" text="Спочатку завантаж або відкрий демку з Demos." />;
  }

  const teams = buildTeamBuckets(data, player?.name);
  const score = matchScore(data);
  const povTeam = teamKeyForPlayer(data, player?.name);
  const opponentTeam = povTeam === 'team_a' ? 'team_b' : 'team_a';
  const myScore = Number(score?.[povTeam] ?? (povTeam === 'team_a' ? score.team_a ?? score.ct : score.team_b ?? score.t) ?? 0);
  const opponentScore = Number(score?.[opponentTeam] ?? (opponentTeam === 'team_a' ? score.team_a ?? score.ct : score.team_b ?? score.t) ?? 0);
  const averages = buildMatchAverages(data);
  const modeColumns = {
    overview: [
      ['kills', 'K'],
      ['deaths', 'D'],
      ['assists', 'A'],
      ['damage', 'Damage'],
      ['adr', 'ADR'],
      ['rating2', 'HLTV 2.1'],
      ['kast', 'KAST %'],
      ['openingKills', 'First kills'],
      ['openingDeaths', 'Opening D'],
    ],
    aim: [
      ['accuracy', 'Accuracy %'],
      ['headshotRate', 'HS %'],
      ['headshotKills', 'HS kills'],
      ['shotsFired', 'Shots'],
      ['hits', 'Hits'],
      ['adr', 'ADR'],
      ['rating2', 'HLTV 2.1'],
    ],
    grenades: [
      ['flashAssists', 'Flash assists'],
      ['enemiesFlashed', 'Enemies flashed'],
      ['enemyFlashDuration', 'Blind time'],
      ['utilityDamage', 'Utility damage'],
      ['utilityThrows', 'Utility throws'],
      ['heDamage', 'HE damage'],
      ['molotovDamage', 'Fire damage'],
    ],
    fun: [
      ['impact', 'Impact'],
      ['survivalRate', 'Survival %'],
      ['tradeKills', 'Trades'],
      ['tradedDeaths', 'Traded deaths'],
      ['untradedDeaths', 'Errors'],
      ['openingDuelWinrate', 'Opening WR %'],
      ['kpr', 'Kills/round'],
    ],
  };
  const columns = modeColumns[detailMode] || modeColumns.overview;
  const matchDate = activeJob?.createdAt || activeJob?.updatedAt || data.createdAt;

  const renderTeam = (title, status, rows) => (
      <section className="match-team-table">
        <div className="match-team-title">
          <h3>{title}</h3>
          <b className={status === 'WIN' ? 'good' : 'bad'}>{status}</b>
        </div>

        <div className="match-stat-grid" style={{ '--stat-cols': columns.length }}>
          <div className="match-stat-row match-stat-head">
            <span>Player</span>
            <span>Role</span>
            {columns.map(([, label]) => <span key={label}>{label}</span>)}
          </div>

          {rows.map((row) => (
              <button
                  type="button"
                  className={row.name === player?.name ? 'match-stat-row active' : 'match-stat-row'}
                  key={row.name}
                  onClick={() => setSelectedPlayer(row.name)}
              >
                <span className="player-cell">
                  <i>{shortName(row.name, 2).slice(0, 1).toUpperCase()}</i>
                  <b>{shortName(row.name, 18)}</b>
                </span>
                <span className="role-pill">{row.steamId ? 'ID' : '?'}</span>
                {columns.map(([key]) => {
                  const value = key === 'rating2' ? row.rating2 ?? row.rating : row[key];
                  const digits = ['rating2', 'impact', 'kpr'].includes(key) ? 2 : ['adr', 'kast', 'accuracy', 'headshotRate', 'survivalRate', 'openingDuelWinrate', 'enemyFlashDuration'].includes(key) ? 1 : 0;
                  return <span key={key} className={metricTone(value, key === 'rating2' ? 1.1 : key === 'adr' ? 80 : 1, key === 'rating2' ? 0.85 : key === 'adr' ? 60 : 0)}>{fmt(value, digits)}</span>;
                })}
              </button>
          ))}
        </div>
      </section>
  );

  return (
      <div className="match-detail">
        <section className="match-summary-bar">
          <div className="match-summary-meta">
            <span className="demo-source-icon">DEM</span>
            <b>{fmtTimeDate(matchDate)}</b>
            <strong>{mapTitle(data.mapName)}</strong>
          </div>

          <div className="match-score-block">
            <span>Opponents</span>
            <strong className={scoreTone(`${opponentScore}:${myScore}`)}>{opponentScore}</strong>
            <b>:</b>
            <strong className={scoreTone(`${myScore}:${opponentScore}`)}>{myScore}</strong>
            <span>My team</span>
          </div>

          <button type="button" onClick={recalculateZones} disabled={recalculatingZones || !activeJob}>
            {recalculatingZones ? 'Recalc...' : 'Refresh zones'}
          </button>
        </section>

        {zoneRecalcMessage ? <div className="success">{zoneRecalcMessage}</div> : null}
        {zoneRecalcError ? <div className="error">{zoneRecalcError}</div> : null}

        <section className="match-tabs">
          {[
            ['overview', 'Overview'],
            ['aim', 'Aim'],
            ['grenades', 'Utility'],
            ['fun', 'Impact'],
          ].map(([key, label]) => (
              <button
                  key={key}
                  type="button"
                  className={detailMode === key ? 'active' : ''}
                  onClick={() => setDetailMode(key)}
              >
                {label}
              </button>
          ))}
        </section>

        <section className="match-overview-strip">
          <div><span>Average K/D</span><b className={metricTone(averages.kd, 1.05, 0.85)}>{fmt(averages.kd, 2)}</b></div>
          <div><span>ADR</span><b className={metricTone(averages.adr, 80, 60)}>{fmt(averages.adr, 1)}</b></div>
          <div><span>HLTV Rating 2.1</span><b>{fmt(averages.rating2, 2)}</b><i><em style={{ width: statBar(averages.rating2, 2) }} /></i></div>
          <div><span>KAST</span><b className={metricTone(averages.kast, 72, 58)}>{fmt(averages.kast, 0)}%</b></div>
          <div><span>Selected</span><b>{player?.name || '-'}</b></div>
        </section>

        <div className="match-tables">
          {renderTeam('Opponents', opponentScore > myScore ? 'WIN' : 'LOSS', teams.opponents)}
          {renderTeam('My team', myScore > opponentScore ? 'WIN' : 'LOSS', teams.team)}
        </div>

        {player ? (
            <section className="match-comparison">
              <h2>Selected player versus match average</h2>
              <div className="comparison-grid">
                {[
                  ['K/D', player.kd, averages.kd],
                  ['ADR', player.adr, averages.adr],
                  ['HLTV Rating 2.1', player.rating2 ?? player.rating, averages.rating2],
                  ['KAST, %', player.kast, averages.kast],
                  ['Utility damage', player.utilityDamage, players.reduce((sum, item) => sum + Number(item.utilityDamage || 0), 0) / Math.max(1, players.length)],
                ].map(([label, own, avg]) => {
                  const diff = Number(avg) ? ((Number(own || 0) - Number(avg)) / Math.abs(Number(avg))) * 100 : 0;
                  const digits = label.includes('ADR') || label.includes('%') ? 1 : 2;
                  return (
                      <div key={label}>
                        <span>{label}</span>
                        <b>{fmt(avg, digits)}</b>
                        <strong>{fmt(own, digits)}</strong>
                        <em className={diff >= 0 ? 'good' : 'bad'}>{diff >= 0 ? '+' : ''}{fmt(diff, 0)}%</em>
                      </div>
                  );
                })}
              </div>
            </section>
        ) : null}
      </div>
  );

}

function LegacyRadar({ data, activeJob }) {
  const [selectedRound, setSelectedRound] = useState(1);
  const [playbackTick, setPlaybackTick] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState(1);
  const [showTrails, setShowTrails] = useState(true);
  const [showGrenades, setShowGrenades] = useState(true);
  const [showZones, setShowZones] = useState(true);
  const [showDamage, setShowDamage] = useState(true);
  const [viewState, setViewState] = useState(createDefaultViewState());
  const [selectedPlayer, setSelectedPlayer] = useState(defaultPlayerName(data, activeJob));
  const [isDraggingMap, setIsDraggingMap] = useState(false);

  const advancingRoundRef = useRef(false);
  const canvasWrapRef = useRef(null);
  const dragStateRef = useRef({
    active: false,
    pointerId: null,
    startClientX: 0,
    startClientY: 0,
    startPanX: 0,
    startPanY: 0,
  });

  const rounds = data?.rounds || [];
  const roundNumbers = useMemo(
      () => rounds.map((round) => Number(round.roundNum)).filter(Boolean),
      [rounds]
  );

  const frames = data?.framesByRound?.[selectedRound] || [];
  const tickrate = Math.max(1, Number(data?.tickrate || 64));
  const { startTick, endTick } = getTickBounds(frames);
  const liveFrame = useMemo(() => getRealtimeFrame(frames, playbackTick), [frames, playbackTick]);
  const selectedRoundData = rounds.find((round) => Number(round.roundNum) === Number(selectedRound)) || null;
  const currentScore =
      fallbackScoreForRoundTick(data, selectedRound, playbackTick) ||
      scoreForRoundTick(selectedRoundData, playbackTick) ||
      data?.score ||
      matchScore(data);
  const povTeam = teamKeyForPlayer(data, selectedPlayer);
  const opponentTeam = povTeam === 'team_a' ? 'team_b' : 'team_a';
  const myScore = Number(currentScore?.[povTeam] ?? (povTeam === 'team_a' ? currentScore?.team_a ?? currentScore?.ct : currentScore?.team_b ?? currentScore?.t) ?? 0);
  const opponentScore = Number(currentScore?.[opponentTeam] ?? (opponentTeam === 'team_a' ? currentScore?.team_a ?? currentScore?.ct : currentScore?.team_b ?? currentScore?.t) ?? 0);
  const roundSeconds = Math.max(0, (playbackTick - startTick) / tickrate);
  const teamPanels = useMemo(
      () => buildRadarTeamPanels(data, liveFrame, selectedRound, currentScore),
      [data, liveFrame, selectedRound, currentScore]
  );
  const economyPanels = useMemo(
      () => buildRadarEconomyPanels(teamPanels),
      [teamPanels]
  );
  const replayEvents = useMemo(
      () => buildRadarReplayEvents(data, selectedRound, startTick, tickrate),
      [data, selectedRound, startTick, tickrate]
  );
  const timelineMarkers = useMemo(
      () => buildRichRoundTimelineMarkers(data, selectedRound, startTick, endTick, tickrate),
      [data, selectedRound, startTick, endTick, tickrate]
  );

  const mapCalibration = useMemo(() => EMPTY_CALIBRATION, []);

  useEffect(() => {
    if (!data) return;

    const firstRound =
        data.rounds?.[0]?.roundNum ||
        Number(Object.keys(data.framesByRound || {})[0]) ||
        1;

    const firstFrames = data.framesByRound?.[firstRound] || [];

    setSelectedRound(firstRound);
    setPlaybackTick(firstFrames[0]?.tick || data.rounds?.[0]?.start || 0);
    setPlaying(false);
    setViewState(constrainViewState(createDefaultViewState()));
    setSelectedPlayer(defaultPlayerName(data, activeJob));
    advancingRoundRef.current = false;
    dragStateRef.current.active = false;
    dragStateRef.current.pointerId = null;
    setIsDraggingMap(false);
  }, [data, activeJob]);

  function changeRound(roundNum, options = {}) {
    const keepPlaying = Boolean(options.keepPlaying);
    const nextFrames = data?.framesByRound?.[roundNum] || [];

    setSelectedRound(roundNum);
    setPlaybackTick(nextFrames[0]?.tick || 0);
    setPlaying(keepPlaying);
    advancingRoundRef.current = false;
  }

  useEffect(() => {
    if (!playing || !frames.length || endTick <= startTick) return;

    let rafId = 0;
    let previousTime = performance.now();

    function loop(now) {
      const deltaSeconds = Math.min(0.1, (now - previousTime) / 1000);
      previousTime = now;

      setPlaybackTick((previous) => {
        const safePrevious = previous > 0 ? previous : startTick;
        const next = safePrevious + deltaSeconds * tickrate * speed;

        if (next < endTick) {
          return next;
        }

        if (advancingRoundRef.current) {
          return endTick;
        }

        const currentIndex = roundNumbers.indexOf(Number(selectedRound));
        const nextRound = roundNumbers[currentIndex + 1];

        if (nextRound) {
          advancingRoundRef.current = true;

          window.setTimeout(() => {
            changeRound(nextRound, { keepPlaying: true });
          }, 0);

          return endTick;
        }

        window.setTimeout(() => {
          setPlaying(false);
        }, 0);

        return endTick;
      });

      rafId = window.requestAnimationFrame(loop);
    }

    rafId = window.requestAnimationFrame(loop);
    return () => window.cancelAnimationFrame(rafId);
  }, [playing, frames.length, tickrate, speed, startTick, endTick, roundNumbers, selectedRound, data]);

  function handleWheel(event) {
    event.preventDefault();

    const rect = event.currentTarget.getBoundingClientRect();
    const mouseX = ((event.clientX - rect.left) / rect.width) * CANVAS_SIZE;
    const mouseY = ((event.clientY - rect.top) / rect.height) * CANVAS_SIZE;

    setViewState((previous) => {
      const nextZoom = clamp(
          previous.zoom * (event.deltaY < 0 ? 1.12 : 0.9),
          1,
          4
      );

      const worldX = (mouseX - previous.panX) / previous.zoom;
      const worldY = (mouseY - previous.panY) / previous.zoom;

      return constrainViewState({
        zoom: nextZoom,
        panX: mouseX - worldX * nextZoom,
        panY: mouseY - worldY * nextZoom,
      });
    });
  }

  function resetZoom() {
    setViewState(constrainViewState(createDefaultViewState()));
  }

  function zoomBy(multiplier) {
    setViewState((previous) => {
      const nextZoom = clamp(previous.zoom * multiplier, 1, 4);
      const anchor = CANVAS_SIZE / 2;
      const worldX = (anchor - previous.panX) / previous.zoom;
      const worldY = (anchor - previous.panY) / previous.zoom;

      return constrainViewState({
        zoom: nextZoom,
        panX: anchor - worldX * nextZoom,
        panY: anchor - worldY * nextZoom,
      });
    });
  }

  function handlePointerDown(event) {
    if (event.button !== 0) return;
    event.preventDefault();

    event.currentTarget.setPointerCapture?.(event.pointerId);
    dragStateRef.current = {
      active: true,
      pointerId: event.pointerId,
      startClientX: event.clientX,
      startClientY: event.clientY,
      startPanX: viewState.panX,
      startPanY: viewState.panY,
    };
    setIsDraggingMap(true);
  }

  function handlePointerMove(event) {
    const drag = dragStateRef.current;
    if (!drag.active || drag.pointerId !== event.pointerId) return;

    const rect = canvasWrapRef.current?.getBoundingClientRect();
    if (!rect?.width || !rect?.height) return;

    event.preventDefault();
    const scaleX = CANVAS_SIZE / rect.width;
    const scaleY = CANVAS_SIZE / rect.height;
    const deltaX = (event.clientX - drag.startClientX) * scaleX;
    const deltaY = (event.clientY - drag.startClientY) * scaleY;

    setViewState(constrainViewState({
      zoom: viewState.zoom,
      panX: drag.startPanX + deltaX,
      panY: drag.startPanY + deltaY,
    }));
  }

  function stopDragging(pointerId = null) {
    if (pointerId !== null && dragStateRef.current.pointerId !== pointerId) return;
    dragStateRef.current.active = false;
    dragStateRef.current.pointerId = null;
    setIsDraggingMap(false);
  }

  function handlePointerUp(event) {
    event.currentTarget.releasePointerCapture?.(event.pointerId);
    stopDragging(event.pointerId);
  }

  function handlePointerCancel(event) {
    event.currentTarget.releasePointerCapture?.(event.pointerId);
    stopDragging(event.pointerId);
  }

  if (!data) {
    return <Empty title="Radar" text="Спочатку завантаж або відкрий демку з Demos." />;
  }

  return (
      <div className="radar-page">
        <section className="radar-round-strip panel">
          <button
              type="button"
              className="round-nav"
              onClick={() => changeRound(roundNumbers[Math.max(0, roundNumbers.indexOf(Number(selectedRound)) - 1)] || selectedRound)}
              disabled={roundNumbers.indexOf(Number(selectedRound)) <= 0}
          >
            {'<'}
          </button>
          <div className="radar-round-strip-list">
            {rounds.map((round, index) => {
              const roundNum = Number(round.roundNum);
              const tone = roundChipTone(round);
              return (
                  <div key={round.roundNum} className="round-chip-wrap">
                    <button
                        className={`round-chip ${roundNum === Number(selectedRound) ? 'active' : ''} ${tone || 'unknown'}`.trim()}
                        onClick={() => changeRound(round.roundNum)}
                    >
                      <span>{round.roundNum}</span>
                      <i />
                    </button>
                    {index === 11 ? <span className="round-halftime">SWAP</span> : null}
                  </div>
              );
            })}
          </div>
          <button
              type="button"
              className="round-nav"
              onClick={() => changeRound(roundNumbers[Math.min(roundNumbers.length - 1, roundNumbers.indexOf(Number(selectedRound)) + 1)] || selectedRound)}
              disabled={roundNumbers.indexOf(Number(selectedRound)) >= roundNumbers.length - 1}
          >
            {'>'}
          </button>
        </section>

        <div className="radar-main-layout">
          <section className="radar-stage panel">
            <div
                ref={canvasWrapRef}
                className={`canvas-wrap radar-canvas-shell zoomable ${isDraggingMap ? 'dragging' : ''}`}
                onWheelCapture={handleWheel}
                onDoubleClick={resetZoom}
                onPointerDown={handlePointerDown}
                onPointerMove={handlePointerMove}
                onPointerUp={handlePointerUp}
                onPointerCancel={handlePointerCancel}
            >
              <DemoCanvas
                  data={data}
                  selectedRound={selectedRound}
                  playbackTick={playbackTick}
                  showTrails={showTrails}
                  showGrenades={showGrenades}
                  mapCalibration={mapCalibration}
                  viewState={viewState}
                  currentScore={currentScore}
              />

              <div className="radar-killfeed-stack">
                {killfeed.length ? killfeed.map((kill, index) => (
                    <div key={`${kill.tick}-${kill.attacker}-${kill.victim}-${index}`} className="radar-killfeed-row">
                      <time>{kill.clock}</time>
                      <span className={`side-${kill.attackerSide || 'unknown'}`}>{shortName(kill.attacker, 12)}</span>
                      <b>
                        <WeaponIcon weapon={kill.weaponRaw} side={kill.attackerSide || ''} className="killfeed-weapon" />
                        {killModifierIcons(kill).map((icon) => (
                            <img key={icon.key} className="killfeed-modifier" src={icon.src} alt={icon.label} title={icon.label} />
                        ))}
                      </b>
                      <span className={`side-${kill.victimSide || 'unknown'}`}>{shortName(kill.victim, 12)}</span>
                    </div>
                )) : null}
              </div>
            </div>

            <div className="radar-bottom-row">
              <div className="radar-zoom-cluster">
                <button type="button" onClick={() => zoomBy(1.16)}>+</button>
                <button type="button" onClick={() => zoomBy(0.86)}>-</button>
              </div>

              <div className="radar-replay-strip">
                <div className="radar-replay-controls">
                  <button
                      type="button"
                      className="play"
                      onClick={() => setPlaying((value) => !value)}
                      disabled={!frames.length}
                  >
                    {playing ? 'Pause' : 'Play'}
                  </button>
                  <div className="speed-pills">
                    {[0.5, 1, 2, 4].map((value) => (
                        <button
                            key={value}
                            type="button"
                            className={speed === value ? 'active' : ''}
                            onClick={() => setSpeed(value)}
                        >
                          x{value}
                        </button>
                    ))}
                  </div>
                </div>

                <div className="radar-timeline-shell">
                  <input
                      type="range"
                      min={startTick}
                      max={endTick || startTick}
                      value={clamp(playbackTick || startTick, startTick, endTick || startTick)}
                      onChange={(event) => {
                        setPlaybackTick(Number(event.target.value));
                        setPlaying(false);
                      }}
                  />
                  <div className="radar-timeline-markers">
                    {timelineMarkers.map((marker) => (
                        <i
                            key={marker.key}
                            className={`marker ${marker.type}`}
                            style={{ left: `${marker.position}%` }}
                        />
                    ))}
                  </div>
                </div>
              </div>

              <div className="radar-utility-cluster">
                <button type="button" onClick={resetZoom}>Reset</button>
                <label className={showTrails ? 'active' : ''}>
                  <input
                      type="checkbox"
                      checked={showTrails}
                      onChange={(event) => setShowTrails(event.target.checked)}
                  />
                  Trails
                </label>
                <label className={showGrenades ? 'active' : ''}>
                  <input
                      type="checkbox"
                      checked={showGrenades}
                      onChange={(event) => setShowGrenades(event.target.checked)}
                  />
                  Nades
                </label>
              </div>
            </div>
          </section>

          <aside className="radar-team-sidebar">
            {teamPanels.map((team) => (
                <section key={team.key} className={`radar-team-card ${team.side || 'unknown'}`}>
                  <div className="radar-team-card-head">
                    <div>
                      <b>{team.label}</b>
                      <span>{team.sideLabel}</span>
                    </div>
                    <strong>{team.score}</strong>
                  </div>

                  <div className="radar-team-list">
                    {team.players.map((player) => {
                      const alive = Number(player.health || 0) > 0 && player.isAlive !== false;
                      const hp = Math.max(0, Math.round(Number(player.health || 0)));
                      const mainWeapon = player.activeWeapon || player.active_weapon_name || player.weapon || 'pistol';
                      const sidearm = playerSecondaryWeapon(player, team.side);
                      return (
                          <div key={getFrameKey(player)} className={`radar-player-row ${alive ? '' : 'dead'}`}>
                            <div className={`radar-player-health ${team.side || 'unknown'}`} style={{ '--health': `${hp}%` }}>
                              <span>{alive ? hp : ''}</span>
                            </div>
                            <div className="radar-player-copy">
                              <b>{shortName(player.name, 14)}</b>
                              <span>{playerMoneyLabel(player)}</span>
                            </div>
                            <div className="radar-player-weapon">
                              {alive ? (
                                  <>
                                    <WeaponIcon weapon={mainWeapon} side={team.side} />
                                    <WeaponIcon weapon={weaponClass(mainWeapon) === 'pistol' ? sidearm : (team.side === 'ct' ? 'usp-s' : 'glock-18')} side={team.side} muted />
                                  </>
                              ) : (
                                  <span className="radar-player-dead-copy">Dead</span>
                              )}
                            </div>
                          </div>
                      );
                    })}
                  </div>
                </section>
            ))}
          </aside>
        </div>
      </div>
  );
}

function Radar({ data, activeJob }) {
  const [selectedRound, setSelectedRound] = useState(1);
  const [playbackTick, setPlaybackTick] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState(1);
  const [showTrails, setShowTrails] = useState(true);
  const [showGrenades, setShowGrenades] = useState(true);
  const [showZones, setShowZones] = useState(true);
  const [showDamage, setShowDamage] = useState(true);
  const [viewState, setViewState] = useState(createDefaultViewState());
  const [selectedPlayer, setSelectedPlayer] = useState(defaultPlayerName(data, activeJob));
  const [isDraggingMap, setIsDraggingMap] = useState(false);

  const advancingRoundRef = useRef(false);
  const canvasWrapRef = useRef(null);
  const dragStateRef = useRef({
    active: false,
    pointerId: null,
    startClientX: 0,
    startClientY: 0,
    startPanX: 0,
    startPanY: 0,
  });

  const rounds = data?.rounds || [];
  const roundNumbers = useMemo(() => rounds.map((round) => Number(round.roundNum)).filter(Boolean), [rounds]);
  const frames = data?.framesByRound?.[selectedRound] || [];
  const tickrate = Math.max(1, Number(data?.tickrate || 64));
  const { startTick, endTick } = getTickBounds(frames);
  const liveFrame = useMemo(() => getRealtimeFrame(frames, playbackTick), [frames, playbackTick]);
  const selectedRoundData = rounds.find((round) => Number(round.roundNum) === Number(selectedRound)) || null;
  const currentScore =
      fallbackScoreForRoundTick(data, selectedRound, playbackTick) ||
      scoreForRoundTick(selectedRoundData, playbackTick) ||
      data?.score ||
      matchScore(data);
  const roundSeconds = Math.max(0, (playbackTick - startTick) / tickrate);
  const teamPanels = useMemo(() => buildRadarTeamPanels(data, liveFrame, selectedRound, currentScore), [data, liveFrame, selectedRound, currentScore]);
  const economyPanels = useMemo(() => buildRadarEconomyPanels(teamPanels), [teamPanels]);
  const replayEvents = useMemo(() => buildRadarReplayEvents(data, selectedRound, startTick, tickrate), [data, selectedRound, startTick, tickrate]);
  const timelineMarkers = useMemo(() => buildRichRoundTimelineMarkers(data, selectedRound, startTick, endTick, tickrate), [data, selectedRound, startTick, endTick, tickrate]);
  const mapCalibration = useMemo(() => EMPTY_CALIBRATION, []);

  useEffect(() => {
    if (!data) return;

    const firstRound =
        data.rounds?.[0]?.roundNum ||
        Number(Object.keys(data.framesByRound || {})[0]) ||
        1;
    const firstFrames = data.framesByRound?.[firstRound] || [];

    setSelectedRound(firstRound);
    setPlaybackTick(firstFrames[0]?.tick || data.rounds?.[0]?.start || 0);
    setPlaying(false);
    setViewState(constrainViewState(createDefaultViewState()));
    setSelectedPlayer(defaultPlayerName(data, activeJob));
    advancingRoundRef.current = false;
    dragStateRef.current.active = false;
    dragStateRef.current.pointerId = null;
    setIsDraggingMap(false);
  }, [data, activeJob]);

  function changeRound(roundNum, options = {}) {
    const keepPlaying = Boolean(options.keepPlaying);
    const nextFrames = data?.framesByRound?.[roundNum] || [];
    setSelectedRound(roundNum);
    setPlaybackTick(nextFrames[0]?.tick || 0);
    setPlaying(keepPlaying);
    advancingRoundRef.current = false;
  }

  useEffect(() => {
    if (!playing || !frames.length || endTick <= startTick) return;

    let rafId = 0;
    let previousTime = performance.now();

    function loop(now) {
      const deltaSeconds = Math.min(0.1, (now - previousTime) / 1000);
      previousTime = now;

      setPlaybackTick((previous) => {
        const safePrevious = previous > 0 ? previous : startTick;
        const next = safePrevious + deltaSeconds * tickrate * speed;

        if (next < endTick) return next;
        if (advancingRoundRef.current) return endTick;

        const currentIndex = roundNumbers.indexOf(Number(selectedRound));
        const nextRound = roundNumbers[currentIndex + 1];

        if (nextRound) {
          advancingRoundRef.current = true;
          window.setTimeout(() => changeRound(nextRound, { keepPlaying: true }), 0);
          return endTick;
        }

        window.setTimeout(() => setPlaying(false), 0);
        return endTick;
      });

      rafId = window.requestAnimationFrame(loop);
    }

    rafId = window.requestAnimationFrame(loop);
    return () => window.cancelAnimationFrame(rafId);
  }, [playing, frames.length, tickrate, speed, startTick, endTick, roundNumbers, selectedRound, data]);

  function handleWheel(event) {
    event.preventDefault();
    const rect = event.currentTarget.getBoundingClientRect();
    const mouseX = ((event.clientX - rect.left) / rect.width) * CANVAS_SIZE;
    const mouseY = ((event.clientY - rect.top) / rect.height) * CANVAS_SIZE;

    setViewState((previous) => {
      const nextZoom = clamp(previous.zoom * (event.deltaY < 0 ? 1.12 : 0.9), 1, 4);
      const worldX = (mouseX - previous.panX) / previous.zoom;
      const worldY = (mouseY - previous.panY) / previous.zoom;

      return constrainViewState({
        zoom: nextZoom,
        panX: mouseX - worldX * nextZoom,
        panY: mouseY - worldY * nextZoom,
      });
    });
  }

  function resetZoom() {
    setViewState(constrainViewState(createDefaultViewState()));
  }

  function handlePointerDown(event) {
    if (event.button !== 0) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture?.(event.pointerId);
    dragStateRef.current = {
      active: true,
      pointerId: event.pointerId,
      startClientX: event.clientX,
      startClientY: event.clientY,
      startPanX: viewState.panX,
      startPanY: viewState.panY,
    };
    setIsDraggingMap(true);
  }

  function handlePointerMove(event) {
    const drag = dragStateRef.current;
    if (!drag.active || drag.pointerId !== event.pointerId) return;

    const rect = canvasWrapRef.current?.getBoundingClientRect();
    if (!rect?.width || !rect?.height) return;

    event.preventDefault();
    const scaleX = CANVAS_SIZE / rect.width;
    const scaleY = CANVAS_SIZE / rect.height;
    const deltaX = (event.clientX - drag.startClientX) * scaleX;
    const deltaY = (event.clientY - drag.startClientY) * scaleY;

    setViewState(constrainViewState({
      zoom: viewState.zoom,
      panX: drag.startPanX + deltaX,
      panY: drag.startPanY + deltaY,
    }));
  }

  function stopDragging(pointerId = null) {
    if (pointerId !== null && dragStateRef.current.pointerId !== pointerId) return;
    dragStateRef.current.active = false;
    dragStateRef.current.pointerId = null;
    setIsDraggingMap(false);
  }

  function handlePointerUp(event) {
    event.currentTarget.releasePointerCapture?.(event.pointerId);
    stopDragging(event.pointerId);
  }

  function handlePointerCancel(event) {
    event.currentTarget.releasePointerCapture?.(event.pointerId);
    stopDragging(event.pointerId);
  }

  if (!data) {
    return <Empty title="Radar" text="Open a parsed match first. Radar Replay needs real round and frame data from the selected match." />;
  }

  return (
      <div className="radar-broadcast-page">
        <RadarRoundSelector rounds={rounds} selectedRound={selectedRound} onChangeRound={changeRound} selectedRoundData={selectedRoundData} />

        <div className="radar-broadcast-layout">
          <section className="radar-broadcast-stage">
            <RadarBroadcastHUD
                teams={economyPanels}
                selectedRound={selectedRound}
                roundClock={replayClockFromSeconds(roundSeconds)}
                roundSeconds={roundSeconds}
                playbackTick={playbackTick}
            />

            <RadarMapViewport
                data={data}
                selectedRound={selectedRound}
                playbackTick={playbackTick}
                showTrails={showTrails}
                showGrenades={showGrenades}
                showZones={showZones}
                showDamage={showDamage}
                mapCalibration={mapCalibration}
                viewState={viewState}
                currentScore={currentScore}
                selectedPlayer={selectedPlayer}
                liveFrame={liveFrame}
                onSelectPlayer={setSelectedPlayer}
                onWheelCapture={handleWheel}
                onDoubleClick={resetZoom}
                onPointerDown={handlePointerDown}
                onPointerMove={handlePointerMove}
                onPointerUp={handlePointerUp}
                onPointerCancel={handlePointerCancel}
                canvasWrapRef={canvasWrapRef}
                isDraggingMap={isDraggingMap}
                events={replayEvents}
                onJumpToTick={(tick) => {
                  setPlaybackTick(Number(tick || startTick));
                  setPlaying(false);
                }}
            />

            <div className="radar-stage-hud-footer">
              <RadarOverlayToggles
                  showTrails={showTrails}
                  setShowTrails={setShowTrails}
                  showGrenades={showGrenades}
                  setShowGrenades={setShowGrenades}
                  showZones={showZones}
                  setShowZones={setShowZones}
                  showDamage={showDamage}
                  setShowDamage={setShowDamage}
                  onReset={resetZoom}
              />
              <RadarTimeline
                  startTick={startTick}
                  endTick={endTick}
                  playbackTick={playbackTick}
                  setPlaybackTick={setPlaybackTick}
                  setPlaying={setPlaying}
                  markers={timelineMarkers}
                  playing={playing}
                  speed={speed}
                  setSpeed={setSpeed}
                  roundSeconds={roundSeconds}
                  onReset={() => {
                    setPlaybackTick(startTick);
                    setPlaying(false);
                  }}
                  onJumpToTick={(tick) => {
                    setPlaybackTick(Number(tick || startTick));
                    setPlaying(false);
                  }}
              />
            </div>
          </section>

          <aside className="radar-broadcast-sidebar">
            {economyPanels.map((team) => (
                <RadarTeamPanel key={team.key} team={team} selectedPlayer={selectedPlayer} onSelectPlayer={setSelectedPlayer} />
            ))}
          </aside>
        </div>
      </div>
  );
}

function buildTeamsFromData(data) {
  const framesByRound = data?.framesByRound || {};
  const players = data?.players || [];

  const firstFrame = Object.keys(framesByRound)
      .sort((a, b) => Number(a) - Number(b))
      .flatMap((roundKey) => framesByRound[roundKey] || [])
      .find((frame) => (frame.players || []).length >= 8);

  if (!firstFrame) {
    const names = players.map((player) => player.name).filter(Boolean);
    const midpoint = Math.max(1, Math.ceil(names.length / 2));

    return [
      { key: 'team_a', label: 'Team A', players: names.slice(0, midpoint) },
      { key: 'team_b', label: 'Team B', players: names.slice(midpoint) },
    ];
  }

  const grouped = {
    ct: [],
    t: [],
    unknown: [],
  };

  for (const player of firstFrame.players || []) {
    const name = player.name;

    if (!name) continue;

    const side = String(player.side || '').toLowerCase();

    if (side === 'ct') grouped.ct.push(name);
    else if (side === 't') grouped.t.push(name);
    else grouped.unknown.push(name);
  }

  return [
    {
      key: 'team_a',
      label: 'Team A',
      players: grouped.ct,
    },
    {
      key: 'team_b',
      label: 'Team B',
      players: grouped.t,
    },
  ];
}

function FactPill({ label, value, tone = 'neutral' }) {
  const toneStyles = {
    good: { borderColor: 'rgba(34,197,94,0.34)', background: 'rgba(20,83,45,0.24)' },
    warn: { borderColor: 'rgba(245,158,11,0.30)', background: 'rgba(120,53,15,0.22)' },
    bad: { borderColor: 'rgba(248,113,113,0.30)', background: 'rgba(127,29,29,0.22)' },
    neutral: { borderColor: 'rgba(148,163,184,0.16)', background: 'rgba(30,41,59,0.62)' },
  };
  return (
      <span
          className={`analysis-fact-pill ${tone}`}
          style={{
            display: 'flex',
            flexDirection: 'column',
            gap: '2px',
            minWidth: '88px',
            padding: '8px 10px',
            borderRadius: '12px',
            border: '1px solid',
            ...toneStyles[tone] || toneStyles.neutral,
          }}
      >
        <small style={{ display: 'block', fontSize: '0.68rem', color: 'rgba(148,163,184,0.88)' }}>{label}</small>
        <strong style={{ display: 'block', fontSize: '0.92rem', color: '#f8fafc' }}>{value}</strong>
      </span>
  );
}

function renderAnalysisInline(text, keyBase) {
  return String(text || '')
      .split(/(\*\*[^*]+\*\*)/g)
      .filter(Boolean)
      .map((part, index) => {
        if (part.startsWith('**') && part.endsWith('**')) {
          return <strong key={`${keyBase}-b-${index}`}>{part.slice(2, -2)}</strong>;
        }
        return <span key={`${keyBase}-t-${index}`}>{part}</span>;
      });
}

function AnalysisRichText({ text }) {
  const lines = String(text || '').replace(/\r\n/g, '\n').split('\n');
  const blocks = [];

  for (let index = 0; index < lines.length; index += 1) {
    const rawLine = lines[index];
    const line = rawLine.trim();

    if (!line) {
      blocks.push({ type: 'spacer', key: `spacer-${index}` });
      continue;
    }

    const headingMatch = line.match(/^\*\*(.+?)\*\*:?$/) || line.match(/^#{1,6}\s+(.+)$/);
    if (headingMatch) {
      blocks.push({ type: 'heading', key: `heading-${index}`, text: headingMatch[1].trim() });
      continue;
    }

    const listMatch = line.match(/^(\*|-|\d+\.)\s+(.+)$/);
    if (listMatch) {
      const ordered = /\d+\./.test(listMatch[1]);
      const items = [];
      let cursor = index;

      while (cursor < lines.length) {
        const current = String(lines[cursor] || '').trim();
        const currentMatch = current.match(/^(\*|-|\d+\.)\s+(.+)$/);
        if (!currentMatch) break;
        items.push(currentMatch[2].trim());
        cursor += 1;
      }

      blocks.push({ type: ordered ? 'ol' : 'ul', key: `list-${index}`, items });
      index = cursor - 1;
      continue;
    }

    blocks.push({ type: 'paragraph', key: `p-${index}`, text: line });
  }

  return (
      <article className="analysis-text">
        {blocks.map((block) => {
          if (block.type === 'spacer') {
            return <div key={block.key} style={{ height: '10px' }} />;
          }

          if (block.type === 'heading') {
            return (
                <h3 key={block.key} style={{ margin: '18px 0 8px', fontSize: '1.02rem', lineHeight: 1.35 }}>
                  {renderAnalysisInline(block.text, block.key)}
                </h3>
            );
          }

          if (block.type === 'ul' || block.type === 'ol') {
            const ListTag = block.type;
            return (
                <ListTag key={block.key} style={{ margin: '8px 0 14px', paddingLeft: '20px', display: 'grid', gap: '8px' }}>
                  {block.items.map((item, itemIndex) => (
                      <li key={`${block.key}-${itemIndex}`} style={{ lineHeight: 1.6 }}>
                        {renderAnalysisInline(item, `${block.key}-${itemIndex}`)}
                      </li>
                  ))}
                </ListTag>
            );
          }

          return (
              <p key={block.key} style={{ lineHeight: 1.7 }}>
                {renderAnalysisInline(block.text, block.key)}
              </p>
          );
        })}
      </article>
  );
}

function MatchFactBlocks({ facts }) {
  if (!facts) return null;

  const score = facts.score || {};
  const status = facts.matchStatus || {};
  const sideBreakdown = facts.sideBreakdown || {};
  const sideSections = facts.sideSections || {};
  const roundPatterns = facts.roundPatterns || {};
  const opening = roundPatterns.openingConversion || {};
  const zoneControl = facts.zoneControl || {};
  const utilityProfile = facts.utilityProfile || {};
  const bestUtility = (utilityProfile.bestSituations || []).slice(0, 2);
  const hotZones = (zoneControl.hotZones || []).slice(0, 3);
  const strongZones = (zoneControl.strongZones || []).slice(0, 3);
  const topPlayers = (facts.topPlayers || []).slice(0, 3);
  const keyRound = facts.keyRound || null;
  const sideCards = ['t', 'ct'].map((side) => {
    const section = sideSections?.[side] || {};
    const stats = section.stats || {};
    const split = (section.roundPatterns || {}).openingConversion || {};
    const strongZone = ((section.zones || {}).strongZones || [])[0] || null;
    const riskZone = ((section.zones || {}).hotZones || [])[0] || null;
    const utility = ((section.utility || {}).bestSituations || [])[0] || null;
    return { side, section, stats, split, strongZone, riskZone, utility };
  });

  return (
      <div className="analysis-fact-grid" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '14px', marginTop: '16px' }}>
        <section className="analysis-fact-card" style={{ border: '1px solid rgba(148,163,184,0.18)', background: 'rgba(15,23,42,0.42)', borderRadius: '18px', padding: '14px' }}>
          <div className="analysis-fact-card-head" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '10px', marginBottom: '12px' }}>
            <h3>Match state</h3>
            <span>{facts.mapName || 'Unknown map'}</span>
          </div>
          <div className="analysis-pill-row" style={{ display: 'flex', flexWrap: 'wrap', gap: '8px' }}>
            <FactPill label="Score" value={score.text || `${score.team_a ?? 0}:${score.team_b ?? 0}`} tone={status.completed ? 'good' : 'warn'} />
            <FactPill label="State" value={status.completed ? 'Completed' : 'Partial'} tone={status.completed ? 'good' : 'warn'} />
            <FactPill label="Leader" value={String(status.leader || 'n/a').replace('team_', 'Team ').toUpperCase()} />
          </div>
          {keyRound ? (
              <p className="analysis-fact-note" style={{ marginTop: '10px', fontSize: '0.82rem', lineHeight: 1.5 }}>
                Key round: <b>R{keyRound.round}</b> • {keyRound.reason || 'swing round'}
              </p>
          ) : null}
        </section>

        <section className="analysis-fact-card" style={{ border: '1px solid rgba(148,163,184,0.18)', background: 'rgba(15,23,42,0.42)', borderRadius: '18px', padding: '14px' }}>
          <div className="analysis-fact-card-head" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '10px', marginBottom: '12px' }}>
            <h3>Side split</h3>
            <span>CT vs T quality</span>
          </div>
          <div className="analysis-fact-two-col" style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: '10px' }}>
            {['ct', 't'].map((side) => {
              const row = sideBreakdown?.[side] || {};
              return (
                  <div key={side} className="analysis-fact-mini" style={{ display: 'flex', flexDirection: 'column', gap: '4px', padding: '10px 12px', borderRadius: '12px', background: 'rgba(15,23,42,0.54)', border: '1px solid rgba(148,163,184,0.14)' }}>
                    <b>{side.toUpperCase()}</b>
                    <span>Rating {fmt(row.ratingAvg, 2)}</span>
                    <span>ADR {fmt(row.adrAvg, 1)}</span>
                    <span>KD {fmt(row.kd, 2)}</span>
                  </div>
              );
            })}
          </div>
          <p className="analysis-fact-note" style={{ marginTop: '10px', fontSize: '0.82rem', lineHeight: 1.5 }}>
            Better side: <b>{String(sideBreakdown.betterSide || '-').toUpperCase()}</b>
          </p>
        </section>

        {sideCards.map(({ side, section, stats, split, strongZone, riskZone, utility }) => (
            <section key={side} className="analysis-fact-card" style={{ border: '1px solid rgba(148,163,184,0.18)', background: 'rgba(15,23,42,0.42)', borderRadius: '18px', padding: '14px' }}>
              <div className="analysis-fact-card-head" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '10px', marginBottom: '12px' }}>
                <h3>{side.toUpperCase()} side</h3>
                <span>{(section.rounds || []).length} rounds</span>
              </div>
              <div className="analysis-pill-row" style={{ display: 'flex', flexWrap: 'wrap', gap: '8px' }}>
                <FactPill label="Rating" value={fmt(stats.ratingAvg, 2)} tone={(stats.ratingAvg || 0) >= 1 ? 'good' : 'warn'} />
                <FactPill label="ADR" value={fmt(stats.adrAvg, 1)} />
                <FactPill label="KD" value={fmt(stats.kd, 2)} tone={(stats.kd || 0) >= 1 ? 'good' : 'bad'} />
                <FactPill label="Opening conv" value={`${fmt(split.withAdvantage, 1)}%`} tone={(split.withAdvantage || 0) >= 60 ? 'good' : 'warn'} />
              </div>
              <div className="analysis-fact-list" style={{ display: 'flex', flexDirection: 'column', gap: '8px', marginTop: '10px' }}>
                {strongZone ? <p><small>Strong zone</small> {strongZone.zoneName} • KD {fmt(strongZone.kd, 2)}</p> : null}
                {riskZone ? <p><small>Risk zone</small> {riskZone.zoneName} • {fmt(riskZone.deaths, 0)} deaths</p> : null}
                {utility ? <p><small>Best utility</small> {String(utility.type).toUpperCase()} • {utility.phase} • WR {fmt(utility.roundWinRate, 1)}%</p> : null}
              </div>
            </section>
        ))}

        <section className="analysis-fact-card" style={{ border: '1px solid rgba(148,163,184,0.18)', background: 'rgba(15,23,42,0.42)', borderRadius: '18px', padding: '14px' }}>
          <div className="analysis-fact-card-head" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '10px', marginBottom: '12px' }}>
            <h3>Round conversion</h3>
            <span>Openings and recovery</span>
          </div>
          <div className="analysis-pill-row" style={{ display: 'flex', flexWrap: 'wrap', gap: '8px' }}>
            <FactPill label="Opening conv" value={`${fmt(opening.withAdvantage, 1)}%`} tone={(opening.withAdvantage || 0) >= 60 ? 'good' : 'warn'} />
            <FactPill label="After opening death" value={`${fmt(opening.afterOpeningDeath, 1)}%`} tone={(opening.afterOpeningDeath || 0) >= 35 ? 'good' : 'bad'} />
            <FactPill label="Lost high-frag rounds" value={fmt(roundPatterns.multiKillLossRounds, 0)} tone={(roundPatterns.multiKillLossRounds || 0) <= 1 ? 'good' : 'bad'} />
          </div>
        </section>

        <section className="analysis-fact-card" style={{ border: '1px solid rgba(148,163,184,0.18)', background: 'rgba(15,23,42,0.42)', borderRadius: '18px', padding: '14px' }}>
          <div className="analysis-fact-card-head" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '10px', marginBottom: '12px' }}>
            <h3>Zone control</h3>
            <span>Where rounds lived or died</span>
          </div>
          <div className="analysis-fact-list" style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
            {strongZones.length ? (
                <div>
                  <small>Best zones</small>
                  <p>{strongZones.map((zone) => `${zone.zoneName} (KD ${fmt(zone.kd, 2)})`).join(' • ')}</p>
                </div>
            ) : null}
            {hotZones.length ? (
                <div>
                  <small>Risk zones</small>
                  <p>{hotZones.map((zone) => `${zone.zoneName} (${fmt(zone.deaths, 0)} deaths)`).join(' • ')}</p>
                </div>
            ) : null}
          </div>
        </section>

        <section className="analysis-fact-card" style={{ border: '1px solid rgba(148,163,184,0.18)', background: 'rgba(15,23,42,0.42)', borderRadius: '18px', padding: '14px' }}>
          <div className="analysis-fact-card-head" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '10px', marginBottom: '12px' }}>
            <h3>Utility patterns</h3>
            <span>Best situations</span>
          </div>
          <div className="analysis-fact-list" style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
            {bestUtility.length ? bestUtility.map((row) => (
                <div key={`${row.type}-${row.phase}`}>
                  <small>{String(row.type).toUpperCase()} • {row.phase}</small>
                  <p>WR {fmt(row.roundWinRate, 1)}% • dmg/throw {fmt(row.damagePerThrow, 1)} • impact {fmt(row.impactScore, 1)}</p>
                </div>
            )) : <p className="analysis-fact-muted">No utility situations yet.</p>}
          </div>
        </section>

        <section className="analysis-fact-card" style={{ border: '1px solid rgba(148,163,184,0.18)', background: 'rgba(15,23,42,0.42)', borderRadius: '18px', padding: '14px' }}>
          <div className="analysis-fact-card-head" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '10px', marginBottom: '12px' }}>
            <h3>Player anchors</h3>
            <span>Who carried the sample</span>
          </div>
          <div className="analysis-fact-list" style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
            {topPlayers.length ? topPlayers.map((player) => (
                <div key={player.name}>
                  <small>{player.name}</small>
                  <p>Rating {fmt(player.rating2, 2)} • ADR {fmt(player.adr, 1)} • Impact {fmt(player.impact, 2)}</p>
                </div>
            )) : <p className="analysis-fact-muted">No top-player data.</p>}
          </div>
        </section>
      </div>
  );
}

function PlayerFactBlocks({ facts }) {
  if (!facts?.player) return null;
  const player = facts.player || {};
  const sideSplit = facts.sideSplit || {};
  const utility = facts.utility || {};
  const zones = facts.zones || {};

  return (
      <div className="analysis-fact-grid compact" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))', gap: '14px', marginTop: '16px' }}>
        <section className="analysis-fact-card" style={{ border: '1px solid rgba(148,163,184,0.18)', background: 'rgba(15,23,42,0.42)', borderRadius: '18px', padding: '14px' }}>
          <div className="analysis-fact-card-head" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '10px', marginBottom: '12px' }}>
            <h3>Core line</h3>
            <span>{player.name || facts.playerName}</span>
          </div>
          <div className="analysis-pill-row" style={{ display: 'flex', flexWrap: 'wrap', gap: '8px' }}>
            <FactPill label="Rating" value={fmt(player.rating2, 2)} tone={(player.rating2 || 0) >= 1 ? 'good' : 'warn'} />
            <FactPill label="ADR" value={fmt(player.adr, 1)} />
            <FactPill label="KAST" value={`${fmt(player.kast, 1)}%`} />
            <FactPill label="Impact" value={fmt(player.impact, 2)} />
          </div>
        </section>

        <section className="analysis-fact-card" style={{ border: '1px solid rgba(148,163,184,0.18)', background: 'rgba(15,23,42,0.42)', borderRadius: '18px', padding: '14px' }}>
          <div className="analysis-fact-card-head" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '10px', marginBottom: '12px' }}>
            <h3>Duels</h3>
            <span>Entry and trade pressure</span>
          </div>
          <div className="analysis-pill-row" style={{ display: 'flex', flexWrap: 'wrap', gap: '8px' }}>
            <FactPill label="Openings" value={`${fmt(player.openingKills, 0)} / ${fmt(player.openingDeaths, 0)}`} tone={(player.openingKills || 0) >= (player.openingDeaths || 0) ? 'good' : 'bad'} />
            <FactPill label="Untraded deaths" value={fmt(player.untradedDeaths, 0)} tone={(player.untradedDeaths || 0) <= 2 ? 'good' : 'bad'} />
          </div>
        </section>

        <section className="analysis-fact-card" style={{ border: '1px solid rgba(148,163,184,0.18)', background: 'rgba(15,23,42,0.42)', borderRadius: '18px', padding: '14px' }}>
          <div className="analysis-fact-card-head" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '10px', marginBottom: '12px' }}>
            <h3>Side split</h3>
            <span>T vs CT</span>
          </div>
          <div className="analysis-fact-two-col" style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: '10px' }}>
            {['t', 'ct'].map((side) => {
              const row = sideSplit?.[side] || {};
              return (
                  <div key={side} className="analysis-fact-mini" style={{ display: 'flex', flexDirection: 'column', gap: '4px', padding: '10px 12px', borderRadius: '12px', background: 'rgba(15,23,42,0.54)', border: '1px solid rgba(148,163,184,0.14)' }}>
                    <b>{side.toUpperCase()}</b>
                    <span>Rating {fmt(row.rating2, 2)}</span>
                    <span>ADR {fmt(row.adr, 1)}</span>
                    <span>KD {fmt(row.kd, 2)}</span>
                  </div>
              );
            })}
          </div>
        </section>

        <section className="analysis-fact-card" style={{ border: '1px solid rgba(148,163,184,0.18)', background: 'rgba(15,23,42,0.42)', borderRadius: '18px', padding: '14px' }}>
          <div className="analysis-fact-card-head" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '10px', marginBottom: '12px' }}>
            <h3>Zones</h3>
            <span>Best and worst areas</span>
          </div>
          <div className="analysis-fact-list" style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
            {zones.bestZone ? <p><small>Best</small> {zones.bestZone.zoneName || zones.bestZone.name} • {fmt(zones.bestZone.kills, 0)}K / {fmt(zones.bestZone.deaths, 0)}D</p> : null}
            {zones.worstZone ? <p><small>Worst</small> {zones.worstZone.zoneName || zones.worstZone.name} • {fmt(zones.worstZone.deaths, 0)} deaths</p> : null}
            {zones.mostPlayedZone ? <p><small>Most played</small> {zones.mostPlayedZone.zoneName || zones.mostPlayedZone.name}</p> : null}
          </div>
        </section>

        <section className="analysis-fact-card" style={{ border: '1px solid rgba(148,163,184,0.18)', background: 'rgba(15,23,42,0.42)', borderRadius: '18px', padding: '14px' }}>
          <div className="analysis-fact-card-head" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '10px', marginBottom: '12px' }}>
            <h3>Utility</h3>
            <span>Raw contribution</span>
          </div>
          <div className="analysis-pill-row" style={{ display: 'flex', flexWrap: 'wrap', gap: '8px' }}>
            <FactPill label="Util dmg" value={fmt(utility.utilityDamage, 0)} />
            <FactPill label="HE dmg" value={fmt(utility.heDamage, 0)} />
            <FactPill label="Molly dmg" value={fmt(utility.molotovDamage, 0)} />
            <FactPill label="Flash assists" value={fmt(utility.flashAssists, 0)} />
          </div>
        </section>
      </div>
  );
}

function AnalysisTab({ token, activeJob, data, billing, onUpgrade }) {
  const [analysis, setAnalysis] = useState(data?.analysis || {});
  const [playerName, setPlayerName] = useState(defaultPlayerName(data, activeJob));
  const [teamKey, setTeamKey] = useState('team_a');
  const [loadingType, setLoadingType] = useState('');
  const [error, setError] = useState('');

  const jobId = activeJob?.jobId;
  const players = data?.players || [];
  const teams = useMemo(() => buildTeamsFromData(data), [data]);
  const selectedTeam = teams.find((team) => team.key === teamKey) || teams[0];
  const canUseAi = featureEnabled(billing, 'aiAnalysis');
  const matchAnalysis =
      analysis?.matchByTeam?.[teamKey] ||
      analysis?.match ||
      null;
  const playerAnalysis = playerName ? analysis?.players?.[playerName] : null;

  useEffect(() => {
    setAnalysis(data?.analysis || {});
  }, [data?.analysis]);

  useEffect(() => {
    const nextDefault = defaultPlayerName(data, activeJob);
    if (!playerName && nextDefault) {
      setPlayerName(nextDefault);
    }
  }, [data, activeJob, playerName]);

  useEffect(() => {
    if (playerName) {
      setTeamKey(teamKeyForPlayer(data, playerName));
    }
  }, [data, playerName]);

  useEffect(() => {
    let cancelled = false;

    async function loadAnalysis() {
      if (!jobId) return;

      try {
        const payload = await apiRequest(`/api/demos/${jobId}/analysis/`, { token });
        const nextAnalysis = payload.analysis || payload.result?.analysis || payload;

        if (!cancelled && nextAnalysis) {
          setAnalysis(nextAnalysis);
        }
      } catch {
        // analysis може ще не існувати - це ок
      }
    }

    loadAnalysis();

    return () => {
      cancelled = true;
    };
  }, [jobId, token]);

  async function generateAnalysis(type) {
    if (!canUseAi) {
      setError('AI analysis requires Pro.');
      return;
    }

    if (!jobId) {
      setError('Нема active job id. Відкрий демку через Demos або завантаж її заново.');
      return;
    }

    if (type === 'player' && !playerName) {
      setError('Вибери гравця для аналізу.');
      return;
    }

    setError('');
    setLoadingType(type);

    try {
      const payload = await apiRequest(`/api/demos/${jobId}/analysis/generate/`, {
        token,
        method: 'POST',
        body: type === 'player'
            ? { type, playerName }
            : { type, teamKey },
      });

      const nextAnalysis = payload.analysis || payload.result?.analysis || null;

      if (nextAnalysis) {
        setAnalysis(nextAnalysis);
        return;
      }

      // fallback, якщо endpoint повернув одразу { type, text, facts }
      if (payload.type && payload.text) {
        setAnalysis((current) => {
          if (payload.type === 'match') {
            return {
              ...current,
              match: payload,
            };
          }

          return {
            ...current,
            players: {
              ...(current?.players || {}),
              [payload.playerName || playerName]: payload,
            },
          };
        });
      }
    } catch (exc) {
      setError(exc.message);
    } finally {
      setLoadingType('');
    }
  }

  if (!data) {
    return <Empty title="AI analysis" text="Open a parsed match first. AI analysis works as an interpretation layer on top of match facts, player metrics, rounds and zones." />;
  }

  return (
      <div className="analysis-layout">
        <section className="panel analysis-panel">
          <div className="panel-title">
            <div>
              <p className="eyebrow">AI report</p>
              <h2>Interpret the match from verified facts</h2>
              <p className="muted">This report is generated from parsed match facts, side splits, zone control, round patterns and utility signals. It should explain the evidence, not replace it.</p>
            </div>

            <div className="analysis-actions">
              <select value={teamKey} onChange={(event) => setTeamKey(event.target.value)}>
                {teams.map((team) => (
                    <option key={team.key} value={team.key}>
                      {team.label} - {team.players.join(', ')}
                    </option>
                ))}
              </select>

              <button
                  type="button"
                  onClick={() => generateAnalysis('match')}
                  disabled={loadingType === 'match' || !canUseAi}
              >
                {loadingType === 'match' ? 'Generating...' : matchAnalysis ? 'Regenerate' : 'Generate'}
              </button>
            </div>
          </div>
          {selectedTeam ? (
              <div className="analysis-team-preview">
                <b>{selectedTeam.label}</b>
                <span>{selectedTeam.players.join(', ')}</span>
              </div>
          ) : null}

          <div className="analysis-empty analysis-note">
            <b>Generated from parsed match facts</b>
            <p>Use the report after reviewing rounds, zones and radar. Every strong conclusion should be traceable to the evidence blocks below.</p>
          </div>

          {matchAnalysis?.text ? (
              <AnalysisRichText text={matchAnalysis.text} />
          ) : (
              <div className="analysis-empty">
                <b>No match interpretation yet</b>
                <p>Generate the report once the factual review is ready. The backend keeps the analysis grounded in parsed match facts rather than acting like a disconnected magic button.</p>
              </div>
          )}

          {matchAnalysis?.provider === 'fallback' ? (
              <div className="analysis-empty" style={{ marginTop: '12px', borderColor: 'rgba(245,158,11,0.35)', background: 'rgba(120,53,15,0.12)' }}>
                <b>AI provider fallback</b>
                <p>The text below is generated from local fact-based fallback logic. Regenerate later when the configured AI provider is available.</p>
              </div>
          ) : null}

          {matchAnalysis?.facts ? <MatchFactBlocks facts={matchAnalysis.facts} /> : null}

          {matchAnalysis?.facts ? (
              <details className="analysis-facts">
                <summary>Show facts JSON</summary>
                <pre>{JSON.stringify(matchAnalysis.facts, null, 2)}</pre>
              </details>
          ) : null}
        </section>

        <section className="panel analysis-panel">
          <div className="panel-title">
            <div>
              <p className="eyebrow">Player analysis</p>
              <h2>Explain one player without losing match context</h2>
              <p className="muted">Player AI uses rating, KAST, entries, trades, utility, sides and zones from the selected match, so the interpretation stays attached to the same demo evidence.</p>
            </div>

            <div className="analysis-actions">
              <select value={playerName} onChange={(event) => setPlayerName(event.target.value)}>
                {players.map((player) => (
                    <option key={player.name} value={player.name}>
                      {player.name}
                    </option>
                ))}
              </select>

              <button
                  type="button"
                  onClick={() => generateAnalysis('player')}
                  disabled={loadingType === 'player' || !canUseAi}
              >
                {loadingType === 'player' ? 'Generating...' : playerAnalysis ? 'Regenerate' : 'Generate'}
              </button>
            </div>
          </div>

          {playerAnalysis?.text ? (
              <AnalysisRichText text={playerAnalysis.text} />
          ) : (
              <div className="analysis-empty">
                <b>No player interpretation yet</b>
                <p>Pick a player and generate analysis. The report will stay grounded in the parsed metrics instead of acting like a disconnected magic button.</p>
              </div>
          )}

          {playerAnalysis?.provider === 'fallback' ? (
              <div className="analysis-empty" style={{ marginTop: '12px', borderColor: 'rgba(245,158,11,0.35)', background: 'rgba(120,53,15,0.12)' }}>
                <b>AI provider fallback</b>
                <p>The text below is generated from local fact-based fallback logic. Regenerate later when the configured AI provider is available.</p>
              </div>
          ) : null}

          {playerAnalysis?.facts ? <PlayerFactBlocks facts={playerAnalysis.facts} /> : null}

          {playerAnalysis?.facts ? (
              <details className="analysis-facts">
                <summary>Show facts JSON</summary>
                <pre>{JSON.stringify(playerAnalysis.facts, null, 2)}</pre>
              </details>
          ) : null}
        </section>

        {!canUseAi ? (
            <UpgradePanel
                title="AI analysis is Pro"
                text="Starter keeps stats, radar, demos and FACEIT imports. Pro unlocks match/player AI analysis."
                requiredPlan="pro"
                onUpgrade={onUpgrade}
            />
        ) : null}

        {error ? <div className="error">{error}</div> : null}
      </div>
  );
}

function Empty({ title, text, compact = false }) {
  return (
      <section className={compact ? 'empty-state compact' : 'empty-state'}>
        <h2>{title}</h2>
        <p>{text}</p>
      </section>
  );
}

const SECTION_ROUTES = {
  home: '/app',
  matches: '/app/matches',
  review: '/app/review',
  players: '/app/players',
  zones: '/app/zones',
  integrations: '/app/integrations/faceit',
  billing: '/app/billing',
  settings: '/app/settings',
};

const PATH_SECTIONS = {
  '/app': 'home',
  '/app/upload': 'home',
  '/app/matches': 'matches',
  '/app/review': 'review',
  '/app/players': 'players',
  '/app/zones': 'zones',
  '/app/integrations': 'integrations',
  '/app/integrations/faceit': 'integrations',
  '/app/billing': 'billing',
  '/app/settings': 'settings',
};

function sectionFromPath(pathname, fallback) {
  return PATH_SECTIONS[pathname] || fallback || 'home';
}

function SidebarIcon({ name }) {
  const icons = {
    home: (
        <path
            d="M4.75 6.75h8.5v8.5h-8.5zm0 0 4.25 4.25 4.25-4.25M4.75 11h8.5"
            fill="none"
            stroke="currentColor"
            strokeLinecap="round"
            strokeLinejoin="round"
            strokeWidth="1.4"
        />
    ),
    matches: (
        <>
          <path d="M4.75 5.75h8.5v3.5h-8.5zM4.75 10.75h8.5v3.5h-8.5z" fill="none" stroke="currentColor" strokeWidth="1.4" rx="1.5" />
          <path d="M7 7.5h4M7 12.5h4" fill="none" stroke="currentColor" strokeLinecap="round" strokeWidth="1.4" />
        </>
    ),
    review: (
        <>
          <path d="M4.75 6.25h8.5v7.5h-8.5z" fill="none" stroke="currentColor" strokeWidth="1.4" rx="1.7" />
          <path d="M7 4.75v3M11 4.75v3M6.75 10.5h4.5" fill="none" stroke="currentColor" strokeLinecap="round" strokeWidth="1.4" />
        </>
    ),
    players: (
        <>
          <path d="M9 8.25a1.85 1.85 0 1 0 0-3.7 1.85 1.85 0 0 0 0 3.7Zm-3.75 5c.42-1.76 1.88-2.75 3.75-2.75s3.33.99 3.75 2.75" fill="none" stroke="currentColor" strokeLinecap="round" strokeWidth="1.4" />
        </>
    ),
    zones: (
        <>
          <path d="M5.25 5.75h7.5v7.5h-7.5z" fill="none" stroke="currentColor" strokeWidth="1.4" rx="1.7" />
          <path d="M5.25 9.5h7.5M9 5.75v7.5" fill="none" stroke="currentColor" strokeLinecap="round" strokeWidth="1.4" />
        </>
    ),
    integrations: (
        <>
          <path d="M6.5 7.25h2.75v2.75H6.5zM8.75 10h2.75v2.75H8.75zM9.25 8.75h2.25M7.75 10v2.25" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.4" />
        </>
    ),
    billing: (
        <>
          <path d="M5 6.25h8v5.5H5z" fill="none" stroke="currentColor" strokeWidth="1.4" rx="1.5" />
          <path d="M7.15 9h3.7M9 6.25v5.5" fill="none" stroke="currentColor" strokeLinecap="round" strokeWidth="1.4" />
        </>
    ),
    settings: (
        <>
          <path d="M9 5.3v1.1M9 11.6v1.1M12.2 9H13.3M4.7 9H5.8M11.34 6.66l.78-.78M5.88 12.12l.78-.78M11.34 11.34l.78.78M5.88 5.88l.78.78" fill="none" stroke="currentColor" strokeLinecap="round" strokeWidth="1.4" />
          <circle cx="9" cy="9" r="2.15" fill="none" stroke="currentColor" strokeWidth="1.4" />
        </>
    ),
    logout: (
        <>
          <path d="M7 5.5H5.75A1.75 1.75 0 0 0 4 7.25v3.5c0 .97.78 1.75 1.75 1.75H7" fill="none" stroke="currentColor" strokeLinecap="round" strokeWidth="1.4" />
          <path d="M9.25 6.5 12 9l-2.75 2.5M12 9H6.75" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.4" />
        </>
    ),
  };

  return (
      <svg viewBox="0 0 18 18" aria-hidden="true">
        {icons[name] || icons.home}
      </svg>
  );
}

function readStoredToken() {
  if (typeof window === 'undefined') return '';

  try {
    return window.localStorage.getItem('cs2-demo-token') || '';
  } catch {
    return '';
  }
}

export default function WorkspaceApp({ initialSection = 'home', initialReviewTab = 'overview', focusUpload = false }) {
  const router = useRouter();
  const pathname = usePathname();
  const [token, setToken] = useState(() => readStoredToken());
  const [user, setUser] = useState(null);
  const [authChecked, setAuthChecked] = useState(() => !readStoredToken());
  const [data, setData] = useState(() => readActiveReviewSnapshot()?.data || null);
  const [activeJob, setActiveJob] = useState(() => readActiveReviewSnapshot()?.job || null);
  const [section, setSectionState] = useState(() => sectionFromPath(pathname, initialSection));
  const [reviewTab, setReviewTab] = useState(initialReviewTab);
  const [matchSearch, setMatchSearch] = useState('');
  const [matchStatusFilter, setMatchStatusFilter] = useState('all');
  const [matchSourceFilter, setMatchSourceFilter] = useState('all');
  const [matchSort, setMatchSort] = useState('newest');
  const [selectedRoundNum, setSelectedRoundNum] = useState(null);
  const [roundResultFilter, setRoundResultFilter] = useState('all');
  const [roundTagFilter, setRoundTagFilter] = useState('all');
  const [demos, setDemos] = useState([]);
  const [demosLoading, setDemosLoading] = useState(false);
  const [billing, setBilling] = useState(null);
  const [billingNotice, setBillingNotice] = useState('');
  const [reviewOpening, setReviewOpening] = useState(() => Boolean(readActiveReviewTarget()));
  const [reviewOpenError, setReviewOpenError] = useState('');
  const [pendingReviewJobId, setPendingReviewJobId] = useState(() => readActiveReviewTarget());
  const [savedReviewJobId, setSavedReviewJobId] = useState(() => readActiveReviewJobId());

  const setSection = useCallback((nextSection) => {
    setSectionState(nextSection);
    const nextRoute = SECTION_ROUTES[nextSection];
    if (nextRoute && pathname !== nextRoute) {
      router.push(nextRoute);
    }
  }, [pathname, router]);

  useEffect(() => {
    setSectionState(sectionFromPath(pathname, initialSection));
  }, [pathname, initialSection]);

  useEffect(() => {
    const targetJobId = pendingReviewJobId || readActiveReviewTarget();

    if (!targetJobId) {
      if (data && activeJob) {
        setReviewOpening(false);
        setReviewOpenError('');
      }
      return;
    }

    if (sameJobId(activeJob?.jobId || activeJob?.id, targetJobId) && data) {
      clearActiveReviewTarget();
      setPendingReviewJobId('');
      setReviewOpening(false);
      setReviewOpenError('');
      return;
    }

    if (!token) return;

    let cancelled = false;
    setReviewOpening(true);
    setReviewOpenError('');

    apiRequest(`/api/demos/${targetJobId}/status/`, { token })
        .then((payload) => {
          if (cancelled) return;

          if (payload.status === 'done' && payload.result) {
            writeActiveReviewSnapshot({ data: payload.result, job: payload });
            writeActiveReviewJobId(payload.jobId || targetJobId);
            clearActiveReviewTarget();
            setPendingReviewJobId('');
            setSavedReviewJobId(payload.jobId || targetJobId);
            setData(payload.result);
            setActiveJob(payload);
            setReviewOpening(false);
            return;
          }

          setReviewOpening(false);
          setReviewOpenError(payload.errorMessage || 'Match is still processing.');
        })
        .catch((exc) => {
          if (cancelled) return;
          setReviewOpening(false);
          setReviewOpenError(exc.message || 'Failed to open match.');
        });

    return () => {
      cancelled = true;
    };
  }, [token, pendingReviewJobId, activeJob?.jobId, activeJob?.id, data]);


  useEffect(() => {
    if (!token || data || pendingReviewJobId || readActiveReviewTarget()) return;

    const savedJobId = savedReviewJobId || readActiveReviewJobId();
    if (!savedJobId) return;
    if (sameJobId(activeJob?.jobId || activeJob?.id, savedJobId) && data) return;

    let cancelled = false;
    setReviewOpening(true);
    setReviewOpenError('');

    apiRequest(`/api/demos/${savedJobId}/status/`, { token })
        .then((payload) => {
          if (cancelled) return;

          if (payload.status === 'done' && payload.result) {
            writeActiveReviewSnapshot({ data: payload.result, job: payload });
            writeActiveReviewJobId(payload.jobId || savedJobId);
            setSavedReviewJobId(payload.jobId || savedJobId);
            setData(payload.result);
            setActiveJob(payload);
            setReviewOpening(false);
            return;
          }

          setReviewOpening(false);
          setReviewOpenError(payload.errorMessage || 'Saved match is still processing.');
        })
        .catch((exc) => {
          if (cancelled) return;
          setReviewOpening(false);
          setReviewOpenError(exc.message || 'Failed to restore selected match.');
        });

    return () => {
      cancelled = true;
    };
  }, [token, data, activeJob?.jobId, activeJob?.id, savedReviewJobId, pendingReviewJobId]);

  useEffect(() => {
    if (!data || !activeJob) return;
    const jobId = jobIdFrom(activeJob);
    writeActiveReviewSnapshot({ data, job: activeJob });
    writeActiveReviewJobId(jobId);
    setSavedReviewJobId(jobId);
  }, [data, activeJob]);

  useEffect(() => {
    if (!data?.rounds?.length) {
      setSelectedRoundNum(null);
      return;
    }

    const currentExists = data.rounds.some((round, index) => {
      const number = Number(round?.roundNum || round?.round || index + 1);
      return number === Number(selectedRoundNum);
    });

    if (!currentExists) {
      setSelectedRoundNum(Number(data.rounds[0]?.roundNum || data.rounds[0]?.round || 1));
    }
  }, [data, selectedRoundNum]);

  useEffect(() => {
    setReviewTab(initialReviewTab);
  }, [initialReviewTab]);

  useEffect(() => {
    if (!focusUpload) return;
    const timer = window.setTimeout(() => {
      document.getElementById('workspace-upload')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 80);
    return () => window.clearTimeout(timer);
  }, [focusUpload]);

  const logout = useCallback(async () => {
    try {
      if (token) await apiRequest('/api/auth/logout/', { token, method: 'POST' });
    } catch {
      // ignore logout network errors
    }

    window.localStorage.removeItem('cs2-demo-token');
    clearActiveReviewSnapshot();
    clearActiveReviewTarget();
    clearActiveReviewJobId();
    setToken('');
    setUser(null);
    setData(null);
    setActiveJob(null);
    setDemos([]);
    setBilling(null);
    setSection('home');
    setReviewTab('overview');
    setReviewOpening(false);
    setReviewOpenError('');
    setPendingReviewJobId('');
    setSavedReviewJobId('');
  }, [token]);

  const refreshBilling = useCallback(async () => {
    if (!token) return null;
    const payload = await apiRequest('/api/billing/me/', { token });
    setBilling(payload);
    return payload;
  }, [token]);

  const refreshDemos = useCallback(async () => {
    if (!token) return;

    setDemosLoading(true);

    try {
      const payload = await apiRequest('/api/demos/', { token });
      setDemos(payload.demos || []);
    } catch (exc) {
      if (String(exc.message).toLowerCase().includes('unauthorized')) logout();
    } finally {
      setDemosLoading(false);
    }
  }, [token, logout]);

  const openDemo = useCallback(async (jobId) => {
    if (!jobId) return;

    writeActiveReviewJobId(jobId);
    setSavedReviewJobId(jobId);

    if (sameJobId(activeJob?.jobId || activeJob?.id, jobId) && data) {
      clearActiveReviewTarget();
      setPendingReviewJobId('');
      setReviewOpening(false);
      setReviewOpenError('');
      setSection('review');
      setReviewTab('overview');
      return;
    }

    writeActiveReviewTarget(jobId);
    setPendingReviewJobId(jobId);
    setReviewOpening(true);
    setReviewOpenError('');
    setSection('review');
    setReviewTab('overview');
  }, [activeJob?.jobId, activeJob?.id, data, setSection]);

  const forgetDemo = useCallback((jobId) => {
    setDemos((current) => current.filter((demo) => demo.jobId !== jobId));

    if (sameJobId(activeJob?.jobId || activeJob?.id, jobId)) {
      clearActiveReviewSnapshot();
      clearActiveReviewTarget();
      clearActiveReviewJobId();
      setPendingReviewJobId('');
      setSavedReviewJobId('');
      setReviewOpening(false);
      setReviewOpenError('');
      setData(null);
      setActiveJob(null);
      setSection('matches');
    }
  }, [activeJob?.jobId, activeJob?.id, setSection]);

  useEffect(() => {
    const saved = readStoredToken();

    if (!saved) {
      setToken('');
      setAuthChecked(true);
      return;
    }

    setToken(saved);

    apiRequest('/api/auth/me/', { token: saved })
        .then((payload) => {
          setUser(payload.user);
          setBilling(payload.billing || null);
        })
        .catch(() => {
          window.localStorage.removeItem('cs2-demo-token');
          setToken('');
          setUser(null);
          setBilling(null);
        })
        .finally(() => setAuthChecked(true));
  }, []);

  useEffect(() => {
    if (token) refreshDemos();
  }, [token, refreshDemos]);

  useEffect(() => {
    if (token) refreshBilling().catch(() => {});
  }, [token, refreshBilling]);

  useEffect(() => {
    if (!authChecked || token || user) return;

    const nextPath = `${window.location.pathname}${window.location.search}`;
    window.location.replace(`/login?next=${encodeURIComponent(nextPath || '/app')}`);
  }, [authChecked, token, user]);

  useEffect(() => {
    if (!token) return;

    const params = new URLSearchParams(window.location.search);
    if (params.get('billing') !== 'return') return;

    const status = params.get('status') || '';
    const orderReference = params.get('orderReference') || '';
    setBillingNotice(status ? `Payment returned: ${status}` : 'Payment returned. Checking subscription...');

    refreshBilling()
        .then((payload) => {
          const planName = payload?.plan?.name || 'Free';
          setBillingNotice(orderReference ? `Payment ${orderReference} checked. Current plan: ${planName}.` : `Current plan: ${planName}.`);
        })
        .catch((exc) => setBillingNotice(`Payment returned, but billing refresh failed: ${exc.message}`));

    window.history.replaceState({}, '', window.location.pathname);
  }, [token, refreshBilling]);

  function onAuth(nextToken, nextUser, nextBilling) {
    setToken(nextToken);
    setUser(nextUser);
    setBilling(nextBilling || null);
  }

  async function startUpgrade(nextPlan) {
    try {
      const payload = await apiRequest('/api/billing/checkout/', {
        token,
        method: 'POST',
        body: { plan: nextPlan, clientReturnUrl: window.location.origin },
      });
      if (payload.payment?.checkoutUrl) {
        window.open(payload.payment.checkoutUrl, '_blank', 'noopener,noreferrer');
      }
      refreshBilling().catch(() => {});
    } catch (exc) {
      window.alert(exc.message);
    }
  }

  function onDone(result, job) {
    const jobId = jobIdFrom(job);
    writeActiveReviewSnapshot({ data: result, job });
    writeActiveReviewJobId(jobId);
    clearActiveReviewTarget();
    setPendingReviewJobId('');
    setSavedReviewJobId(jobId);
    setData(result);
    setActiveJob(job);
    setSection('review');
    setReviewTab('overview');
    setReviewOpening(false);
    setReviewOpenError('');
  }

  async function deleteDemo(jobId) {
    if (!jobId) return;

    try {
      await apiRequest(`/api/demos/${jobId}/`, { token, method: 'DELETE' });
      forgetDemo(jobId);
    } catch (exc) {
      window.alert(exc.message);
    }
  }

  function openUpload() {
    setSection('home');
    window.setTimeout(() => document.getElementById('workspace-upload')?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 30);
  }

  function openZoneWorkspace() {
    const jobId = jobIdFrom(activeJob) || savedReviewJobId || readActiveReviewJobId();

    if (jobId) {
      writeActiveReviewJobId(jobId);
      setSavedReviewJobId(jobId);

      if (!data) {
        writeActiveReviewTarget(jobId);
        setPendingReviewJobId(jobId);
        setReviewOpening(true);
      }
    }

    setReviewOpenError('');
    setSection('zones');
  }

  function renderWorkspace() {
    const navItems = [
      ['home', 'Command', 'Start and resume work'],
      ['matches', 'Matches', 'Match library and parser states'],
      ['review', 'Workspace', 'Current match analysis'],
      ['players', 'Players', 'Account-level metrics'],
      ['zones', 'Zones', 'Heatmaps and zone editor'],
      ['integrations', 'FACEIT', 'Sync match history'],
      ['billing', 'Billing', 'Plan and usage'],
      ['settings', 'Settings', 'Account defaults'],
    ];
    const reviewTabs = [
      ['overview', 'Overview'],
      ['players', 'Players'],
      ['rounds', 'Rounds'],
      ['radar', 'Radar'],
      ['utility', 'Utility'],
      ['zones', 'Zones'],
      ['ai', 'AI Report'],
    ];
    const readyDemos = demos.filter((demo) => demo.status === 'done');
    const latestDemo = readyDemos[0] || demos[0] || null;
    const queue = demos.filter((demo) => ['queued', 'processing', 'done', 'error'].includes(demo.status)).slice(0, 5);
    const recentDemos = demos.slice(0, 5);
    const visibleMatches = demos.filter((demo) => {
      const query = matchSearch.trim().toLowerCase();
      if (matchStatusFilter !== 'all' && demo.status !== matchStatusFilter) return false;
      if (matchSourceFilter !== 'all' && String(demo.source || 'manual').toLowerCase() !== matchSourceFilter) return false;
      if (!query) return true;
      const haystack = [
        demo.summary?.mapName,
        demo.fileName,
        demo.source,
        demo.summary?.score?.label,
        demo.status,
      ].join(' ').toLowerCase();
      return haystack.includes(query);
    }).sort((left, right) => {
      if (matchSort === 'oldest') return new Date(left.createdAt || 0) - new Date(right.createdAt || 0);
      if (matchSort === 'map') return String(left.summary?.mapName || left.fileName || '').localeCompare(String(right.summary?.mapName || right.fileName || ''));
      return new Date(right.createdAt || 0) - new Date(left.createdAt || 0);
    });
    const score = data ? matchScore(data) : null;
    const averages = data ? buildMatchAverages(data) : {};
    const firstPlayer = data?.players?.[0] || null;
    const planName = billing?.plan?.name || 'Free';
    const usageText = usageLabel(billing);
    const usageFill = usagePercent(billing);
    const activeMap = data?.mapName || activeJob?.summary?.mapName || latestDemo?.summary?.mapName;
    const activeScore = score?.label || activeJob?.summary?.score?.label || latestDemo?.summary?.score?.label || 'No active match';
    const activeStatus = statusMeta(activeJob?.status || latestDemo?.status || '');
    const radarFocus = section === 'review' && reviewTab === 'radar';

    const statusClass = (status) => status === 'done' ? 'done' : status === 'error' ? 'error' : 'processing';

    return (
        <main className="workspace-shell">
          <aside className="workspace-sidebar">
            <div className="workspace-sidebar-main">
              <button type="button" className="workspace-brand workspace-brand-minimal" onClick={() => setSection('home')}>
                <span>S</span>
                <strong>SYNTRA</strong>
              </button>

              <nav className="workspace-nav" aria-label="Workspace navigation">
                {navItems.map(([key, label, helper]) => (
                    <button
                        type="button"
                        key={key}
                        className={section === key ? 'active' : ''}
                        onClick={() => {
                          if (key === 'zones') {
                            openZoneWorkspace();
                            return;
                          }

                          setSection(key);
                          if (key === 'matches') refreshDemos();
                        }}
                        title={helper}
                    >
                      <span className="workspace-nav-icon">
                        <SidebarIcon name={key} />
                      </span>
                      <b>{label}</b>
                    </button>
                ))}
              </nav>
            </div>

            <div className="workspace-user workspace-user-minimal">
              <div className="workspace-user-summary">
                <span className="workspace-user-avatar">{String(user.username || 'S').slice(0, 1).toUpperCase()}</span>
                <div>
                  <b>{user.username}</b>
                  <span>{planName}</span>
                </div>
              </div>
              <button type="button" className="workspace-logout-btn" onClick={logout}>
                <span className="workspace-nav-icon">
                  <SidebarIcon name="logout" />
                </span>
                <b>Logout</b>
              </button>
              <div className="workspace-version-pill">
                <span>v2.4.1</span>
                <button type="button" aria-label="Workspace settings" onClick={() => setSection('settings')}>
                  <SidebarIcon name="settings" />
                </button>
              </div>
            </div>
          </aside>

          <section className={`workspace-main ${radarFocus ? 'radar-focus' : ''}`.trim()}>
            {!radarFocus ? (
                <header className="workspace-topbar">
                  <div className="match-bar-primary">
                    <div className="active-match-chip">
                      <span>Active match</span>
                      <strong>{activeMap ? mapTitle(activeMap) : 'No demo opened'}</strong>
                    </div>
                    <div className="match-bar-score">
                      <b>{activeScore}</b>
                      <small>{sourceLabel(activeJob?.source || latestDemo?.source)}</small>
                    </div>
                    <div className="match-bar-meta">
                      <span>{fmtTimeDate(activeJob?.createdAt || latestDemo?.createdAt)}</span>
                      <span className={`status-pill ${activeStatus.tone}`}>{activeStatus.label}</span>
                    </div>
                  </div>
                  <div className="workspace-actions">
                    <button type="button" className="ghost-btn" onClick={() => setSection('integrations')}>Sync FACEIT</button>
                    <button
                        type="button"
                        className="ghost-btn"
                        disabled={!data}
                        onClick={() => {
                          if (!data) return;
                          setSection('review');
                          setReviewTab('radar');
                        }}
                    >
                      Replay radar
                    </button>
                    <button
                        type="button"
                        className="ghost-btn"
                        disabled={!data}
                        onClick={() => {
                          if (!data) return;
                          setSection('review');
                          setReviewTab('ai');
                        }}
                    >
                      Open AI report
                    </button>
                    <button type="button" className="primary-btn" onClick={openUpload}>Upload demo</button>
                  </div>
                  <button type="button" className="usage-chip" onClick={() => setSection('billing')}>
                    <span>{planName}</span>
                    <strong>{usageText}</strong>
                  </button>
                </header>
            ) : null}

            {billingNotice ? <div className="workspace-notice success">{billingNotice}</div> : null}

            <div className="workspace-body">
              {section === 'home' ? renderHome(queue, recentDemos, latestDemo, usageFill, usageText) : null}
              {section === 'matches' ? renderMatches(visibleMatches, statusClass) : null}
              {section === 'review' ? renderReview(reviewTabs, averages, statusClass) : null}
              {section === 'players' ? renderPlayers() : null}
              {section === 'zones' ? renderZones(firstPlayer) : null}
              {section === 'integrations' ? renderIntegrations() : null}
              {section === 'billing' ? renderBilling() : null}
              {section === 'settings' ? renderSettings() : null}
            </div>
          </section>
        </main>
    );
  }

  function renderHome(queue, recentDemos, latestDemo, usageFill, usageText) {
    const readyCount = demos.filter((demo) => demo.status === 'done').length;
    const processingCount = demos.filter((demo) => ['queued', 'processing'].includes(demo.status)).length;
    const errorCount = demos.filter((demo) => demo.status === 'error').length;
    const averages = data ? buildMatchAverages(data) : {};
    const signals = data ? deriveReviewSignals(data, averages).slice(0, 4) : [];

    return (
        <div className="workspace-screen">
          <section className="workspace-card home-intro workspace-command-hero">
            <div>
              <p className="eyebrow">Command center</p>
              <h1>Your CS2 review pipeline starts here.</h1>
              <p className="muted">Upload or sync demos, watch parser states, open a match workspace, then move through stats, rounds, zones, replay and AI interpretation without losing context.</p>
              <div className="pipeline-strip" aria-label="Review pipeline">
                {[
                  ['1', 'Ingest', 'Upload DEM or FACEIT sync'],
                  ['2', 'Parse', 'Track queued, processing, errors'],
                  ['3', 'Review', 'Open one match workspace'],
                  ['4', 'Interpret', 'Use zones, replay and AI'],
                ].map(([step, title, text]) => (
                    <article key={title}>
                      <span>{step}</span>
                      <b>{title}</b>
                      <small>{text}</small>
                    </article>
                ))}
              </div>
            </div>
            <div className="compact-actions">
              <button type="button" className="primary-btn" onClick={openUpload}>Upload demo</button>
              <button type="button" className="ghost-btn" onClick={() => setSection('integrations')}>Sync FACEIT</button>
              <button type="button" className="ghost-btn" disabled={!latestDemo} onClick={() => latestDemo && openDemo(latestDemo.jobId)}>
                Open latest match
              </button>
            </div>
          </section>

          <div className="workspace-grid three">
            <section className="workspace-card">
              <div className="card-head">
                <div>
                  <p className="eyebrow">Operations</p>
                  <h2>Parser queue</h2>
                </div>
                <button type="button" onClick={refreshDemos}>Refresh</button>
              </div>
              <div className="mini-list">
                {queue.length ? queue.map((demo) => (
                    <article key={demo.jobId}>
                      <div>
                        <b>{mapTitle(demo.summary?.mapName || demo.fileName || 'Demo')}</b>
                        <small>{statusMeta(demo.status).helper}</small>
                      </div>
                      <span className={`status-pill ${statusMeta(demo.status).tone}`}>{statusMeta(demo.status).label}</span>
                    </article>
                )) : <p className="muted">No active parser jobs.</p>}
              </div>
            </section>

            <section className="workspace-card">
              <div className="card-head">
                <div>
                  <p className="eyebrow">Library</p>
                  <h2>Recent matches</h2>
                </div>
                <button type="button" onClick={() => setSection('matches')}>All</button>
              </div>
              <div className="mini-list">
                {recentDemos.length ? recentDemos.map((demo) => (
                    <button type="button" key={demo.jobId} disabled={demo.status !== 'done'} onClick={() => openDemo(demo.jobId)}>
                      <div>
                        <b>{mapTitle(demo.summary?.mapName)}</b>
                        <small>{sourceLabel(demo.source)} - {fmtTimeDate(demo.createdAt)}</small>
                      </div>
                      <span>{demo.summary?.score?.label || statusMeta(demo.status).label}</span>
                    </button>
                )) : <p className="muted">Upload or sync a match to start history.</p>}
              </div>
            </section>

            <section className="workspace-card">
              <div className="card-head">
                <div>
                  <p className="eyebrow">Account health</p>
                  <h2>Usage and data</h2>
                </div>
                <span className="plan-badge">{billing?.plan?.name || 'Free'}</span>
              </div>
              <div className="workspace-chip-grid compact-metrics">
                <div className="workspace-chip-card"><span>Ready</span><b>{readyCount}</b></div>
                <div className="workspace-chip-card"><span>Processing</span><b>{processingCount}</b></div>
                <div className="workspace-chip-card"><span>Errors</span><b>{errorCount}</b></div>
              </div>
              <strong className="usage-number">{usageText}</strong>
              <div className="usage-meter"><i style={{ width: `${usageFill}%` }} /></div>
              <button type="button" className="ghost-btn full" onClick={() => setSection('billing')}>Upgrade plan</button>
            </section>
          </div>

          <section className="workspace-card last-review-card workspace-command-review">
            <div>
              <p className="eyebrow">Active match workspace</p>
              <h2>{data?.mapName ? mapTitle(data.mapName) : latestDemo ? mapTitle(latestDemo.summary?.mapName) : 'No review yet'}</h2>
              <p className="muted">
                {data ? `${matchScore(data).label} - Avg rating ${fmt(averages.rating2, 2)} - ${data.rounds?.length || 0} rounds parsed` : 'Open a parsed match to continue tactical review.'}
              </p>
              {signals.length ? (
                  <div className="signal-grid">
                    {signals.map((signal) => (
                        <button
                            type="button"
                            key={`${signal.label}-${signal.value}`}
                            onClick={() => {
                              setSection('review');
                              setReviewTab(signal.target);
                            }}
                        >
                          <span>{signal.label}</span>
                          <b>{signal.value}</b>
                          <small>{signal.action}</small>
                        </button>
                    ))}
                  </div>
              ) : null}
            </div>
            <button type="button" className="primary-btn" disabled={!data && !latestDemo} onClick={() => data ? setSection('review') : latestDemo && openDemo(latestDemo.jobId)}>
              Continue review
            </button>
          </section>

          <section className="workspace-card" id="workspace-upload">
            <UploadCard
                token={token}
                billing={billing}
                onDone={onDone}
                onUploaded={setActiveJob}
                refreshDemos={refreshDemos}
                refreshBilling={refreshBilling}
            />
          </section>
        </div>
    );
  }

  function renderMatches(matches, statusClass) {
    const statusFilters = [
      ['all', 'All'],
      ['done', 'Ready'],
      ['processing', 'Processing'],
      ['queued', 'Queued'],
      ['error', 'Errors'],
    ];
    const sourceFilters = [
      ['all', 'Any source'],
      ['manual', 'Manual'],
      ['faceit', 'FACEIT'],
    ];

    return (
        <div className="workspace-screen">
          <section className="workspace-card match-library-head">
            <div>
              <p className="eyebrow">Matches</p>
              <h1>Match library</h1>
              <p className="muted">Every uploaded or synced demo lives here with parser status, summary metrics and direct entry into the match workspace.</p>
            </div>
            <input value={matchSearch} onChange={(event) => setMatchSearch(event.target.value)} placeholder="Search map, score, source..." />
            <div className="filter-stack">
              <div className="filter-row" aria-label="Status filters">
                {statusFilters.map(([key, label]) => (
                    <button type="button" key={key} className={matchStatusFilter === key ? 'active' : ''} onClick={() => setMatchStatusFilter(key)}>
                      {label}
                    </button>
                ))}
              </div>
              <div className="filter-row" aria-label="Source filters">
                {sourceFilters.map(([key, label]) => (
                    <button type="button" key={key} className={matchSourceFilter === key ? 'active' : ''} onClick={() => setMatchSourceFilter(key)}>
                      {label}
                    </button>
                ))}
              </div>
              <select value={matchSort} onChange={(event) => setMatchSort(event.target.value)} aria-label="Sort matches">
                <option value="newest">Newest first</option>
                <option value="oldest">Oldest first</option>
                <option value="map">Map name</option>
              </select>
            </div>
          </section>

          <section className="workspace-card">
            {!matches.length ? (
                <div className="workspace-empty">
                  <h2>No matches yet</h2>
                  <p>Upload a .dem file or connect FACEIT to start building your review history.</p>
                  <div className="compact-actions">
                    <button type="button" className="primary-btn" onClick={openUpload}>Upload demo</button>
                    <button type="button" className="ghost-btn" onClick={() => setSection('integrations')}>Connect FACEIT</button>
                  </div>
                </div>
            ) : (
                <div className="workspace-table">
                  <div className="workspace-row head">
                    <span>Map</span><span>Date</span><span>Source</span><span>Score</span><span>Status</span><span>Avg rating</span><span>Avg ADR</span><span>Players</span><span>Actions</span>
                  </div>
                  {matches.map((demo) => {
                    const top = demo.summary?.topPlayers?.[0] || {};
                    return (
                        <div className="workspace-row" key={demo.jobId}>
                          <b>{mapTitle(demo.summary?.mapName)}</b>
                          <span>{fmtTimeDate(demo.createdAt)}</span>
                          <span>{sourceLabel(demo.source)}</span>
                          <span>{demo.summary?.score?.label || '-'}</span>
                          <span className={`status-pill ${statusClass(demo.status)}`}>{statusMeta(demo.status).label}</span>
                          <span>{top.rating2 ?? '-'}</span>
                          <span>{top.adr ?? '-'}</span>
                          <span>{demo.summary?.players || 0}</span>
                          <span className="row-actions">
                            <button type="button" disabled={demo.status !== 'done'} onClick={() => openDemo(demo.jobId)}>Open</button>
                            <button type="button" className="danger-btn" onClick={() => deleteDemo(demo.jobId)}>Delete</button>
                          </span>
                        </div>
                    );
                  })}
                </div>
            )}
          </section>
        </div>
    );
  }

  function renderReview(reviewTabs, averages) {
    if (reviewOpening) {
      return (
          <div className="workspace-empty">
            <h1>Opening match...</h1>
            <p>Loading parsed match data for review.</p>
          </div>
      );
    }

    if (reviewOpenError) {
      return (
          <div className="workspace-empty">
            <h1>Could not open match</h1>
            <p>{reviewOpenError}</p>
            <div className="compact-actions">
              <button type="button" className="primary-btn" onClick={() => setSection('matches')}>Back to matches</button>
              <button type="button" className="ghost-btn" onClick={openUpload}>Upload demo</button>
            </div>
          </div>
      );
    }

    if (!data) {
      return (
          <div className="workspace-empty">
            <h1>No active review</h1>
            <p>Open a parsed match from the library or upload a new demo.</p>
            <div className="compact-actions">
              <button type="button" className="primary-btn" onClick={() => setSection('matches')}>Open matches</button>
              <button type="button" className="ghost-btn" onClick={openUpload}>Upload demo</button>
            </div>
          </div>
      );
    }

    const score = matchScore(data);
    const rounds = data.rounds || [];
    const players = data.players || [];
    const signals = deriveReviewSignals(data, averages);
    const topPlayers = [...players].sort((left, right) => Number(right.rating2 || 0) - Number(left.rating2 || 0)).slice(0, 3);
    const lowPlayers = [...players].sort((left, right) => Number(left.rating2 || 0) - Number(right.rating2 || 0)).slice(0, 2);
    const zoneSummary = aggregateZones(data.zoneStatsRows || []);
    const hotZones = zoneSummary.slice(0, 3);
    const utilityLeaders = [...players]
        .sort((left, right) => Number(right.utilityDamage || 0) - Number(left.utilityDamage || 0))
        .slice(0, 5);
    const roundRows = buildRoundEventRows(data);
    const selectedRound =
        rounds.find((round, index) => Number(round.roundNum || round.round || index + 1) === Number(selectedRoundNum)) ||
        rounds[0] ||
        null;
    const selectedRoundInfo = selectedRound ? roundSummary(selectedRound, rounds.indexOf(selectedRound)) : null;
    const filteredRoundRows = roundRows.filter((round) => {
      if (roundResultFilter !== 'all' && round.winner !== roundResultFilter) return false;
      if (roundTagFilter !== 'all') {
        if (roundTagFilter === 'opening' && !round.hasOpeningKill) return false;
        if (roundTagFilter === 'swing' && !round.swingLost) return false;
        if (roundTagFilter === 'pistol' && !round.tags.includes('Pistol')) return false;
      }
      return true;
    });
    const verdictText =
        scoreTone(score.label) === 'good'
            ? 'Team A closed the match with the stronger overall conversion and cleaner frag economy.'
            : scoreTone(score.label) === 'bad'
                ? 'Team A lost the match after giving away too many unstable rounds and map-control pockets.'
                : 'The match stayed close, so the review should focus on the few swing rounds that changed momentum.';
    const suggestedRounds = filteredRoundRows.filter((round) => round.swingLost || round.tags.includes('Pistol')).slice(0, 3);
    const utilityTotal = players.reduce((sum, player) => sum + Number(player.utilityDamage || 0), 0);
    const flashTotal = players.reduce((sum, player) => sum + Number(player.enemiesFlashed || 0), 0);
    const reportReady = Boolean(data.analysis?.match || data.analysis?.matchByTeam);

    return (
        <div className="workspace-screen">
          <nav className="review-tabs">
            {reviewTabs.map(([key, label]) => (
                <button type="button" key={key} className={reviewTab === key ? 'active' : ''} onClick={() => setReviewTab(key)}>
                  {label}
                </button>
            ))}
          </nav>

          {reviewTab === 'overview' ? (
              <div className="workspace-screen">
                <section className="workspace-card overview-hero-panel">
                  <div className="overview-hero-copy">
                    <p className="eyebrow">Match verdict</p>
                    <h1>{mapTitle(data.mapName)} at a glance</h1>
                    <p className="muted">{verdictText}</p>
                    <div className="compact-actions overview-hero-actions">
                      <button type="button" className="primary-btn" onClick={() => setReviewTab('ai')}>Open AI report</button>
                      <button type="button" className="ghost-btn" onClick={() => setReviewTab('radar')}>Replay radar</button>
                    </div>
                  </div>
                  <div className="overview-hero-art" aria-hidden="true">
                    <div className="overview-device">
                      <div className="overview-device-top" />
                      <div className="overview-device-pad" />
                      <div className="overview-device-glow" />
                    </div>
                  </div>
                  <div className="overview-insights-row">
                    <p className="eyebrow">Key insights</p>
                    <div className="overview-insight-chips">
                      {signals.slice(0, 3).map((signal) => (
                          <button
                              type="button"
                              key={`${signal.label}-${signal.value}`}
                              className="overview-inline-insight"
                              onClick={() => setReviewTab(signal.target)}
                          >
                            <span>{signal.label}</span>
                            <b>{signal.value}</b>
                            <small>{signal.action}</small>
                          </button>
                      ))}
                    </div>
                  </div>
                </section>
                <div className="kpi-row review-kpi-row">
                  {[
                    ['Score', score.label],
                    ['Avg Rating', fmt(averages.rating2, 2)],
                    ['Avg ADR', fmt(averages.adr, 1)],
                    ['KAST', `${fmt(averages.kast, 1)}%`],
                    ['Opening duel WR', `${fmt(averages.openingDuelWinrate, 1)}%`],
                    ['Untraded deaths', fmt(averages.untradedDeaths, 0)],
                    ['Utility damage', fmt(averages.utilityDamage, 0)],
                  ].map(([label, value]) => <article className="workspace-kpi" key={label}><span>{label}</span><b>{value}</b></article>)}
                </div>
                <div className="workspace-grid split review-bottom-grid">
                  <section className="workspace-card review-bottom-card">
                    <div className="card-head"><h2>Round timeline</h2><button type="button" onClick={() => setReviewTab('rounds')}>Open rounds</button></div>
                    <div className="round-timeline">
                      {rounds.slice(0, 30).map((round, index) => (
                          <button
                              type="button"
                              key={round.round || round.roundNum || index}
                              className={`${roundWinnerSide(round.winner || round.winningSide) === 'ct' ? 'ct' : 't'} ${Number(selectedRoundNum) === Number(round.roundNum || round.round || index + 1) ? 'active' : ''}`.trim()}
                              onClick={() => {
                                setSelectedRoundNum(Number(round.roundNum || round.round || index + 1));
                                setReviewTab('rounds');
                              }}
                          >
                            {round.roundNum || round.round || index + 1}
                          </button>
                      ))}
                    </div>
                    <div className="overview-round-highlights">
                      {suggestedRounds.length ? suggestedRounds.map((round) => (
                          <button
                              type="button"
                              key={`suggested-${round.roundNum}`}
                              className="overview-list-row"
                              onClick={() => {
                                setSelectedRoundNum(round.roundNum);
                                setReviewTab('rounds');
                              }}
                          >
                            <b>Round {round.roundNum}</b>
                            <span>{round.reason}</span>
                            <small>{round.tags.join(' • ') || 'Review in rounds workspace'}</small>
                          </button>
                      )) : <p className="muted">No flagged swing rounds yet. Open the full rounds workspace for a broader scan.</p>}
                    </div>
                  </section>
                  <section className="workspace-card workspace-note-card review-bottom-card">
                    <p className="eyebrow">Suggested next steps</p>
                    <h2>What to inspect next</h2>
                    <ul className="insight-list compact">
                      <li>Open `Rounds` to inspect swing rounds and opening-kill conversions.</li>
                      <li>Use `Zones` to validate where map control broke and which players were involved.</li>
                      <li>Jump to `Radar Replay` once you isolate the round or zone that needs visual proof.</li>
                      <li>Use `AI Report` after the factual review to summarize the pattern, not replace it.</li>
                    </ul>
                    <div className="compact-actions">
                      <button type="button" className="ghost-btn" onClick={() => setReviewTab('zones')}>Inspect zones</button>
                      <button type="button" className="ghost-btn" onClick={() => setReviewTab('utility')}>Review utility</button>
                    </div>
                  </section>
                </div>
                <div className="workspace-grid split">
                  <section className="workspace-card">
                    <div className="card-head">
                      <h2>Key players</h2>
                      <button type="button" onClick={() => setReviewTab('players')}>Open players</button>
                    </div>
                    <div className="overview-player-list">
                      {topPlayers.map((player) => (
                          <button type="button" key={player.name} className="overview-list-row" onClick={() => setReviewTab('players')}>
                            <b>{player.name}</b>
                            <span>Rating {fmt(player.rating2, 2)} • ADR {fmt(player.adr, 1)} • KAST {fmt(player.kast, 0)}%</span>
                            <small>{fmt(player.openingKills, 0)} opening kills • {fmt(player.tradeKills, 0)} trades</small>
                          </button>
                      ))}
                      {lowPlayers.map((player) => (
                          <button type="button" key={`${player.name}-risk`} className="overview-list-row subdued" onClick={() => setReviewTab('players')}>
                            <b>{player.name}</b>
                            <span>Needs review: rating {fmt(player.rating2, 2)} • untraded {fmt(player.untradedDeaths, 0)}</span>
                            <small>Use the player detail panel to inspect sides, zones and utility impact.</small>
                          </button>
                      ))}
                    </div>
                  </section>
                  <section className="workspace-card">
                    <div className="card-head">
                      <h2>Hot zones and utility</h2>
                      <button type="button" onClick={() => setReviewTab('zones')}>Open zones</button>
                    </div>
                    <div className="overview-zone-list">
                      {hotZones.map((zone) => (
                          <button type="button" key={zone.zoneId} className="overview-list-row" onClick={() => setReviewTab('zones')}>
                            <b>{zone.zoneName}</b>
                            <span>{formatSeconds(zone.seconds)} • {zone.deaths} deaths • KD {zone.kd}</span>
                            <small>{zone.players.slice(0, 3).join(', ') || 'Review related rounds'}</small>
                          </button>
                      ))}
                    </div>
                    <div className="overview-utility-inline">
                      <article className="workspace-chip-card">
                        <span>Utility summary</span>
                        <b>{fmt(utilityTotal, 0)} damage</b>
                      </article>
                      <article className="workspace-chip-card">
                        <span>Enemies flashed</span>
                        <b>{fmt(flashTotal, 0)}</b>
                      </article>
                      <article className="workspace-chip-card">
                        <span>AI report</span>
                        <b>{reportReady ? 'Generated' : 'Not generated yet'}</b>
                      </article>
                    </div>
                  </section>
                </div>
              </div>
          ) : null}

          {reviewTab === 'players' ? (
              <div className="workspace-screen">
                <section className="workspace-card workspace-tab-intro">
                  <p className="eyebrow">Players</p>
                  <h1>Compare the roster, then open one player in context.</h1>
                  <p className="muted">This table keeps the match-level story: openings, trades, utility, impact and side split all stay connected to the same parsed demo.</p>
                </section>
                <Dashboard data={data} token={token} activeJob={activeJob} onRecalculated={(nextResult) => setData(nextResult)} />
              </div>
          ) : null}

          {reviewTab === 'rounds' ? (
              <div className="workspace-grid review-rounds-grid">
                <section className="workspace-card round-list-card">
                  <div className="card-head">
                    <div>
                      <p className="eyebrow">Round finder</p>
                      <h2>Search key rounds</h2>
                    </div>
                  </div>
                  <div className="filter-row review-filter-row">
                    <button type="button" className={roundResultFilter === 'all' ? 'active' : ''} onClick={() => setRoundResultFilter('all')}>All</button>
                    <button type="button" className={roundResultFilter === 'ct' ? 'active' : ''} onClick={() => setRoundResultFilter('ct')}>CT wins</button>
                    <button type="button" className={roundResultFilter === 't' ? 'active' : ''} onClick={() => setRoundResultFilter('t')}>T wins</button>
                    <button type="button" className={roundTagFilter === 'pistol' ? 'active' : ''} onClick={() => setRoundTagFilter(roundTagFilter === 'pistol' ? 'all' : 'pistol')}>Pistols</button>
                    <button type="button" className={roundTagFilter === 'opening' ? 'active' : ''} onClick={() => setRoundTagFilter(roundTagFilter === 'opening' ? 'all' : 'opening')}>Opening kill</button>
                    <button type="button" className={roundTagFilter === 'swing' ? 'active' : ''} onClick={() => setRoundTagFilter(roundTagFilter === 'swing' ? 'all' : 'swing')}>Lost advantage</button>
                  </div>
                  <div className="mini-list scroll">
                    {filteredRoundRows.map((item) => {
                      return (
                          <button
                              type="button"
                              key={item.roundNum}
                              className={Number(selectedRoundNum) === item.roundNum ? 'active' : ''}
                              onClick={() => setSelectedRoundNum(item.roundNum)}
                          >
                            <b>R{item.roundNum}</b>
                            <span>{item.winner.toUpperCase() || '-'} - {item.reason}</span>
                            <small>{item.tags.join(' • ') || 'Standard round'}</small>
                          </button>
                      );
                    })}
                  </div>
                </section>
                <section className="workspace-card">
                  <p className="eyebrow">Selected round</p>
                  <h2>{selectedRoundInfo ? `Round ${selectedRoundInfo.roundNum}` : 'No round selected'}</h2>
                  <p className="muted">{selectedRoundInfo ? selectedRoundInfo.reason : 'Select a round to inspect the parsed timeline.'}</p>
                  <div className="workspace-chip-grid compact-metrics">
                    <div className="workspace-chip-card"><span>Winner</span><b>{selectedRoundInfo?.winner?.toUpperCase() || '-'}</b></div>
                    <div className="workspace-chip-card"><span>Score</span><b>{selectedRoundInfo?.score || score.label}</b></div>
                    <div className="workspace-chip-card"><span>Replay frames</span><b>{data.framesByRound?.[selectedRoundInfo?.roundNum]?.length || 0}</b></div>
                  </div>
                  <div className="overview-round-highlights">
                    {(filteredRoundRows.find((round) => round.roundNum === selectedRoundInfo?.roundNum)?.tags || []).map((tag) => (
                        <span key={tag} className="analysis-fact-pill neutral"><small>Tag</small><strong>{tag}</strong></span>
                    ))}
                  </div>
                  <div className="event-timeline">{rounds.slice(0, 8).map((round, index) => {
                    const item = roundSummary(round, index);
                    return (
                        <button
                            type="button"
                            key={round.round || round.roundNum || index}
                            className={Number(selectedRoundNum) === item.roundNum ? 'active' : ''}
                            onClick={() => setSelectedRoundNum(item.roundNum)}
                        >
                          R{item.roundNum}
                        </button>
                    );
                  })}</div>
                </section>
                <section className="workspace-card">
                  <p className="eyebrow">Round actions</p>
                  <h2>Bridge facts into replay and interpretation</h2>
                  <button type="button" className="primary-btn full" onClick={() => setReviewTab('radar')}>Open in radar replay</button>
                  <button type="button" className="ghost-btn full" onClick={() => setReviewTab('ai')}>Use facts in AI layer</button>
                  <p className="muted">Use this page to narrow the review surface first. Once the round is isolated, radar gives spatial proof and AI helps summarize the verified pattern.</p>
                </section>
              </div>
          ) : null}

          {reviewTab === 'radar' ? (
              planKey(billing) === 'free' ? (
                  <UpgradePanel title="Radar replay starts with Starter" text="Starter unlocks interactive round replay, speed controls, trails and grenade paths." requiredPlan="starter" onUpgrade={startUpgrade} />
              ) : <Radar data={data} activeJob={activeJob} />
          ) : null}

          {reviewTab === 'utility' ? renderUtility(players) : null}
          {reviewTab === 'zones' ? renderReviewZones(players[0]) : null}
          {reviewTab === 'ai' ? (
              <AnalysisTab token={token} activeJob={activeJob} data={data} billing={billing} onUpgrade={startUpgrade} />
          ) : null}
        </div>
    );
  }

  function renderUtility(players) {
    const sortedByDamage = [...players].sort((left, right) => Number(right.utilityDamage || 0) - Number(left.utilityDamage || 0));
    const summary = {
      utilityDamage: players.reduce((sum, player) => sum + Number(player.utilityDamage || 0), 0),
      flashAssists: players.reduce((sum, player) => sum + Number(player.flashAssists || 0), 0),
      enemiesFlashed: players.reduce((sum, player) => sum + Number(player.enemiesFlashed || 0), 0),
      blindTime: players.reduce((sum, player) => sum + Number(player.enemyFlashDuration || 0), 0),
      heDamage: players.reduce((sum, player) => sum + Number(player.heDamage || 0), 0),
      molotovDamage: players.reduce((sum, player) => sum + Number(player.molotovDamage || 0), 0),
    };
    const bestUtilityPlayer = sortedByDamage[0];
    const lowestUtilityPlayer = [...sortedByDamage].reverse()[0];

    return (
        <div className="workspace-screen">
          <section className="workspace-card workspace-tab-intro">
            <p className="eyebrow">Utility value</p>
            <h1>Measure whether grenades created value or just consumed inventory.</h1>
            <p className="muted">Utility should explain space, damage and conversion. This page keeps the same parsed facts but frames them as coaching signals.</p>
          </section>
          <div className="kpi-row utility-kpi-row">
            {[
              ['Utility damage', fmt(summary.utilityDamage, 0), 'Raw HE + molotov + explosive output'],
              ['Flash assists', fmt(summary.flashAssists, 0), 'Direct round value created by flashes'],
              ['Enemies flashed', fmt(summary.enemiesFlashed, 0), 'How often flashes connected'],
              ['Blind time', `${fmt(summary.blindTime, 1)}s`, 'Average team flash impact over the match'],
              ['HE damage', fmt(summary.heDamage, 0), 'Pure HE contribution'],
              ['Molotov damage', fmt(summary.molotovDamage, 0), 'Space denial and burn value'],
            ].map(([label, value, helper]) => (
                <article className="workspace-kpi" key={label}>
                  <span>{label}</span>
                  <b>{value}</b>
                  <small>{helper}</small>
                </article>
            ))}
          </div>
          <div className="workspace-grid split">
            <section className="workspace-card">
              <div className="card-head">
                <h2>Utility by player</h2>
                <button type="button" onClick={() => setReviewTab('players')}>Open players</button>
              </div>
              <div className="bar-list utility-bar-list">
                {sortedByDamage.slice(0, 5).map((player, index) => {
                  const value = Number(player.utilityDamage || 0);
                  return (
                      <div key={`utility-damage-${player.name || index}`}>
                        <span>{player.name || `Player ${index + 1}`}</span>
                        <i style={{ width: `${Math.min(100, Math.max(12, value / Math.max(1, summary.utilityDamage) * 100))}%` }} />
                        <b>{fmt(value, 0)}</b>
                      </div>
                  );
                })}
              </div>
              <div className="utility-summary-notes">
                <article className="workspace-chip-card">
                  <span>Best utility player</span>
                  <b>{bestUtilityPlayer ? `${bestUtilityPlayer.name} • ${fmt(bestUtilityPlayer.utilityDamage, 0)} damage` : '-'}</b>
                </article>
                <article className="workspace-chip-card">
                  <span>Review candidate</span>
                  <b>{lowestUtilityPlayer ? `${lowestUtilityPlayer.name} • ${fmt(lowestUtilityPlayer.utilityDamage, 0)} damage` : '-'}</b>
                </article>
              </div>
            </section>
            <section className="workspace-card">
              <div className="card-head">
                <h2>Utility usage notes</h2>
                <button type="button" onClick={() => setReviewTab('radar')}>Replay utility on radar</button>
              </div>
              <div className="overview-player-list">
                {players.slice(0, 6).map((player) => (
                    <article key={`utility-row-${player.name}`} className="overview-list-row static">
                      <b>{player.name}</b>
                      <span>{fmt(player.enemiesFlashed, 0)} enemies flashed • {fmt(player.flashAssists, 0)} flash assists • {fmt(player.enemyFlashDuration, 1)}s blind time</span>
                      <small>HE {fmt(player.heDamage, 0)} • Molotov {fmt(player.molotovDamage, 0)} • Throws {fmt(player.utilityThrows, 0)}</small>
                    </article>
                ))}
              </div>
              <p className="muted">Use the player table for exact comparison, then confirm the timing and spacing in radar.</p>
            </section>
          </div>
        </div>
    );
  }

  function renderReviewZones(player) {
    const selectedPlayerRows = (data?.zoneStatsRows || []).filter((row) => !player?.name || row.player === player.name);
    const hotZones = aggregateZones(selectedPlayerRows).slice(0, 4);

    return (
        <div className="workspace-screen zone-workspace-screen">
          <section className="workspace-card review-zone-toolbar">
            <div>
              <p className="eyebrow">Zone review</p>
              <h2>Inspect where map control broke, duels failed and rotations arrived too late.</h2>
            </div>
            <div className="compact-actions">
              <button type="button" className="primary-btn" onClick={openZoneWorkspace}>Open full zone workspace</button>
            </div>
          </section>
          <div className="workspace-grid split">
            <section className="workspace-card">
              <div className="card-head">
                <h2>Top zones to inspect</h2>
                <button type="button" onClick={() => setReviewTab('rounds')}>Watch related rounds</button>
              </div>
              <div className="overview-zone-list">
                {hotZones.map((zone) => (
                    <article key={zone.zoneId} className="overview-list-row static">
                      <b>{zone.zoneName}</b>
                      <span>{formatSeconds(zone.seconds)} • {zone.visits} visits • {zone.deaths} deaths • KD {zone.kd}</span>
                      <small>{zone.roundList.slice(0, 5).map((round) => `R${round}`).join(' • ') || 'No rounds tagged'}</small>
                    </article>
                ))}
              </div>
            </section>
            <section className="workspace-card">
              <div className="card-head">
                <h2>What to look for</h2>
                <button type="button" onClick={() => setReviewTab('radar')}>Replay from radar</button>
              </div>
              <ul className="insight-list compact">
                <li>Start with `Deaths` and `KD` to find repeated collapse areas before checking time spent.</li>
                <li>Use round linkage to confirm whether the problem is a setup issue or a one-off duel loss.</li>
                <li>Compare player involvement before turning the zone into an AI conclusion.</li>
              </ul>
            </section>
          </div>
          <ZoneAnalytics data={data} player={player} />
        </div>
    );
  }

  function renderPlayers() {
    return (
        <div className="workspace-screen players-profile-screen">
          <section className="workspace-card">
            <p className="eyebrow">Players</p>
            <h1>Player profile and progress</h1>
            <p className="muted">Account stats, progress windows, recent matches and trend cards.</p>
          </section>
          <AccountStatsTab token={token} />
        </div>
    );
  }

  function renderZones(firstPlayer) {
    const hasSavedReviewJob = Boolean(savedReviewJobId || readActiveReviewJobId());
    const isRestoringSelectedMatch = !data && (reviewOpening || hasSavedReviewJob);

    return (
        <div className="workspace-screen zone-workspace-screen">
          <section className="workspace-card workspace-feature-hero">
            <div>
              <p className="eyebrow">Zones</p>
              <h1>Turn map control into something you can actually review.</h1>
              <p className="muted">Use heatmaps to spot where fights happen, then jump into custom zone editing when you want your own tactical landmarks.</p>
            </div>
            <div className="workspace-chip-grid">
              <div className="workspace-chip-card">
                <span>Heatmaps</span>
                <b>Live from parsed rounds</b>
              </div>
              <div className="workspace-chip-card">
                <span>Selected player</span>
                <b>{firstPlayer?.name || 'No player loaded'}</b>
              </div>
              <div className="workspace-chip-card">
                <span>Custom zones</span>
                <b>{featureEnabled(billing, 'customZones') ? 'Enabled' : 'Pro only'}</b>
              </div>
            </div>
          </section>
          {isRestoringSelectedMatch ? <p className="muted">Opening selected match...</p> : null}
          {reviewOpenError && !data ? <p className="error">{reviewOpenError}</p> : null}
          {data ? <ZoneAnalytics data={data} player={firstPlayer} /> : (!isRestoringSelectedMatch ? <p className="muted">Open a reviewed match to preview zones with real data.</p> : null)}
          {featureEnabled(billing, 'customZones') ? (
              data ? (
                  <ZoneEditor token={token} data={data} />
              ) : (
                  <section className="empty-state compact">
                    <h2>Zone Editor</h2>
                    <p>{isRestoringSelectedMatch ? 'Завантажую вибрану демку для редактора зон...' : 'Спочатку відкрий parsed match з Matches або Review.'}</p>
                  </section>
              )
          ) : (
              <UpgradePanel title="Custom zones are Pro" text="You can view heatmaps now. Saving custom polygons and templates is available on Pro." requiredPlan="pro" onUpgrade={startUpgrade} />
          )}
        </div>
    );
  }

  function renderIntegrations() {
    return (
        <div className="workspace-screen">
          <section className="workspace-card">
            <p className="eyebrow">Integrations</p>
            <h1>FACEIT sync</h1>
            <p className="muted">Connect FACEIT, import recent matches and track download / parsing status in one place.</p>
          </section>
          <FaceitCard token={token} billing={billing} refreshDemos={refreshDemos} refreshBilling={refreshBilling} onUpgrade={startUpgrade} />
        </div>
    );
  }

  function renderBilling() {
    return (
        <div className="workspace-screen">
          <section className="workspace-card">
            <p className="eyebrow">Billing</p>
            <h1>Plan, usage and upgrades</h1>
            <p className="muted">Free: 30 demos/month. Starter: 150 demos/month, FACEIT and radar. Pro: unlimited demos, AI and custom zones.</p>
          </section>
          <BillingPanel token={token} billing={billing} onBillingChange={setBilling} />
        </div>
    );
  }

  function renderSettings() {
    return (
        <div className="workspace-screen">
          <section className="workspace-card">
            <p className="eyebrow">Settings</p>
            <h1>Account and parser defaults</h1>
            <div className="settings-list">
              <label><span>Username</span><input value={user.username} readOnly /></label>
              <label><span>Default tick step</span><input value="32" readOnly /></label>
              <label><span>Parser mode</span><input value="Balanced" readOnly /></label>
            </div>
            <button type="button" className="danger-btn" onClick={logout}>Logout</button>
          </section>
        </div>
    );
  }

  if (!authChecked || (token && !user) || (!token && pathname?.startsWith('/app'))) {
    return <RouteLoading />;
  }

  return renderWorkspace();
}
