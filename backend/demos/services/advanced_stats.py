from __future__ import annotations

import logging
import time
from collections import Counter, defaultdict
from typing import Any

from django.db import OperationalError

from demos.models import MatchPlayerStats

logger = logging.getLogger(__name__)

UTILITY_WEAPONS = {
    "hegrenade",
    "he grenade",
    "grenade",
    "inferno",
    "incgrenade",
    "incendiary",
    "molotov",
    "weapon_hegrenade",
    "weapon_molotov",
    "weapon_incgrenade",
}


def _s(value: Any) -> str:
    return "" if value is None else str(value).strip()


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
        return float(value)
    except Exception:
        return default


def _is_sqlite_locked(error: Exception) -> bool:
    message = str(error).lower()
    return 'database is locked' in message or 'database table is locked' in message


def _retry_locked(operation, *, attempts: int = 5, initial_delay: float = 0.15):
    last_error = None

    for attempt in range(attempts):
        try:
            return operation()
        except OperationalError as exc:
            if not _is_sqlite_locked(exc):
                raise
            last_error = exc
            time.sleep(initial_delay * (attempt + 1))

    if last_error is not None:
        raise last_error

    return None


def _b(value: Any) -> bool:
    if isinstance(value, bool):
        return value
    if isinstance(value, (int, float)):
        return bool(value)
    return _s(value).lower() in {"1", "true", "yes", "y"}


def _same(a: Any, b: Any) -> bool:
    return _s(a).lower() == _s(b).lower()


def _get(row: dict[str, Any], *keys: str, default: Any = None) -> Any:
    for key in keys:
        if key in row and row.get(key) not in (None, ""):
            return row.get(key)
    return default


def _round_num(row: dict[str, Any]) -> int:
    explicit = _get(row, "round_num", "round", "round_number", "roundNumber")
    if explicit not in (None, ""):
        return _i(explicit)

    total = _get(row, "total_rounds_played")
    if total not in (None, ""):
        return _i(total) + 1

    return 0


def _tick(row: dict[str, Any]) -> int:
    return _i(_get(row, "tick", "game_tick", "event_tick", "start_tick", "start_tic", "start"))


def _name(row: dict[str, Any], *keys: str) -> str:
    return _s(_get(row, *keys, default=""))


def _attacker(row: dict[str, Any]) -> str:
    return _name(row, "attacker_name", "attacker", "attackerName", "attacker_player_name", "player_name")


def _victim(row: dict[str, Any]) -> str:
    return _name(row, "user_name", "victim_name", "victim", "victimName", "player_name", "user")


def _assister(row: dict[str, Any]) -> str:
    return _name(row, "assister_name", "assister", "assisterName", "assist_name")


def _damage_attacker(row: dict[str, Any]) -> str:
    return _name(row, "attacker_name", "attacker", "attackerName", "player_name")


def _damage_victim(row: dict[str, Any]) -> str:
    return _name(row, "user_name", "victim_name", "victim", "player_name", "user")


def _damage_amount(row: dict[str, Any]) -> float:
    return _f(_get(row, "dmg_health_real", "dmg_health", "health_damage", "damage", default=0))


def _damage_weapon(row: dict[str, Any]) -> str:
    return _s(_get(row, "weapon", "weapon_name", "weapon_originalowner_xuid", default="")).lower()


def _weapon_fire_player(row: dict[str, Any]) -> str:
    return _name(row, "user_name", "player_name", "name", "attacker_name")


def _thrower_name(row: dict[str, Any]) -> str:
    return _name(row, "user_name", "thrower_name", "player_name", "name", "attacker_name", "thrower")


def _side_from_team_num(value: Any) -> str:
    n = _i(value, -1)
    if n == 2:
        return "t"
    if n == 3:
        return "ct"
    return ""


def _normalize_side(value: Any) -> str:
    num_side = _side_from_team_num(value)
    if num_side:
        return num_side

    text = _s(value).lower()
    if text in {"ct", "counterterrorist", "counter-terrorist", "counter-terrorists", "3"} or "counter" in text:
        return "ct"
    if text in {"t", "terrorist", "terrorists", "2"} or "terror" in text:
        return "t"
    return ""


