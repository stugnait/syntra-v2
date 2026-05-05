"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { getMapCalibration } from "../../lib/mapCalibration";

const API = process.env.NEXT_PUBLIC_API_URL || "http://127.0.0.1:8000";
const CANVAS_SIZE = 1024;

const EMPTY_CALIBRATION = {
    imageCrop: null,
    offset: { x: 0, y: 0 },
    zoom: 1,
};

const PROJECTION_MODES = {
    FULL: "full",
    AUTO: "auto",
    MANUAL: "manual",
    AFFINE: "affine",
};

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
        offset: {
            x: num(source.offset?.x, 0),
            y: num(source.offset?.y, 0),
        },
        zoom: clamp(num(source.zoom, 1), 0.25, 4),
    };
}

function getModeCalibration(mode, data) {
    if (!data) return EMPTY_CALIBRATION;

    const manual = getMapCalibration(data.mapName);

    if (mode === PROJECTION_MODES.FULL) {
        return {
            imageCrop: null,
            offset: { x: 0, y: 0 },
            zoom: 1,
        };
    }

    if (mode === PROJECTION_MODES.AUTO) {
        return {
            imageCrop: data.autoMapCrop || null,
            offset: { x: 0, y: 0 },
            zoom: 1,
        };
    }

    if (mode === PROJECTION_MODES.MANUAL) {
        return manual || {
            imageCrop: data.autoMapCrop || null,
            offset: { x: 0, y: 0 },
            zoom: 1,
        };
    }

    // Affine mode only changes player projection. Background still uses full image
    // so we can see the raw map without our crop hacks.
    if (mode === PROJECTION_MODES.AFFINE) {
        return {
            imageCrop: null,
            offset: { x: 0, y: 0 },
            zoom: 1,
        };
    }

    return EMPTY_CALIBRATION;
}

function applyPostTransform(point, calibration) {
    const center = CANVAS_SIZE / 2;

    return {
        x: (point.x - center) * calibration.zoom + center + calibration.offset.x,
        y: (point.y - center) * calibration.zoom + center + calibration.offset.y,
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
        img.crossOrigin = "anonymous";
        img.onload = () => setImage(img);
        img.onerror = () => setImage(null);
        img.src = src;
    }, [src]);

    return image;
}

