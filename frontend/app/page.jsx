'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import ZoneEditor from "./components/ZoneEditor";

const API = process.env.NEXT_PUBLIC_API_URL || 'http://127.0.0.1:8000';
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
    ctx.fillText('Map image не знайдена — показую координатну сітку', 32, 54);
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

  if (player.zoneName && player.zoneName !== 'Unknown') {
    ctx.fillStyle = 'rgba(0,0,0,0.62)';
    ctx.fillRect(projected.x - 42, projected.y + 22, 84, 18);

    ctx.fillStyle = player.zoneColor || 'rgba(255,255,255,0.9)';
    ctx.font = '11px Inter, system-ui';
    ctx.textAlign = 'center';
    ctx.fillText(String(player.zoneName).slice(0, 14), projected.x, projected.y + 35);
  }
}

function drawGrenadeTrajectory(ctx, track, playbackTick, projectToScreen, viewState) {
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

  return { marker: inAir ? lastProjected : null, detonated: !inAir };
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

function DemoCanvas({
                      data,
                      selectedRound,
                      playbackTick,
                      showTrails,
                      showGrenades,
                      mapCalibration,
                      viewState,
                    }) {
  const canvasRef = useRef(null);
  const mapSrc = data?.hasMapImage ? `${API}/api/maps/${data.mapName}/` : null;
  const image = useImage(mapSrc);
  const roundFrames = data?.framesByRound?.[selectedRound] || [];
  const roundGrenades = data?.grenadesByRound?.[selectedRound] || [];
  const tickrate = Math.max(1, Number(data?.tickrate || 64));
  const frame = getRealtimeFrame(roundFrames, playbackTick);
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
      ctx.fillText('Map image не знайдена — показую координатну сітку', 24, 30);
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
        const lastVisible = drawGrenadeTrajectory(ctx, track, playbackTick, projectToScreen);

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
        `Round ${selectedRound} · ${formatReplayTime(roundSeconds)} · tick ${Math.round(playbackTick || 0)}`,
        28,
        CANVAS_SIZE - 39
    );

    ctx.fillStyle = '#9fb2c8';
    ctx.font = '13px Inter, system-ui';
    ctx.fillText(
        `zoom ${viewState.zoom.toFixed(2)}x · scroll = zoom · trails ${showTrails ? 'on' : 'off'} · grenades ${showGrenades ? 'on' : 'off'}`,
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
    mapCalibration,
    viewState,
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
      onAuth(payload.token, payload.user);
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

function UploadCard({ token, onDone, onUploaded, refreshDemos }) {
  const [file, setFile] = useState(null);
  const [tickStep, setTickStep] = useState(64);
  const [job, setJob] = useState(null);
  const [error, setError] = useState('');
  const isLoading = job && ['queued', 'processing'].includes(job.status);

  async function upload(event) {
    event.preventDefault();
    setError('');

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
  }, [job?.jobId, job?.status, token, onDone, refreshDemos]);

  return (
      <form className="upload-card" onSubmit={upload}>
        <p className="eyebrow">Upload</p>
        <h1>Завантаж демку</h1>
        <p className="muted">Файл привʼяжеться до твого акаунта і буде доступний у вкладці Demos.</p>

        <label className="file-box">
          <input type="file" accept=".dem" onChange={(event) => setFile(event.target.files?.[0] || null)} />
          <span>{file ? file.name : 'Вибрати .dem файл'}</span>
        </label>

        <label className="field">
          <span>Tick step для радару</span>
          <select value={tickStep} onChange={(event) => setTickStep(Number(event.target.value))} disabled={isLoading}>
            <option value={32}>32 — плавніше, важче</option>
            <option value={64}>64 — нормальний MVP режим</option>
            <option value={128}>128 — легше, менш плавно</option>
          </select>
        </label>

        <button className="primary" disabled={isLoading} type="submit">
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

function DemosTab({ token, demos, loading, onRefresh, onOpenDemo }) {
  return (
      <section className="panel demos-panel">
        <div className="panel-title">
          <div>
            <p className="eyebrow">My demos</p>
            <h2>Demos</h2>
          </div>
          <button onClick={onRefresh} disabled={loading}>{loading ? 'Loading...' : 'Refresh'}</button>
        </div>

        {!demos.length ? (

            <Empty title="Demos" text="Тут будуть всі демки, які ти завантажив після логіну." compact />
        ) : (
            <div className="demo-list">
              {demos.map((demo) => (
                  <article className="demo-card" key={demo.jobId}>
                    <div>
                      <b>{demo.fileName}</b>
                      <p className="muted small">
                        {new Date(demo.createdAt).toLocaleString()} · {demo.summary?.mapName || 'unknown map'}
                      </p>
                    </div>

                    <div className="demo-meta">
                      <span className={demo.status === 'done' ? 'status ok' : demo.status === 'error' ? 'status danger' : 'status warn'}>{demo.status}</span>
                      <span>{demo.progress}%</span>
                    </div>

                    <div className="stats-grid three demo-stats">
                      <div><b>{demo.summary?.rounds || 0}</b><span>rounds</span></div>
                      <div><b>{demo.summary?.players || 0}</b><span>players</span></div>
                      <div><b>{demo.tickStep}</b><span>tick step</span></div>
                    </div>

                    <button className="primary" disabled={demo.status !== 'done'} onClick={() => onOpenDemo(demo.jobId)}>
                      {demo.status === 'done' ? 'Open dashboard' : demo.status === 'error' ? 'Parse failed' : 'Still parsing'}
                    </button>
                  </article>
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
                                  {formatHeatValue(value, mode)} · KD {zone.kd}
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
                                time: {formatSeconds(zone.seconds)} · visits: {zone.visits} · K: {zone.kills} · D: {zone.deaths} · KD {zone.kd}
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

                      <span>{zone.percent}% часу · {zone.visits} visits · K/D {zone.kd}</span>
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

                            <small>kills: {zone.kills} · time: {formatSeconds(zone.seconds)} · K/D {zone.kd}</small>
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

function Dashboard({ data, token, activeJob, onRecalculated }) {
  const [selectedPlayer, setSelectedPlayer] = useState('');
  const [recalculatingZones, setRecalculatingZones] = useState(false);
  const [zoneRecalcMessage, setZoneRecalcMessage] = useState('');
  const [zoneRecalcError, setZoneRecalcError] = useState('');

  const players = data?.players || [];
  const player = players.find((candidate) => candidate.name === selectedPlayer) || players[0];

  useEffect(() => {
    if (!selectedPlayer && players[0]?.name) {
      setSelectedPlayer(players[0].name);
    }
  }, [players, selectedPlayer]);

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

  return (
      <div className="dashboard">
        <section className="hero-card">
          <div>
            <p className="eyebrow">Loaded demo</p>
            <h2>{data.mapName}</h2>
            <p className="muted">{data.fileName}</p>
          </div>

          <div className="dashboard-actions">
          <span className={data.hasMapImage ? 'status ok' : 'status warn'}>
            {data.hasMapImage ? 'map ok' : 'no map image'}
          </span>

            <button
                type="button"
                className="primary recalc-zones-btn"
                onClick={recalculateZones}
                disabled={recalculatingZones || !activeJob}
                title={!activeJob ? 'Відкрий демку через Demos, щоб був jobId' : ''}
            >
              {recalculatingZones ? 'Recalculating...' : 'Recalculate zones'}
            </button>
          </div>
        </section>

        {zoneRecalcMessage ? <div className="success">{zoneRecalcMessage}</div> : null}
        {zoneRecalcError ? <div className="error">{zoneRecalcError}</div> : null}

        <section className="stats-grid four">
          <div><b>{data.rows?.rounds || data.rounds?.length || 0}</b><span>раундів</span></div>
          <div><b>{data.rows?.kills || 0}</b><span>kills</span></div>
          <div><b>{players.length}</b><span>гравців</span></div>
          <div><b>{data.tickrate}</b><span>tickrate</span></div>
        </section>

        <section className="panel">
          <div className="panel-title">
            <div>
              <p className="eyebrow">Player dashboard</p>
              <h2>{player?.name || 'No player'}</h2>
            </div>

            <select value={selectedPlayer} onChange={(event) => setSelectedPlayer(event.target.value)}>
              {players.map((candidate) => (
                  <option key={candidate.name} value={candidate.name}>
                    {candidate.name}
                  </option>
              ))}
            </select>
          </div>

          {player ? (
              <>
                <div className="stats-grid six">
                  <div><b>{player.kills}</b><span>Kills</span></div>
                  <div><b>{player.deaths}</b><span>Deaths</span></div>
                  <div><b>{player.assists}</b><span>Assists</span></div>
                  <div><b>{player.kd}</b><span>K/D</span></div>
                  <div><b>{player.rating2 ?? player.rating ?? '—'}</b><span>Rating 2.0</span></div>
                  <div><b>{player.impact ?? '—'}</b><span>Impact</span></div>
                  <div><b>{player.kast != null ? `${player.kast}%` : '—'}</b><span>KAST</span></div>
                  <div><b>{player.adr}</b><span>ADR</span></div>
                  <div><b>{Math.round((player.untradedDeathRate || 0) * 100)}%</b><span>Untraded deaths</span></div>
                </div>

                <div className="advice-list">
                  {(player.advices?.length
                          ? player.advices
                          : [{
                            title: 'Критичних патернів не знайдено',
                            problem: 'Для MVP це означає, що базові rule-based метрики не пробили пороги.',
                            action: 'Додай більше правил або вибери іншого гравця.',
                          }]
                  ).map((advice, index) => (
                      <article className="advice" key={advice.id || index}>
                        <b>{advice.title}</b>
                        <p>{advice.problem}</p>
                        <span>{advice.action}</span>
                      </article>
                  ))}
                </div>
              </>
          ) : null}
        </section>

        <ZoneAnalytics data={data} player={player} />

        <section className="panel">
          <div className="panel-title"><h2>Players</h2></div>

          <div className="table-wrap">
            <table>
              <thead>
              <tr>
                <th>Player</th>
                <th>K</th>
                <th>D</th>
                <th>A</th>
                <th>K/D</th>
                <th>Rating 2.0</th>
                <th>Impact</th>
                <th>KAST</th>
                <th>ADR</th>
                <th>Open D</th>
                <th>Untraded</th>
              </tr>
              </thead>

              <tbody>
              {players.map((candidate) => (
                  <tr
                      key={candidate.name}
                      onClick={() => setSelectedPlayer(candidate.name)}
                      className={candidate.name === player?.name ? 'active-row' : ''}
                  >
                    <td>{candidate.name}</td>
                    <td>{candidate.kills}</td>
                    <td>{candidate.deaths}</td>
                    <td>{candidate.assists}</td>
                    <td>{candidate.kd}</td>
                    <td>{candidate.rating2 ?? candidate.rating ?? '—'}</td>
                    <td>{candidate.impact ?? '—'}</td>
                    <td>{candidate.kast != null ? `${candidate.kast}%` : '—'}</td>
                    <td>{candidate.adr}</td>
                    <td>{candidate.openingDeaths}</td>
                    <td>{candidate.untradedDeaths}</td>
                  </tr>
              ))}
              </tbody>
            </table>
          </div>
        </section>
      </div>
  );
}

function Radar({ data }) {
  const [selectedRound, setSelectedRound] = useState(1);
  const [playbackTick, setPlaybackTick] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState(1);
  const [showTrails, setShowTrails] = useState(true);
  const [showGrenades, setShowGrenades] = useState(true);
  const [viewState, setViewState] = useState(createDefaultViewState());

  const advancingRoundRef = useRef(false);

  const rounds = data?.rounds || [];
  const roundNumbers = useMemo(
      () => rounds.map((round) => Number(round.roundNum)).filter(Boolean),
      [rounds]
  );

  const frames = data?.framesByRound?.[selectedRound] || [];
  const tickrate = Math.max(1, Number(data?.tickrate || 64));
  const { startTick, endTick } = getTickBounds(frames);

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
    advancingRoundRef.current = false;
  }, [data]);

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
                  <b>{round.winner || '—'}</b>
                  <small>{round.reason || ''}</small>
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
                {data.mapName} · frames: {frames.length} · tickrate: {tickrate}
              </p>
            </div>

            <div className="toggles">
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
            />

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

function AnalysisTab({ token, activeJob, data }) {
  const [analysis, setAnalysis] = useState(data?.analysis || {});
  const [playerName, setPlayerName] = useState(data?.players?.[0]?.name || '');
  const [teamKey, setTeamKey] = useState('team_a');
  const [loadingType, setLoadingType] = useState('');
  const [error, setError] = useState('');

  const jobId = activeJob?.jobId;
  const players = data?.players || [];
  const teams = useMemo(() => buildTeamsFromData(data), [data]);
  const selectedTeam = teams.find((team) => team.key === teamKey) || teams[0];
  const matchAnalysis =
      analysis?.matchByTeam?.[teamKey] ||
      analysis?.match ||
      null;
  const playerAnalysis = playerName ? analysis?.players?.[playerName] : null;

  useEffect(() => {
    setAnalysis(data?.analysis || {});
  }, [data?.analysis]);

  useEffect(() => {
    if (!playerName && players[0]?.name) {
      setPlayerName(players[0].name);
    }
  }, [players, playerName]);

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
        // analysis може ще не існувати — це ок
      }
    }

    loadAnalysis();

    return () => {
      cancelled = true;
    };
  }, [jobId, token]);

  async function generateAnalysis(type) {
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
                      {team.label} — {team.players.join(', ')}
                    </option>
                ))}
              </select>

              <button
                  type="button"
                  onClick={() => generateAnalysis('match')}
                  disabled={loadingType === 'match'}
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
                  Натисни Generate — backend збере факти по демці і згенерує живий текст:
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
                  disabled={loadingType === 'player'}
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
  const [demos, setDemos] = useState([]);
  const [demosLoading, setDemosLoading] = useState(false);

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
    setTab('dashboard');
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
    }
  }, [token]);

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
        })
        .catch(() => window.localStorage.removeItem('cs2-demo-token'))
        .finally(() => setAuthChecked(true));
  }, []);

  useEffect(() => {
    if (token) refreshDemos();
  }, [token, refreshDemos]);

  function onAuth(nextToken, nextUser) {
    setToken(nextToken);
    setUser(nextUser);
  }

  function onDone(result, job) {
    setData(result);
    setActiveJob(job);
    setTab('dashboard');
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
    return <AuthScreen onAuth={onAuth} />;
  }

  return (
      <main className="app-shell">
        <aside className="sidebar">
          <section className="panel user-panel">
            <p className="eyebrow">Account</p>
            <h2>{user.username}</h2>
            <p className="muted small">SQLite auth · token у localStorage</p>
            <button onClick={logout}>Logout</button>
          </section>

          <UploadCard token={token} onDone={onDone} onUploaded={setActiveJob} refreshDemos={refreshDemos} />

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
          {tab === 'analysis' ? (
              <AnalysisTab
                  token={token}
                  activeJob={activeJob}
                  data={data}
              />
          ) : null}
          {tab === "zones" ? <ZoneEditor token={token} data={data} /> : null}
          {tab === 'dashboard' ? <Dashboard data={data} /> : null}
          {tab === 'radar' ? <Radar data={data} /> : null}
          {tab === 'demos' ? <DemosTab token={token} demos={demos} loading={demosLoading} onRefresh={refreshDemos} onOpenDemo={openDemo} /> : null}
        </section>
      </main>
  );
}
