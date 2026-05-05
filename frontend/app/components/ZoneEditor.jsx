"use client";

import { useEffect, useMemo, useRef, useState } from "react";

const API = process.env.NEXT_PUBLIC_API_URL || "http://127.0.0.1:8000";
const CANVAS_SIZE = 1024;

const EMPTY_CALIBRATION = {
    imageCrop: null,
    offset: { x: 0, y: 0 },
    zoom: 1,
};

const COLORS = [
    "#38bdf8",
    "#f97316",
    "#22c55e",
    "#a855f7",
    "#eab308",
    "#ef4444",
    "#14b8a6",
    "#ec4899",
];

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

function slugify(text, fallback = "zone") {
    const value = String(text || "")
        .trim()
        .toLowerCase()
        .replace(/\s+/g, "_")
        .replace(/[^\p{L}\p{N}_-]+/gu, "_")
        .replace(/^_+|_+$/g, "");

    return value || fallback;
}

function drawGrid(ctx) {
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

    ctx.fillStyle = "rgba(255,255,255,0.65)";
    ctx.font = "24px Inter, system-ui";
    ctx.fillText("Map image не знайдена", 32, 54);
}

function applyPostTransform(point, calibration) {
    const center = CANVAS_SIZE / 2;

    return {
        x: (point.x - center) * calibration.zoom + center + calibration.offset.x,
        y: (point.y - center) * calibration.zoom + center + calibration.offset.y,
    };
}

function reversePostTransform(point, calibration) {
    const center = CANVAS_SIZE / 2;

    return {
        x: (point.x - center - calibration.offset.x) / calibration.zoom + center,
        y: (point.y - center - calibration.offset.y) / calibration.zoom + center,
    };
}

