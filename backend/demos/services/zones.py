from __future__ import annotations

import json
import re
from collections import defaultdict
from pathlib import Path
from typing import Any


BACKEND_DIR = Path(__file__).resolve().parents[2]
ZONES_DIR = BACKEND_DIR / "zones"
ZONES_DIR.mkdir(parents=True, exist_ok=True)


DEFAULT_COLORS = [
    "#38bdf8",
    "#f97316",
    "#22c55e",
    "#a855f7",
    "#eab308",
    "#ef4444",
    "#14b8a6",
    "#ec4899",
]


def safe_map_name(map_name: str) -> str:
    cleaned = re.sub(r"[^a-zA-Z0-9_\-]", "", str(map_name or "").strip())
    return cleaned or "unknown"


def zone_file_path(map_name: str) -> Path:
    return ZONES_DIR / f"{safe_map_name(map_name)}.json"


def load_zones_for_map(map_name: str) -> list[dict[str, Any]]:
    path = zone_file_path(map_name)

    if not path.exists():
        return []

    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except Exception:
        return []

    zones = data.get("zones", []) if isinstance(data, dict) else data

    if not isinstance(zones, list):
        return []

    normalized = []

    for index, zone in enumerate(zones):
        if not isinstance(zone, dict):
            continue

        safe = normalize_zone(zone, index)

        if safe:
            normalized.append(safe)

    return normalized


def _safe_text(value: Any, fallback: str, max_length: int = 120) -> str:
    text = str(value or "").strip() or fallback
    return text[:max_length]


def _safe_color(value: Any, index: int = 0) -> str:
    text = str(value or "").strip()

    if re.match(r"^#[0-9a-fA-F]{6}$", text):
        return text

    return DEFAULT_COLORS[index % len(DEFAULT_COLORS)]


def _safe_point(point: Any) -> list[float] | None:
    if not isinstance(point, (list, tuple)) or len(point) < 2:
        return None

    try:
        x = round(float(point[0]), 3)
        y = round(float(point[1]), 3)
    except Exception:
        return None

    return [x, y]


def normalize_zone(raw: dict[str, Any], index: int) -> dict[str, Any] | None:
    polygon_raw = raw.get("polygon", [])

    if not isinstance(polygon_raw, list):
        return None

    polygon = []

    for point in polygon_raw:
        safe = _safe_point(point)

        if safe is not None:
            polygon.append(safe)

    if len(polygon) < 3:
        return None

    name = _safe_text(raw.get("name"), f"Zone {index + 1}", 80)
    zone_id = _safe_text(raw.get("id"), f"zone_{index + 1}", 80)

    zone_id = re.sub(r"\s+", "_", zone_id.strip().lower())
    zone_id = re.sub(r"[^\w\-а-яА-ЯіІїЇєЄґҐ]+", "_", zone_id)
    zone_id = zone_id.strip("_") or f"zone_{index + 1}"

    return {
        "id": zone_id,
        "name": name,
        "type": _safe_text(raw.get("type"), "position", 40),
        "color": _safe_color(raw.get("color"), index),
        "polygon": polygon,
    }


def save_zones_for_map(map_name: str, zones: list[dict[str, Any]]) -> list[dict[str, Any]]:
    normalized = []

    for index, zone in enumerate(zones):
        if not isinstance(zone, dict):
            continue

        safe = normalize_zone(zone, index)

        if safe is not None:
            normalized.append(safe)

    path = zone_file_path(map_name)

    payload = {
        "mapName": safe_map_name(map_name),
        "zones": normalized,
    }

    temp_path = path.with_suffix(".tmp")
    temp_path.write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8")
    temp_path.replace(path)

    return normalized


def polygon_area(polygon: list[list[float]]) -> float:
    if len(polygon) < 3:
        return 0.0

    area = 0.0

    for i in range(len(polygon)):
        x1, y1 = polygon[i]
        x2, y2 = polygon[(i + 1) % len(polygon)]
        area += x1 * y2 - x2 * y1

    return abs(area) / 2.0


def point_in_polygon(x: float, y: float, polygon: list[list[float]]) -> bool:
    inside = False
    j = len(polygon) - 1

    for i in range(len(polygon)):
        xi, yi = polygon[i]
        xj, yj = polygon[j]

        intersects = ((yi > y) != (yj > y)) and (
            x < ((xj - xi) * (y - yi) / ((yj - yi) or 1e-9) + xi)
        )

        if intersects:
            inside = not inside

        j = i

    return inside


