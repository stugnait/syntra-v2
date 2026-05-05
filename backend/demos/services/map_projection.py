from __future__ import annotations

import json
from pathlib import Path
from typing import Any

BACKEND_DIR = Path(__file__).resolve().parents[2]
LOCAL_MAP_DATA_PATH = BACKEND_DIR / "map_data" / "cs2_map_data.json"


def normalize_map_name(map_name: str) -> str:
    text = str(map_name or "").strip()
    if not text:
        return "unknown"
    text = text.replace("\\", "/").split("/")[-1]
    text = text.replace(".bsp", "").replace(".vpk", "")
    return text


def _safe_float(value: Any, default: float = 0.0) -> float:
    try:
        return float(value)
    except Exception:
        return default


def _normalize_map_data(raw: Any, source: str) -> dict[str, Any]:
    if not isinstance(raw, dict):
        return {}
    pos_x = raw.get("pos_x", raw.get("posX", raw.get("x")))
    pos_y = raw.get("pos_y", raw.get("posY", raw.get("y")))
    scale = raw.get("scale")
    if pos_x is None or pos_y is None or scale is None:
        return {}
    return {
        "pos_x": _safe_float(pos_x),
        "pos_y": _safe_float(pos_y),
        "scale": _safe_float(scale, 1.0),
        "source": raw.get("source") or source,
    }


def _load_awpy_map_data(map_name: str) -> dict[str, Any]:
    normalized = normalize_map_name(map_name)
    for import_path in ("awpy.data.map_data", "awpy.data"):
        try:
            module = __import__(import_path, fromlist=["MAP_DATA"])
            source = getattr(module, "MAP_DATA", None)
            if not isinstance(source, dict):
                continue
            normalized_data = _normalize_map_data(source.get(normalized), f"awpy:{import_path}")
            if normalized_data:
                return normalized_data
        except Exception:
            continue
    return {}


def _load_local_map_data(map_name: str) -> dict[str, Any]:
    normalized = normalize_map_name(map_name)
    if not LOCAL_MAP_DATA_PATH.exists():
        return {}
    try:
        payload = json.loads(LOCAL_MAP_DATA_PATH.read_text(encoding="utf-8"))
    except Exception:
        return {}
    if not isinstance(payload, dict):
        return {}
    return _normalize_map_data(payload.get(normalized), "local_fallback")


def get_map_data(map_name: str) -> dict[str, Any]:
    normalized = normalize_map_name(map_name)
    awpy = _load_awpy_map_data(normalized)
    if awpy:
        return awpy
    local = _load_local_map_data(normalized)
    if local:
        return local
    return {"source": "missing", "error": f"No map data for {normalized}"}
