from __future__ import annotations

import json
import math
from collections import defaultdict
from pathlib import Path
from typing import Any, Iterable

from .map_projection import get_map_data, normalize_map_name

try:
    from .zones import attach_zones_to_frames, build_zone_stats
except Exception:
    def attach_zones_to_frames(map_name: str, frames_by_round: dict[str, list[dict[str, Any]]]) -> dict[str, Any]:
        return {"zones": [], "framesByRound": frames_by_round}

    def build_zone_stats(
        map_name: str,
        frames_by_round: dict[str, list[dict[str, Any]]],
        kills: list[dict[str, Any]],
        tickrate: int = 64,
        tick_step: int = 64,
        rounds: list[dict[str, Any]] | None = None,
    ) -> dict[str, Any]:
        return {
            "zones": [],
            "zoneStatsByPlayer": {},
            "zoneStatsRows": [],
            "zoneDeathHeat": [],
            "zoneLeaderboard": [],
            "zoneKillDebug": {"error": "zones.py not loaded"},
        }

UTILITY_WEAPONS = {
    "hegrenade", "he grenade", "grenade", "inferno", "incgrenade",
    "incendiary", "molotov", "weapon_hegrenade", "weapon_molotov", "weapon_incgrenade",
}


class ParseConfig:
    def __init__(self, tick_step: int = 64, max_frames_per_round: int = 650, max_grenade_points_per_track: int = 500):
        self.tick_step = max(1, min(int(tick_step or 64), 256))
        self.max_frames_per_round = max(100, int(max_frames_per_round or 650))
        self.max_grenade_points_per_track = max(50, int(max_grenade_points_per_track or 500))

    def to_dict(self) -> dict[str, Any]:
        return {
            "tickStep": self.tick_step,
            "maxFramesPerRound": self.max_frames_per_round,
            "maxGrenadePointsPerTrack": self.max_grenade_points_per_track,
            "parser": "demoparser2",
        }


def _jsonable(value: Any) -> Any:
    if value is None or isinstance(value, (str, bool, int)):
        return value
    if isinstance(value, float):
        if math.isnan(value) or math.isinf(value):
            return None
        return value
    if isinstance(value, dict):
        return {str(k): _jsonable(v) for k, v in value.items()}
    if isinstance(value, (list, tuple, set)):
        return [_jsonable(v) for v in value]
    try:
        if hasattr(value, "item"):
            return _jsonable(value.item())
    except Exception:
        pass
    return str(value)


def _to_records(df: Any) -> list[dict[str, Any]]:
    if df is None:
        return []
    if isinstance(df, list):
        return [_jsonable(row) for row in df if isinstance(row, dict)]
    if hasattr(df, "to_dicts"):
        rows = df.to_dicts()
    elif hasattr(df, "to_dict"):
        try:
            rows = df.to_dict(orient="records")
        except TypeError:
            rows = df.to_dict("records")
    else:
        rows = []
    return [_jsonable(row) for row in rows]


def _row_get(row: dict[str, Any], *names: str, default: Any = None) -> Any:
    for name in names:
        if name in row and row[name] not in (None, ""):
            return row[name]
    return default


def _s(value: Any) -> str:
    return "" if value is None else str(value).strip()


def _same(a: Any, b: Any) -> bool:
    return _s(a).lower() == _s(b).lower()


def _i(value: Any, default: int = 0) -> int:
    try:
        return int(value)
    except Exception:
        try:
            return int(float(value))
        except Exception:
            return default


def _f(value: Any, default: float = 0.0) -> float:
    try:
        parsed = float(value)
        if math.isnan(parsed) or math.isinf(parsed):
            return default
        return parsed
    except Exception:
        return default


def _round_num(row: dict[str, Any]) -> int:
    explicit = _row_get(row, "round_num", "round", "round_number", "roundNumber")
    if explicit not in (None, ""):
        return _i(explicit)
    total = _row_get(row, "total_rounds_played")
    if total not in (None, ""):
        # demoparser reports how many rounds were already played. For UI we use 1-based round numbers.
        return _i(total) + 1
    return 0


def _tick(row: dict[str, Any]) -> int:
    return _i(_row_get(row, "tick", "game_tick", "start_tick", "start_tic", "start"))


def _boolish(value: Any) -> bool:
    if isinstance(value, bool):
        return value
    if isinstance(value, (int, float)):
        return bool(value)
    return _s(value).lower() in {"1", "true", "yes", "y"}


def _is_warmup_row(row: dict[str, Any]) -> bool:
    return _boolish(_row_get(row, "is_warmup_period", "isWarmupPeriod", "warmup"))


def _weapon(row: dict[str, Any]) -> str:
    return _s(_row_get(row, "weapon", "weapon_name", "weaponName", default="")).lower()


def _attacker(row: dict[str, Any]) -> str:
    return _s(_row_get(row, "attacker_name", "attacker", "attackerName", "attacker_player_name", "player_name"))


def _victim(row: dict[str, Any]) -> str:
    return _s(_row_get(row, "user_name", "victim_name", "victim", "victimName", "player_name"))


def _assister(row: dict[str, Any]) -> str:
    return _s(_row_get(row, "assister_name", "assister", "assisterName"))


def _damage_attacker(row: dict[str, Any]) -> str:
    return _s(_row_get(row, "attacker_name", "attacker", "player_name"))


def _damage_amount(row: dict[str, Any]) -> float:
    return _f(_row_get(row, "dmg_health_real", "dmg_health", "health_damage", "damage", "dmg_health_real"))


def _damage_weapon(row: dict[str, Any]) -> str:
    return _s(_row_get(row, "weapon", "weapon_name", "weapon_originalowner_xuid")).lower()


def _thrower(row: dict[str, Any]) -> str:
    return _s(_row_get(row, "thrower_name", "thrower", "player_name", "name"))


def _empty_player(name: str) -> bool:
    return _s(name).lower() in {"", "world", "worldspawn", "none", "null", "0"}


def _side_from_team_num(value: Any) -> str:
    n = _i(value, -1)
    if n == 2:
        return "T"
    if n == 3:
        return "CT"
    return ""


def _side(row: dict[str, Any], prefix: str = "") -> str:
    keys = (
        [f"{prefix}_side", f"{prefix}_team", f"{prefix}_team_name", f"{prefix}_team_num", f"{prefix}_team_clan_name"]
        if prefix
        else ["side", "team", "team_name", "team_num", "player_side", "player_team", "player_team_num"]
    )
    value = _row_get(row, *keys)
    if value is None:
        return ""
    team_from_num = _side_from_team_num(value)
    if team_from_num:
        return team_from_num
    text = _s(value).upper()
    if "COUNTER" in text or text in {"CT", "3"}:
        return "CT"
    if "TERROR" in text or text in {"T", "2"}:
        return "T"
    return text


def _winner_side(value: Any) -> str:
    num = _i(value, 0)
    if num == 3:
        return "ct"
    if num == 2:
        return "t"

    text = _s(value).lower()
    if text in {"ct", "3", "3.0", "counter-terrorist", "counterterrorist", "counter_terrorist"}:
        return "ct"
    if text in {"t", "2", "2.0", "terrorist", "terrorists"}:
        return "t"
    if "ct" in text or "counter" in text:
        return "ct"
    if text.startswith("t") or "terror" in text:
        return "t"
    return ""


def _time_label(tick: int, tickrate: int, round_start: int | None) -> str:
    rel = max(0, tick - round_start) if round_start is not None else tick
    sec = int(rel / max(tickrate, 1))
    return f"{sec // 60:02d}:{sec % 60:02d}"


def _safe_call(default: Any, fn, *args, **kwargs) -> Any:
    try:
        return fn(*args, **kwargs)
    except Exception as exc:
        print(f"[demoparser2 warn] {getattr(fn, '__name__', 'call')} failed: {exc}")
        return default


