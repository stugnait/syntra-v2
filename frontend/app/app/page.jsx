'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import ZoneEditor from "../components/ZoneEditor";

const API = process.env.NEXT_PUBLIC_API_URL || '';
const CANVAS_SIZE = 1024;
const EMPTY_CALIBRATION = { imageCrop: null, offset: { x: 0, y: 0 }, zoom: 1 };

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

function nadeColor(type) {
  const t = String(type || '').toLowerCase();
  if (t.includes('smoke')) return '#9fb0c7';
  if (t.includes('flash')) return '#fff2a8';
  if (t.includes('molotov') || t.includes('incendiary')) return '#ff6f3c';
  if (t.includes('he')) return '#7ee787';
  return '#d6d6d6';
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

function killfeedForTick(data, selectedRound, playbackTick) {
  return (data?.events?.kills || [])
      .filter((row) => eventRound(row) === Number(selectedRound) && eventTick(row) <= Number(playbackTick || 0))
      .sort((a, b) => eventTick(b) - eventTick(a))
      .slice(0, 5)
      .map((row) => ({
        tick: eventTick(row),
        attacker: eventName(row, 'attacker_name', 'attacker', 'attackerName') || 'Unknown',
        victim: eventName(row, 'user_name', 'victim_name', 'victim', 'victimName', 'player_name') || 'Unknown',
        weapon: shortWeaponName(row.weapon || row.weapon_name || row.weaponName) || 'kill',
        headshot: Boolean(row.headshot || row.is_headshot || row.head_shot),
      }));
}

function weaponFiresForTick(data, selectedRound, playbackTick, tickrate) {
  const windowTicks = Math.max(4, tickrate * 0.22);
  return (data?.events?.weaponFires || [])
      .filter((row) => {
        const tick = eventTick(row);
        return eventRound(row) === Number(selectedRound) &&
            tick <= Number(playbackTick || 0) &&
            tick >= Number(playbackTick || 0) - windowTicks;
      })
      .slice(-36);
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
    return acc;
  }, { kills: 0, deaths: 0, damage: 0, rating2: 0, kast: 0 });

  return {
    kd: Number((totals.kills / Math.max(1, totals.deaths)).toFixed(2)),
    adr: Number((totals.damage / Math.max(1, players.length) / rounds).toFixed(1)),
    rating2: Number((totals.rating2 / Math.max(1, players.length)).toFixed(2)),
    kast: Number((totals.kast / Math.max(1, players.length)).toFixed(1)),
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

function drawPlayer(ctx, player, projected) {
  const color = sideColor(player.side);
  const alive = player.health > 0 && player.isAlive !== false;

  ctx.save();
  ctx.translate(projected.x, projected.y);
  ctx.globalAlpha = alive ? 1 : 0.35;
  ctx.rotate((num(player.yaw) * Math.PI) / 180);

  ctx.beginPath();
  ctx.moveTo(15, 0);
  ctx.lineTo(2, -7);
  ctx.lineTo(2, 7);
  ctx.closePath();
  ctx.fillStyle = color;
  ctx.fill();

  ctx.restore();

  ctx.beginPath();
  ctx.arc(projected.x, projected.y, 9, 0, Math.PI * 2);
  ctx.fillStyle = color;
  ctx.fill();
  ctx.lineWidth = 2;
  ctx.strokeStyle = 'rgba(0,0,0,0.7)';
  ctx.stroke();

  const hp = clamp(Number(player.health) || 0, 0, 100);
  ctx.fillStyle = 'rgba(0,0,0,0.65)';
  ctx.fillRect(projected.x - 16, projected.y + 13, 32, 5);

  ctx.fillStyle = hp > 50 ? '#7ee787' : hp > 20 ? '#ffd166' : '#ff6b6b';
  ctx.fillRect(projected.x - 16, projected.y + 13, 32 * (hp / 100), 5);

  ctx.fillStyle = 'rgba(255,255,255,0.96)';
  ctx.font = '12px Inter, system-ui';
  ctx.textAlign = 'center';
  ctx.fillText(String(player.name || 'Player').slice(0, 14), projected.x, projected.y - 14);

  const weapon = shortWeaponName(player.activeWeapon || player.active_weapon_name || player.weapon);
  if (weapon) {
    const width = Math.min(76, Math.max(36, weapon.length * 6 + 14));
    ctx.fillStyle = 'rgba(0,0,0,0.68)';
    ctx.fillRect(projected.x - width / 2, projected.y + 22, width, 17);

    ctx.fillStyle = nadeColor(weapon);
    ctx.font = '10px Inter, system-ui';
    ctx.textAlign = 'center';
    ctx.fillText(weapon, projected.x, projected.y + 34);
  }

  if (player.zoneName && player.zoneName !== 'Unknown') {
    ctx.fillStyle = 'rgba(0,0,0,0.62)';
    ctx.fillRect(projected.x - 42, projected.y + (weapon ? 42 : 22), 84, 18);

    ctx.fillStyle = player.zoneColor || 'rgba(255,255,255,0.9)';
    ctx.font = '11px Inter, system-ui';
    ctx.textAlign = 'center';
    ctx.fillText(String(player.zoneName).slice(0, 14), projected.x, projected.y + (weapon ? 55 : 35));
  }
}

function drawGrenadeTrajectory(ctx, track, playbackTick, projectToScreen, viewState = createDefaultViewState()) {
  const detonationTick = Number(
      track.endTick ||
      track.startTick ||
      track.points?.[track.points?.length - 1]?.tick ||
      0
  );

  const inAir = playbackTick < detonationTick;
  const visibleUntil = inAir ? playbackTick : detonationTick;

  const visiblePoints = (track.points || []).filter(
      (point) => Number(point.tick || 0) <= visibleUntil
  );

  if (visiblePoints.length < 1) return null;

  const color = nadeColor(track.type);

  if (visiblePoints.length >= 2) {
    ctx.save();
    ctx.beginPath();

    visiblePoints.forEach((point, index) => {
      const projected = projectToScreen(point.x, point.y);
      if (index === 0) ctx.moveTo(projected.x, projected.y);
      else ctx.lineTo(projected.x, projected.y);
    });

    ctx.setLineDash([8, 6]);
    ctx.lineWidth = Math.max(2, 2.5 * viewState.zoom);
    ctx.strokeStyle = `${color}cc`;
    ctx.stroke();
    ctx.restore();

    ctx.save();
    for (let i = 0; i < visiblePoints.length; i += 3) {
      const point = visiblePoints[i];
      const projected = projectToScreen(point.x, point.y);

      ctx.beginPath();
      ctx.arc(projected.x, projected.y, Math.max(1.8, 2.2 * viewState.zoom), 0, Math.PI * 2);
      ctx.fillStyle = `${color}aa`;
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
    ctx.fillStyle = color;
    ctx.fill();

    ctx.beginPath();
    ctx.arc(lastProjected.x, lastProjected.y, Math.max(9, 10 * viewState.zoom), 0, Math.PI * 2);
    ctx.strokeStyle = `${color}77`;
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
      ctx.strokeStyle = `${color}cc`;
      ctx.lineWidth = Math.max(2, 2.2 * viewState.zoom);
      ctx.stroke();
    }

    ctx.restore();
  }

  return inAir ? lastProjected : null;
}

function drawSmokeEffect(ctx, center, progress, zoom) {
  const radius = (18 + progress * 30) * zoom;

  const gradient = ctx.createRadialGradient(center.x, center.y, radius * 0.18, center.x, center.y, radius);
  gradient.addColorStop(0, 'rgba(200,210,220,0.36)');
  gradient.addColorStop(0.55, 'rgba(150,160,170,0.26)');
  gradient.addColorStop(1, 'rgba(80,90,100,0.06)');

  ctx.beginPath();
  ctx.arc(center.x, center.y, radius, 0, Math.PI * 2);
  ctx.fillStyle = gradient;
  ctx.fill();

  ctx.beginPath();
  ctx.arc(center.x, center.y, radius * 0.82, 0, Math.PI * 2);
  ctx.strokeStyle = 'rgba(220,228,236,0.28)';
  ctx.lineWidth = Math.max(1.5, 2 * zoom);
  ctx.stroke();
}

function drawMolotovEffect(ctx, center, progress, zoom) {
  const baseRadius = (16 + progress * 14) * zoom;

  const outer = ctx.createRadialGradient(center.x, center.y, 2, center.x, center.y, baseRadius * 1.35);
  outer.addColorStop(0, 'rgba(255,220,120,0.42)');
  outer.addColorStop(0.45, 'rgba(255,120,40,0.34)');
  outer.addColorStop(1, 'rgba(255,60,0,0.05)');

  ctx.beginPath();
  ctx.arc(center.x, center.y, baseRadius * 1.35, 0, Math.PI * 2);
  ctx.fillStyle = outer;
  ctx.fill();

  const flames = 6;
  for (let i = 0; i < flames; i += 1) {
    const angle = (Math.PI * 2 * i) / flames + progress * 1.6;
    const fx = center.x + Math.cos(angle) * baseRadius * 0.4;
    const fy = center.y + Math.sin(angle) * baseRadius * 0.4;
    const flameRadius = (5 + (i % 3) * 2 + progress * 4) * zoom;

    const flame = ctx.createRadialGradient(fx, fy, 1, fx, fy, flameRadius);
    flame.addColorStop(0, 'rgba(255,244,180,0.9)');
    flame.addColorStop(0.45, 'rgba(255,170,40,0.72)');
    flame.addColorStop(1, 'rgba(255,80,0,0.08)');

    ctx.beginPath();
    ctx.arc(fx, fy, flameRadius, 0, Math.PI * 2);
    ctx.fillStyle = flame;
    ctx.fill();
  }

  ctx.beginPath();
  ctx.arc(center.x, center.y, baseRadius * 0.95, 0, Math.PI * 2);
  ctx.strokeStyle = 'rgba(255,180,70,0.44)';
  ctx.lineWidth = Math.max(1.5, 2.2 * zoom);
  ctx.stroke();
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
  const radius = (10 + ageRatio * 42) * zoom;

  const flash = ctx.createRadialGradient(center.x, center.y, 0, center.x, center.y, radius);
  flash.addColorStop(0, `rgba(255, 249, 196, ${0.95 * (1 - ageRatio)})`);
  flash.addColorStop(0.45, `rgba(255, 241, 160, ${0.55 * (1 - ageRatio)})`);
  flash.addColorStop(1, 'rgba(255, 241, 160, 0.02)');

  ctx.beginPath();
  ctx.arc(center.x, center.y, radius, 0, Math.PI * 2);
  ctx.fillStyle = flash;
  ctx.fill();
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

  if (type.includes('smoke')) {
    drawSmokeEffect(ctx, center, Math.min(1, progress * 1.4), viewState.zoom);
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

function drawBulletTracers(ctx, shots, frame, projectToScreen, viewState) {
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

    const start = projectToScreen(x, y);
    const radians = (yaw * Math.PI) / 180;
    const length = 420 * viewState.zoom;
    const end = {
      x: start.x + Math.cos(radians) * length,
      y: start.y + Math.sin(radians) * length,
    };

    ctx.save();
    ctx.beginPath();
    ctx.moveTo(start.x, start.y);
    ctx.lineTo(end.x, end.y);
    ctx.strokeStyle = 'rgba(255, 236, 153, 0.72)';
    ctx.lineWidth = Math.max(1.25, 1.8 * viewState.zoom);
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(start.x, start.y, Math.max(2, 2.5 * viewState.zoom), 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(255, 236, 153, 0.95)';
    ctx.fill();
    ctx.restore();
  }
}

function DemoCanvas({
                      data,
                      selectedRound,
                      playbackTick,
                      showTrails,
                      showGrenades,
                      mapCalibration,
                      viewState,
                      currentScore,
                    }) {
  const canvasRef = useRef(null);
  const mapSrc = data?.hasMapImage ? `${API}/api/maps/${data.mapName}/` : null;
  const image = useImage(mapSrc);
  const roundFrames = data?.framesByRound?.[selectedRound] || [];
  const roundGrenades = data?.grenadesByRound?.[selectedRound] || [];
  const tickrate = Math.max(1, Number(data?.tickrate || 64));
  const frame = getRealtimeFrame(roundFrames, playbackTick);
  const weaponFires = weaponFiresForTick(data, selectedRound, playbackTick, tickrate);
  const calibration = normalizeCalibration(mapCalibration, image);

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
        const lastVisible = drawGrenadeTrajectory(ctx, track, playbackTick, projectToScreen, viewState);

        if (lastVisible) {
          ctx.beginPath();
          ctx.arc(lastVisible.x, lastVisible.y, Math.max(4, 5 * viewState.zoom), 0, Math.PI * 2);
          ctx.fillStyle = nadeColor(track.type);
          ctx.fill();

          ctx.beginPath();
          ctx.arc(lastVisible.x, lastVisible.y, Math.max(7, 8 * viewState.zoom), 0, Math.PI * 2);
          ctx.strokeStyle = `${nadeColor(track.type)}88`;
          ctx.lineWidth = 1.5;
          ctx.stroke();
        }

        drawGrenadeEffect(ctx, track, playbackTick, tickrate, projectToScreen, viewState);
      }
    }

    drawBulletTracers(ctx, weaponFires, frame, projectToScreen, viewState);

    for (const player of frame.players || []) {
      drawPlayer(ctx, player, projectToScreen(player.x, player.y));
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
        `zoom ${viewState.zoom.toFixed(2)}x - scroll = zoom - trails ${showTrails ? 'on' : 'off'} - grenades ${showGrenades ? 'on' : 'off'}`,
        28,
        CANVAS_SIZE - 20
    );
  }, [
    data,
    selectedRound,
    playbackTick,
    showTrails,
    showGrenades,
    image,
    roundFrames,
    roundGrenades,
    weaponFires,
    mapCalibration,
    viewState,
    currentScore,
  ]);

  return <canvas className="map-canvas" ref={canvasRef} width={CANVAS_SIZE} height={CANVAS_SIZE} />;
}