function createProjector(mapData, calibration, image) {
    const crop = normalizeCrop(calibration.imageCrop, image);

    const hasMapMeta =
        mapData &&
        Number.isFinite(Number(mapData.pos_x)) &&
        Number.isFinite(Number(mapData.pos_y)) &&
        Number.isFinite(Number(mapData.scale));

    return function project(gameX, gameY) {
        if (!hasMapMeta) {
            return null;
        }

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

function createReverseProjector(mapData, calibration, image) {
    const crop = normalizeCrop(calibration.imageCrop, image);

    const hasMapMeta =
        mapData &&
        Number.isFinite(Number(mapData.pos_x)) &&
        Number.isFinite(Number(mapData.pos_y)) &&
        Number.isFinite(Number(mapData.scale));

    return function reverse(canvasX, canvasY) {
        if (!hasMapMeta) {
            return null;
        }

        const scale = Number(mapData.scale) || 1;

        const unzoomed = reversePostTransform(
            {
                x: canvasX,
                y: canvasY,
            },
            calibration
        );

        const rawX = (unzoomed.x / CANVAS_SIZE) * crop.w + crop.x;
        const rawY = (unzoomed.y / CANVAS_SIZE) * crop.h + crop.y;

        return {
            x: rawX * scale + Number(mapData.pos_x),
            y: Number(mapData.pos_y) - rawY * scale,
        };
    };
}

function polygonCenter(points) {
    if (!points.length) {
        return { x: 0, y: 0 };
    }

    return {
        x: points.reduce((sum, p) => sum + p.x, 0) / points.length,
        y: points.reduce((sum, p) => sum + p.y, 0) / points.length,
    };
}

function canvasCoordinatesFromEvent(canvas, event) {
    const rect = canvas.getBoundingClientRect();

    return {
        x: ((event.clientX - rect.left) / rect.width) * CANVAS_SIZE,
        y: ((event.clientY - rect.top) / rect.height) * CANVAS_SIZE,
    };
}

export default function ZoneEditor({ token, data }) {
    const canvasRef = useRef(null);

    const [zones, setZones] = useState([]);
    const [currentPoints, setCurrentPoints] = useState([]);

    const [zoneName, setZoneName] = useState("");
    const [zoneType, setZoneType] = useState("position");
    const [selectedZoneId, setSelectedZoneId] = useState("");

    const [loading, setLoading] = useState(false);
    const [saving, setSaving] = useState(false);

    const [message, setMessage] = useState("");
    const [error, setError] = useState("");

    const mapName = data?.mapName || "";
    const mapSrc = data?.hasMapImage && mapName ? `${API}/api/maps/${mapName}/` : null;
    const image = useImage(mapSrc);

    const calibration = useMemo(() => {
        return EMPTY_CALIBRATION;
    }, []);

    const normalizedCalibration = useMemo(() => {
        return normalizeCalibration(calibration, image);
    }, [calibration, image]);

    const project = useMemo(() => {
        return createProjector(data?.mapData, normalizedCalibration, image);
    }, [data?.mapData, normalizedCalibration, image]);

    const reverseProject = useMemo(() => {
        return createReverseProjector(data?.mapData, normalizedCalibration, image);
    }, [data?.mapData, normalizedCalibration, image]);

    const mapDebug = useMemo(() => {
        const frameRoundKeys = Object.keys(data?.framesByRound || {});
        const firstRoundKey = frameRoundKeys[0];
        const firstFrames = firstRoundKey ? data?.framesByRound?.[firstRoundKey] || [] : [];
        const firstFrame = firstFrames[0] || null;
        const firstPlayer = firstFrame?.players?.[0] || null;

        const mapData = data?.mapData || {};

        const hasUsableMapData =
            Number.isFinite(Number(mapData.pos_x)) &&
            Number.isFinite(Number(mapData.pos_y)) &&
            Number.isFinite(Number(mapData.scale));

        return {
            mapName,
            hasMapImage: Boolean(data?.hasMapImage),
            mapSrc,
            imageLoaded: Boolean(image),
            imageSize: image ? imageSize(image) : null,

            hasUsableMapData,
            mapData,

            autoMapCrop: data?.autoMapCrop || null,
            calibration,
            normalizedCalibration,

            resultKeys: data ? Object.keys(data) : [],
            rows: data?.rows || null,

            roundsCount: data?.rounds?.length || 0,
            playersCount: data?.players?.length || 0,

            framesByRoundKeys: frameRoundKeys,
            firstRoundKey,
            firstFrameTick: firstFrame?.tick || null,
            firstPlayerSample: firstPlayer
                ? {
                    name: firstPlayer.name,
                    side: firstPlayer.side,
                    x: firstPlayer.x,
                    y: firstPlayer.y,
                    z: firstPlayer.z,
                    health: firstPlayer.health,
                }
                : null,

            zonesCount: zones.length,
            draftPointsCount: currentPoints.length,
        };
    }, [
        data,
        mapName,
        mapSrc,
        image,
        calibration,
        normalizedCalibration,
        zones.length,
        currentPoints.length,
    ]);
    async function loadZones() {
        if (!mapName) return;

        setLoading(true);
        setError("");
        setMessage("");

        try {
            const payload = await apiRequest(`/api/zones/${mapName}/`, {
                token,
            });

            setZones(payload.zones || []);
            setMessage(`Завантажено зон: ${payload.count || 0}`);
        } catch (exc) {
            setError(exc.message);
        } finally {
            setLoading(false);
        }
    }

    async function saveZones() {
        if (!mapName) return;

        setSaving(true);
        setError("");
        setMessage("");

        try {
            const payload = await apiRequest(`/api/zones/${mapName}/`, {
                token,
                method: "POST",
                body: {
                    zones,
                },
            });

            setZones(payload.zones || []);
            setMessage(`Збережено зон: ${payload.count || 0}`);
        } catch (exc) {
            setError(exc.message);
        } finally {
            setSaving(false);
        }
    }

    function addCurrentZone() {
        setError("");
        setMessage("");

        if (currentPoints.length < 3) {
            setError("Для зони треба мінімум 3 точки");
            return;
        }

        const name = zoneName.trim();

        if (!name) {
            setError("Введи назву зони");
            return;
        }

        const idBase = slugify(name, `zone_${zones.length + 1}`);
        let finalId = idBase;
        let counter = 2;

        while (zones.some((z) => z.id === finalId)) {
            finalId = `${idBase}_${counter}`;
            counter += 1;
        }

        const nextZone = {
            id: finalId,
            name,
            type: zoneType,
            color: COLORS[zones.length % COLORS.length],
            polygon: currentPoints.map((p) => [
                Number(p.x.toFixed(3)),
                Number(p.y.toFixed(3)),
            ]),
        };

        setZones((prev) => [...prev, nextZone]);
        setCurrentPoints([]);
        setZoneName("");
        setMessage(`Зону "${name}" додано локально. Натисни Save zones.`);
    }

    function deleteZone(zoneId) {
        setZones((prev) => prev.filter((zone) => zone.id !== zoneId));

        if (selectedZoneId === zoneId) {
            setSelectedZoneId("");
        }
    }

    function clearDraft() {
        setCurrentPoints([]);
    }

    function undoPoint() {
        setCurrentPoints((prev) => prev.slice(0, -1));
    }

    function handleCanvasClick(event) {
        setError("");
        setMessage("");

        const canvas = canvasRef.current;

        if (!canvas) return;

        const point = canvasCoordinatesFromEvent(canvas, event);
        const gamePoint = reverseProject(point.x, point.y);

        if (!gamePoint) {
            console.log("ZoneEditor data:", data);
            console.log("ZoneEditor mapData:", data?.mapData);

            setError(
                `Не можу перевести canvas → game coordinates. ` +
                `mapName=${data?.mapName || "unknown"}, ` +
                `mapData=${JSON.stringify(data?.mapData || {})}. ` +
                `Скоріш за все backend не віддав pos_x / pos_y / scale.`
            );

            return;
        }

        setCurrentPoints((prev) => [
            ...prev,
            {
                x: gamePoint.x,
                y: gamePoint.y,
            },
        ]);
    }

    useEffect(() => {
        if (mapName) {
            loadZones();
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [mapName]);

    useEffect(() => {
        const canvas = canvasRef.current;

        if (!canvas) return;

        const ctx = canvas.getContext("2d", { alpha: false });

        ctx.clearRect(0, 0, CANVAS_SIZE, CANVAS_SIZE);

        const crop = normalizeCrop(normalizedCalibration.imageCrop, image);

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

            ctx.fillStyle = "rgba(0,0,0,0.22)";
            ctx.fillRect(0, 0, CANVAS_SIZE, CANVAS_SIZE);
        } else {
            drawGrid(ctx);
        }

        for (const zone of zones) {
            const points = (zone.polygon || [])
                .map(([x, y]) => project(x, y))
                .filter(Boolean);

            if (points.length < 3) continue;

            ctx.beginPath();

            points.forEach((point, index) => {
                if (index === 0) {
                    ctx.moveTo(point.x, point.y);
                } else {
                    ctx.lineTo(point.x, point.y);
                }
            });

            ctx.closePath();

            ctx.fillStyle =
                selectedZoneId === zone.id
                    ? `${zone.color || "#38bdf8"}55`
                    : `${zone.color || "#38bdf8"}33`;

            ctx.strokeStyle =
                selectedZoneId === zone.id
                    ? "#ffffff"
                    : zone.color || "#38bdf8";

            ctx.lineWidth = selectedZoneId === zone.id ? 4 : 2;
            ctx.fill();
            ctx.stroke();

            const center = polygonCenter(points);

            ctx.fillStyle = "rgba(0,0,0,0.72)";
            ctx.fillRect(center.x - 54, center.y - 15, 108, 30);

            ctx.fillStyle = "#ffffff";
            ctx.font = "14px Inter, system-ui";
            ctx.textAlign = "center";
            ctx.fillText(String(zone.name || zone.id).slice(0, 18), center.x, center.y + 5);
        }

        if (currentPoints.length) {
            const points = currentPoints
                .map((p) => project(p.x, p.y))
                .filter(Boolean);

            ctx.strokeStyle = "#fde047";
            ctx.fillStyle = "#fde047";
            ctx.lineWidth = 3;

            if (points.length >= 2) {
                ctx.beginPath();

                points.forEach((point, index) => {
                    if (index === 0) {
                        ctx.moveTo(point.x, point.y);
                    } else {
                        ctx.lineTo(point.x, point.y);
                    }
                });

                ctx.stroke();
            }

            for (const point of points) {
                ctx.beginPath();
                ctx.arc(point.x, point.y, 7, 0, Math.PI * 2);
                ctx.fill();

                ctx.strokeStyle = "rgba(0,0,0,0.85)";
                ctx.lineWidth = 2;
                ctx.stroke();
            }

            if (points.length >= 3) {
                ctx.beginPath();

                points.forEach((point, index) => {
                    if (index === 0) {
                        ctx.moveTo(point.x, point.y);
                    } else {
                        ctx.lineTo(point.x, point.y);
                    }
                });

                ctx.closePath();
                ctx.fillStyle = "rgba(253,224,71,0.16)";
                ctx.fill();
            }
        }

        ctx.fillStyle = "rgba(0,0,0,0.68)";
        ctx.fillRect(16, CANVAS_SIZE - 64, 430, 46);

        ctx.fillStyle = "#fff";
        ctx.font = "16px Inter, system-ui";
        ctx.textAlign = "left";
        ctx.fillText(
            `Zone Editor · ${mapName || "no map"} · points: ${currentPoints.length}`,
            28,
            CANVAS_SIZE - 36
        );
    }, [
        image,
        mapName,
        zones,
        currentPoints,
        selectedZoneId,
        project,
        normalizedCalibration,
    ]);

    if (!data) {
        return (
            <section className="empty-state">
                <div>
                    <h2>Zone Editor</h2>
                    <p>Спочатку відкрий або завантаж демку, щоб редактор знав мапу.</p>
                </div>
            </section>
        );
    }

    return (
        <div className="zone-editor-layout">
            <section className="viewer zone-editor-viewer">
                <div className="topbar">
                    <div>
                        <p className="eyebrow">Click map</p>
                        <h2>Розмітка зон</h2>
                        <p className="muted small">
                            Після збереження файл буде тут: backend/zones/{mapName}.json
                        </p>
                    </div>

                    <span className={data.hasMapImage ? "status ok" : "status warn"}>
            {data.hasMapImage ? "map image ok" : "no map image"}
          </span>
                </div>

                <div className="canvas-wrap">
                    <canvas
                        ref={canvasRef}
                        className="map-canvas zone-canvas"
                        width={CANVAS_SIZE}
                        height={CANVAS_SIZE}
                        onClick={handleCanvasClick}
                    />
                </div>
            </section>
            <aside className="panel zone-editor-sidebar">
                <div className="panel-title">
                    <div>
                        <p className="eyebrow">Zone Editor</p>
                        <h2>{mapName}</h2>
                    </div>

                    <button onClick={loadZones} disabled={loading}>
                        {loading ? "Loading..." : "Reload"}
                    </button>
                </div>

                <p className="muted small">
                    Клікай по карті, щоб ставити точки полігона. Координати зберігаються в game coordinates, не в пікселях.
                </p>

                <label className="field">
                    <span>Назва зони</span>
                    <input
                        value={zoneName}
                        onChange={(event) => setZoneName(event.target.value)}
                        placeholder="A Site / Mid / Jungle"
                    />
                </label>

                <label className="field">
                    <span>Тип</span>
                    <select
                        value={zoneType}
                        onChange={(event) => setZoneType(event.target.value)}
                    >
                        <option value="position">position</option>
                        <option value="site">site</option>
                        <option value="mid">mid</option>
                        <option value="spawn">spawn</option>
                        <option value="connector">connector</option>
                        <option value="danger">danger</option>
                    </select>
                </label>

                <div className="zone-actions">
                    <button onClick={undoPoint} disabled={!currentPoints.length}>
                        Undo point
                    </button>

                    <button onClick={clearDraft} disabled={!currentPoints.length}>
                        Clear draft
                    </button>

                    <button className="primary" onClick={addCurrentZone}>
                        Add zone
                    </button>

                    <button className="primary" onClick={saveZones} disabled={saving}>
                        {saving ? "Saving..." : "Save zones"}
                    </button>
                </div>

                <div className="zone-debug">
                    <b>Draft points:</b> {currentPoints.length}
                </div>

                {message ? <div className="success">{message}</div> : null}
                {error ? <div className="error">{error}</div> : null}
                <details className="zone-json-debug" open>
                    <summary>Map debug JSON</summary>

                    <pre>{JSON.stringify(mapDebug, null, 2)}</pre>
                </details>
                <section className="zone-list">
                    <div className="panel-title">
                        <h2>Zones</h2>
                        <span className="status ok">{zones.length}</span>
                    </div>

                    {!zones.length ? (
                        <p className="muted small">Ще нема зон для цієї мапи.</p>
                    ) : (
                        zones.map((zone) => (
                            <article
                                key={zone.id}
                                className={
                                    selectedZoneId === zone.id
                                        ? "zone-item active"
                                        : "zone-item"
                                }
                                onClick={() => setSelectedZoneId(zone.id)}
                            >
                                <i style={{ background: zone.color || "#38bdf8" }} />

                                <div>
                                    <b>{zone.name}</b>
                                    <span>
                    {zone.id} · {zone.type} · {(zone.polygon || []).length} pts
                  </span>
                                </div>

                                <button
                                    onClick={(event) => {
                                        event.stopPropagation();
                                        deleteZone(zone.id);
                                    }}
                                >
                                    Delete
                                </button>
                            </article>
                        ))
                    )}
                </section>
            </aside>

        </div>
    );
}