def _parser_header(parser: Any) -> dict[str, Any]:
    for name in ("parse_header", "get_header", "header"):
        attr = getattr(parser, name, None)
        if attr is None:
            continue
        try:
            value = attr() if callable(attr) else attr
            if isinstance(value, dict):
                return _jsonable(value)
        except Exception:
            pass
    return {}


def _detect_map_name(header: dict[str, Any], parser: Any, path: Path) -> str:
    candidates = [
        header.get("map_name"), header.get("map"), header.get("mapName"), header.get("network_protocol"),
    ]
    for value in candidates:
        text = _s(value)
        if text.startswith("de_") or text.startswith("cs_"):
            return normalize_map_name(text)
    # Demoparser event/tick data often contains map_name in game state. Try a very small event query.
    try:
        df = parser.parse_event("round_start", other=["map_name"])
        for row in _to_records(df)[:3]:
            text = _s(_row_get(row, "map_name", "map"))
            if text:
                return normalize_map_name(text)
    except Exception:
        pass
    # Last resort: sometimes FACEIT demo filename contains map.
    lower = path.name.lower()
    for token in ["de_ancient", "de_mirage", "de_dust2", "de_inferno", "de_nuke", "de_overpass", "de_vertigo", "de_anubis"]:
        if token in lower:
            return token
    return "unknown"


def _find_map_image(map_name: str) -> Path | None:
    local_maps = Path(__file__).resolve().parents[2] / "maps"
    candidates = [
        local_maps / f"{map_name}.png",
        local_maps / f"{map_name}_radar.png",
        local_maps / f"{map_name}_radar_psd.png",
        local_maps / f"{map_name}_lower.png",
    ]
    if local_maps.exists():
        candidates.extend(sorted(local_maps.glob(f"{map_name}*.png")))
    try:
        from awpy.data import MAPS_DIR  # optional fallback, not required for parsing
        maps_dir = Path(MAPS_DIR)
        candidates.extend([
            maps_dir / f"{map_name}.png",
            maps_dir / f"{map_name}_radar.png",
            maps_dir / "maps" / f"{map_name}.png",
            maps_dir / "map" / f"{map_name}.png",
        ])
    except Exception:
        pass
    for candidate in candidates:
        if candidate.exists() and candidate.is_file():
            return candidate
    return None


def get_map_image_path(map_name: str) -> Path | None:
    return _find_map_image(map_name)


def _average_rgba(pixels: list[tuple[int, int, int, int]]) -> tuple[float, float, float, float]:
    if not pixels:
        return (0, 0, 0, 255)
    count = float(len(pixels))
    return tuple(sum(p[i] for p in pixels) / count for i in range(4))  # type: ignore[return-value]