async function apiRequest(path, { token, method = 'GET', body, headers = {} } = {}) {
  const response = await fetch(`${API}${path}`, {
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
  const [file, setFile] = useState(null);
  const [tickStep, setTickStep] = useState(64);
  const [job, setJob] = useState(null);
  const [error, setError] = useState('');
  const isLoading = job && ['queued', 'processing'].includes(job.status);
  const remaining = billing?.usage?.demosRemaining;
  const uploadBlocked = remaining === 0 && !billing?.features?.unlimitedDemos;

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
      const payload = await apiRequest('/api/demos/upload/', {
        token,
        method: 'POST',
        body: formData,
      });

      setJob(payload);
      onUploaded?.(payload);
      refreshDemos?.();
      refreshBilling?.();
    } catch (exc) {
      setError(exc.message);
    }
  }

  useEffect(() => {
    if (!job?.jobId || !['queued', 'processing'].includes(job.status)) return;

    const timer = window.setInterval(async () => {
      try {
        const payload = await apiRequest(`/api/demos/${job.jobId}/status/`, { token });
        setJob(payload);

        if (payload.status === 'done') {
          onDone(payload.result, payload);
          refreshDemos?.();
          refreshBilling?.();
        }

        if (payload.status === 'error') {
          setError(payload.errorMessage || 'Parse failed');
          refreshDemos?.();
        }
      } catch (exc) {
        setError(exc.message);
      }
    }, 900);

    return () => window.clearInterval(timer);
  }, [job?.jobId, job?.status, token, onDone, refreshDemos, refreshBilling]);

  return (
      <form className="upload-card" onSubmit={upload}>
        <p className="eyebrow">Upload</p>
        <h1>Upload demo</h1>
        <div className="limit-note">
          <span>{usageLabel(billing)}</span>
          <b>{billing?.plan?.name || 'Free'}</b>
        </div>
        <p className="muted">The file is saved to your account and appears in Matches after parsing.</p>

        <label className="file-box">
          <input type="file" accept=".dem" onChange={(event) => setFile(event.target.files?.[0] || null)} />
          <span>{file ? file.name : 'Вибрати .dem файл'}</span>
        </label>

        <label className="field">
          <span>Tick step для радару</span>
          <select value={tickStep} onChange={(event) => setTickStep(Number(event.target.value))} disabled={isLoading}>
            <option value={32}>32 - плавніше, важче</option>
            <option value={64}>64 - нормальний MVP режим</option>
            <option value={128}>128 - легше, менш плавно</option>
          </select>
        </label>

        <button className="primary" disabled={isLoading || uploadBlocked} type="submit">
          {isLoading ? 'Парситься...' : 'Upload & parse'}
        </button>

        {isLoading ? (
            <div className="loader-box">
              <div className="loader-row">
                <b>{job.progress}%</b>
                <span>{job.stage}</span>
              </div>
              <div className="progress">
                <i style={{ width: `${job.progress || 5}%` }} />
              </div>
            </div>
        ) : null}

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
            ['overview', 'Основные'],
            ['aim', 'Аим'],
            ['grenades', 'Гранаты'],
            ['fun', 'Фан-метрики'],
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
          {renderTeam('Соперники', opponentScore > myScore ? 'WIN' : 'LOSS', teams.opponents)}
          {renderTeam('Моя команда', myScore > opponentScore ? 'WIN' : 'LOSS', teams.team)}
        </div>

        {player ? (
            <section className="match-comparison">
              <h2>Сравнение этого матча со средними показателями</h2>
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

function Radar({ data, activeJob }) {
  const [selectedRound, setSelectedRound] = useState(1);
  const [playbackTick, setPlaybackTick] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState(1);
  const [showTrails, setShowTrails] = useState(true);
  const [showGrenades, setShowGrenades] = useState(true);
  const [viewState, setViewState] = useState(createDefaultViewState());
  const [povPlayer, setPovPlayer] = useState(defaultPlayerName(data, activeJob));

  const advancingRoundRef = useRef(false);

  const rounds = data?.rounds || [];
  const roundNumbers = useMemo(
      () => rounds.map((round) => Number(round.roundNum)).filter(Boolean),
      [rounds]
  );

  const frames = data?.framesByRound?.[selectedRound] || [];
  const tickrate = Math.max(1, Number(data?.tickrate || 64));
  const { startTick, endTick } = getTickBounds(frames);
  const selectedRoundData = rounds.find((round) => Number(round.roundNum) === Number(selectedRound)) || null;
  const currentScore =
      fallbackScoreForRoundTick(data, selectedRound, playbackTick) ||
      scoreForRoundTick(selectedRoundData, playbackTick) ||
      data?.score ||
      matchScore(data);
  const killfeed = useMemo(
      () => killfeedForTick(data, selectedRound, playbackTick),
      [data, selectedRound, playbackTick]
  );
  const povTeam = teamKeyForPlayer(data, povPlayer);
  const opponentTeam = povTeam === 'team_a' ? 'team_b' : 'team_a';
  const myScore = Number(currentScore?.[povTeam] ?? (povTeam === 'team_a' ? currentScore?.team_a ?? currentScore?.ct : currentScore?.team_b ?? currentScore?.t) ?? 0);
  const opponentScore = Number(currentScore?.[opponentTeam] ?? (opponentTeam === 'team_a' ? currentScore?.team_a ?? currentScore?.ct : currentScore?.team_b ?? currentScore?.t) ?? 0);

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
    setViewState(createDefaultViewState());
    setPovPlayer(defaultPlayerName(data, activeJob));
    advancingRoundRef.current = false;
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

      return {
        zoom: nextZoom,
        panX: mouseX - worldX * nextZoom,
        panY: mouseY - worldY * nextZoom,
      };
    });
  }

  function resetZoom() {
    setViewState(createDefaultViewState());
  }

  if (!data) {
    return <Empty title="Radar" text="Спочатку завантаж або відкрий демку з Demos." />;
  }

  return (
      <div className="radar-layout">
        <aside className="round-sidebar panel">
          <div className="panel-title">
            <h2>Раунди</h2>
          </div>

          <div className="round-list">
            {rounds.map((round) => (
                <button
                    key={round.roundNum}
                    className={round.roundNum === Number(selectedRound) ? 'round active' : 'round'}
                    onClick={() => changeRound(round.roundNum)}
                >
                  <span>R{round.roundNum}</span>
                  <b>{round.scoreAfter?.label || round.winnerTeam || round.winner || '-'}</b>
                  <small>{round.winnerTeam || round.winner || round.reason || ''}</small>
                </button>
            ))}
          </div>
        </aside>

        <section className="viewer">
          <div className="topbar">
            <div>
              <p className="eyebrow">Radar replay</p>
              <h2>Round {selectedRound}</h2>
              <p className="muted small">
                {data.mapName} - score: {currentScore?.label || '-'} - frames: {frames.length} - tickrate: {tickrate}
              </p>
            </div>

            <div className="toggles">
              <label>
                <span>POV</span>
                <select value={povPlayer} onChange={(event) => setPovPlayer(event.target.value)}>
                  {(data.players || []).map((player) => (
                      <option key={player.steamId || player.name} value={player.name}>{player.name}</option>
                  ))}
                </select>
              </label>

              <label>
                <input
                    type="checkbox"
                    checked={showTrails}
                    onChange={(event) => setShowTrails(event.target.checked)}
                />
                trails
              </label>

              <label>
                <input
                    type="checkbox"
                    checked={showGrenades}
                    onChange={(event) => setShowGrenades(event.target.checked)}
                />
                grenades
              </label>
            </div>
          </div>

          <div className="radar-toolbar">
            <div className="radar-hints">
              <span>Wheel = zoom map</span>
              <span>Ніки не масштабуются</span>
              <span>Після кінця раунду плеєр піде далі автоматично</span>
            </div>

            <button type="button" onClick={resetZoom}>
              Reset zoom
            </button>
          </div>

          <div className="canvas-wrap zoomable" onWheel={handleWheel}>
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

            <div className="radar-scorebug">
              <span>Opp</span>
              <strong>{opponentScore}</strong>
              <b>:</b>
              <strong>{myScore}</strong>
              <span>My</span>
            </div>

            <div className="killfeed">
              {killfeed.length ? killfeed.map((kill, index) => (
                  <div key={`${kill.tick}-${kill.attacker}-${kill.victim}-${index}`}>
                    <span>{shortName(kill.attacker, 12)}</span>
                    <b>{kill.weapon}{kill.headshot ? ' HS' : ''}</b>
                    <span>{shortName(kill.victim, 12)}</span>
                  </div>
              )) : <div><span>No kills yet</span></div>}
            </div>

            <div className="canvas-legend">
              <span><i className="legend-dot ct" /> CT</span>
              <span><i className="legend-dot t" /> T</span>
              <span><i className="legend-dot smoke" /> smoke</span>
              <span><i className="legend-dot molotov" /> molotov</span>
              <span><i className="legend-dot flash" /> flash</span>
              <span><i className="legend-dot he" /> HE</span>
            </div>
          </div>

          <div className="controls">
            <button
                className="play"
                onClick={() => setPlaying((value) => !value)}
                disabled={!frames.length}
            >
              {playing ? 'Pause' : 'Play'}
            </button>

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

            <select value={speed} onChange={(event) => setSpeed(Number(event.target.value))}>
              <option value={0.5}>0.5x</option>
              <option value={1}>1x</option>
              <option value={2}>2x</option>
              <option value={4}>4x</option>
            </select>
          </div>
        </section>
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
    return <Empty title="Analysis" text="Спочатку завантаж або відкрий демку з Demos." />;
  }

  return (
      <div className="analysis-layout">
        <section className="panel analysis-panel">
          <div className="panel-title">
            <div>
              <p className="eyebrow">Match analysis</p>
              <h2>Чому програли і ключовий раунд</h2>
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

          {matchAnalysis?.text ? (
              <article className="analysis-text">
                {String(matchAnalysis.text).split('\n').map((line, index) => (
                    line.trim() ? <p key={index}>{line}</p> : <br key={index} />
                ))}
              </article>
          ) : (
              <div className="analysis-empty">
                <b>Матч ще не проаналізований</b>
                <p>
                  Натисни Generate - backend збере факти по демці і згенерує живий текст:
                  чому програли, де переломний раунд, які основні проблеми.
                </p>
              </div>
          )}

          {matchAnalysis?.facts ? (
              <details className="analysis-facts">
                <summary>Показати facts JSON</summary>
                <pre>{JSON.stringify(matchAnalysis.facts, null, 2)}</pre>
              </details>
          ) : null}
        </section>

        <section className="panel analysis-panel">
          <div className="panel-title">
            <div>
              <p className="eyebrow">Player analysis</p>
              <h2>Що робив гравець і як відіграв</h2>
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
              <article className="analysis-text">
                {String(playerAnalysis.text).split('\n').map((line, index) => (
                    line.trim() ? <p key={index}>{line}</p> : <br key={index} />
                ))}
              </article>
          ) : (
              <div className="analysis-empty">
                <b>Гравець ще не проаналізований</b>
                <p>
                  Вибери player і натисни Generate. Текст буде по rating, KAST, impact,
                  entry, трейдах, зонах, utility і T/CT split.
                </p>
              </div>
          )}

          {playerAnalysis?.facts ? (
              <details className="analysis-facts">
                <summary>Показати facts JSON</summary>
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

export default function Page() {
  const [token, setToken] = useState('');
  const [user, setUser] = useState(null);
  const [authChecked, setAuthChecked] = useState(false);
  const [data, setData] = useState(null);
  const [activeJob, setActiveJob] = useState(null);
  const [tab, setTab] = useState('dashboard');
  const [section, setSection] = useState('home');
  const [reviewTab, setReviewTab] = useState('overview');
  const [matchSearch, setMatchSearch] = useState('');
  const [demos, setDemos] = useState([]);
  const [demosLoading, setDemosLoading] = useState(false);
  const [billing, setBilling] = useState(null);
  const [billingNotice, setBillingNotice] = useState('');

  const logout = useCallback(async () => {
    try {
      if (token) await apiRequest('/api/auth/logout/', { token, method: 'POST' });
    } catch {
      // ignore logout network errors
    }

    window.localStorage.removeItem('cs2-demo-token');
    setToken('');
    setUser(null);
    setData(null);
    setActiveJob(null);
    setDemos([]);
    setBilling(null);
    setTab('dashboard');
    setSection('home');
    setReviewTab('overview');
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
    const payload = await apiRequest(`/api/demos/${jobId}/status/`, { token });

    if (payload.status === 'done' && payload.result) {
      setData(payload.result);
      setActiveJob(payload);
      setTab('dashboard');
      setSection('review');
      setReviewTab('overview');
    }
  }, [token]);

  const forgetDemo = useCallback((jobId) => {
    setDemos((current) => current.filter((demo) => demo.jobId !== jobId));

    if (activeJob?.jobId === jobId) {
      setData(null);
      setActiveJob(null);
      setTab('demos');
      setSection('matches');
    }
  }, [activeJob?.jobId]);

  useEffect(() => {
    const saved = window.localStorage.getItem('cs2-demo-token');

    if (!saved) {
      setAuthChecked(true);
      return;
    }

    apiRequest('/api/auth/me/', { token: saved })
        .then((payload) => {
          setToken(saved);
          setUser(payload.user);
          setBilling(payload.billing || null);
        })
        .catch(() => window.localStorage.removeItem('cs2-demo-token'))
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
    setData(result);
    setActiveJob(job);
    setTab('dashboard');
    setSection('review');
    setReviewTab('overview');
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

  function renderWorkspace() {
    const navItems = [
      ['home', 'Home'],
      ['matches', 'Matches'],
      ['review', 'Review'],
      ['players', 'Players'],
      ['zones', 'Zones'],
      ['integrations', 'Integrations'],
      ['billing', 'Billing'],
      ['settings', 'Settings'],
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
      if (!query) return true;
      const haystack = [
        demo.summary?.mapName,
        demo.fileName,
        demo.source,
        demo.summary?.score?.label,
        demo.status,
      ].join(' ').toLowerCase();
      return haystack.includes(query);
    });
    const score = data ? matchScore(data) : null;
    const averages = data ? buildMatchAverages(data) : {};
    const firstPlayer = data?.players?.[0] || null;
    const planName = billing?.plan?.name || 'Free';
    const usageText = usageLabel(billing);
    const usageFill = usagePercent(billing);
    const activeMap = data?.mapName || activeJob?.summary?.mapName || latestDemo?.summary?.mapName;
    const activeScore = score?.label || activeJob?.summary?.score?.label || latestDemo?.summary?.score?.label || 'No active match';

    const statusClass = (status) => status === 'done' ? 'done' : status === 'error' ? 'error' : 'processing';

    return (
        <main className="workspace-shell">
          <aside className="workspace-sidebar">
            <button type="button" className="workspace-brand" onClick={() => setSection('home')}>
              <span>S</span>
              <strong>SYNTRA</strong>
            </button>

            <nav className="workspace-nav" aria-label="Workspace navigation">
              {navItems.map(([key, label]) => (
                  <button
                      type="button"
                      key={key}
                      className={section === key ? 'active' : ''}
                      onClick={() => {
                        setSection(key);
                        if (key === 'matches') refreshDemos();
                      }}
                  >
                    {label}
                  </button>
              ))}
            </nav>

            <div className="workspace-user">
              <div>
                <b>{user.username}</b>
                <span>{planName} plan</span>
              </div>
              <button type="button" onClick={logout}>Logout</button>
            </div>
          </aside>

          <section className="workspace-main">
            <header className="workspace-topbar">
              <div className="active-match-chip">
                <span>Active match</span>
                <strong>{activeMap ? mapTitle(activeMap) : 'No demo opened'}</strong>
                <em>{activeScore}</em>
              </div>
              <div className="workspace-actions">
                <button type="button" className="ghost-btn" onClick={() => setSection('integrations')}>Sync FACEIT</button>
                <button type="button" className="ghost-btn" disabled={!latestDemo} onClick={() => latestDemo && openDemo(latestDemo.jobId)}>
                  Open latest
                </button>
                <button type="button" className="primary-btn" onClick={openUpload}>Upload demo</button>
              </div>
              <button type="button" className="usage-chip" onClick={() => setSection('billing')}>
                <span>{planName}</span>
                <strong>{usageText}</strong>
              </button>
            </header>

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
    return (
        <div className="workspace-screen">
          <section className="workspace-card home-intro">
            <div>
              <p className="eyebrow">Workspace</p>
              <h1>Welcome back</h1>
              <p className="muted">Review your latest demos, import FACEIT matches, or upload a new .dem file.</p>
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
                <h2>Parsing queue</h2>
                <button type="button" onClick={refreshDemos}>Refresh</button>
              </div>
              <div className="mini-list">
                {queue.length ? queue.map((demo) => (
                    <article key={demo.jobId}>
                      <b>{mapTitle(demo.summary?.mapName || demo.fileName || 'Demo')}</b>
                      <span className={`status-pill ${demo.status}`}>{demo.status}</span>
                    </article>
                )) : <p className="muted">No active parser jobs.</p>}
              </div>
            </section>

            <section className="workspace-card">
              <div className="card-head">
                <h2>Recent matches</h2>
                <button type="button" onClick={() => setSection('matches')}>All</button>
              </div>
              <div className="mini-list">
                {recentDemos.length ? recentDemos.map((demo) => (
                    <button type="button" key={demo.jobId} disabled={demo.status !== 'done'} onClick={() => openDemo(demo.jobId)}>
                      <b>{mapTitle(demo.summary?.mapName)}</b>
                      <span>{demo.summary?.score?.label || demo.status}</span>
                    </button>
                )) : <p className="muted">Upload or sync a match to start history.</p>}
              </div>
            </section>

            <section className="workspace-card">
              <div className="card-head">
                <h2>Usage</h2>
                <span className="plan-badge">{billing?.plan?.name || 'Free'}</span>
              </div>
              <strong className="usage-number">{usageText}</strong>
              <div className="usage-meter"><i style={{ width: `${usageFill}%` }} /></div>
              <button type="button" className="ghost-btn full" onClick={() => setSection('billing')}>Upgrade plan</button>
            </section>
          </div>

          <section className="workspace-card last-review-card">
            <div>
              <p className="eyebrow">Last reviewed match</p>
              <h2>{data?.mapName ? mapTitle(data.mapName) : latestDemo ? mapTitle(latestDemo.summary?.mapName) : 'No review yet'}</h2>
              <p className="muted">
                {data ? `${matchScore(data).label} - Avg rating ${fmt(buildMatchAverages(data).rating2, 2)} - Key weak metric: opening deaths` : 'Open a parsed match to continue tactical review.'}
              </p>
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
    return (
        <div className="workspace-screen">
          <section className="workspace-card match-library-head">
            <div>
              <p className="eyebrow">Matches</p>
              <h1>Match library</h1>
            </div>
            <input value={matchSearch} onChange={(event) => setMatchSearch(event.target.value)} placeholder="Search map, score, source..." />
            <div className="filter-row">
              {['Map', 'Source', 'Status', 'Date', 'Newest'].map((label) => <button type="button" key={label}>{label}</button>)}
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
                          <span>{demo.source || 'manual'}</span>
                          <span>{demo.summary?.score?.label || '-'}</span>
                          <span className={`status-pill ${statusClass(demo.status)}`}>{demo.status}</span>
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

    return (
        <div className="workspace-screen">
          <section className="workspace-card review-header">
            <div>
              <p className="eyebrow">Review</p>
              <h1>{mapTitle(data.mapName)}</h1>
              <p className="muted">{'Team A'} {score.ct} : {score.t} {'Team B'} - {activeJob?.source || 'Manual'} - {fmtTimeDate(activeJob?.createdAt)} - {activeJob?.status || 'ready'}</p>
            </div>
            <div className="compact-actions">
              <button type="button" className="ghost-btn" onClick={() => setReviewTab('zones')}>Refresh zones</button>
              <button type="button" className="primary-btn" onClick={() => setReviewTab('ai')}>Generate AI report</button>
              <button type="button" className="ghost-btn">Export</button>
            </div>
          </section>

          <nav className="review-tabs">
            {reviewTabs.map(([key, label]) => (
                <button type="button" key={key} className={reviewTab === key ? 'active' : ''} onClick={() => setReviewTab(key)}>
                  {label}
                </button>
            ))}
          </nav>

          {reviewTab === 'overview' ? (
              <div className="workspace-screen">
                <div className="kpi-row">
                  {[
                    ['Score', score.label],
                    ['Avg Rating', fmt(averages.rating2, 2)],
                    ['Avg ADR', fmt(averages.adr, 1)],
                    ['KAST', `${fmt(averages.kast, 1)}%`],
                    ['Opening duel WR', '54%'],
                    ['Untraded deaths', '12'],
                    ['Utility damage', fmt(averages.utilityDamage, 0)],
                  ].map(([label, value]) => <article className="workspace-kpi" key={label}><span>{label}</span><b>{value}</b></article>)}
                </div>
                <div className="workspace-grid split">
                  <section className="workspace-card">
                    <div className="card-head"><h2>Round timeline</h2><button type="button" onClick={() => setReviewTab('rounds')}>Open rounds</button></div>
                    <div className="round-timeline">
                      {rounds.slice(0, 30).map((round, index) => (
                          <button type="button" key={round.round || index} className={roundWinnerSide(round.winner || round.winningSide) === 'ct' ? 'ct' : 't'}>{round.round || index + 1}</button>
                      ))}
                    </div>
                  </section>
                  <section className="workspace-card">
                    <h2>Key insights</h2>
                    <ul className="insight-list">
                      <li>Most problematic zone: Mid</li>
                      <li>Opening deaths exceeded opening kills</li>
                      <li>Utility damage below opponent average</li>
                      <li>Round 18 needs review</li>
                    </ul>
                    <div className="compact-actions">
                      <button type="button" className="ghost-btn" onClick={() => setReviewTab('radar')}>Watch key round</button>
                      <button type="button" className="ghost-btn" onClick={() => setReviewTab('ai')}>Open AI report</button>
                    </div>
                  </section>
                </div>
                <Dashboard data={data} token={token} activeJob={activeJob} onRecalculated={(nextResult) => setData(nextResult)} />
              </div>
          ) : null}

          {reviewTab === 'players' ? (
              <div className="workspace-screen">
                <div className="segment-row">{['Overview', 'Aim', 'Utility', 'Impact', 'Sides'].map((label) => <button type="button" key={label}>{label}</button>)}</div>
                <Dashboard data={data} token={token} activeJob={activeJob} onRecalculated={(nextResult) => setData(nextResult)} />
              </div>
          ) : null}

          {reviewTab === 'rounds' ? (
              <div className="workspace-grid review-rounds-grid">
                <section className="workspace-card round-list-card">
                  <h2>Rounds</h2>
                  <div className="mini-list scroll">
                    {rounds.map((round, index) => <button type="button" key={round.round || index}><b>R{round.round || index + 1}</b><span>{roundWinnerSide(round.winner || round.winningSide).toUpperCase() || '-'} - {round.reason || 'round events'}</span></button>)}
                  </div>
                </section>
                <section className="workspace-card">
                  <h2>Round summary</h2>
                  <p className="muted">Select a round to inspect opening kill, trades, economy placeholders and key events.</p>
                  <div className="event-timeline">{rounds.slice(0, 6).map((round, index) => <span key={round.round || index}>R{round.round || index + 1}</span>)}</div>
                </section>
                <section className="workspace-card">
                  <h2>Round actions</h2>
                  <button type="button" className="primary-btn full" onClick={() => setReviewTab('radar')}>Open in Radar</button>
                  <p className="muted">AI note, player deaths and trades will live here for the selected round.</p>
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
    return (
        <div className="workspace-screen">
          <section className="workspace-card">
            <p className="eyebrow">Utility value</p>
            <h1>See whether grenades created damage, flashes, space or just consumed inventory.</h1>
          </section>
          <div className="workspace-grid two">
            {['Utility damage by player', 'Enemies flashed by player', 'Flash assists', 'HE / molotov damage split'].map((title, cardIndex) => (
                <section className="workspace-card" key={title}>
                  <h2>{title}</h2>
                  <div className="bar-list">
                    {players.slice(0, 5).map((player, index) => {
                      const value = Number(player.utilityDamage || player.enemiesFlashed || player.flashAssists || player.adr || 0);
                      return <div key={`${title}-${player.name || index}`}><span>{player.name || `Player ${index + 1}`}</span><i style={{ width: `${Math.min(100, Math.max(14, value + cardIndex * 8))}%` }} /><b>{fmt(value, 0)}</b></div>;
                    })}
                  </div>
                </section>
            ))}
          </div>
        </div>
    );
  }

  function renderReviewZones(player) {
    return (
        <div className="workspace-screen zone-workspace-screen">
          <section className="workspace-card review-zone-toolbar">
            <h2>Zones</h2>
            <button type="button" className="primary-btn" onClick={() => setSection('zones')}>Open full zone workspace</button>
            <div className="filter-row">
              {['Time', 'Deaths', 'Kills', 'Visits', 'Player', 'T / CT', 'Rounds'].map((label) => <button type="button" key={label}>{label}</button>)}
            </div>
          </section>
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
    return (
        <div className="workspace-screen zone-workspace-screen">
          <section className="workspace-card">
            <p className="eyebrow">Zones</p>
            <h1>Zone workspace</h1>
            <p className="muted">Heatmap, selected-zone rounds and editor live here as a full workspace.</p>
          </section>
          {data ? <ZoneAnalytics data={data} player={firstPlayer} /> : <p className="muted">Open a reviewed match to preview zones with real data.</p>}
          {featureEnabled(billing, 'customZones') ? <ZoneEditor token={token} data={data} /> : (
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

  if (!authChecked) {
    return (
        <main className="auth-screen">
          <section className="auth-card">
            <h1>Loading...</h1>
          </section>
        </main>
    );
  }

  if (!token || !user) {
    return (
        <main className="auth-screen protected-screen">
          <section className="auth-card">
            <p className="eyebrow">Protected workspace</p>
            <h1>Opening login...</h1>
            <p className="muted">Redirecting to your SYNTRA sign in.</p>
          </section>
        </main>
    );
  }

  return renderWorkspace();

  return (
      <main className="app-shell">
        <aside className="sidebar">
          <section className="panel user-panel">
            <p className="eyebrow">Account</p>
            <h2>{user.username}</h2>
            <p className="muted small">{billing?.plan?.name || 'Free'} workspace</p>
            <button onClick={logout}>Logout</button>
          </section>

          <BillingPanel token={token} billing={billing} onBillingChange={setBilling} />
          {billingNotice ? <div className="success">{billingNotice}</div> : null}
          <UploadCard
              token={token}
              billing={billing}
              onDone={onDone}
              onUploaded={setActiveJob}
              refreshDemos={refreshDemos}
              refreshBilling={refreshBilling}
          />
          <FaceitCard
              token={token}
              billing={billing}
              refreshDemos={refreshDemos}
              refreshBilling={refreshBilling}
              onUpgrade={startUpgrade}
          />

          {data ? (
              <section className="panel mini-meta">
                <p className="eyebrow">Parsed</p>
                <h2>{data.mapName}</h2>
                <p className="muted small">{data.fileName}</p>
                <div className="stats-grid three">
                  <div><b>{data.rounds?.length || 0}</b><span>rounds</span></div>
                  <div><b>{data.players?.length || 0}</b><span>players</span></div>
                  <div><b>{data.rows?.ticks || 0}</b><span>ticks</span></div>
                </div>
              </section>
          ) : null}
        </aside>

        <section className="content">
          <nav className="tabs">
            <button className={tab === 'dashboard' ? 'active' : ''} onClick={() => setTab('dashboard')}>Dashboard</button>
            <button className={tab === 'radar' ? 'active' : ''} onClick={() => setTab('radar')}>Radar</button>
            <button className={tab === 'accountStats' ? 'active' : ''} onClick={() => setTab('accountStats')}>Account stats</button>
            <button className={tab === 'demos' ? 'active' : ''} onClick={() => { setTab('demos'); refreshDemos(); }}>Demos</button>
            <button
                className={tab === 'analysis' ? 'active' : ''}
                onClick={() => setTab('analysis')}
            >
              Analysis
            </button>
            <button className={tab === 'zones' ? 'active' : ''} onClick={() => setTab('zones')}>
              Zones
            </button>
          </nav>
          {tab === 'accountStats' ? <AccountStatsTab token={token} /> : null}
          {tab === 'analysis' ? (
              <AnalysisTab
                  token={token}
                  activeJob={activeJob}
                  data={data}
                  billing={billing}
                  onUpgrade={startUpgrade}
              />
          ) : null}
          {tab === "zones" ? (
              featureEnabled(billing, 'customZones') ? (
                  <ZoneEditor token={token} data={data} />
              ) : (
                  <UpgradePanel
                      title="Custom zones are Pro"
                      text="You can view zone stats on lower plans. Editing and saving your own map zones is a Pro feature."
                      requiredPlan="pro"
                      onUpgrade={startUpgrade}
                  />
              )
          ) : null}
          {tab === 'dashboard' ? (
              <Dashboard
                  data={data}
                  token={token}
                  activeJob={activeJob}
                  onRecalculated={(nextResult) => setData(nextResult)}
              />
          ) : null}
          {tab === 'radar' ? (
              planKey(billing) === 'free' ? (
                  <UpgradePanel
                      title="Radar replay starts with Starter"
                      text="Free keeps uploads and stats. Starter unlocks the interactive replay, current dashboard tools and FACEIT imports."
                      requiredPlan="starter"
                      onUpgrade={startUpgrade}
                  />
              ) : <Radar data={data} />
          ) : null}
          {tab === 'demos' ? (
              <DemosTab
                  token={token}
                  demos={demos}
                  loading={demosLoading}
                  onRefresh={refreshDemos}
                  onOpenDemo={openDemo}
                  onDeleteDemo={forgetDemo}
              />
          ) : null}
        </section>
      </main>
  );
}