def find_zone_for_point_from_zones(
    zones: list[dict[str, Any]],
    x: float,
    y: float,
) -> dict[str, Any] | None:
    matched = []

    for zone in zones:
        polygon = zone.get("polygon") or []

        if len(polygon) >= 3 and point_in_polygon(float(x), float(y), polygon):
            matched.append(zone)

    if not matched:
        return None

    # Якщо точка попала в кілька зон — беремо найменшу.
    matched.sort(key=lambda zone: polygon_area(zone.get("polygon") or []))
    return matched[0]


def find_zone_for_point(map_name: str, x: float, y: float) -> dict[str, Any] | None:
    zones = load_zones_for_map(map_name)
    return find_zone_for_point_from_zones(zones, x, y)


def _event_value(row: dict[str, Any], *keys: str) -> Any:
    for key in keys:
        if key in row and row.get(key) not in (None, ""):
            return row.get(key)

    return ""


def _event_name(row: dict[str, Any], *keys: str) -> str:
    return str(_event_value(row, *keys) or "").strip()


def _event_steamid(row: dict[str, Any], *keys: str) -> str:
    return str(_event_value(row, *keys) or "").strip()


def _event_tick(row: dict[str, Any]) -> int:
    for key in ("tick", "game_tick", "event_tick", "start_tick", "start_tic"):
        value = row.get(key)

        if value not in (None, ""):
            try:
                return int(float(value))
            except Exception:
                pass

    return 0


def _event_round(row: dict[str, Any]) -> int:
    for key in ("round_num", "round", "round_number", "roundNumber"):
        value = row.get(key)

        if value not in (None, ""):
            try:
                return int(float(value))
            except Exception:
                pass

    return 0


def _event_xy(row: dict[str, Any], prefixes: list[str]) -> tuple[float, float] | None:
    for prefix in prefixes:
        x_keys = [
            f"{prefix}_X",
            f"{prefix}_x",
            f"{prefix}X",
            f"{prefix}x",
            f"{prefix}_pos_x",
            f"{prefix}_position_x",
        ]
        y_keys = [
            f"{prefix}_Y",
            f"{prefix}_y",
            f"{prefix}Y",
            f"{prefix}y",
            f"{prefix}_pos_y",
            f"{prefix}_position_y",
        ]

        x_value = _event_value(row, *x_keys)
        y_value = _event_value(row, *y_keys)

        if x_value not in (None, "") and y_value not in (None, ""):
            try:
                return float(x_value), float(y_value)
            except Exception:
                pass

    return None


def _player_name(player: dict[str, Any]) -> str:
    return str(
        player.get("name")
        or player.get("playerName")
        or player.get("steamName")
        or player.get("steamId")
        or player.get("steamid")
        or "unknown"
    )


def _player_steamid(player: dict[str, Any]) -> str:
    return str(
        player.get("steamId")
        or player.get("steamid")
        or player.get("SteamID")
        or ""
    )


def _same_player(player: dict[str, Any], name: str = "", steamid: str = "") -> bool:
    player_name = str(player.get("name") or "").strip().lower()
    player_steamid = _player_steamid(player).strip()

    name = str(name or "").strip().lower()
    steamid = str(steamid or "").strip()

    if steamid and player_steamid and steamid == player_steamid:
        return True

    if name and player_name and name == player_name:
        return True

    return False


def _all_frames_with_round(frames_by_round: dict[str, list[dict[str, Any]]]) -> list[tuple[int, dict[str, Any]]]:
    out = []

    for round_key, frames in frames_by_round.items():
        try:
            round_num = int(round_key)
        except Exception:
            round_num = 0

        for frame in frames:
            out.append((round_num, frame))

    return out


def _infer_round_from_tick(frames_by_round: dict[str, list[dict[str, Any]]], tick: int) -> int:
    best_round = 0
    best_diff = None

    for round_num, frame in _all_frames_with_round(frames_by_round):
        frame_tick = int(frame.get("tick") or 0)
        diff = abs(frame_tick - tick)

        if best_diff is None or diff < best_diff:
            best_round = round_num
            best_diff = diff

    return best_round


def _frames_to_search(
    frames_by_round: dict[str, list[dict[str, Any]]],
    round_num: int,
) -> list[dict[str, Any]]:
    if round_num:
        return frames_by_round.get(str(round_num)) or []

    return [frame for _, frame in _all_frames_with_round(frames_by_round)]