def _event_side(row: dict[str, Any], prefix: str = "") -> str:
    keys = (
        [
            f"{prefix}_side",
            f"{prefix}_team",
            f"{prefix}_team_name",
            f"{prefix}_team_num",
            f"{prefix}_team_clan_name",
        ]
        if prefix
        else ["side", "team", "team_name", "team_num", "player_side", "player_team", "player_team_num"]
    )

    return _normalize_side(_get(row, *keys, default=""))


def _player_name(player: dict[str, Any]) -> str:
    return _s(
        player.get("name")
        or player.get("playerName")
        or player.get("steamName")
        or player.get("steamId")
        or player.get("steamid")
        or "unknown"
    )


def _is_empty_player(name: str) -> bool:
    return _s(name).lower() in {"", "world", "worldspawn", "none", "null", "0"}


def _rounds_from_result(result: dict[str, Any]) -> list[int]:
    rounds = []

    for row in result.get("rounds") or []:
        rn = _i(row.get("roundNum"))
        if rn:
            rounds.append(rn)

    for key in (result.get("framesByRound") or {}).keys():
        rn = _i(key)
        if rn:
            rounds.append(rn)

    for row in (result.get("events") or {}).get("kills") or []:
        rn = _round_num(row)
        if rn:
            rounds.append(rn)

    return sorted(set(rounds))


def _build_round_side_map(frames_by_round: dict[str, list[dict[str, Any]]]) -> dict[tuple[str, int], str]:
    counters: dict[tuple[str, int], Counter] = defaultdict(Counter)

    for round_key, frames in (frames_by_round or {}).items():
        round_num = _i(round_key)

        for frame in frames or []:
            for player in frame.get("players", []) or []:
                name = _player_name(player)
                side = _normalize_side(player.get("side"))

                if name and side:
                    counters[(name, round_num)][side] += 1

    return {
        key: counter.most_common(1)[0][0]
        for key, counter in counters.items()
        if counter
    }


def _build_player_steam_map(frames_by_round: dict[str, list[dict[str, Any]]]) -> dict[str, str]:
    counters: dict[str, Counter] = defaultdict(Counter)

    for frames in (frames_by_round or {}).values():
        for frame in frames or []:
            for player in frame.get("players", []) or []:
                name = _player_name(player)
                steam_id = _s(player.get("steamId") or player.get("steamid") or player.get("player_steamid"))

                if name and steam_id:
                    counters[name][steam_id] += 1

    return {
        name: counter.most_common(1)[0][0]
        for name, counter in counters.items()
        if counter
    }


def _infer_side(name: str, round_num: int, row: dict[str, Any], prefix: str, side_map: dict[tuple[str, int], str]) -> str:
    event_side = _event_side(row, prefix)
    if event_side:
        return event_side
    return side_map.get((name, round_num), "")


def _count_flash_events(events: dict[str, Any]) -> tuple[dict[str, int], dict[str, float]]:
    """
    Best effort. Працює, якщо у result.events.blinds є player_blind events.
    Якщо blinds не парсяться — поверне нулі, не ламаючи матч.
    """
    enemies_flashed: dict[str, int] = defaultdict(int)
    flash_duration: dict[str, float] = defaultdict(float)

    for blind in events.get("blinds") or events.get("player_blind") or []:
        attacker = _name(blind, "attacker_name", "attacker", "thrower_name", "player_name")
        victim = _name(blind, "user_name", "victim_name", "victim", "player_name")

        if not attacker or not victim or _same(attacker, victim):
            continue

        attacker_side = _event_side(blind, "attacker")
        victim_side = _event_side(blind, "user") or _event_side(blind, "victim")

        if attacker_side and victim_side and attacker_side == victim_side:
            continue

        duration = _f(_get(blind, "blind_duration", "flash_duration", "duration", default=0))

        enemies_flashed[attacker] += 1
        flash_duration[attacker] += max(0.0, duration)

    return dict(enemies_flashed), dict(flash_duration)


