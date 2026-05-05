from __future__ import annotations

import json
import math
import re
from pathlib import Path
from typing import Any


BACKEND_DIR = Path(__file__).resolve().parents[2]
CALIBRATIONS_DIR = BACKEND_DIR / "map_calibrations"
CALIBRATIONS_DIR.mkdir(parents=True, exist_ok=True)


def safe_map_name(map_name: str) -> str:
    cleaned = re.sub(r"[^a-zA-Z0-9_\-]", "", str(map_name or "").strip())

    if not cleaned:
        cleaned = "unknown"

    return cleaned


def calibration_file_path(map_name: str) -> Path:
    return CALIBRATIONS_DIR / f"{safe_map_name(map_name)}.json"


def load_map_calibration(map_name: str) -> dict[str, Any] | None:
    path = calibration_file_path(map_name)

    if not path.exists():
        return None

    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except Exception:
        return None

    if not isinstance(data, dict):
        return None

    return data


def _safe_float(value: Any, default: float = 0.0) -> float:
    try:
        parsed = float(value)

        if math.isnan(parsed) or math.isinf(parsed):
            return default

        return parsed
    except Exception:
        return default


def _normalize_point(raw: dict[str, Any], index: int) -> dict[str, Any] | None:
    if not isinstance(raw, dict):
        return None

    game = raw.get("game")
    canvas = raw.get("canvas")

    if not isinstance(game, list) or len(game) < 2:
        return None

    if not isinstance(canvas, list) or len(canvas) < 2:
        return None

    return {
        "id": str(raw.get("id") or f"point_{index + 1}"),
        "round": raw.get("round"),
        "player": str(raw.get("player") or ""),
        "side": str(raw.get("side") or ""),
        "game": [
            round(_safe_float(game[0]), 3),
            round(_safe_float(game[1]), 3),
        ],
        "canvas": [
            round(_safe_float(canvas[0]), 3),
            round(_safe_float(canvas[1]), 3),
        ],
    }


def _normalize_transform(raw: dict[str, Any] | None) -> dict[str, float] | None:
    if not isinstance(raw, dict):
        return None

    required = ["a", "b", "c", "d", "e", "f"]

    if not all(key in raw for key in required):
        return None

    return {
        key: round(_safe_float(raw[key]), 9)
        for key in required
    }


def save_map_calibration(
    map_name: str,
    points: list[dict[str, Any]],
    transform: dict[str, Any] | None,
    meta: dict[str, Any] | None = None,
) -> dict[str, Any]:
    safe_name = safe_map_name(map_name)

    normalized_points = []

    for index, point in enumerate(points):
        normalized = _normalize_point(point, index)

        if normalized is not None:
            normalized_points.append(normalized)

    normalized_transform = _normalize_transform(transform)

    payload = {
        "mapName": safe_name,
        "type": "affine",
        "points": normalized_points,
        "transform": normalized_transform,
        "meta": meta or {},
    }

    path = calibration_file_path(safe_name)
    temp_path = path.with_suffix(".tmp")

    temp_path.write_text(
        json.dumps(payload, ensure_ascii=False, indent=2),
        encoding="utf-8",
    )

    temp_path.replace(path)

    return payload