def _nearest_player_in_frames(
    frames_by_round: dict[str, list[dict[str, Any]]],
    round_num: int,
    tick: int,
    player_name: str = "",
    steamid: str = "",
) -> dict[str, Any] | None:
    frames = _frames_to_search(frames_by_round, round_num)

    if not frames:
        return None

    nearest_player = None
    nearest_diff = None

    for frame in frames:
        frame_tick = int(frame.get("tick") or 0)
        diff = abs(frame_tick - tick)

        if nearest_diff is not None and diff > nearest_diff:
            continue

        for player in frame.get("players", []):
            if _same_player(player, player_name, steamid):
                nearest_player = player
                nearest_diff = diff
                break

    return nearest_player


def attach_zones_to_frames(
    map_name: str,
    frames_by_round: dict[str, list[dict[str, Any]]],
) -> dict[str, Any]:
    zones = load_zones_for_map(map_name)

    if not zones:
        return {
            "zones": [],
            "framesByRound": frames_by_round,
        }

    for frames in frames_by_round.values():
        for frame in frames:
            for player in frame.get("players", []):
                x = player.get("x")
                y = player.get("y")

                if x is None or y is None:
                    continue

                zone = find_zone_for_point_from_zones(zones, float(x), float(y))

                if zone:
                    player["zoneId"] = zone.get("id")
                    player["zoneName"] = zone.get("name")
                    player["zoneType"] = zone.get("type")
                    player["zoneColor"] = zone.get("color")
                else:
                    player["zoneId"] = None
                    player["zoneName"] = "Unknown"
                    player["zoneType"] = "unknown"
                    player["zoneColor"] = "#64748b"

    return {
        "zones": [
            {
                "id": zone.get("id"),
                "name": zone.get("name"),
                "type": zone.get("type"),
                "color": zone.get("color"),
            }
            for zone in zones
        ],
        "framesByRound": frames_by_round,
    }


def _init_zone_row(zone: dict[str, Any], tick: int) -> dict[str, Any]:
    return {
        "zoneId": zone.get("id"),
        "zoneName": zone.get("name"),
        "zoneType": zone.get("type"),
        "zoneColor": zone.get("color"),
        "seconds": 0.0,
        "percent": 0.0,
        "visits": 0,
        "roundsVisited": 0,
        "kills": 0,
        "deaths": 0,
        "kd": 0.0,
        "firstTick": tick,
        "lastTick": tick,
    }


def _init_zone_round_row(
    player_name: str,
    side: str,
    round_num: int,
    zone: dict[str, Any],
    tick: int,
) -> dict[str, Any]:
    return {
        "player": player_name,
        "side": str(side or "").lower(),
        "round": round_num,
        "zoneId": zone.get("id"),
        "zoneName": zone.get("name"),
        "zoneType": zone.get("type"),
        "zoneColor": zone.get("color"),
        "seconds": 0.0,
        "visits": 0,
        "kills": 0,
        "deaths": 0,
        "kd": 0.0,
        "firstTick": tick,
        "lastTick": tick,
    }


def _ensure_total_row(
    stats: dict[str, dict[str, dict[str, Any]]],
    player_name: str,
    zone: dict[str, Any],
    tick: int,
) -> dict[str, Any]:
    zone_id = zone["id"]

    if zone_id not in stats[player_name]:
        stats[player_name][zone_id] = _init_zone_row(zone, tick)

    return stats[player_name][zone_id]


def _ensure_round_row(
    round_stats: dict[tuple[str, int, str], dict[str, Any]],
    player_name: str,
    side: str,
    round_num: int,
    zone: dict[str, Any],
    tick: int,
) -> dict[str, Any]:
    key = (player_name, round_num, zone["id"])

    if key not in round_stats:
        round_stats[key] = _init_zone_round_row(
            player_name=player_name,
            side=side,
            round_num=round_num,
            zone=zone,
            tick=tick,
        )

    return round_stats[key]


def _resolve_event_zone(
    zones: list[dict[str, Any]],
    zone_by_id: dict[str, dict[str, Any]],
    frames_by_round: dict[str, list[dict[str, Any]]],
    row: dict[str, Any],
    tick: int,
    round_num: int,
    name: str,
    steamid: str,
    xy_prefixes: list[str],
) -> dict[str, Any] | None:
    xy = _event_xy(row, xy_prefixes)

    nearest_player = _nearest_player_in_frames(
        frames_by_round=frames_by_round,
        round_num=round_num,
        tick=tick,
        player_name=name,
        steamid=steamid,
    )

    if xy:
        zone = find_zone_for_point_from_zones(zones, xy[0], xy[1])

        if not zone:
            return None

        return {
            "player": _player_name(nearest_player) if nearest_player else (name or steamid or "unknown"),
            "side": nearest_player.get("side") if nearest_player else "",
            "round": round_num,
            "tick": tick,
            "zone": zone,
            "source": "event_xy",
        }

    if nearest_player:
        zone_id = nearest_player.get("zoneId")
        zone = zone_by_id.get(zone_id)

        if not zone:
            return None

        return {
            "player": _player_name(nearest_player),
            "side": nearest_player.get("side") or "",
            "round": round_num,
            "tick": tick,
            "zone": zone,
            "source": "nearest_frame",
        }

    return None