def _detect_map_crop(image_path: Path | None) -> dict[str, int] | None:
    if not image_path:
        return None
    try:
        from PIL import Image
        image = Image.open(image_path).convert("RGBA")
    except Exception:
        return None
    width, height = image.size
    pixels = image.load()
    sample = max(12, min(width, height) // 32)
    corner_pixels: list[tuple[int, int, int, int]] = []
    for xs, ys in [
        (range(0, sample), range(0, sample)),
        (range(width - sample, width), range(0, sample)),
        (range(0, sample), range(height - sample, height)),
        (range(width - sample, width), range(height - sample, height)),
    ]:
        for x in xs:
            for y in ys:
                corner_pixels.append(pixels[x, y])
    bg = _average_rgba(corner_pixels)

    def is_foreground(x: int, y: int) -> bool:
        px = pixels[x, y]
        if px[3] <= 10:
            return False
        dist = max(abs(px[0] - bg[0]), abs(px[1] - bg[1]), abs(px[2] - bg[2]))
        return dist >= 12 or px[3] < 245

    row_threshold = max(8, width // 100)
    col_threshold = max(8, height // 100)

    def row_has_content(y: int) -> bool:
        count = 0
        for x in range(width):
            if is_foreground(x, y):
                count += 1
                if count >= row_threshold:
                    return True
        return False

    def col_has_content(x: int) -> bool:
        count = 0
        for y in range(height):
            if is_foreground(x, y):
                count += 1
                if count >= col_threshold:
                    return True
        return False

    top = next((y for y in range(height) if row_has_content(y)), None)
    bottom = next((y for y in range(height - 1, -1, -1) if row_has_content(y)), None)
    left = next((x for x in range(width) if col_has_content(x)), None)
    right = next((x for x in range(width - 1, -1, -1) if col_has_content(x)), None)
    if None in {top, bottom, left, right}:
        return None
    left = max(0, int(left) - 2)
    top = max(0, int(top) - 2)
    right = min(width - 1, int(right) + 2)
    bottom = min(height - 1, int(bottom) + 2)
    bbox_w = right - left + 1
    bbox_h = bottom - top + 1
    if bbox_w < width * 0.35 or bbox_h < height * 0.35:
        return None
    side = int(min(max(bbox_w, bbox_h), width, height))
    cx = (left + right) / 2
    cy = (top + bottom) / 2
    new_left = int(round(cx - side / 2))
    new_top = int(round(cy - side / 2))
    new_left = max(0, min(new_left, width - side))
    new_top = max(0, min(new_top, height - side))
    return {"x": new_left, "y": new_top, "w": side, "h": side}


def _parse_events(parser: Any) -> dict[str, list[dict[str, Any]]]:
    event_specs = {
        "kills": ("player_death", ["X", "Y", "Z", "last_place_name", "team_name", "team_num"], ["total_rounds_played", "game_time", "round_start_time", "is_warmup_period", "weapon", "headshot", "is_headshot", "penetrated", "thrusmoke", "through_smoke", "attackerblind", "noscope", "revenge", "dominated", "wipe", "assistedflash"]),
        "damages": ("player_hurt", ["X", "Y", "Z", "last_place_name", "team_name", "team_num"], ["total_rounds_played", "game_time", "round_start_time", "is_warmup_period", "weapon"]),
        "bomb_planted": ("bomb_planted", ["X", "Y", "Z", "last_place_name", "team_name", "team_num"], ["total_rounds_played", "game_time", "round_start_time"]),
        "bomb_defused": ("bomb_defused", ["X", "Y", "Z", "last_place_name", "team_name", "team_num"], ["total_rounds_played", "game_time", "round_start_time"]),
        "round_start": ("round_start", [], ["total_rounds_played", "game_time", "round_start_time", "is_warmup_period", "is_freeze_period"]),
        "round_freeze_end": ("round_freeze_end", [], ["total_rounds_played", "game_time", "round_start_time", "is_warmup_period"]),
        "round_end": ("round_end", [], ["total_rounds_played", "game_time", "round_start_time", "round_win_status", "round_win_reason", "winner", "reason"]),
        "player_spawns": ("player_spawn", ["X", "Y", "Z", "team_name", "team_num"], ["total_rounds_played", "game_time", "round_start_time", "is_warmup_period", "is_freeze_period"]),
        "smokes": ("smokegrenade_detonate", ["X", "Y", "Z", "team_name", "team_num"], ["total_rounds_played", "game_time"]),
        "infernos": ("molotov_detonate", ["X", "Y", "Z", "team_name", "team_num"], ["total_rounds_played", "game_time"]),
        "hegrenades": ("hegrenade_detonate", ["X", "Y", "Z", "team_name", "team_num"], ["total_rounds_played", "game_time"]),
        "flashbangs": ("flashbang_detonate", ["X", "Y", "Z", "team_name", "team_num"], ["total_rounds_played", "game_time"]),
        "blinds": ("player_blind", ["X", "Y", "Z", "team_name", "team_num"], ["total_rounds_played", "game_time", "flash_duration", "blind_duration"]),
        "weapon_fires": ("weapon_fire", ["X", "Y", "Z", "yaw", "pitch", "last_place_name", "team_name", "team_num"], ["total_rounds_played", "game_time", "round_start_time", "weapon"]),
    }
    out: dict[str, list[dict[str, Any]]] = {}
    for key, (event_name, player_props, other_props) in event_specs.items():
        try:
            df = parser.parse_event(event_name, player=player_props, other=other_props)
            out[key] = _to_records(df)
        except Exception as exc:
            optional_other_props = {"weapon", "is_freeze_period"}
            optional_player_props = {"yaw", "pitch"}
            fallback_other = [prop for prop in other_props if prop not in optional_other_props]
            fallback_player = [prop for prop in player_props if prop not in optional_player_props]
            if fallback_other != other_props or fallback_player != player_props:
                try:
                    df = parser.parse_event(event_name, player=fallback_player, other=fallback_other)
                    out[key] = _to_records(df)
                    continue
                except Exception:
                    pass
            print(f"[demoparser2 warn] parse_event({event_name}) failed: {exc}")
            out[key] = []
    return out


def _parse_grenade_trajectories(parser: Any) -> list[dict[str, Any]]:
    for extra in (["total_rounds_played"], None):
        try:
            df = parser.parse_grenades(extra=extra) if extra else parser.parse_grenades()
            return _to_records(df)
        except Exception as exc:
            if extra is None:
                print(f"[demoparser2 warn] parse_grenades failed: {exc}")
    return []


def _build_rounds(round_start: list[dict], freeze_end: list[dict], round_end: list[dict], tickrate: int) -> list[dict[str, Any]]:
    rounds: dict[int, dict[str, Any]] = {}
    def _ensure_round_slot(rn: int) -> dict[str, Any]:
        rounds.setdefault(rn, {"roundNum": rn, "_warmupSeen": False, "_liveSeen": False})
        return rounds[rn]

    def _mark_round_phase(round_row: dict[str, Any], row: dict[str, Any]) -> None:
        if _is_warmup_row(row):
            round_row["_warmupSeen"] = True
        else:
            round_row["_liveSeen"] = True

    for row in round_start:
        rn = _round_num(row)
        if rn <= 0:
            continue
        slot = _ensure_round_slot(rn)
        _mark_round_phase(slot, row)
        slot.update({
            "roundNum": rn,
            "start": _tick(row),
        })
    for row in freeze_end:
        rn = _round_num(row)
        if rn <= 0:
            continue
        slot = _ensure_round_slot(rn)
        _mark_round_phase(slot, row)
        slot["freezeEnd"] = _tick(row)
    for row in round_end:
        rn = _round_num(row)
        if rn <= 0:
            continue
        slot = _ensure_round_slot(rn)
        _mark_round_phase(slot, row)
        slot.update({
            "end": _tick(row),
            "winner": _row_get(row, "winner", "round_win_status", "winner_name", "winning_side", default=""),
            "reason": _row_get(row, "reason", "round_win_reason", "end_reason", default=""),
        })
    if not rounds and round_end:
        for idx, row in enumerate(round_end, start=1):
            rounds[idx] = {
                "roundNum": idx,
                "start": 0,
                "freezeEnd": 0,
                "end": _tick(row),
                "_warmupSeen": False,
                "_liveSeen": True,
            }
    out = []
    for rn in sorted(rounds):
        r = rounds[rn]
        start = _i(r.get("start"), 0)
        warmup_seen = bool(r.get("_warmupSeen"))
        live_seen = bool(r.get("_liveSeen"))
        out.append({
            "roundNum": rn,
            "start": start,
            "freezeEnd": _i(r.get("freezeEnd"), start),
            "end": _i(r.get("end"), 0),
            "winner": _s(r.get("winner")) or "?",
            "reason": _s(r.get("reason")) or "?",
            "bombSite": r.get("bombSite"),
            # Treat a round as warmup only when it contains no live events.
            "isWarmup": warmup_seen and not live_seen,
        })
    return out


def _parse_ticks(parser: Any, config: ParseConfig) -> list[dict[str, Any]]:
    props = [
        "X", "Y", "Z", "health", "armor_value", "pitch", "yaw", "is_alive",
        "team_num", "player_name", "player_steamid", "last_place_name",
        "total_rounds_played", "is_freeze_period", "round_start_time",
        "active_weapon_name", "active_weapon", "inventory_as_ids",
    ]
    try:
        df = parser.parse_ticks(props)
    except Exception:
        df = parser.parse_ticks([
            prop
            for prop in props
            if prop not in {"active_weapon_name", "active_weapon", "inventory_as_ids"}
        ])
    rows = _to_records(df)
    if not rows:
        return []
    filtered: list[dict[str, Any]] = []
    for row in rows:
        t = _tick(row)
        if t <= 0 or t % config.tick_step != 0:
            continue
        filtered.append(row)
    return filtered


def _extract_frames(ticks: list[dict[str, Any]], config: ParseConfig) -> dict[str, list[dict[str, Any]]]:
    by_round_tick: dict[int, dict[int, list[dict[str, Any]]]] = defaultdict(lambda: defaultdict(list))
    for row in ticks:
        x = _row_get(row, "X", "x")
        y = _row_get(row, "Y", "y")
        if x is None or y is None:
            continue
        rn = _round_num(row)
        t = _tick(row)
        if rn <= 0 or t <= 0:
            continue
        side = _side(row).lower() or "unknown"
        by_round_tick[rn][t].append({
            "steamId": str(_row_get(row, "steamid", "steamID", "player_steamid", default="")),
            "name": _row_get(row, "name", "player_name", "playerName", default="Player"),
            "side": side,
            "teamNum": _row_get(row, "team_num", "teamNum"),
            "activeWeapon": _row_get(row, "active_weapon_name", "activeWeaponName", "active_weapon", "activeWeapon", default=""),
            "x": _f(x),
            "y": _f(y),
            "z": _f(_row_get(row, "Z", "z", default=0)),
            "health": _i(_row_get(row, "health", default=100)),
            "armor": _i(_row_get(row, "armor", "armor_value", default=0)),
            "yaw": _f(_row_get(row, "yaw", default=0)),
            "pitch": _f(_row_get(row, "pitch", default=0)),
            "isAlive": bool(_row_get(row, "is_alive", "isAlive", default=True)),
            "place": _row_get(row, "last_place_name", "place_name", "place", "area_name"),
        })
    frames_by_round: dict[str, list[dict[str, Any]]] = {}
    for rn, tick_map in by_round_tick.items():
        frames = []
        for t in sorted(tick_map):
            frames.append({"tick": t, "players": tick_map[t]})
            if len(frames) >= config.max_frames_per_round:
                break
        frames_by_round[str(rn)] = frames
    return frames_by_round


def _frame_bounds(frames: list[dict[str, Any]]) -> tuple[int, int]:
    ticks = [_i(frame.get("tick")) for frame in frames or [] if _i(frame.get("tick")) > 0]
    if not ticks:
        return (0, 0)
    return (min(ticks), max(ticks))


def _round_players_seen(frames: list[dict[str, Any]]) -> tuple[int, set[str]]:
    players: set[str] = set()
    sides: set[str] = set()
    for frame in frames or []:
        for player in frame.get("players", []) or []:
            name = _s(player.get("steamId") or player.get("name"))
            side = _s(player.get("side")).lower()
            team_num = _i(player.get("teamNum"), 0)
            if name:
                players.add(name)
            if side in {"t", "ct"}:
                sides.add(side)
            elif team_num == 2:
                sides.add("t")
            elif team_num == 3:
                sides.add("ct")
    return len(players), sides


def _spawn_start_for_round(spawns: list[dict[str, Any]], raw_round_num: int, fallback: int, tickrate: int) -> int:
    ticks = sorted(
        _tick(row)
        for row in spawns or []
        if _round_num(row) == raw_round_num and not _is_warmup_row(row) and _tick(row) > 0
    )
    if not ticks:
        return fallback

    first = ticks[0]
    spawn_window = max(1, int(tickrate * 8))
    burst = [tick for tick in ticks if tick - first <= spawn_window]
    if len(burst) >= 4:
        return max(burst)
    return first


def _alive_start_from_frames(frames: list[dict[str, Any]], fallback: int, tickrate: int) -> int:
    search_until = fallback + int(tickrate * 35) if fallback else 0
    for frame in sorted(frames or [], key=lambda item: _i(item.get("tick"))):
        tick = _i(frame.get("tick"))
        if fallback and tick < fallback:
            continue
        if search_until and tick > search_until:
            break

        alive = 0
        sides: set[str] = set()
        for player in frame.get("players", []) or []:
            if not bool(player.get("isAlive", True)):
                continue
            side = _s(player.get("side")).lower()
            team_num = _i(player.get("teamNum"), 0)
            if side in {"t", "ct"}:
                sides.add(side)
            elif team_num == 2:
                sides.add("t")
            elif team_num == 3:
                sides.add("ct")
            alive += 1

        if alive >= 6 and len(sides) >= 2:
            return tick

    return fallback


def _round_activity_sets(events: dict[str, list[dict[str, Any]]]) -> tuple[set[int], set[int], set[int]]:
    any_activity: set[int] = set()
    non_knife_activity: set[int] = set()
    objective_activity: set[int] = set()
    weapons_by_round: dict[int, set[str]] = defaultdict(set)

    for key in ("kills", "damages", "bomb_planted", "bomb_defused", "smokes", "infernos", "hegrenades", "flashbangs", "blinds", "weapon_fires"):
        for row in events.get(key, []) or []:
            if _is_warmup_row(row):
                continue
            rn = _round_num(row)
            if rn <= 0:
                continue
            any_activity.add(rn)

            weapon = _weapon(row)
            if weapon:
                weapons_by_round[rn].add(weapon)
            if key in {"bomb_planted", "bomb_defused", "smokes", "infernos", "hegrenades", "flashbangs", "blinds"}:
                objective_activity.add(rn)
                non_knife_activity.add(rn)
            elif weapon and "knife" not in weapon and "bayonet" not in weapon:
                non_knife_activity.add(rn)
            elif key in {"kills", "damages"} and not weapon:
                non_knife_activity.add(rn)

    for rn, weapons in weapons_by_round.items():
        if rn in objective_activity:
            continue
        if weapons and all("knife" in weapon or "bayonet" in weapon for weapon in weapons):
            non_knife_activity.discard(rn)

    knife_only_activity = {
        rn
        for rn, weapons in weapons_by_round.items()
        if weapons and all("knife" in weapon or "bayonet" in weapon for weapon in weapons)
    } - objective_activity

    return any_activity, non_knife_activity, knife_only_activity


def _event_is_inside_round(row: dict[str, Any], bounds: dict[int, dict[str, Any]]) -> bool:
    rn = _round_num(row)
    tick = _tick(row)
    bound = bounds.get(rn)
    if not bound:
        return False
    if not tick:
        return True
    end = _i(bound.get("end"))
    return tick >= _i(bound.get("start")) and (not end or tick <= end)


def _remap_rows_to_match_rounds(
    rows: list[dict[str, Any]],
    round_map: dict[int, int],
    bounds: dict[int, dict[str, Any]],
) -> list[dict[str, Any]]:
    out = []
    for row in rows or []:
        if _is_warmup_row(row):
            continue
        raw_round = _round_num(row)
        if raw_round not in round_map or not _event_is_inside_round(row, bounds):
            continue
        copied = dict(row)
        copied["rawRoundNum"] = raw_round
        copied["roundNum"] = round_map[raw_round]
        copied["roundNumber"] = round_map[raw_round]
        copied["round_num"] = round_map[raw_round]
        out.append(copied)
    return out


def _normalize_match_rounds(
    rounds: list[dict[str, Any]],
    frames_by_round: dict[str, list[dict[str, Any]]],
    ticks: list[dict[str, Any]],
    events: dict[str, list[dict[str, Any]]],
    tickrate: int,
) -> dict[str, Any]:
    any_activity, non_knife_activity, knife_only_activity = _round_activity_sets(events)

    raw_rounds = {_i(row.get("roundNum")): dict(row) for row in rounds or [] if _i(row.get("roundNum")) > 0}
    for key in frames_by_round.keys():
        rn = _i(key)
        if rn > 0:
            raw_rounds.setdefault(rn, {"roundNum": rn})

    valid_raw_rounds: list[int] = []
    bounds: dict[int, dict[str, Any]] = {}
    skipped: list[dict[str, Any]] = []

    for raw_round in sorted(raw_rounds):
        row = raw_rounds[raw_round]
        frames = frames_by_round.get(str(raw_round)) or []
        frame_first, frame_last = _frame_bounds(frames)
        fallback_start = _i(row.get("start")) or frame_first
        start = _spawn_start_for_round(events.get("player_spawns", []), raw_round, fallback_start, tickrate)
        start = max(start, _alive_start_from_frames(frames, fallback_start, tickrate))
        end = _i(row.get("end")) or frame_last
        if end and start and end < start:
            end = frame_last if frame_last >= start else 0

        duration = (max(end, frame_last) - start) / max(1, tickrate) if start else 0.0
        player_count, sides = _round_players_seen(frames)
        has_activity = raw_round in any_activity
        has_non_knife = raw_round in non_knife_activity
        usable_frame_count = sum(
            1
            for frame in frames
            if _i(frame.get("tick")) >= start and (not end or _i(frame.get("tick")) <= end)
        )

        skip_reason = ""
        if bool(row.get("isWarmup")):
            skip_reason = "warmup"
        elif usable_frame_count < 20 and not has_non_knife:
            skip_reason = "too_few_frames"
        elif raw_round in knife_only_activity and duration < 35:
            skip_reason = "knife_only"
        elif not has_activity and duration < 20:
            skip_reason = "short_empty_round"
        elif player_count < 6 and not has_activity:
            skip_reason = "not_enough_players"
        elif len(sides) < 2 and not has_activity:
            skip_reason = "not_a_team_round"

        if skip_reason:
            skipped.append({
                "rawRoundNum": raw_round,
                "reason": skip_reason,
                "duration": round(duration, 2),
                "frames": usable_frame_count,
            })
            continue

        freeze_end = _i(row.get("freezeEnd")) or (start + int(tickrate * 15))
        if freeze_end < start:
            freeze_end = start + int(tickrate * 15)
        stats_start = max(freeze_end, start + int(tickrate * 15))

        bounds[raw_round] = {
            **row,
            "rawRoundNum": raw_round,
            "start": start,
            "freezeEnd": freeze_end,
            "statsStart": stats_start,
            "end": end,
            "durationSeconds": round(max(0, (end - start) / max(1, tickrate)) if end else duration, 2),
        }
        valid_raw_rounds.append(raw_round)

    round_map = {raw_round: index for index, raw_round in enumerate(valid_raw_rounds, start=1)}
    replay_ends: dict[int, int] = {}
    for index, raw_round in enumerate(valid_raw_rounds):
        frames = frames_by_round.get(str(raw_round)) or []
        _, frame_last = _frame_bounds(frames)
        next_start = 0
        if index + 1 < len(valid_raw_rounds):
            next_start = _i(bounds[valid_raw_rounds[index + 1]].get("start"))
        replay_end = frame_last
        if next_start:
            replay_end = min(frame_last, next_start - 1) if frame_last else next_start - 1
        replay_ends[raw_round] = max(_i(bounds[raw_round].get("end")), replay_end)

    normalized_rounds = []
    normalized_frames: dict[str, list[dict[str, Any]]] = {}

    for raw_round in valid_raw_rounds:
        match_round = round_map[raw_round]
        bound = bounds[raw_round]
        start = _i(bound.get("start"))
        end = _i(bound.get("end"))
        replay_end = replay_ends.get(raw_round) or end

        frames = []
        for frame in frames_by_round.get(str(raw_round), []) or []:
            tick = _i(frame.get("tick"))
            if tick < start or (replay_end and tick > replay_end):
                continue
            copied = dict(frame)
            copied["rawRoundNum"] = raw_round
            copied["roundNum"] = match_round
            frames.append(copied)

        normalized_frames[str(match_round)] = frames
        normalized_rounds.append({
            **bound,
            "roundNum": match_round,
            "rawRoundNum": raw_round,
            "replayEnd": replay_end,
        })

    normalized_events = {
        key: _remap_rows_to_match_rounds(rows, round_map, bounds)
        for key, rows in (events or {}).items()
    }
    normalized_ticks = _remap_rows_to_match_rounds(ticks, round_map, bounds)

    return {
        "rounds": normalized_rounds,
        "framesByRound": normalized_frames,
        "ticks": normalized_ticks,
        "events": normalized_events,
        "debug": {
            "rawRounds": sorted(raw_rounds.keys()),
            "keptRawRounds": valid_raw_rounds,
            "roundMap": round_map,
            "skipped": skipped,
        },
    }


def _grenade_flight_seconds(grenade_type: str) -> float:
    t = _s(grenade_type).lower()

    if "smoke" in t:
        return 1.65
    if "molotov" in t or "incendiary" in t:
        return 1.45
    if "flash" in t:
        return 1.25
    if "he" in t:
        return 1.25

    return 1.35


def _event_thrower_name(row: dict[str, Any]) -> str:
    return _s(
        _row_get(
            row,
            "user_name",
            "thrower_name",
            "player_name",
            "name",
            "attacker_name",
            "user",
            "thrower",
            default="",
        )
    )


def _event_thrower_steamid(row: dict[str, Any]) -> str:
    return _s(
        _row_get(
            row,
            "user_steamid",
            "user_steamId",
            "thrower_steamid",
            "thrower_steamId",
            "player_steamid",
            "steamid",
            "steamId",
            default="",
        )
    )


def _same_demo_player(player: dict[str, Any], name: str = "", steamid: str = "") -> bool:
    player_name = _s(player.get("name")).strip().lower()
    player_steamid = _s(player.get("steamId") or player.get("steamid")).strip()

    name = _s(name).strip().lower()
    steamid = _s(steamid).strip()

    if steamid and player_steamid and steamid == player_steamid:
        return True

    if name and player_name and name == player_name:
        return True

    return False


def _nearest_frame_for_tick(frames: list[dict[str, Any]], tick: int) -> dict[str, Any] | None:
    if not frames:
        return None

    best = None
    best_diff = None

    for frame in frames:
        diff = abs(_i(frame.get("tick")) - tick)

        if best_diff is None or diff < best_diff:
            best = frame
            best_diff = diff

    return best


def _find_thrower_position(
    frames_by_round: dict[str, list[dict[str, Any]]],
    round_num: int,
    tick: int,
    thrower_name: str = "",
    thrower_steamid: str = "",
    fallback_x: float | None = None,
    fallback_y: float | None = None,
) -> dict[str, Any] | None:
    frames = frames_by_round.get(str(round_num)) or []

    if not frames:
        return None

    if thrower_name or thrower_steamid:
        nearest = _nearest_frame_for_tick(frames, tick)

        if nearest:
            for player in nearest.get("players", []):
                if _same_demo_player(player, thrower_name, thrower_steamid):
                    return {
                        "x": _f(player.get("x")),
                        "y": _f(player.get("y")),
                        "z": _f(player.get("z")),
                        "name": player.get("name"),
                        "side": player.get("side"),
                        "source": "thrower_at_throw_tick",
                    }

    if fallback_x is None or fallback_y is None:
        return None

    nearest = _nearest_frame_for_tick(frames, tick)

    if not nearest:
        return None

    best_player = None
    best_distance = None

    for player in nearest.get("players", []):
        dx = _f(player.get("x")) - _f(fallback_x)
        dy = _f(player.get("y")) - _f(fallback_y)
        dist = dx * dx + dy * dy

        if best_distance is None or dist < best_distance:
            best_player = player
            best_distance = dist

    if not best_player:
        return None

    return {
        "x": _f(best_player.get("x")),
        "y": _f(best_player.get("y")),
        "z": _f(best_player.get("z")),
        "name": best_player.get("name"),
        "side": best_player.get("side"),
        "source": "nearest_player_fallback",
    }


def _make_fake_grenade_arc(
    start_tick: int,
    end_tick: int,
    start_x: float,
    start_y: float,
    end_x: float,
    end_y: float,
    start_z: float = 0,
    end_z: float = 0,
    steps: int = 14,
) -> list[dict[str, Any]]:
    points = []

    dx = end_x - start_x
    dy = end_y - start_y
    distance = max(1.0, (dx * dx + dy * dy) ** 0.5)
    nx = -dy / distance
    ny = dx / distance
    curve = min(420.0, max(80.0, distance * 0.12))

    for index in range(steps):
        t = index / max(1, steps - 1)
        base_x = start_x + dx * t
        base_y = start_y + dy * t
        arc = 4 * t * (1 - t)
        tick = round(start_tick + (end_tick - start_tick) * t)

        points.append(
            {
                "tick": tick,
                "x": round(base_x + nx * curve * arc, 3),
                "y": round(base_y + ny * curve * arc, 3),
                "z": round(start_z + (end_z - start_z) * t + 120 * arc, 3),
            }
        )

    return points


def _grenade_row_type(row: dict[str, Any]) -> str:
    return _s(_row_get(row, "grenade_type", "grenadeType", "type", "weapon", "weapon_name", default="grenade")).lower()


def _grenade_row_id(row: dict[str, Any], fallback: int) -> str:
    return _s(
        _row_get(
            row,
            "entity_id",
            "entityId",
            "projectile_id",
            "projectileId",
            "grenade_id",
            "grenadeId",
            "throw_id",
            "throwId",
            default=f"grenade-{fallback}",
        )
    )


def _build_real_grenade_tracks(rows: list[dict[str, Any]], max_points: int) -> dict[str, list[dict[str, Any]]]:
    grouped: dict[tuple[int, str], list[dict[str, Any]]] = defaultdict(list)

    for index, row in enumerate(rows or []):
        round_num = _round_num(row)
        tick = _tick(row)
        x = _row_get(row, "X", "x", "pos_x", "position_x")
        y = _row_get(row, "Y", "y", "pos_y", "position_y")

        if round_num <= 0 or tick <= 0 or x is None or y is None:
            continue

        grouped[(round_num, _grenade_row_id(row, index))].append(row)

    by_round: dict[str, list[dict[str, Any]]] = defaultdict(list)

    for (round_num, entity_id), items in grouped.items():
        points = []
        for row in sorted(items, key=_tick):
            x = _row_get(row, "X", "x", "pos_x", "position_x")
            y = _row_get(row, "Y", "y", "pos_y", "position_y")
            z = _row_get(row, "Z", "z", "pos_z", "position_z", default=0)
            points.append({
                "tick": _tick(row),
                "x": _f(x),
                "y": _f(y),
                "z": _f(z),
            })
            if len(points) >= max_points:
                break

        if len(points) < 2:
            continue

        first = items[0]
        by_round[str(round_num)].append({
            "entityId": entity_id,
            "type": _grenade_row_type(first),
            "thrower": _event_thrower_name(first),
            "throwerSource": "parse_grenades",
            "startTick": points[0]["tick"],
            "endTick": points[-1]["tick"],
            "points": points,
            "detonation": points[-1],
            "source": "real_projectile_ticks",
        })

    for round_key in by_round:
        by_round[round_key].sort(key=lambda track: _i(track.get("startTick")))

    return dict(by_round)


def _build_grenade_tracks(
    events: dict[str, list[dict[str, Any]]],
    frames_by_round: dict[str, list[dict[str, Any]]] | None = None,
    tickrate: int = 64,
    max_points: int = 500,
) -> dict[str, list[dict[str, Any]]]:
    by_round: dict[str, list[dict[str, Any]]] = defaultdict(list)
    real_tracks = _build_real_grenade_tracks(events.get("grenade_trajectories", []), max_points=max_points)

    event_type_map = {
        "smokes": "smoke",
        "infernos": "molotov",
        "hegrenades": "hegrenade",
        "flashbangs": "flashbang",
    }

    frames_by_round = frames_by_round or {}

    for event_key, grenade_type in event_type_map.items():
        for idx, row in enumerate(events.get(event_key, [])):
            round_num = _round_num(row)
            detonation_tick = _tick(row)

            x = _row_get(row, "X", "x", "user_X", "user_x", "grenade_X", "grenade_x")
            y = _row_get(row, "Y", "y", "user_Y", "user_y", "grenade_Y", "grenade_y")
            z = _row_get(row, "Z", "z", "user_Z", "user_z", "grenade_Z", "grenade_z", default=0)

            if round_num <= 0 or detonation_tick <= 0 or x is None or y is None:
                continue

            existing_tracks = real_tracks.get(str(round_num)) or []
            if any(abs(_i(track.get("endTick")) - detonation_tick) <= max(8, tickrate // 4) for track in existing_tracks):
                continue

            end_x = _f(x)
            end_y = _f(y)
            end_z = _f(z)

            thrower_name = _event_thrower_name(row)
            thrower_steamid = _event_thrower_steamid(row)
            flight_seconds = _grenade_flight_seconds(grenade_type)
            throw_tick = max(0, detonation_tick - int(tickrate * flight_seconds))

            thrower_position = _find_thrower_position(
                frames_by_round=frames_by_round,
                round_num=round_num,
                tick=throw_tick,
                thrower_name=thrower_name,
                thrower_steamid=thrower_steamid,
                fallback_x=end_x,
                fallback_y=end_y,
            )

            if thrower_position:
                points = _make_fake_grenade_arc(
                    start_tick=throw_tick,
                    end_tick=detonation_tick,
                    start_x=_f(thrower_position.get("x")),
                    start_y=_f(thrower_position.get("y")),
                    end_x=end_x,
                    end_y=end_y,
                    start_z=_f(thrower_position.get("z")),
                    end_z=end_z,
                    steps=14,
                )
                source = "estimated_thrower_to_detonation"
            else:
                points = [
                    {
                        "tick": detonation_tick,
                        "x": end_x,
                        "y": end_y,
                        "z": end_z,
                    }
                ]
                source = "detonation_only"

            by_round[str(round_num)].append(
                {
                    "entityId": f"{event_key}-{round_num}-{idx}",
                    "type": grenade_type,
                    "thrower": thrower_position.get("name") if thrower_position else thrower_name,
                    "throwerSource": thrower_position.get("source") if thrower_position else "none",
                    "startTick": points[0]["tick"],
                    "endTick": detonation_tick,
                    "points": points,
                    "detonation": {
                        "tick": detonation_tick,
                        "x": end_x,
                        "y": end_y,
                        "z": end_z,
                    },
                    "source": source,
                }
            )

    for round_key in by_round:
        by_round[round_key].sort(key=lambda track: _i(track.get("startTick")))

    for round_key, tracks in real_tracks.items():
        by_round[round_key].extend(tracks)
        by_round[round_key].sort(key=lambda track: _i(track.get("startTick")))

    return dict(by_round)


def _player_identity(player: dict[str, Any]) -> str:
    return _s(player.get("steamId") or player.get("steamid") or player.get("name")).lower()


def _team_roster_from_frames(frames_by_round: dict[str, list[dict[str, Any]]]) -> dict[str, str]:
    first_frame = None
    for round_key in sorted(frames_by_round.keys(), key=lambda x: _i(x)):
        for frame in frames_by_round.get(round_key) or []:
            players = frame.get("players") or []
            sides = {_s(player.get("side")).lower() for player in players}
            if len(players) >= 6 and {"ct", "t"}.issubset(sides):
                first_frame = frame
                break
        if first_frame:
            break

    roster: dict[str, str] = {}
    if not first_frame:
        return roster

    for player in first_frame.get("players", []) or []:
        key = _player_identity(player)
        side = _s(player.get("side")).lower()
        if not key:
            continue
        if side == "ct":
            roster[key] = "team_a"
        elif side == "t":
            roster[key] = "team_b"

    return roster


def _round_team_sides(
    frames_by_round: dict[str, list[dict[str, Any]]],
    roster: dict[str, str],
) -> dict[int, dict[str, str]]:
    counters: dict[int, dict[str, defaultdict[str, int]]] = defaultdict(
        lambda: {
            "team_a": defaultdict(int),
            "team_b": defaultdict(int),
        }
    )

    for round_key, frames in (frames_by_round or {}).items():
        round_num = _i(round_key)
        if round_num <= 0:
            continue
        for frame in frames or []:
            for player in frame.get("players", []) or []:
                team_key = roster.get(_player_identity(player))
                side = _s(player.get("side")).lower()
                if team_key in {"team_a", "team_b"} and side in {"ct", "t"}:
                    counters[round_num][team_key][side] += 1

    out: dict[int, dict[str, str]] = {}
    for round_num, team_counters in counters.items():
        round_sides = {}
        for team_key, side_counter in team_counters.items():
            if side_counter:
                round_sides[team_key] = max(side_counter.items(), key=lambda item: item[1])[0]
        if len(round_sides) == 1:
            known_team, known_side = next(iter(round_sides.items()))
            other_team = "team_b" if known_team == "team_a" else "team_a"
            round_sides[other_team] = "t" if known_side == "ct" else "ct"
        if round_sides.get("team_a") and round_sides.get("team_a") == round_sides.get("team_b"):
            continue
        if round_sides:
            out[round_num] = round_sides
    return out


def _build_match_score(
    rounds: list[dict[str, Any]],
    frames_by_round: dict[str, list[dict[str, Any]]],
) -> dict[str, Any]:
    roster = _team_roster_from_frames(frames_by_round)
    sides_by_round = _round_team_sides(frames_by_round, roster)
    score = {"team_a": 0, "team_b": 0}
    round_scores: dict[int, dict[str, Any]] = {}

    for row in sorted(rounds or [], key=lambda item: _i(item.get("roundNum"))):
        if max(score["team_a"], score["team_b"]) >= 13:
            break
        round_num = _i(row.get("roundNum"))
        winner_side = _winner_side(row.get("winner") or row.get("winningSide") or row.get("winnerSide"))
        winner_team = ""

        for team_key, side in (sides_by_round.get(round_num) or {}).items():
            if side == winner_side:
                winner_team = team_key
                break

        before = dict(score)
        if winner_team in score:
            score[winner_team] += 1
        after = dict(score)

        round_scores[round_num] = {
            "winnerSide": winner_side,
            "winnerTeam": winner_team,
            "teamSides": sides_by_round.get(round_num) or {},
            "scoreBefore": {
                **before,
                "label": f"{before['team_a']}:{before['team_b']}",
            },
            "scoreAfter": {
                **after,
                "label": f"{after['team_a']}:{after['team_b']}",
            },
        }

    return {
        "team_a": score["team_a"],
        "team_b": score["team_b"],
        "ct": score["team_a"],
        "t": score["team_b"],
        "label": f"{score['team_a']}:{score['team_b']}",
        "total": score["team_a"] + score["team_b"],
        "teams": {
            "team_a": "Team A",
            "team_b": "Team B",
        },
        "rounds": round_scores,
    }


def _apply_round_scores(rounds: list[dict[str, Any]], score: dict[str, Any]) -> list[dict[str, Any]]:
    round_scores = score.get("rounds") or {}
    out = []
    for row in rounds or []:
        round_num = _i(row.get("roundNum"))
        extra = round_scores.get(round_num) or {}
        out.append({**row, **extra})
    return out


def _match_win_round(score: dict[str, Any]) -> int:
    for round_num, row in sorted((score.get("rounds") or {}).items(), key=lambda item: _i(item[0])):
        after = row.get("scoreAfter") or {}
        if max(_i(after.get("team_a")), _i(after.get("team_b"))) >= 13:
            return _i(round_num)
    return 0


def _trim_to_match_win(
    rounds: list[dict[str, Any]],
    frames_by_round: dict[str, list[dict[str, Any]]],
    events: dict[str, list[dict[str, Any]]],
    ticks: list[dict[str, Any]],
    score: dict[str, Any],
) -> tuple[list[dict[str, Any]], dict[str, list[dict[str, Any]]], dict[str, list[dict[str, Any]]], list[dict[str, Any]]]:
    win_round = _match_win_round(score)
    if not win_round:
        return rounds, frames_by_round, events, ticks

    trimmed_rounds = [row for row in rounds or [] if _i(row.get("roundNum")) <= win_round]
    trimmed_frames = {
        key: value
        for key, value in (frames_by_round or {}).items()
        if _i(key) <= win_round
    }
    trimmed_events = {
        key: [row for row in rows or [] if _round_num(row) <= win_round]
        for key, rows in (events or {}).items()
    }
    trimmed_ticks = [row for row in ticks or [] if _round_num(row) <= win_round]
    return trimmed_rounds, trimmed_frames, trimmed_events, trimmed_ticks


def _player_names(kills: list[dict], damages: list[dict], ticks: list[dict]) -> list[str]:
    counts: dict[str, int] = defaultdict(int)

    def add(name: str):
        if not _empty_player(name):
            counts[name] += 1

    for k in kills:
        add(_attacker(k)); add(_victim(k)); add(_assister(k))
    for d in damages:
        add(_damage_attacker(d)); add(_victim(d))
    for t in ticks:
        add(_s(_row_get(t, "name", "player_name", "playerName")))
    return [name for name, _ in sorted(counts.items(), key=lambda x: x[1], reverse=True)]


def _round_start_map(rounds: list[dict[str, Any]]) -> dict[int, int]:
    return {_i(r.get("roundNum")): _i(r.get("start")) for r in rounds if _i(r.get("roundNum"))}


def _calculate_untraded_deaths(player: str, kills: list[dict], tickrate: int, trade_window_sec: float = 5.0) -> tuple[int, list[str]]:
    death_rows = [k for k in kills if _same(_victim(k), player) and not _empty_player(_attacker(k))]
    trade_ticks = int(tickrate * trade_window_sec)
    untraded = []
    for death in death_rows:
        rn = _round_num(death)
        dt = _tick(death)
        killer = _attacker(death)
        player_side = _side(death, "user") or _side(death, "victim")
        traded = False
        for k in kills:
            if _round_num(k) != rn:
                continue
            if not (dt < _tick(k) <= dt + trade_ticks):
                continue
            if not _same(_victim(k), killer):
                continue
            check_side = _side(k, "attacker")
            if player_side and check_side and player_side != check_side:
                continue
            traded = True
            break
        if not traded:
            untraded.append(death)
    moments = [f"R{_round_num(row)}: died to {_attacker(row)} without trade" for row in untraded[:3]]
    return len(untraded), moments


def _build_player_stats(names: list[str], rounds: list[dict], kills: list[dict], damages: list[dict], ticks: list[dict], tickrate: int) -> list[dict[str, Any]]:
    round_nums = sorted({_i(r.get("roundNum")) for r in rounds if _i(r.get("roundNum"))} or {_round_num(k) for k in kills if _round_num(k)})
    total_rounds = max(1, len(round_nums))
    out = []
    for name in names:
        pkills = [k for k in kills if _same(_attacker(k), name)]
        pdeaths = [k for k in kills if _same(_victim(k), name)]
        passists = [k for k in kills if _same(_assister(k), name)]
        damage = int(sum(max(0, _damage_amount(d)) for d in damages if _same(_damage_attacker(d), name)))
        utility_damage = int(sum(max(0, _damage_amount(d)) for d in damages if _same(_damage_attacker(d), name) and _damage_weapon(d) in UTILITY_WEAPONS))
        opening_kills = 0
        opening_deaths = 0
        for rn in round_nums:
            rkills = [k for k in kills if _round_num(k) == rn and not _empty_player(_attacker(k)) and not _empty_player(_victim(k))]
            if not rkills:
                continue
            first = min(rkills, key=_tick)
            opening_kills += 1 if _same(_attacker(first), name) else 0
            opening_deaths += 1 if _same(_victim(first), name) else 0
        untraded_count, untraded_moments = _calculate_untraded_deaths(name, kills, tickrate)
        deaths_count = len(pdeaths)
        advices = []
        if deaths_count and untraded_count / max(1, deaths_count) > 0.40:
            advices.append({
                "id": "untraded_deaths",
                "title": "Забагато смертей без трейду",
                "problem": f"{untraded_count}/{deaths_count} смертей без швидкого трейду.",
                "action": "Перед дуеллю перевіряй, чи є тиммейт, який може тебе трейдити за 3–5 секунд.",
                "moments": untraded_moments,
            })
        if opening_deaths >= 3:
            advices.append({
                "id": "opening_deaths",
                "title": "Часто стаєш першою смертю",
                "problem": f"{opening_deaths} opening deaths за матч.",
                "action": "Перший контакт бери через флеш/трейд/відхід, а не dry peek у дефолтний кут.",
                "moments": [],
            })
        out.append({
            "name": name,
            "kills": len(pkills),
            "deaths": deaths_count,
            "assists": len(passists),
            "kd": round(len(pkills) / max(1, deaths_count), 2),
            "damage": damage,
            "adr": round(damage / total_rounds, 1),
            "utilityThrows": 0,
            "utilityDamage": utility_damage,
            "utilityDamagePerThrow": 0,
            "openingKills": opening_kills,
            "openingDeaths": opening_deaths,
            "untradedDeaths": untraded_count,
            "untradedDeathRate": round(untraded_count / max(1, deaths_count), 3),
            "advices": advices[:3],
        })
    return sorted(out, key=lambda p: (p["kills"], p["damage"]), reverse=True)


def _infer_path(frames_by_round: dict[str, list[dict]], player: str, rn: int) -> str:
    places = []
    coords = []
    for frame in frames_by_round.get(str(rn), []):
        for p in frame.get("players", []):
            if _same(p.get("name"), player):
                if p.get("place"):
                    places.append(str(p.get("place")))
                coords.append((p.get("x"), p.get("y")))
                break
    compressed = []
    for place in places:
        if not compressed or compressed[-1] != place:
            compressed.append(place)
    if compressed:
        return " -> ".join(compressed[:5])
    if len(coords) >= 2:
        x0, y0 = coords[0]
        x1, y1 = coords[-1]
        dx = _f(x1) - _f(x0)
        dy = _f(y1) - _f(y0)
        dist = math.sqrt(dx * dx + dy * dy)
        return f"distance≈{dist:.0f}"
    return "невідомо"


def _build_round_summaries(rounds: list[dict], kills: list[dict], damages: list[dict], frames_by_round: dict[str, list[dict]], players: list[str], tickrate: int) -> list[dict[str, Any]]:
    starts = _round_start_map(rounds)
    round_nums = sorted({_i(r.get("roundNum")) for r in rounds if _i(r.get("roundNum"))} or {_round_num(k) for k in kills if _round_num(k)})
    round_lookup = {_i(r.get("roundNum")): r for r in rounds}
    out = []
    for rn in round_nums:
        r = round_lookup.get(rn, {"roundNum": rn})
        player_rows = []
        for name in players[:12]:
            pkills = sum(1 for k in kills if _round_num(k) == rn and _same(_attacker(k), name))
            pdeaths = sum(1 for k in kills if _round_num(k) == rn and _same(_victim(k), name))
            passists = sum(1 for k in kills if _round_num(k) == rn and _same(_assister(k), name))
            if not (pkills or pdeaths or passists or frames_by_round.get(str(rn))):
                continue
            dmg = int(sum(max(0, _damage_amount(d)) for d in damages if _round_num(d) == rn and _same(_damage_attacker(d), name)))
            death = next((k for k in kills if _round_num(k) == rn and _same(_victim(k), name)), None)
            player_rows.append({
                "name": name,
                "kills": pkills,
                "deaths": pdeaths,
                "assists": passists,
                "damage": dmg,
                "utility": {},
                "path": _infer_path(frames_by_round, name, rn),
                "death": f"{_time_label(_tick(death), tickrate, starts.get(rn))} vs {_attacker(death)}" if death else "survived",
            })
        out.append({
            "roundNum": rn,
            "rawRoundNum": r.get("rawRoundNum"),
            "start": _i(r.get("start")),
            "freezeEnd": _i(r.get("freezeEnd") or r.get("start")),
            "statsStart": _i(r.get("statsStart") or r.get("freezeEnd") or r.get("start")),
            "end": _i(r.get("end")),
            "replayEnd": _i(r.get("replayEnd") or r.get("end")),
            "winner": r.get("winner") or "?",
            "winnerSide": r.get("winnerSide") or _winner_side(r.get("winner")),
            "winnerTeam": r.get("winnerTeam") or "",
            "reason": r.get("reason") or "?",
            "bombSite": r.get("bombSite"),
            "scoreBefore": r.get("scoreBefore") or {},
            "scoreAfter": r.get("scoreAfter") or {},
            "teamSides": r.get("teamSides") or {},
            "players": player_rows,
        })
    return out


def parse_demo_file(path: Path, original_filename: str, tick_step: int = 64, progress=None) -> dict[str, Any]:
    def report(value: int, stage: str):
        if progress:
            progress(value, stage)

    report(8, "loading_demoparser2")
    try:
        from demoparser2 import DemoParser
    except Exception as exc:
        raise RuntimeError("demoparser2 is not installed. Run: pip install demoparser2 pandas") from exc

    config = ParseConfig(tick_step=tick_step)

    report(15, "opening_demo")
    parser = DemoParser(str(path))

    report(25, "reading_header")
    header = _parser_header(parser)
    map_name = _detect_map_name(header, parser, path)
    map_data = get_map_data(map_name)
    tickrate = _i(header.get("tickrate") or header.get("tick_rate") or header.get("playback_tickrate"), 64)

    report(35, "extracting_events")
    event_rows = _parse_events(parser)
    event_rows["grenade_trajectories"] = _parse_grenade_trajectories(parser)
    kills = event_rows.get("kills", [])
    damages = event_rows.get("damages", [])
    bomb = event_rows.get("bomb_planted", []) + event_rows.get("bomb_defused", [])

    report(50, "extracting_ticks")
    ticks = _parse_ticks(parser, config)

    report(65, "building_radar_frames")
    rounds_raw = _build_rounds(event_rows.get("round_start", []), event_rows.get("round_freeze_end", []), event_rows.get("round_end", []), tickrate)
    frames_raw = _extract_frames(ticks, config)

    normalization = _normalize_match_rounds(
        rounds=rounds_raw,
        frames_by_round=frames_raw,
        ticks=ticks,
        events=event_rows,
        tickrate=tickrate,
    )
    rounds_base = normalization["rounds"]
    frames_by_round = normalization["framesByRound"]
    ticks = normalization["ticks"]
    event_rows = normalization["events"]
    kills = event_rows.get("kills", [])
    damages = event_rows.get("damages", [])
    bomb = event_rows.get("bomb_planted", []) + event_rows.get("bomb_defused", [])

    initial_score = _build_match_score(rounds_base, frames_by_round)
    rounds_base, frames_by_round, event_rows, ticks = _trim_to_match_win(
        rounds_base,
        frames_by_round,
        event_rows,
        ticks,
        initial_score,
    )
    kills = event_rows.get("kills", [])
    damages = event_rows.get("damages", [])
    bomb = event_rows.get("bomb_planted", []) + event_rows.get("bomb_defused", [])

    grenades_by_round = _build_grenade_tracks(
        events=event_rows,
        frames_by_round=frames_by_round,
        tickrate=tickrate,
        max_points=config.max_grenade_points_per_track,
    )

    report(72, "attaching_zones")
    zone_attach_result = attach_zones_to_frames(map_name, frames_by_round)
    frames_by_round = zone_attach_result["framesByRound"]
    match_score = _build_match_score(rounds_base, frames_by_round)
    rounds_base = _apply_round_scores(rounds_base, match_score)

    zone_stats_result = build_zone_stats(
        map_name=map_name,
        frames_by_round=frames_by_round,
        kills=kills,
        tickrate=tickrate,
        tick_step=config.tick_step,
        rounds=rounds_base,
    )

    report(78, "building_dashboard")
    names = _player_names(kills, damages, ticks)
    player_stats = _build_player_stats(names, rounds_base, kills, damages, ticks, tickrate)
    round_summaries = _build_round_summaries(rounds_base, kills, damages, frames_by_round, names, tickrate)

    report(90, "finding_map_image")
    map_image = _find_map_image(map_name)

    report(95, "finalizing")
    return _jsonable({
        "demoId": path.stem,
        "fileName": original_filename,
        "mapName": map_name,
        "tickrate": tickrate,
        "header": header,
        "parser": "demoparser2",
        "mapData": map_data,
        "score": {
            key: value
            for key, value in match_score.items()
            if key != "rounds"
        },
        "hasMapImage": map_image is not None,
        "autoMapCrop": None,
        "rounds": round_summaries,
        "players": player_stats,
        "framesByRound": frames_by_round,
        "grenadesByRound": grenades_by_round,
        "events": {
            "kills": kills,
            "damages": damages,
            "bomb": bomb,
            "smokes": event_rows.get("smokes", []),
            "infernos": event_rows.get("infernos", []),
            "hegrenades": event_rows.get("hegrenades", []),
            "flashbangs": event_rows.get("flashbangs", []),
            "blinds": event_rows.get("blinds", []),
            "weaponFires": event_rows.get("weapon_fires", []),
            "grenadeTrajectories": event_rows.get("grenade_trajectories", []),
        },
        "zones": zone_stats_result.get("zones", []),
        "zoneStatsByPlayer": zone_stats_result.get("zoneStatsByPlayer", {}),
        "zoneStatsRows": zone_stats_result.get("zoneStatsRows", []),
        "zoneDeathHeat": zone_stats_result.get("zoneDeathHeat", []),
        "zoneLeaderboard": zone_stats_result.get("zoneLeaderboard", []),
        "zoneKillDebug": zone_stats_result.get("zoneKillDebug", {}),
        "rows": {
            "rounds": len(round_summaries),
            "kills": len(kills),
            "damages": len(damages),
            "grenades": sum(len(event_rows.get(k, [])) for k in ["smokes", "infernos", "hegrenades", "flashbangs"]),
            "bomb": len(bomb),
            "ticks": len(ticks),
        },
        "grenadeDebug": {
            "tracks": sum(len(items) for items in grenades_by_round.values()),
            "tracksWithTrajectory": sum(
                1
                for items in grenades_by_round.values()
                for track in items
                if len(track.get("points", [])) > 1
            ),
            "estimatedTracks": sum(
                1
                for items in grenades_by_round.values()
                for track in items
                if track.get("source") == "estimated_thrower_to_detonation"
            ),
            "detonationOnlyTracks": sum(
                1
                for items in grenades_by_round.values()
                for track in items
                if track.get("source") == "detonation_only"
            ),
        },
        "roundNormalization": normalization.get("debug", {}),
        "config": config.to_dict(),
    })