async function apiRequest(path, { token, method = "GET", body } = {}) {
    const response = await fetch(`${API}${path}`, {
        method,
        headers: {
            "Content-Type": "application/json",
            ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: body ? JSON.stringify(body) : undefined,
    });

    let payload = {};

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

function canvasCoordinatesFromEvent(canvas, event) {
    const rect = canvas.getBoundingClientRect();

    return {
        x: ((event.clientX - rect.left) / rect.width) * CANVAS_SIZE,
        y: ((event.clientY - rect.top) / rect.height) * CANVAS_SIZE,
    };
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
        const midTick = Number(frames[mid]?.tick || 0);

        if (midTick <= tick) left = mid + 1;
        else right = mid - 1;
    }

    return clamp(right, 0, frames.length - 1);
}

function getFrameAtTick(frames, tick) {
    if (!frames?.length) {
        return { tick: 0, players: [], index: 0 };
    }

    const index = findFrameIndexAtTick(frames, tick);
    const frame = frames[index] || frames[0];

    return { ...frame, index };
}

function formatTimeFromTicks(tick, startTick, tickrate) {
    const seconds = Math.max(
        0,
        (Number(tick) - Number(startTick)) / Math.max(1, Number(tickrate) || 64)
    );

    const minutes = Math.floor(seconds / 60);
    const secs = Math.floor(seconds % 60);
    const tenths = Math.floor((seconds % 1) * 10);

    return `${minutes}:${String(secs).padStart(2, "0")}.${tenths}`;
}

function solveLinearSystem(matrix, vector) {
    const n = matrix.length;
    const a = matrix.map((row, index) => [...row, vector[index]]);

    for (let col = 0; col < n; col += 1) {
        let pivot = col;

        for (let row = col + 1; row < n; row += 1) {
            if (Math.abs(a[row][col]) > Math.abs(a[pivot][col])) {
                pivot = row;
            }
        }

        if (Math.abs(a[pivot][col]) < 1e-12) return null;

        [a[col], a[pivot]] = [a[pivot], a[col]];

        const pivotValue = a[col][col];

        for (let j = col; j <= n; j += 1) {
            a[col][j] /= pivotValue;
        }

        for (let row = 0; row < n; row += 1) {
            if (row === col) continue;

            const factor = a[row][col];

            for (let j = col; j <= n; j += 1) {
                a[row][j] -= factor * a[col][j];
            }
        }
    }

    return a.map((row) => row[n]);
}

function calculateAffineTransform(points) {
    if (!points || points.length < 3) return null;

    const rows = [];
    const values = [];

    for (const point of points) {
        const gameX = num(point.game?.[0]);
        const gameY = num(point.game?.[1]);
        const canvasX = num(point.canvas?.[0]);
        const canvasY = num(point.canvas?.[1]);

        rows.push([gameX, gameY, 1, 0, 0, 0]);
        values.push(canvasX);

        rows.push([0, 0, 0, gameX, gameY, 1]);
        values.push(canvasY);
    }

    const normalMatrix = Array.from({ length: 6 }, () => Array(6).fill(0));
    const normalVector = Array(6).fill(0);

    for (let i = 0; i < rows.length; i += 1) {
        for (let col = 0; col < 6; col += 1) {
            normalVector[col] += rows[i][col] * values[i];

            for (let row = 0; row < 6; row += 1) {
                normalMatrix[col][row] += rows[i][col] * rows[i][row];
            }
        }
    }

    const solution = solveLinearSystem(normalMatrix, normalVector);

    if (!solution) return null;

    const [a, b, c, d, e, f] = solution;

    return { a, b, c, d, e, f };
}

function applyAffine(transform, gameX, gameY) {
    if (!transform) return null;

    return {
        x: transform.a * gameX + transform.b * gameY + transform.c,
        y: transform.d * gameX + transform.e * gameY + transform.f,
    };
}

function transformError(points, transform) {
    if (!points.length || !transform) return null;

    const errors = points.map((point) => {
        const projected = applyAffine(transform, point.game[0], point.game[1]);
        if (!projected) return 0;

        const dx = projected.x - point.canvas[0];
        const dy = projected.y - point.canvas[1];

        return Math.sqrt(dx * dx + dy * dy);
    });

    const avg = errors.reduce((sum, value) => sum + value, 0) / errors.length;
    const max = Math.max(...errors);

    return {
        avg: Number(avg.toFixed(2)),
        max: Number(max.toFixed(2)),
    };
}

function createDefaultProjector(mapData, calibration, image) {
    const crop = normalizeCrop(calibration.imageCrop, image);

    const hasMapMeta =
        mapData &&
        Number.isFinite(Number(mapData.pos_x)) &&
        Number.isFinite(Number(mapData.pos_y)) &&
        Number.isFinite(Number(mapData.scale));

    return function project(gameX, gameY) {
        if (!hasMapMeta) return null;

        const scale = Number(mapData.scale) || 1;

        const rawX = (Number(gameX) - Number(mapData.pos_x)) / scale;
        const rawY = (Number(mapData.pos_y) - Number(gameY)) / scale;

        const canvasPoint = {
            x: ((rawX - crop.x) / crop.w) * CANVAS_SIZE,
            y: ((rawY - crop.y) / crop.h) * CANVAS_SIZE,
        };

        return applyPostTransform(canvasPoint, calibration);
    };
}

function drawBaseMap(ctx, image, calibration) {
    ctx.clearRect(0, 0, CANVAS_SIZE, CANVAS_SIZE);

    const crop = normalizeCrop(calibration.imageCrop, image);

    if (image) {
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = "high";

        ctx.drawImage(
            image,
            crop.x,
            crop.y,
            crop.w,
            crop.h,
            0,
            0,
            CANVAS_SIZE,
            CANVAS_SIZE
        );

        ctx.fillStyle = "rgba(0,0,0,0.16)";
        ctx.fillRect(0, 0, CANVAS_SIZE, CANVAS_SIZE);

        return;
    }

    ctx.fillStyle = "#10131a";
    ctx.fillRect(0, 0, CANVAS_SIZE, CANVAS_SIZE);

    ctx.strokeStyle = "rgba(255,255,255,0.08)";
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

    ctx.fillStyle = "rgba(255,255,255,0.7)";
    ctx.font = "24px Inter, system-ui";
    ctx.fillText("Map image не знайдена", 32, 54);
}

function drawPlayerDot(ctx, player, point, options = {}) {
    if (!point) return;

    const x = point.x;
    const y = point.y;

    if (x < -100 || x > CANVAS_SIZE + 100 || y < -100 || y > CANVAS_SIZE + 100) {
        return;
    }

    const isSelected = Boolean(options.selected);
    const mode = options.mode || "current";
    const projectionMode = options.projectionMode || "manual";

    let fill = player.side === "ct" ? "#63a8ff" : "#f5b84b";
    let stroke = "rgba(0,0,0,0.85)";
    let radius = isSelected ? 13 : 8;

    if (mode === "affine") {
        fill = "#22c55e";
        stroke = isSelected ? "#ffffff" : "#052e16";
        radius = isSelected ? 12 : 8;
    }

    if (mode === "current" && projectionMode === PROJECTION_MODES.FULL) {
        stroke = "#ffffff";
    }

    if (mode === "current" && projectionMode === PROJECTION_MODES.AUTO) {
        stroke = "#fde047";
    }

    if (mode === "current" && projectionMode === PROJECTION_MODES.MANUAL) {
        stroke = "#38bdf8";
    }

    ctx.beginPath();
    ctx.arc(x, y, radius, 0, Math.PI * 2);
    ctx.fillStyle = fill;
    ctx.globalAlpha = mode === "affine" ? 0.95 : 0.78;
    ctx.fill();

    ctx.globalAlpha = 1;
    ctx.lineWidth = isSelected ? 4 : 2;
    ctx.strokeStyle = isSelected ? "#ffffff" : stroke;
    ctx.stroke();

    if (isSelected) {
        ctx.beginPath();
        ctx.arc(x, y, radius + 8, 0, Math.PI * 2);
        ctx.strokeStyle = mode === "affine" ? "#22c55e" : "#fde047";
        ctx.lineWidth = 3;
        ctx.stroke();
    }

    ctx.fillStyle = "rgba(0,0,0,0.68)";
    ctx.fillRect(x - 48, y - 36, 96, 18);

    ctx.fillStyle = "#ffffff";
    ctx.font = "11px Inter, system-ui";
    ctx.textAlign = "center";
    ctx.fillText(String(player.name || "Player").slice(0, 13), x, y - 23);
}

function drawCalibrationPoint(ctx, point, index) {
    const x = point.canvas[0];
    const y = point.canvas[1];

    ctx.beginPath();
    ctx.arc(x, y, 10, 0, Math.PI * 2);
    ctx.fillStyle = "#fde047";
    ctx.fill();

    ctx.lineWidth = 3;
    ctx.strokeStyle = "rgba(0,0,0,0.85)";
    ctx.stroke();

    ctx.fillStyle = "rgba(0,0,0,0.75)";
    ctx.fillRect(x + 12, y - 18, 176, 38);

    ctx.fillStyle = "#fff";
    ctx.font = "13px Inter, system-ui";
    ctx.textAlign = "left";
    ctx.fillText(`${index + 1}. ${point.player}`, x + 20, y - 3);
    ctx.fillText(`game: ${Math.round(point.game[0])}, ${Math.round(point.game[1])}`, x + 20, y + 13);
}

export default function CalibrationEditor({ token, data }) {
    const canvasRef = useRef(null);

    const [roundNum, setRoundNum] = useState("");
    const [playerKey, setPlayerKey] = useState("");
    const [playbackTick, setPlaybackTick] = useState(0);

    const [projectionMode, setProjectionMode] = useState(PROJECTION_MODES.MANUAL);

    const [points, setPoints] = useState([]);
    const [transform, setTransform] = useState(null);
    const [savedCalibration, setSavedCalibration] = useState(null);

    const [showCurrentPositions, setShowCurrentPositions] = useState(true);
    const [showCalibratedPositions, setShowCalibratedPositions] = useState(true);

    const [viewZoom, setViewZoom] = useState(1);
    const [mapFullscreen, setMapFullscreen] = useState(false);

    const [simulationPlaying, setSimulationPlaying] = useState(false);
    const [simulationSpeed, setSimulationSpeed] = useState(1);

    const [message, setMessage] = useState("");
    const [error, setError] = useState("");

    const [loading, setLoading] = useState(false);
    const [saving, setSaving] = useState(false);

    const mapName = data?.mapName || "";
    const mapSrc = data?.hasMapImage && mapName ? `${API}/api/maps/${mapName}/` : null;
    const image = useImage(mapSrc);

    const modeCalibrationRaw = useMemo(() => {
        return getModeCalibration(projectionMode, data);
    }, [projectionMode, data]);

    const normalizedCalibration = useMemo(() => {
        return normalizeCalibration(modeCalibrationRaw, image);
    }, [modeCalibrationRaw, image]);

    const defaultProject = useMemo(() => {
        return createDefaultProjector(data?.mapData, normalizedCalibration, image);
    }, [data?.mapData, normalizedCalibration, image]);

    const hasUsableMapData = useMemo(() => {
        const mapData = data?.mapData || {};

        return (
            Number.isFinite(Number(mapData.pos_x)) &&
            Number.isFinite(Number(mapData.pos_y)) &&
            Number.isFinite(Number(mapData.scale))
        );
    }, [data?.mapData]);

    const roundOptions = useMemo(() => {
        return data?.rounds?.map((round) => round.roundNum) || [];
    }, [data]);

    const frames = useMemo(() => {
        if (!data || !roundNum) return [];
        return data.framesByRound?.[String(roundNum)] || [];
    }, [data, roundNum]);

    const tickrate = useMemo(() => {
        return Number(data?.tickrate || 64);
    }, [data?.tickrate]);

    const tickBounds = useMemo(() => {
        return getTickBounds(frames);
    }, [frames]);

    const currentFrame = useMemo(() => {
        return getFrameAtTick(frames, playbackTick || tickBounds.startTick);
    }, [frames, playbackTick, tickBounds.startTick]);

    const currentPlayers = useMemo(() => {
        return (currentFrame.players || []).map((player, index) => ({
            ...player,
            key: `${player.name}-${player.steamId || index}`,
        }));
    }, [currentFrame]);

    const selectedPlayer = useMemo(() => {
        return currentPlayers.find((player) => player.key === playerKey) || currentPlayers[0] || null;
    }, [currentPlayers, playerKey]);

    const currentTimeLabel = useMemo(() => {
        return formatTimeFromTicks(
            currentFrame.tick || playbackTick,
            tickBounds.startTick,
            tickrate
        );
    }, [currentFrame.tick, playbackTick, tickBounds.startTick, tickrate]);

    const selectedCurrentPoint = useMemo(() => {
        if (!selectedPlayer) return null;

        if (projectionMode === PROJECTION_MODES.AFFINE && transform) {
            return applyAffine(transform, selectedPlayer.x, selectedPlayer.y);
        }

        return defaultProject(selectedPlayer.x, selectedPlayer.y);
    }, [selectedPlayer, defaultProject, projectionMode, transform]);

    const quality = useMemo(() => {
        return transformError(points, transform);
    }, [points, transform]);

    async function loadCalibration() {
        if (!mapName) return;

        setLoading(true);
        setError("");
        setMessage("");

        try {
            const payload = await apiRequest(`/api/map-calibration/${mapName}/`, {
                token,
            });

            setSavedCalibration(payload.calibration || null);

            if (payload.calibration?.points) {
                setPoints(payload.calibration.points);
            }

            if (payload.calibration?.transform) {
                setTransform(payload.calibration.transform);
            }

            setMessage(payload.exists ? "Калібрацію завантажено" : "Для цієї мапи ще нема калібрації");
        } catch (exc) {
            setError(exc.message);
        } finally {
            setLoading(false);
        }
    }

    async function saveCalibration() {
        if (!mapName) return;

        if (points.length < 3) {
            setError("Треба мінімум 3 точки перед збереженням");
            return;
        }

        const nextTransform = transform || calculateAffineTransform(points);

        if (!nextTransform) {
            setError("Не вдалося порахувати transform");
            return;
        }

        setSaving(true);
        setError("");
        setMessage("");

        try {
            const payload = await apiRequest(`/api/map-calibration/${mapName}/`, {
                token,
                method: "POST",
                body: {
                    points,
                    transform: nextTransform,
                    meta: {
                        createdFromDemo: data?.fileName || "",
                        hasMapImage: Boolean(data?.hasMapImage),
                        note: "Affine calibration from player control points",
                        projectionMode,
                        modeCalibrationRaw,
                        normalizedCalibration,
                        mapData: data?.mapData || {},
                    },
                },
            });

            setSavedCalibration(payload.calibration || null);
            setTransform(payload.calibration?.transform || nextTransform);
            setMessage(`Збережено: backend/map_calibrations/${mapName}.json`);
        } catch (exc) {
            setError(exc.message);
        } finally {
            setSaving(false);
        }
    }

    function calculateTransformNow() {
        setError("");
        setMessage("");

        if (points.length < 3) {
            setError("Для transform треба мінімум 3 точки. Краще 4-6.");
            return null;
        }

        const nextTransform = calculateAffineTransform(points);

        if (!nextTransform) {
            setError("Не вдалося порахувати transform. Точки можуть бути дуже близько або на одній лінії.");
            return null;
        }

        setTransform(nextTransform);
        setProjectionMode(PROJECTION_MODES.AFFINE);
        setMessage("Transform пораховано. Перемкнув на Affine mode: зелені точки — результат калібрації.");

        return nextTransform;
    }

    function undoPoint() {
        setPoints((prev) => prev.slice(0, -1));
        setTransform(null);
        setSimulationPlaying(false);
    }

    function clearPoints() {
        setPoints([]);
        setTransform(null);
        setSimulationPlaying(false);
        setMessage("");
        setError("");
    }

    function useCurrentPositionAsPoint() {
        if (!selectedPlayer || !selectedCurrentPoint) {
            setError("Нема поточної позиції для вибраного player");
            return;
        }

        const nextPoint = {
            id: `point_${points.length + 1}`,
            round: Number(roundNum),
            tick: Number(currentFrame.tick || playbackTick || 0),
            time: currentTimeLabel,
            projectionMode,
            player: selectedPlayer.name || "Player",
            side: selectedPlayer.side || "",
            game: [
                Number(num(selectedPlayer.x).toFixed(3)),
                Number(num(selectedPlayer.y).toFixed(3)),
            ],
            canvas: [
                Number(selectedCurrentPoint.x.toFixed(3)),
                Number(selectedCurrentPoint.y.toFixed(3)),
            ],
        };

        setPoints((prev) => [...prev, nextPoint]);
        setTransform(null);
        setSimulationPlaying(false);
        setMessage(`Додано поточну позицію для ${nextPoint.player}`);
    }

    function handleCanvasClick(event) {
        if (simulationPlaying) return;

        setError("");
        setMessage("");

        if (!selectedPlayer) {
            setError("Спочатку вибери player");
            return;
        }

        const canvas = canvasRef.current;
        if (!canvas) return;

        const canvasPoint = canvasCoordinatesFromEvent(canvas, event);

        const nextPoint = {
            id: `point_${points.length + 1}`,
            round: Number(roundNum),
            tick: Number(currentFrame.tick || playbackTick || 0),
            time: currentTimeLabel,
            projectionMode,
            player: selectedPlayer.name || "Player",
            side: selectedPlayer.side || "",
            game: [
                Number(num(selectedPlayer.x).toFixed(3)),
                Number(num(selectedPlayer.y).toFixed(3)),
            ],
            canvas: [
                Number(canvasPoint.x.toFixed(3)),
                Number(canvasPoint.y.toFixed(3)),
            ],
        };

        setPoints((prev) => [...prev, nextPoint]);
        setTransform(null);
        setSimulationPlaying(false);
        setMessage(`Додано точку для ${nextPoint.player}`);
    }

    function startSimulation() {
        setError("");
        setMessage("");

        let activeTransform = transform;

        if (!activeTransform) {
            activeTransform = calculateTransformNow();
        }

        if (!activeTransform) {
            setSimulationPlaying(false);
            return;
        }

        if (!frames.length) {
            setError("Нема frames для симуляції");
            setSimulationPlaying(false);
            return;
        }

        if (playbackTick < tickBounds.startTick || playbackTick >= tickBounds.endTick) {
            setPlaybackTick(tickBounds.startTick);
        }

        setProjectionMode(PROJECTION_MODES.AFFINE);
        setShowCurrentPositions(false);
        setShowCalibratedPositions(true);
        setSimulationPlaying(true);
        setMessage("Симуляцію запущено. Показуються тільки прораховані зелені позиції.");
    }

    function stopSimulation() {
        setSimulationPlaying(false);
        setMessage("Симуляцію зупинено.");
    }

    function restartSimulation() {
        if (!transform && points.length < 3) {
            setError("Спочатку додай 3+ точки і порахуй transform");
            return;
        }

        setPlaybackTick(tickBounds.startTick);
        startSimulation();
    }

    useEffect(() => {
        if (!roundNum && roundOptions[0]) {
            setRoundNum(String(roundOptions[0]));
        }
    }, [roundOptions, roundNum]);

    useEffect(() => {
        if (frames[0]?.tick) {
            setPlaybackTick(Number(frames[0].tick));
        } else {
            setPlaybackTick(0);
        }

        setSimulationPlaying(false);
    }, [roundNum, frames]);

    useEffect(() => {
        if (currentPlayers[0] && !currentPlayers.some((player) => player.key === playerKey)) {
            setPlayerKey(currentPlayers[0].key);
        }
    }, [currentPlayers, playerKey]);

    useEffect(() => {
        if (mapName) {
            loadCalibration();
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [mapName]);

    useEffect(() => {
        function handleKeyDown(event) {
            if (event.key === "Escape") {
                setMapFullscreen(false);
                setSimulationPlaying(false);
            }
        }

        window.addEventListener("keydown", handleKeyDown);

        return () => window.removeEventListener("keydown", handleKeyDown);
    }, []);

    useEffect(() => {
        if (!simulationPlaying || !frames.length || !transform) return;

        let rafId = 0;
        let previousTime = performance.now();

        function loop(now) {
            const deltaSeconds = Math.min(0.12, (now - previousTime) / 1000);
            previousTime = now;

            setPlaybackTick((previousTick) => {
                const safeTick =
                    previousTick >= tickBounds.startTick && previousTick <= tickBounds.endTick
                        ? previousTick
                        : tickBounds.startTick;

                const nextTick = safeTick + deltaSeconds * tickrate * simulationSpeed;

                if (nextTick >= tickBounds.endTick) {
                    return tickBounds.startTick;
                }

                return nextTick;
            });

            rafId = window.requestAnimationFrame(loop);
        }

        rafId = window.requestAnimationFrame(loop);

        return () => window.cancelAnimationFrame(rafId);
    }, [
        simulationPlaying,
        frames.length,
        transform,
        tickBounds.startTick,
        tickBounds.endTick,
        tickrate,
        simulationSpeed,
    ]);

    useEffect(() => {
        const canvas = canvasRef.current;
        if (!canvas) return;

        const ctx = canvas.getContext("2d", { alpha: false });

        drawBaseMap(ctx, image, normalizedCalibration);

        const shouldShowCurrent =
            showCurrentPositions &&
            hasUsableMapData &&
            !simulationPlaying &&
            projectionMode !== PROJECTION_MODES.AFFINE;

        const shouldShowAffine =
            Boolean(transform) &&
            (projectionMode === PROJECTION_MODES.AFFINE || showCalibratedPositions || simulationPlaying);

        if (shouldShowCurrent) {
            for (const player of currentPlayers) {
                const projected = defaultProject(player.x, player.y);

                drawPlayerDot(ctx, player, projected, {
                    selected: player.key === selectedPlayer?.key,
                    mode: "current",
                    projectionMode,
                });
            }
        }

        if (shouldShowAffine) {
            for (const player of currentPlayers) {
                const projected = applyAffine(transform, player.x, player.y);

                drawPlayerDot(ctx, player, projected, {
                    selected: player.key === selectedPlayer?.key && !simulationPlaying,
                    mode: "affine",
                    projectionMode,
                });
            }
        }

        if (!simulationPlaying) {
            points.forEach((point, index) => {
                drawCalibrationPoint(ctx, point, index);
            });
        }

        ctx.fillStyle = "rgba(0,0,0,0.72)";
        ctx.fillRect(16, CANVAS_SIZE - 124, 790, 106);

        ctx.fillStyle = "#fff";
        ctx.font = "16px Inter, system-ui";
        ctx.textAlign = "left";
        ctx.fillText(
            simulationPlaying
                ? `Simulation · ${mapName || "no map"} · calculated positions only`
                : `Calibration · ${mapName || "no map"} · mode: ${projectionMode} · points: ${points.length}`,
            28,
            CANVAS_SIZE - 94
        );

        ctx.fillStyle = "rgba(255,255,255,0.78)";
        ctx.font = "13px Inter, system-ui";

        ctx.fillText(
            selectedPlayer
                ? `selected: ${selectedPlayer.name} | game ${Math.round(selectedPlayer.x)}, ${Math.round(selectedPlayer.y)}`
                : "selected: none",
            28,
            CANVAS_SIZE - 72
        );

        ctx.fillText(
            `time: ${currentTimeLabel} · tick ${Math.round(currentFrame.tick || playbackTick || 0)} · frame ${(currentFrame.index || 0) + 1}/${frames.length || 0}`,
            28,
            CANVAS_SIZE - 52
        );

        ctx.fillText(
            simulationPlaying
                ? `green = calculated by affine transform · speed ${simulationSpeed}x`
                : `full/manual/auto = compare projection modes · green = affine · yellow = clicked point`,
            28,
            CANVAS_SIZE - 32
        );

        ctx.fillText(
            `crop: x${Math.round(normalizedCalibration.imageCrop.x)} y${Math.round(normalizedCalibration.imageCrop.y)} w${Math.round(normalizedCalibration.imageCrop.w)} h${Math.round(normalizedCalibration.imageCrop.h)} · zoom ${normalizedCalibration.zoom.toFixed(2)} · offset ${Math.round(normalizedCalibration.offset.x)},${Math.round(normalizedCalibration.offset.y)}`,
            28,
            CANVAS_SIZE - 12
        );
    }, [
        image,
        mapName,
        projectionMode,
        points,
        transform,
        currentPlayers,
        currentFrame,
        selectedPlayer,
        showCurrentPositions,
        showCalibratedPositions,
        defaultProject,
        hasUsableMapData,
        normalizedCalibration,
        currentTimeLabel,
        playbackTick,
        frames.length,
        simulationPlaying,
        simulationSpeed,
    ]);

    if (!data) {
        return (
            <section className="empty-state">
                <div>
                    <h2>Calibration</h2>
                    <p>Спочатку відкрий або завантаж демку.</p>
                </div>
            </section>
        );
    }

    return (
        <div className="calibration-layout">
            <aside className="panel calibration-sidebar">
                <div className="panel-title">
                    <div>
                        <p className="eyebrow">Map Calibration</p>
                        <h2>{mapName}</h2>
                    </div>

                    <button onClick={loadCalibration} disabled={loading}>
                        {loading ? "Loading..." : "Reload"}
                    </button>
                </div>

                <p className="muted small">
                    Спочатку перемикай Projection mode. Якщо Full image нормальний — проблема в crop.
                    Якщо Full теж кривий — проблема в mapData.
                </p>

                {!hasUsableMapData ? (
                    <div className="error">
                        mapData пустий або невалідний. Поточні позиції не покажуться без pos_x / pos_y / scale.
                    </div>
                ) : null}

                <section className="projection-mode-box">
                    <div className="calibration-time-head">
                        <span>Projection mode</span>
                        <b>{projectionMode}</b>
                    </div>

                    <div className="projection-mode-grid">
                        <button
                            type="button"
                            className={projectionMode === PROJECTION_MODES.FULL ? "active" : ""}
                            onClick={() => {
                                setProjectionMode(PROJECTION_MODES.FULL);
                                setSimulationPlaying(false);
                                setShowCurrentPositions(true);
                            }}
                        >
                            Full image
                        </button>

                        <button
                            type="button"
                            className={projectionMode === PROJECTION_MODES.AUTO ? "active" : ""}
                            onClick={() => {
                                setProjectionMode(PROJECTION_MODES.AUTO);
                                setSimulationPlaying(false);
                                setShowCurrentPositions(true);
                            }}
                        >
                            Auto crop
                        </button>

                        <button
                            type="button"
                            className={projectionMode === PROJECTION_MODES.MANUAL ? "active" : ""}
                            onClick={() => {
                                setProjectionMode(PROJECTION_MODES.MANUAL);
                                setSimulationPlaying(false);
                                setShowCurrentPositions(true);
                            }}
                        >
                            Manual crop
                        </button>

                        <button
                            type="button"
                            className={projectionMode === PROJECTION_MODES.AFFINE ? "active" : ""}
                            onClick={() => {
                                if (!transform) {
                                    setError("Спочатку порахуй transform через Calculate transform");
                                    return;
                                }

                                setProjectionMode(PROJECTION_MODES.AFFINE);
                                setSimulationPlaying(false);
                            }}
                        >
                            Affine
                        </button>
                    </div>

                    <div className="projection-mode-help">
                        <span>Full = вся PNG без crop</span>
                        <span>Auto = autoMapCrop з backend</span>
                        <span>Manual = mapCalibration.js</span>
                        <span>Affine = твої calibration points</span>
                    </div>
                </section>

                <label className="field">
                    <span>Round</span>
                    <select
                        value={roundNum}
                        onChange={(event) => {
                            setRoundNum(event.target.value);
                            setPlayerKey("");
                        }}
                        disabled={simulationPlaying}
                    >
                        {roundOptions.map((value) => (
                            <option key={value} value={value}>
                                Round {value}
                            </option>
                        ))}
                    </select>
                </label>

                <div className="calibration-time-control">
                    <div className="calibration-time-head">
                        <span>Time scroll</span>
                        <b>{currentTimeLabel}</b>
                    </div>

                    <input
                        type="range"
                        min={tickBounds.startTick}
                        max={tickBounds.endTick || tickBounds.startTick}
                        value={clamp(
                            playbackTick || tickBounds.startTick,
                            tickBounds.startTick,
                            tickBounds.endTick || tickBounds.startTick
                        )}
                        onChange={(event) => {
                            setPlaybackTick(Number(event.target.value));
                            setSimulationPlaying(false);
                        }}
                        disabled={!frames.length}
                    />

                    <div className="calibration-time-meta">
                        <span>tick: {Math.round(currentFrame.tick || playbackTick || 0)}</span>
                        <span>
              frame: {(currentFrame.index || 0) + 1}/{frames.length || 0}
            </span>
                    </div>

                    <div className="calibration-time-buttons">
                        <button
                            type="button"
                            onClick={() => {
                                setPlaybackTick(tickBounds.startTick);
                                setSimulationPlaying(false);
                            }}
                            disabled={!frames.length}
                        >
                            Start
                        </button>

                        <button
                            type="button"
                            onClick={() => {
                                setPlaybackTick(Math.round((tickBounds.startTick + tickBounds.endTick) / 2));
                                setSimulationPlaying(false);
                            }}
                            disabled={!frames.length}
                        >
                            Mid
                        </button>

                        <button
                            type="button"
                            onClick={() => {
                                setPlaybackTick(tickBounds.endTick);
                                setSimulationPlaying(false);
                            }}
                            disabled={!frames.length}
                        >
                            End
                        </button>
                    </div>
                </div>

                <label className="field">
                    <span>Player at selected time</span>
                    <select
                        value={playerKey}
                        onChange={(event) => setPlayerKey(event.target.value)}
                        disabled={simulationPlaying}
                    >
                        {currentPlayers.map((player) => (
                            <option key={player.key} value={player.key}>
                                {player.name} · {player.side} · {Math.round(player.x)}, {Math.round(player.y)}
                            </option>
                        ))}
                    </select>
                </label>

                {selectedPlayer ? (
                    <div className="calibration-selected">
                        <b>{selectedPlayer.name}</b>
                        <span>side: {selectedPlayer.side}</span>
                        <span>x: {Number(selectedPlayer.x).toFixed(2)}</span>
                        <span>y: {Number(selectedPlayer.y).toFixed(2)}</span>
                        <span>z: {Number(selectedPlayer.z || 0).toFixed(2)}</span>
                        <span>time: {currentTimeLabel}</span>
                        <span>projection mode: {projectionMode}</span>
                        <span>
              current canvas:{" "}
                            {selectedCurrentPoint
                                ? `${Math.round(selectedCurrentPoint.x)}, ${Math.round(selectedCurrentPoint.y)}`
                                : "unknown"}
            </span>
                    </div>
                ) : null}

                <div className="calibration-toggles">
                    <label>
                        <input
                            type="checkbox"
                            checked={showCurrentPositions}
                            onChange={(event) => setShowCurrentPositions(event.target.checked)}
                            disabled={simulationPlaying || projectionMode === PROJECTION_MODES.AFFINE}
                        />
                        show current players
                    </label>

                    <label>
                        <input
                            type="checkbox"
                            checked={showCalibratedPositions}
                            onChange={(event) => setShowCalibratedPositions(event.target.checked)}
                        />
                        show affine/calibrated players
                    </label>
                </div>

                <div className="calibration-simulation">
                    <div className="calibration-time-head">
                        <span>Simulation</span>
                        <b>{simulationPlaying ? "playing" : "stopped"}</b>
                    </div>

                    <div className="calibration-simulation-buttons">
                        <button
                            type="button"
                            className="primary"
                            onClick={simulationPlaying ? stopSimulation : startSimulation}
                            disabled={!frames.length || (!transform && points.length < 3)}
                        >
                            {simulationPlaying ? "Stop simulation" : "Start simulation"}
                        </button>

                        <button
                            type="button"
                            onClick={restartSimulation}
                            disabled={!frames.length || (!transform && points.length < 3)}
                        >
                            Restart
                        </button>
                    </div>

                    <label className="simulation-speed">
                        <span>Speed {simulationSpeed}x</span>

                        <select
                            value={simulationSpeed}
                            onChange={(event) => setSimulationSpeed(Number(event.target.value))}
                        >
                            <option value={0.5}>0.5x</option>
                            <option value={1}>1x</option>
                            <option value={2}>2x</option>
                            <option value={4}>4x</option>
                            <option value={8}>8x</option>
                        </select>
                    </label>

                    <p className="muted small">
                        У simulation mode показуються тільки зелені точки — позиції після affine calibration.
                    </p>
                </div>

                <div className="calibration-actions">
                    <button onClick={undoPoint} disabled={!points.length || simulationPlaying}>
                        Undo point
                    </button>

                    <button onClick={clearPoints} disabled={!points.length || simulationPlaying}>
                        Clear
                    </button>

                    <button onClick={useCurrentPositionAsPoint} disabled={!selectedCurrentPoint || simulationPlaying}>
                        Use current
                    </button>

                    <button className="primary" onClick={calculateTransformNow} disabled={simulationPlaying}>
                        Calculate transform
                    </button>

                    <button className="primary wide" onClick={saveCalibration} disabled={saving || simulationPlaying}>
                        {saving ? "Saving..." : "Save calibration"}
                    </button>
                </div>

                {quality ? (
                    <div className="calibration-quality">
                        <b>Quality</b>
                        <span>Average error: {quality.avg}px</span>
                        <span>Max error: {quality.max}px</span>
                    </div>
                ) : (
                    <div className="calibration-quality">
                        <b>Quality</b>
                        <span>Додай 3+ точки і натисни Calculate transform</span>
                    </div>
                )}

                {message ? <div className="success">{message}</div> : null}
                {error ? <div className="error">{error}</div> : null}

                <details className="zone-json-debug">
                    <summary>Calibration debug JSON</summary>
                    <pre>
            {JSON.stringify(
                {
                    mapName,
                    projectionMode,
                    roundNum,
                    playbackTick,
                    currentFrameTick: currentFrame?.tick,
                    currentFrameIndex: currentFrame?.index,
                    currentTimeLabel,
                    tickBounds,
                    simulationPlaying,
                    simulationSpeed,
                    hasUsableMapData,
                    mapData: data?.mapData || {},
                    autoMapCrop: data?.autoMapCrop || null,
                    modeCalibrationRaw,
                    normalizedCalibration,
                    selectedPlayer,
                    selectedCurrentPoint,
                    points,
                    transform,
                    quality,
                    savedCalibration,
                },
                null,
                2
            )}
          </pre>
                </details>

                <section className="calibration-point-list">
                    <div className="panel-title">
                        <h2>Points</h2>
                        <span className={points.length >= 3 ? "status ok" : "status warn"}>
              {points.length}/3
            </span>
                    </div>

                    {!points.length ? (
                        <p className="muted small">
                            Ще нема точок. Вибери player, projection mode, час і клікни на карті.
                        </p>
                    ) : (
                        points.map((point, index) => (
                            <article className="calibration-point" key={`${point.id}-${index}`}>
                                <b>
                                    {index + 1}. {point.player}
                                </b>
                                <span>
                  mode: {point.projectionMode || "old"} · round: {point.round} · time: {point.time || "?"}
                </span>
                                <span>
                  game: {Math.round(point.game[0])}, {Math.round(point.game[1])}
                </span>
                                <span>
                  canvas: {Math.round(point.canvas[0])}, {Math.round(point.canvas[1])}
                </span>
                            </article>
                        ))
                    )}
                </section>
            </aside>

            <section
                className={
                    mapFullscreen
                        ? "viewer calibration-viewer calibration-viewer-fullscreen"
                        : "viewer calibration-viewer"
                }
            >
                <div className="topbar">
                    <div>
                        <p className="eyebrow">
                            {simulationPlaying ? "Simulation mode" : "Projection compare"}
                        </p>

                        <h2>
                            {simulationPlaying
                                ? "Перевірка прорахованої калібрації"
                                : `Режим: ${projectionMode}`}
                        </h2>

                        <p className="muted small">
                            Full/Auto/Manual допомагають зрозуміти, що саме ламає позиції: mapData, crop чи ручний calibration.
                        </p>
                    </div>

                    <div className="calibration-map-controls">
            <span className={data.hasMapImage ? "status ok" : "status warn"}>
              {data.hasMapImage ? "map image ok" : "no map image"}
            </span>

                        <button
                            type="button"
                            onClick={() => setMapFullscreen((value) => !value)}
                        >
                            {mapFullscreen ? "Exit fullscreen" : "Fullscreen"}
                        </button>

                        <label>
                            <span>Zoom {Math.round(viewZoom * 100)}%</span>

                            <input
                                type="range"
                                min="0.75"
                                max="3"
                                step="0.05"
                                value={viewZoom}
                                onChange={(event) => setViewZoom(Number(event.target.value))}
                            />
                        </label>

                        <button
                            type="button"
                            onClick={() => setViewZoom(1)}
                        >
                            100%
                        </button>
                    </div>
                </div>

                <div className="canvas-wrap calibration-canvas-wrap">
                    <div
                        className="calibration-canvas-stage"
                        style={{
                            width: `${CANVAS_SIZE * viewZoom}px`,
                            height: `${CANVAS_SIZE * viewZoom}px`,
                        }}
                    >
                        <canvas
                            ref={canvasRef}
                            className="map-canvas calibration-canvas"
                            width={CANVAS_SIZE}
                            height={CANVAS_SIZE}
                            onClick={handleCanvasClick}
                            style={{
                                width: `${CANVAS_SIZE}px`,
                                height: `${CANVAS_SIZE}px`,
                                transform: `scale(${viewZoom})`,
                                transformOrigin: "top left",
                            }}
                        />
                    </div>
                </div>
            </section>
        </div>
    );
}