def build_zone_stats(
    map_name: str,
    frames_by_round: dict[str, list[dict[str, Any]]],
    kills: list[dict[str, Any]],
    tickrate: int = 64,
    tick_step: int = 64,
    rounds: list[dict[str, Any]] | None = None,
) -> dict[str, Any]:
    zones = load_zones_for_map(map_name)

    debug = {
        "killsEvents": len(kills or []),
        "attackerResolved": 0,
        "victimResolved": 0,
        "killsAdded": 0,
        "deathsAdded": 0,
        "unresolvedSamples": [],
        "firstKillKeys": list((kills[0] or {}).keys()) if kills else [],
    }

    if not zones:
        return {
            "zones": [],
            "zoneStatsByPlayer": {},
            "zoneStatsRows": [],
            "zoneDeathHeat": [],
            "zoneLeaderboard": [],
            "zoneKillDebug": debug,
        }

    zone_by_id = {zone["id"]: zone for zone in zones}

    seconds_per_sample = max(
        0.001,
        float(tick_step or 64) / max(1, float(tickrate or 64)),
    )

    stats: dict[str, dict[str, dict[str, Any]]] = defaultdict(dict)
    round_stats: dict[tuple[str, int, str], dict[str, Any]] = {}
    seen_rounds: dict[tuple[str, str], set[int]] = defaultdict(set)
    previous_zone_by_player_round: dict[tuple[str, int], str | None] = {}
    stats_start_by_round = {
        int(row.get("roundNum") or 0): int(
            row.get("statsStart")
            or row.get("freezeEnd")
            or row.get("start")
            or 0
        )
        for row in rounds or []
        if int(row.get("roundNum") or 0)
    }

    # 1. Час / visits
    for round_key, frames in frames_by_round.items():
        try:
            round_num = int(round_key)
        except Exception:
            round_num = 0

        for frame in frames:
            tick = int(frame.get("tick") or 0)
            stats_start = stats_start_by_round.get(round_num, 0)

            if stats_start and tick < stats_start:
                continue

            for player in frame.get("players", []):
                player_name = _player_name(player)
                side = str(player.get("side") or "").lower()
                zone_id = player.get("zoneId")

                if not zone_id:
                    continue

                zone = zone_by_id.get(zone_id)

                if not zone:
                    continue

                total_row = _ensure_total_row(stats, player_name, zone, tick)
                round_row = _ensure_round_row(round_stats, player_name, side, round_num, zone, tick)

                total_row["seconds"] += seconds_per_sample
                total_row["firstTick"] = min(total_row["firstTick"], tick)
                total_row["lastTick"] = max(total_row["lastTick"], tick)

                round_row["seconds"] += seconds_per_sample
                round_row["firstTick"] = min(round_row["firstTick"], tick)
                round_row["lastTick"] = max(round_row["lastTick"], tick)

                seen_rounds[(player_name, zone_id)].add(round_num)

                prev_key = (player_name, round_num)
                previous_zone = previous_zone_by_player_round.get(prev_key)

                if previous_zone != zone_id:
                    total_row["visits"] += 1
                    round_row["visits"] += 1
                    previous_zone_by_player_round[prev_key] = zone_id

    # 2. Kills / deaths
    for kill in kills or []:
        tick = _event_tick(kill)
        round_num = _event_round(kill)

        if not round_num and tick:
            round_num = _infer_round_from_tick(frames_by_round, tick)

        attacker_name = _event_name(
            kill,
            "attacker_name",
            "attacker",
            "attackerName",
            "attacker_player_name",
            "attackerName",
        )
        attacker_steamid = _event_steamid(
            kill,
            "attacker_steamid",
            "attacker_steamId",
            "attackerSteamid",
            "attackerSteamId",
            "attacker_steam_id",
        )

        victim_name = _event_name(
            kill,
            "victim_name",
            "victim",
            "victimName",
            "user_name",
            "player_name",
            "user",
        )
        victim_steamid = _event_steamid(
            kill,
            "victim_steamid",
            "victim_steamId",
            "user_steamid",
            "user_steamId",
            "victimSteamid",
            "victimSteamId",
            "user_steam_id",
        )

        attacker_resolved = _resolve_event_zone(
            zones=zones,
            zone_by_id=zone_by_id,
            frames_by_round=frames_by_round,
            row=kill,
            tick=tick,
            round_num=round_num,
            name=attacker_name,
            steamid=attacker_steamid,
            xy_prefixes=["attacker"],
        )

        victim_resolved = _resolve_event_zone(
            zones=zones,
            zone_by_id=zone_by_id,
            frames_by_round=frames_by_round,
            row=kill,
            tick=tick,
            round_num=round_num,
            name=victim_name,
            steamid=victim_steamid,
            xy_prefixes=["user", "victim"],
        )

        if attacker_resolved:
            debug["attackerResolved"] += 1

            player_name = attacker_resolved["player"]
            side = attacker_resolved["side"]
            zone = attacker_resolved["zone"]

            total_row = _ensure_total_row(stats, player_name, zone, tick)
            round_row = _ensure_round_row(round_stats, player_name, side, round_num, zone, tick)

            total_row["kills"] += 1
            round_row["kills"] += 1
            debug["killsAdded"] += 1

        if victim_resolved:
            debug["victimResolved"] += 1

            player_name = victim_resolved["player"]
            side = victim_resolved["side"]
            zone = victim_resolved["zone"]

            total_row = _ensure_total_row(stats, player_name, zone, tick)
            round_row = _ensure_round_row(round_stats, player_name, side, round_num, zone, tick)

            total_row["deaths"] += 1
            round_row["deaths"] += 1
            debug["deathsAdded"] += 1

        if not attacker_resolved or not victim_resolved:
            if len(debug["unresolvedSamples"]) < 8:
                debug["unresolvedSamples"].append(
                    {
                        "tick": tick,
                        "round": round_num,
                        "attacker_name": attacker_name,
                        "victim_name": victim_name,
                        "keys": list(kill.keys()),
                        "attackerResolved": bool(attacker_resolved),
                        "victimResolved": bool(victim_resolved),
                    }
                )

    # 3. Finalize
    zone_leaderboard = []
    death_heat_map: dict[str, dict[str, Any]] = {}

    for player_name, zone_map in stats.items():
        total_seconds = sum(row["seconds"] for row in zone_map.values())

        for zone_id, row in zone_map.items():
            row["seconds"] = round(row["seconds"], 2)
            row["percent"] = round((row["seconds"] / max(total_seconds, 0.001)) * 100, 1)
            row["roundsVisited"] = len(seen_rounds[(player_name, zone_id)])
            row["kd"] = round(row["kills"] / max(1, row["deaths"]), 2)

            zone_leaderboard.append({"player": player_name, **row})

            if zone_id not in death_heat_map:
                death_heat_map[zone_id] = {
                    "zoneId": zone_id,
                    "zoneName": row["zoneName"],
                    "zoneType": row["zoneType"],
                    "zoneColor": row["zoneColor"],
                    "deaths": 0,
                    "kills": 0,
                    "seconds": 0.0,
                    "players": set(),
                }

            death_heat_map[zone_id]["deaths"] += row["deaths"]
            death_heat_map[zone_id]["kills"] += row["kills"]
            death_heat_map[zone_id]["seconds"] += row["seconds"]

            if row["deaths"] > 0:
                death_heat_map[zone_id]["players"].add(player_name)

    zone_stats_rows = []

    for row in round_stats.values():
        row["seconds"] = round(row["seconds"], 2)
        row["kd"] = round(row["kills"] / max(1, row["deaths"]), 2)
        zone_stats_rows.append(row)

    zone_stats_rows.sort(key=lambda item: (item["round"], item["player"], -item["seconds"]))

    zone_leaderboard.sort(
        key=lambda item: (item["deaths"], item["kills"], item["seconds"]),
        reverse=True,
    )

    zone_death_heat = []

    for row in death_heat_map.values():
        row["seconds"] = round(row["seconds"], 2)
        row["players"] = sorted(list(row["players"]))
        zone_death_heat.append(row)

    zone_death_heat.sort(
        key=lambda item: (item["deaths"], item["kills"], item["seconds"]),
        reverse=True,
    )

    return {
        "zones": [
            {
                "id": zone.get("id"),
                "name": zone.get("name"),
                "type": zone.get("type"),
                "color": zone.get("color"),
            }
            for zone in zones
        ],
        "zoneStatsByPlayer": {
            player_name: dict(zone_map)
            for player_name, zone_map in stats.items()
        },
        "zoneStatsRows": zone_stats_rows,
        "zoneDeathHeat": zone_death_heat,
        "zoneLeaderboard": zone_leaderboard[:100],
        "zoneKillDebug": debug,
    }