def _find_trades(
    kills: list[dict[str, Any]],
    side_map: dict[tuple[str, int], str],
    tickrate: int,
    trade_window_sec: float = 5.0,
) -> tuple[dict[str, int], dict[str, int]]:
    trade_kills: dict[str, int] = defaultdict(int)
    traded_deaths: dict[str, int] = defaultdict(int)
    window = max(1, int(tickrate * trade_window_sec))

    valid_kills = [
        row for row in kills
        if not _is_empty_player(_attacker(row)) and not _is_empty_player(_victim(row))
    ]

    for death in valid_kills:
        round_num = _round_num(death)
        death_tick = _tick(death)
        dead_player = _victim(death)
        killer = _attacker(death)
        dead_side = _infer_side(dead_player, round_num, death, "user", side_map) or side_map.get((dead_player, round_num), "")

        for later in valid_kills:
            if _round_num(later) != round_num:
                continue

            later_tick = _tick(later)
            if not (death_tick < later_tick <= death_tick + window):
                continue

            # Killer got killed shortly after.
            if not _same(_victim(later), killer):
                continue

            trader = _attacker(later)
            trader_side = _infer_side(trader, round_num, later, "attacker", side_map) or side_map.get((trader, round_num), "")

            if dead_side and trader_side and dead_side != trader_side:
                continue

            trade_kills[trader] += 1
            traded_deaths[dead_player] += 1
            break

    return dict(trade_kills), dict(traded_deaths)


def _rating2(kast: float, kpr: float, dpr: float, impact: float, adr: float) -> float:
    # Approx HLTV-style 2.0 formula for MVP analytics, not official HLTV parity.
    value = (
        0.0073 * kast
        + 0.3591 * kpr
        - 0.5329 * dpr
        + 0.2372 * impact
        + 0.0032 * adr
        + 0.1587
    )
    return round(max(0.0, min(3.0, value)), 2)


def _impact(kpr: float, apr: float) -> float:
    return round(max(0.0, 2.13 * kpr + 0.42 * apr - 0.41), 2)


def _zone_summary_for_player(result: dict[str, Any], player_name: str) -> dict[str, Any]:
    zone_map = (result.get("zoneStatsByPlayer") or {}).get(player_name) or {}
    zones = list(zone_map.values())

    if not zones:
        return {
            "bestZone": None,
            "worstZone": None,
            "mostPlayedZone": None,
        }

    def score_best(row: dict[str, Any]) -> tuple:
        return (
            _i(row.get("kills")) * 3 - _i(row.get("deaths")) * 2,
            _f(row.get("kd")),
            _f(row.get("seconds")),
        )

    return {
        "bestZone": max(zones, key=score_best),
        "worstZone": max(zones, key=lambda row: (_i(row.get("deaths")), _f(row.get("seconds")))),
        "mostPlayedZone": max(zones, key=lambda row: _f(row.get("seconds"))),
    }


def enrich_result_with_advanced_stats(result: dict[str, Any]) -> dict[str, Any]:
    if not isinstance(result, dict):
        return result

    events = result.get("events") or {}
    kills = events.get("kills") or []
    damages = events.get("damages") or []
    frames_by_round = result.get("framesByRound") or {}
    tickrate = max(1, _i(result.get("tickrate"), 64))

    round_nums = _rounds_from_result(result)
    total_rounds = max(1, len(round_nums))
    side_map = _build_round_side_map(frames_by_round)
    steam_map = _build_player_steam_map(frames_by_round)

    names = set()

    for player in result.get("players") or []:
        name = _s(player.get("name"))
        if name:
            names.add(name)

    for row in kills:
        for name in (_attacker(row), _victim(row), _assister(row)):
            if not _is_empty_player(name):
                names.add(name)

    for row in damages:
        for name in (_damage_attacker(row), _damage_victim(row)):
            if not _is_empty_player(name):
                names.add(name)

    names = sorted(names)

    player_rounds: dict[str, set[int]] = {name: set() for name in names}
    killed_rounds: dict[str, set[int]] = {name: set() for name in names}
    assisted_rounds: dict[str, set[int]] = {name: set() for name in names}
    died_rounds: dict[str, set[int]] = {name: set() for name in names}

    by_side: dict[str, dict[str, dict[str, Any]]] = {
        name: {
            "t": {"rounds": set(), "kills": 0, "deaths": 0, "assists": 0, "damage": 0.0},
            "ct": {"rounds": set(), "kills": 0, "deaths": 0, "assists": 0, "damage": 0.0},
        }
        for name in names
    }

    for (name, round_num), side in side_map.items():
        if name in player_rounds:
            player_rounds[name].add(round_num)
            if side in {"t", "ct"}:
                by_side[name][side]["rounds"].add(round_num)

    kills_count = Counter()
    deaths_count = Counter()
    assists_count = Counter()
    opening_kills = Counter()
    opening_deaths = Counter()
    damage_total = Counter()
    utility_damage = Counter()
    he_damage = Counter()
    molotov_damage = Counter()
    flash_assists = Counter()
    headshot_kills = Counter()
    shots_fired = Counter()
    hits = Counter()
    utility_throws = Counter()
    smoke_throws = Counter()
    flash_throws = Counter()
    he_throws = Counter()
    molotov_throws = Counter()
    multi_kills: dict[str, Counter] = defaultdict(Counter)

    kills_by_round: dict[int, list[dict[str, Any]]] = defaultdict(list)
    player_kills_by_round: dict[tuple[str, int], int] = defaultdict(int)

    for kill in kills:
        rn = _round_num(kill)
        if rn:
            kills_by_round[rn].append(kill)

        attacker = _attacker(kill)
        victim = _victim(kill)
        assister = _assister(kill)

        if not _is_empty_player(attacker):
            kills_count[attacker] += 1
            killed_rounds.setdefault(attacker, set()).add(rn)
            player_kills_by_round[(attacker, rn)] += 1
            if _b(_get(kill, "headshot", "is_headshot", "head_shot", default=False)):
                headshot_kills[attacker] += 1

            side = _infer_side(attacker, rn, kill, "attacker", side_map)
            if side in {"t", "ct"} and attacker in by_side:
                by_side[attacker][side]["kills"] += 1

        if not _is_empty_player(victim):
            deaths_count[victim] += 1
            died_rounds.setdefault(victim, set()).add(rn)

            side = _infer_side(victim, rn, kill, "user", side_map) or _infer_side(victim, rn, kill, "victim", side_map)
            if side in {"t", "ct"} and victim in by_side:
                by_side[victim][side]["deaths"] += 1

        if not _is_empty_player(assister):
            assists_count[assister] += 1
            assisted_rounds.setdefault(assister, set()).add(rn)

            side = _infer_side(assister, rn, kill, "assister", side_map)
            if side in {"t", "ct"} and assister in by_side:
                by_side[assister][side]["assists"] += 1

        if assister and bool(_get(kill, "assistedflash", "assisted_flash", "flash_assisted", default=False)):
            flash_assists[assister] += 1

    for rn, round_kills in kills_by_round.items():
        valid = [row for row in round_kills if not _is_empty_player(_attacker(row)) and not _is_empty_player(_victim(row))]
        if not valid:
            continue
        first = min(valid, key=_tick)
        opening_kills[_attacker(first)] += 1
        opening_deaths[_victim(first)] += 1

    for (name, rn), count in player_kills_by_round.items():
        if count >= 2:
            multi_kills[name][f"{min(count, 5)}k"] += 1

    for damage in damages:
        attacker = _damage_attacker(damage)
        victim = _damage_victim(damage)
        rn = _round_num(damage)
        amount = max(0.0, _damage_amount(damage))
        weapon = _damage_weapon(damage)

        if _is_empty_player(attacker):
            continue

        damage_total[attacker] += amount
        if weapon not in UTILITY_WEAPONS:
            hits[attacker] += 1

        side = _infer_side(attacker, rn, damage, "attacker", side_map)
        if side in {"t", "ct"} and attacker in by_side:
            by_side[attacker][side]["damage"] += amount

        if weapon in UTILITY_WEAPONS:
            utility_damage[attacker] += amount
            if "he" in weapon:
                he_damage[attacker] += amount
            if "molotov" in weapon or "inc" in weapon or "inferno" in weapon:
                molotov_damage[attacker] += amount

    for fire in events.get("weaponFires") or events.get("weapon_fires") or []:
        player_name = _weapon_fire_player(fire)
        if _is_empty_player(player_name):
            continue
        shots_fired[player_name] += 1

    for event_key, counter in (
        ("smokes", smoke_throws),
        ("flashbangs", flash_throws),
        ("hegrenades", he_throws),
        ("infernos", molotov_throws),
    ):
        for event in events.get(event_key) or []:
            thrower = _thrower_name(event)
            if _is_empty_player(thrower):
                continue
            counter[thrower] += 1
            utility_throws[thrower] += 1

    enemies_flashed, flash_duration = _count_flash_events(events)
    trade_kills, traded_deaths = _find_trades(kills, side_map, tickrate)

    base_players = {player.get("name"): dict(player) for player in result.get("players") or []}
    advanced_players = []

    for name in names:
        rounds_played = max(1, len(player_rounds.get(name) or set()) or total_rounds)
        deaths = int(deaths_count.get(name, base_players.get(name, {}).get("deaths", 0)) or 0)
        kills_n = int(kills_count.get(name, base_players.get(name, {}).get("kills", 0)) or 0)
        assists = int(assists_count.get(name, base_players.get(name, {}).get("assists", 0)) or 0)
        damage = float(damage_total.get(name, base_players.get(name, {}).get("damage", 0)) or 0)

        survived_rounds = (player_rounds.get(name) or set()) - (died_rounds.get(name) or set())
        kast_rounds = (
            (killed_rounds.get(name) or set())
            | (assisted_rounds.get(name) or set())
            | survived_rounds
            | {rn for rn in (died_rounds.get(name) or set()) if traded_deaths.get(name, 0) > 0}
        )

        kpr = kills_n / rounds_played
        dpr = deaths / rounds_played
        apr = assists / rounds_played
        adr = damage / rounds_played
        kast = round(len(kast_rounds) / rounds_played * 100, 1)
        impact = _impact(kpr, apr)
        rating2 = _rating2(kast, kpr, dpr, impact, adr)

        opening_duels = int(opening_kills[name] + opening_deaths[name])
        opening_duel_winrate = round(opening_kills[name] / max(1, opening_duels) * 100, 1)
        survival_rate = round(len(survived_rounds) / rounds_played * 100, 1)
        shots = int(shots_fired.get(name, 0))
        hits_n = int(hits.get(name, 0))
        headshots = int(headshot_kills.get(name, 0))

        side_split = {}
        for side in ("t", "ct"):
            side_data = by_side.get(name, {}).get(side, {})
            side_rounds = max(1, len(side_data.get("rounds") or set()))
            side_k = int(side_data.get("kills") or 0)
            side_d = int(side_data.get("deaths") or 0)
            side_a = int(side_data.get("assists") or 0)
            side_dmg = float(side_data.get("damage") or 0)
            side_kpr = side_k / side_rounds
            side_dpr = side_d / side_rounds
            side_apr = side_a / side_rounds
            side_adr = side_dmg / side_rounds
            side_impact = _impact(side_kpr, side_apr)

            side_split[side] = {
                "rounds": side_rounds,
                "kills": side_k,
                "deaths": side_d,
                "assists": side_a,
                "kd": round(side_k / max(1, side_d), 2),
                "adr": round(side_adr, 1),
                "impact": side_impact,
                "rating2": _rating2(kast, side_kpr, side_dpr, side_impact, side_adr),
            }

        zone_summary = _zone_summary_for_player(result, name)

        base = base_players.get(name, {})
        enriched = {
            **base,
            "name": name,
            "steamId": _s(base.get("steamId") or base.get("steamid") or steam_map.get(name)),
            "roundsPlayed": rounds_played,
            "kills": kills_n,
            "deaths": deaths,
            "assists": assists,
            "kd": round(kills_n / max(1, deaths), 2),
            "damage": int(round(damage)),
            "adr": round(adr, 1),
            "rating2": rating2,
            "impact": impact,
            "kast": kast,
            "kpr": round(kpr, 2),
            "dpr": round(dpr, 2),
            "apr": round(apr, 2),
            "openingKills": int(opening_kills[name]),
            "openingDeaths": int(opening_deaths[name]),
            "openingDuelWinrate": opening_duel_winrate,
            "headshotKills": headshots,
            "headshotRate": round(headshots / max(1, kills_n) * 100, 1),
            "shotsFired": shots,
            "hits": hits_n,
            "accuracy": round(hits_n / max(1, shots) * 100, 1) if shots else 0,
            "tradeKills": int(trade_kills.get(name, 0)),
            "tradedDeaths": int(traded_deaths.get(name, 0)),
            "untradedDeaths": max(0, deaths - int(traded_deaths.get(name, 0))),
            "untradedDeathRate": round(max(0, deaths - int(traded_deaths.get(name, 0))) / max(1, deaths), 3),
            "utilityThrows": int(utility_throws.get(name, 0)),
            "grenadeThrows": {
                "smoke": int(smoke_throws.get(name, 0)),
                "flash": int(flash_throws.get(name, 0)),
                "he": int(he_throws.get(name, 0)),
                "molotov": int(molotov_throws.get(name, 0)),
            },
            "utilityDamage": int(round(utility_damage.get(name, 0))),
            "heDamage": int(round(he_damage.get(name, 0))),
            "molotovDamage": int(round(molotov_damage.get(name, 0))),
            "flashAssists": int(flash_assists.get(name, 0)),
            "enemiesFlashed": int(enemies_flashed.get(name, 0)),
            "enemyFlashDuration": round(float(flash_duration.get(name, 0.0)), 2),
            "survivalRate": survival_rate,
            "multiKills": {
                "2k": int(multi_kills[name].get("2k", 0)),
                "3k": int(multi_kills[name].get("3k", 0)),
                "4k": int(multi_kills[name].get("4k", 0)),
                "5k": int(multi_kills[name].get("5k", 0)),
            },
            "sideSplit": side_split,
            "bestZone": zone_summary["bestZone"],
            "worstZone": zone_summary["worstZone"],
            "mostPlayedZone": zone_summary["mostPlayedZone"],
        }

        advanced_players.append(enriched)

    advanced_players.sort(key=lambda row: (row.get("rating2") or 0, row.get("kills") or 0, row.get("adr") or 0), reverse=True)

    result["players"] = advanced_players
    result["advancedStatsVersion"] = 1
    return result


def save_match_player_stats(job, result: dict[str, Any]) -> None:
    players = result.get("players") or []
    seen_names = []

    try:
        for player in players:
            name = _s(player.get("name")) or "unknown"
            seen_names.append(name)

            _retry_locked(
                lambda: MatchPlayerStats.objects.update_or_create(
                    job=job,
                    player_name=name,
                    defaults={
                        "steam_id": _s(player.get("steamId") or player.get("steamid")),
                        "team_name": _s(player.get("team") or player.get("teamName")),
                        "kills": _i(player.get("kills")),
                        "deaths": _i(player.get("deaths")),
                        "assists": _i(player.get("assists")),
                        "kd": _f(player.get("kd")),
                        "adr": _f(player.get("adr")),
                        "rating2": _f(player.get("rating2")),
                        "impact": _f(player.get("impact")),
                        "kast": _f(player.get("kast")),
                        "metrics": player,
                    },
                )
            )

        if seen_names:
            _retry_locked(lambda: MatchPlayerStats.objects.filter(job=job).exclude(player_name__in=seen_names).delete())
    except OperationalError as exc:
        if _is_sqlite_locked(exc):
            logger.warning("Skipping player stats save for job %s because SQLite is locked", getattr(job, "id", "?"))
            return
        raise
