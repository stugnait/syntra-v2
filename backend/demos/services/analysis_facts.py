from __future__ import annotations

from collections import Counter, defaultdict
from typing import Any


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


def _normalize_side(value: Any) -> str:
    text = _s(value).lower()

    if text in {"ct", "3", "counterterrorist", "counter-terrorist"} or "counter" in text:
        return "ct"

    if text in {"t", "2", "terrorist"} or "terror" in text:
        return "t"

    try:
        n = int(float(text))
        if n == 2:
            return "t"
        if n == 3:
            return "ct"
    except Exception:
        pass

    return ""


def _player_name(player: dict[str, Any]) -> str:
    return _s(
        player.get("name")
        or player.get("playerName")
        or player.get("steamName")
        or player.get("steamId")
        or player.get("steamid")
        or "unknown"
    )


def _all_player_names(result: dict[str, Any]) -> list[str]:
    names = []

    for player in result.get("players") or []:
        name = _s(player.get("name"))
        if name and name not in names:
            names.append(name)

    if names:
        return names

    seen = set()

    for frames in (result.get("framesByRound") or {}).values():
        for frame in frames or []:
            for player in frame.get("players", []) or []:
                name = _player_name(player)
                if name and name not in seen:
                    seen.add(name)
                    names.append(name)

    return names


def _first_good_frame(result: dict[str, Any]) -> dict[str, Any] | None:
    frames_by_round = result.get("framesByRound") or {}

    for round_key in sorted(frames_by_round.keys(), key=lambda x: _i(x)):
        frames = frames_by_round.get(round_key) or []

        for frame in frames:
            players = frame.get("players") or []

            if len(players) >= 8:
                return frame

    return None


def build_team_rosters(result: dict[str, Any]) -> list[dict[str, Any]]:
    """
    Повертає:
    [
      {"key": "team_a", "label": "Team A", "players": [...]},
      {"key": "team_b", "label": "Team B", "players": [...]}
    ]

    Якщо в демці є teamName — можна буде потім використовувати його.
    Зараз стабільно групуємо по першому нормальному frame: хто був разом на старті.
    """

    all_names = _all_player_names(result)
    first_frame = _first_good_frame(result)

    if not first_frame:
        midpoint = max(1, len(all_names) // 2)

        return [
            {
                "key": "team_a",
                "label": "Team A",
                "players": all_names[:midpoint],
                "source": "fallback_split",
            },
            {
                "key": "team_b",
                "label": "Team B",
                "players": all_names[midpoint:],
                "source": "fallback_split",
            },
        ]

    grouped = {
        "ct": [],
        "t": [],
        "unknown": [],
    }

    for player in first_frame.get("players", []) or []:
        name = _player_name(player)

        if not name:
            continue

        side = _normalize_side(player.get("side"))

        if side in {"ct", "t"}:
            grouped[side].append(name)
        else:
            grouped["unknown"].append(name)

    team_a_players = grouped["ct"] or all_names[:5]
    team_b_players = grouped["t"] or [name for name in all_names if name not in team_a_players]

    for name in grouped["unknown"]:
        if name not in team_a_players and name not in team_b_players:
            if len(team_a_players) <= len(team_b_players):
                team_a_players.append(name)
            else:
                team_b_players.append(name)

    return [
        {
            "key": "team_a",
            "label": "Team A",
            "players": team_a_players,
            "initialSide": "ct" if grouped["ct"] else "",
            "source": "first_frame_side_group",
        },
        {
            "key": "team_b",
            "label": "Team B",
            "players": team_b_players,
            "initialSide": "t" if grouped["t"] else "",
            "source": "first_frame_side_group",
        },
    ]


def _team_by_player(rosters: list[dict[str, Any]]) -> dict[str, str]:
    out = {}

    for team in rosters:
        for player in team.get("players") or []:
            out[player] = team["key"]

    return out


def _round_side_map(result: dict[str, Any], rosters: list[dict[str, Any]]) -> dict[int, dict[str, str]]:
    """
    round -> {"team_a": "ct", "team_b": "t"}
    """

    by_player = _team_by_player(rosters)
    frames_by_round = result.get("framesByRound") or {}
    out = {}

    for round_key, frames in frames_by_round.items():
        round_num = _i(round_key)
        counters = {
            "team_a": Counter(),
            "team_b": Counter(),
        }

        for frame in frames or []:
            for player in frame.get("players", []) or []:
                name = _player_name(player)
                team_key = by_player.get(name)
                side = _normalize_side(player.get("side"))

                if team_key in counters and side:
                    counters[team_key][side] += 1

        round_result = {}

        for team_key, counter in counters.items():
            if counter:
                round_result[team_key] = counter.most_common(1)[0][0]

        if round_result:
            out[round_num] = round_result

    return out


def _winner_side(round_row: dict[str, Any]) -> str:
    return _normalize_side(
        round_row.get("winner")
        or round_row.get("winningSide")
        or round_row.get("winnerSide")
        or round_row.get("roundWinner")
    )


def _rounds(result: dict[str, Any]) -> list[dict[str, Any]]:
    rows = []

    for row in result.get("rounds") or []:
        round_num = _i(row.get("roundNum") or row.get("round") or row.get("round_number"))

        if round_num:
            rows.append({**row, "roundNum": round_num})

    if rows:
        return sorted(rows, key=lambda row: row["roundNum"])

    frames_by_round = result.get("framesByRound") or {}

    return [
        {"roundNum": _i(key)}
        for key in sorted(frames_by_round.keys(), key=lambda x: _i(x))
        if _i(key)
    ]


def _team_score(result: dict[str, Any], rosters: list[dict[str, Any]]) -> dict[str, Any]:
    round_side = _round_side_map(result, rosters)

    score = {
        "team_a": 0,
        "team_b": 0,
    }

    round_winners = []

    for row in _rounds(result):
        round_num = row["roundNum"]
        side_winner = _winner_side(row)
        winner_team = ""

        for team_key, side in (round_side.get(round_num) or {}).items():
            if side and side == side_winner:
                winner_team = team_key
                break

        if winner_team:
            score[winner_team] += 1

        round_winners.append(
            {
                "round": round_num,
                "winnerSide": side_winner,
                "winnerTeam": winner_team,
                "teamSides": round_side.get(round_num) or {},
                "reason": row.get("reason") or row.get("endReason") or "",
            }
        )

    return {
        "team_a": score["team_a"],
        "team_b": score["team_b"],
        "text": f"Team A {score['team_a']} - Team B {score['team_b']}",
        "roundWinners": round_winners,
    }


def _match_status(score: dict[str, Any]) -> dict[str, Any]:
    team_a = _i(score.get("team_a"))
    team_b = _i(score.get("team_b"))
    leader = "team_a" if team_a > team_b else "team_b" if team_b > team_a else ""
    max_score = max(team_a, team_b)
    min_score = min(team_a, team_b)
    completed = max_score >= 13
    return {
        "completed": completed,
        "isPartial": not completed,
        "leader": leader,
        "leaderScore": max_score,
        "trailerScore": min_score,
    }


def _player_map(result: dict[str, Any]) -> dict[str, dict[str, Any]]:
    return {
        _s(player.get("name")): player
        for player in result.get("players") or []
        if _s(player.get("name"))
    }


def _sum_player_metric(players: list[dict[str, Any]], key: str) -> float:
    return round(sum(_f(player.get(key)) for player in players), 2)


def _team_players(result: dict[str, Any], team: dict[str, Any]) -> list[dict[str, Any]]:
    pmap = _player_map(result)
    return [
        pmap.get(name, {"name": name})
        for name in team.get("players") or []
    ]


def _team_stats(result: dict[str, Any], team: dict[str, Any]) -> dict[str, Any]:
    players = _team_players(result, team)
    rounds = max(1, max((_i(player.get("roundsPlayed")) for player in players), default=1))

    kills = _sum_player_metric(players, "kills")
    deaths = _sum_player_metric(players, "deaths")
    assists = _sum_player_metric(players, "assists")
    damage = _sum_player_metric(players, "damage")

    return {
        "label": team.get("label"),
        "key": team.get("key"),
        "players": [player.get("name") for player in players],
        "kills": int(kills),
        "deaths": int(deaths),
        "assists": int(assists),
        "kd": round(kills / max(1, deaths), 2),
        "adrAvg": round(sum(_f(player.get("adr")) for player in players) / max(1, len(players)), 1),
        "ratingAvg": round(sum(_f(player.get("rating2")) for player in players) / max(1, len(players)), 2),
        "kastAvg": round(sum(_f(player.get("kast")) for player in players) / max(1, len(players)), 1),
        "impactAvg": round(sum(_f(player.get("impact")) for player in players) / max(1, len(players)), 2),
        "openingKills": int(_sum_player_metric(players, "openingKills")),
        "openingDeaths": int(_sum_player_metric(players, "openingDeaths")),
        "tradeKills": int(_sum_player_metric(players, "tradeKills")),
        "tradedDeaths": int(_sum_player_metric(players, "tradedDeaths")),
        "untradedDeaths": int(_sum_player_metric(players, "untradedDeaths")),
        "utilityDamage": int(_sum_player_metric(players, "utilityDamage")),
        "flashAssists": int(_sum_player_metric(players, "flashAssists")),
        "enemiesFlashed": int(_sum_player_metric(players, "enemiesFlashed")),
        "topPlayers": sorted(
            players,
            key=lambda player: (_f(player.get("rating2")), _i(player.get("kills")), _f(player.get("adr"))),
            reverse=True,
        )[:3],
        "weakPlayers": sorted(
            players,
            key=lambda player: (_f(player.get("rating2")), _f(player.get("impact")), _f(player.get("adr"))),
        )[:3],
    }


def _zone_problems_for_team(result: dict[str, Any], team: dict[str, Any]) -> list[dict[str, Any]]:
    players = set(team.get("players") or [])
    rows = []

    for row in result.get("zoneLeaderboard") or []:
        if row.get("player") in players:
            rows.append(row)

    if rows:
        return sorted(
            rows,
            key=lambda row: (_i(row.get("deaths")), _f(row.get("seconds"))),
            reverse=True,
        )[:5]

    zone_stats = result.get("zoneStatsByPlayer") or {}

    for player_name in players:
        for row in (zone_stats.get(player_name) or {}).values():
            rows.append({"player": player_name, **row})

    return sorted(
        rows,
        key=lambda row: (_i(row.get("deaths")), _f(row.get("seconds"))),
        reverse=True,
    )[:5]


def _round_row_map(result: dict[str, Any]) -> dict[int, dict[str, Any]]:
    return {
        _i(row.get("roundNum") or row.get("round") or row.get("round_number")): row
        for row in (result.get("rounds") or [])
        if _i(row.get("roundNum") or row.get("round") or row.get("round_number"))
    }


def _round_elapsed_seconds(result: dict[str, Any], round_num: int, tick: int) -> float:
    round_row = _round_row_map(result).get(round_num) or {}
    start_tick = _i(round_row.get("statsStart") or round_row.get("freezeEnd") or round_row.get("start"))
    tickrate = max(1, _i(result.get("tickrate"), 64))
    return max(0.0, (tick - start_tick) / tickrate)


def _round_phase(result: dict[str, Any], round_num: int, tick: int) -> str:
    seconds = _round_elapsed_seconds(result, round_num, tick)
    if seconds < 20:
        return "opening"
    if seconds < 50:
        return "mid"
    return "late"


def _team_side_breakdown(result: dict[str, Any], team: dict[str, Any]) -> dict[str, Any]:
    sides = {"ct": {"rounds": 0}, "t": {"rounds": 0}}
    player_map = _player_map(result)
    players = [player_map.get(name, {"name": name}) for name in (team.get("players") or [])]

    for player in players:
        side_split = player.get("sideSplit") or {}
        for side in ("ct", "t"):
            row = side_split.get(side) or {}
            sides[side]["rounds"] += _i(row.get("rounds"))
            sides[side]["kills"] = sides[side].get("kills", 0) + _i(row.get("kills"))
            sides[side]["deaths"] = sides[side].get("deaths", 0) + _i(row.get("deaths"))
            sides[side]["assists"] = sides[side].get("assists", 0) + _i(row.get("assists"))
            sides[side]["adrSum"] = sides[side].get("adrSum", 0.0) + _f(row.get("adr"))
            sides[side]["impactSum"] = sides[side].get("impactSum", 0.0) + _f(row.get("impact"))
            sides[side]["ratingSum"] = sides[side].get("ratingSum", 0.0) + _f(row.get("rating2"))
            sides[side]["players"] = sides[side].get("players", 0) + (1 if row else 0)

    for side in ("ct", "t"):
        player_count = max(1, _i(sides[side].get("players"), 0))
        kills = _i(sides[side].get("kills"))
        deaths = _i(sides[side].get("deaths"))
        sides[side] = {
            "rounds": _i(sides[side].get("rounds")),
            "kills": kills,
            "deaths": deaths,
            "assists": _i(sides[side].get("assists")),
            "kd": round(kills / max(1, deaths), 2),
            "adrAvg": round(_f(sides[side].get("adrSum")) / player_count, 1),
            "impactAvg": round(_f(sides[side].get("impactSum")) / player_count, 2),
            "ratingAvg": round(_f(sides[side].get("ratingSum")) / player_count, 2),
        }

    better_side = max(("ct", "t"), key=lambda side: (sides[side]["ratingAvg"], sides[side]["adrAvg"]))
    worse_side = min(("ct", "t"), key=lambda side: (sides[side]["ratingAvg"], sides[side]["adrAvg"]))
    return {
        "ct": sides["ct"],
        "t": sides["t"],
        "betterSide": better_side,
        "worseSide": worse_side,
    }


def _team_round_patterns(
    result: dict[str, Any],
    team_key: str,
    rosters: list[dict[str, Any]],
    allowed_rounds: set[int] | None = None,
) -> dict[str, Any]:
    by_player = _team_by_player(rosters)
    score = _team_score(result, rosters)
    round_winners = {row["round"]: row for row in (score.get("roundWinners") or [])}
    kills_by_round = defaultdict(list)

    for kill in (result.get("events") or {}).get("kills") or []:
        round_num = _round_num(kill)
        if round_num and (allowed_rounds is None or round_num in allowed_rounds):
            kills_by_round[round_num].append(kill)

    summary = {
        "rounds": 0,
        "openingAdvantageWon": 0,
        "openingAdvantageLost": 0,
        "openingDisadvantageWon": 0,
        "openingDisadvantageLost": 0,
        "multiKillLossRounds": 0,
        "tradeFragRounds": 0,
        "untradedDeathRounds": 0,
        "closeLossRounds": [],
    }

    for round_num, kills in kills_by_round.items():
        if not kills:
            continue

        summary["rounds"] += 1
        winner_team = (round_winners.get(round_num) or {}).get("winnerTeam", "")
        target_won = winner_team == team_key
        kills_sorted = sorted(kills, key=_tick)
        opening = kills_sorted[0]
        opening_attacker_team = by_player.get(_attacker(opening), "")
        opening_victim_team = by_player.get(_victim(opening), "")

        team_kills = 0
        team_deaths = 0
        team_trade_kills = 0
        team_untraded_deaths = 0

        for kill in kills_sorted:
            attacker_team = by_player.get(_attacker(kill), "")
            victim_team = by_player.get(_victim(kill), "")
            if attacker_team == team_key:
                team_kills += 1
            if victim_team == team_key:
                team_deaths += 1
            if attacker_team == team_key and _i(kill.get("isTrade")):
                team_trade_kills += 1

        if opening_attacker_team == team_key:
            if target_won:
                summary["openingAdvantageWon"] += 1
            else:
                summary["openingAdvantageLost"] += 1

        if opening_victim_team == team_key:
            if target_won:
                summary["openingDisadvantageWon"] += 1
            else:
                summary["openingDisadvantageLost"] += 1

        if team_kills >= 3 and not target_won:
            summary["multiKillLossRounds"] += 1
            summary["closeLossRounds"].append(
                {
                    "round": round_num,
                    "teamKills": team_kills,
                    "teamDeaths": team_deaths,
                    "opening": {
                        "attacker": _attacker(opening),
                        "victim": _victim(opening),
                    },
                }
            )

        if team_trade_kills > 0:
            summary["tradeFragRounds"] += 1

        if team_deaths > team_trade_kills + 1:
            summary["untradedDeathRounds"] += 1

    opening_advantage_rounds = summary["openingAdvantageWon"] + summary["openingAdvantageLost"]
    opening_disadvantage_rounds = summary["openingDisadvantageWon"] + summary["openingDisadvantageLost"]
    summary["openingConversion"] = {
        "withAdvantage": round(summary["openingAdvantageWon"] / max(1, opening_advantage_rounds) * 100, 1),
        "afterOpeningDeath": round(summary["openingDisadvantageWon"] / max(1, opening_disadvantage_rounds) * 100, 1),
    }
    summary["closeLossRounds"] = summary["closeLossRounds"][:5]
    return summary


def _rounds_for_team_side(result: dict[str, Any], rosters: list[dict[str, Any]], team_key: str, side: str) -> set[int]:
    round_sides = _round_side_map(result, rosters)
    return {
        round_num
        for round_num, team_map in round_sides.items()
        if _s(team_map.get(team_key)).lower() == side
    }


def _aggregate_team_zones(result: dict[str, Any], team: dict[str, Any]) -> dict[str, Any]:
    players = set(team.get("players") or [])
    zone_totals: dict[str, dict[str, Any]] = {}

    for row in result.get("zoneLeaderboard") or []:
        if row.get("player") not in players:
            continue
        zone_id = _s(row.get("zoneId"))
        current = zone_totals.setdefault(
            zone_id,
            {
                "zoneId": zone_id,
                "zoneName": row.get("zoneName") or row.get("name") or zone_id,
                "zoneColor": row.get("zoneColor"),
                "seconds": 0.0,
                "visits": 0,
                "roundsVisited": 0,
                "kills": 0,
                "deaths": 0,
                "players": set(),
            },
        )
        current["seconds"] += _f(row.get("seconds"))
        current["visits"] += _i(row.get("visits"))
        current["roundsVisited"] += _i(row.get("roundsVisited"))
        current["kills"] += _i(row.get("kills"))
        current["deaths"] += _i(row.get("deaths"))
        current["players"].add(row.get("player"))

    zones = []
    for row in zone_totals.values():
        zones.append(
            {
                **row,
                "players": sorted(str(player) for player in row["players"] if player),
                "seconds": round(_f(row.get("seconds")), 2),
                "kd": round(_i(row.get("kills")) / max(1, _i(row.get("deaths"))), 2),
            }
        )

    zones.sort(key=lambda row: (_i(row.get("deaths")), _f(row.get("seconds"))), reverse=True)
    strongest = sorted(zones, key=lambda row: (row["kd"], row["kills"], row["seconds"]), reverse=True)[:5]
    return {
        "hotZones": zones[:5],
        "strongZones": strongest,
        "timeLeaders": sorted(zones, key=lambda row: row["seconds"], reverse=True)[:5],
    }


def _aggregate_team_zones_for_side(result: dict[str, Any], team: dict[str, Any], side: str) -> dict[str, Any]:
    players = set(team.get("players") or [])
    zone_totals: dict[str, dict[str, Any]] = {}

    for row in result.get("zoneStatsRows") or []:
        if row.get("player") not in players or _s(row.get("side")).lower() != side:
            continue

        zone_id = _s(row.get("zoneId"))
        current = zone_totals.setdefault(
            zone_id,
            {
                "zoneId": zone_id,
                "zoneName": row.get("zoneName") or row.get("name") or zone_id,
                "zoneColor": row.get("zoneColor"),
                "seconds": 0.0,
                "visits": 0,
                "roundsVisited": 0,
                "kills": 0,
                "deaths": 0,
            },
        )
        current["seconds"] += _f(row.get("seconds"))
        current["visits"] += _i(row.get("visits"))
        current["kills"] += _i(row.get("kills"))
        current["deaths"] += _i(row.get("deaths"))
        current["roundsVisited"] += 1

    rows = []
    for row in zone_totals.values():
        rows.append(
            {
                **row,
                "seconds": round(_f(row.get("seconds")), 2),
                "kd": round(_i(row.get("kills")) / max(1, _i(row.get("deaths"))), 2),
            }
        )

    rows.sort(key=lambda row: (_i(row.get("deaths")), _f(row.get("seconds"))), reverse=True)
    return {
        "hotZones": rows[:5],
        "strongZones": sorted(rows, key=lambda row: (row["kd"], row["kills"], row["seconds"]), reverse=True)[:5],
        "timeLeaders": sorted(rows, key=lambda row: row["seconds"], reverse=True)[:5],
    }


def _team_utility_profile(result: dict[str, Any], team: dict[str, Any], rosters: list[dict[str, Any]]) -> dict[str, Any]:
    players = set(team.get("players") or [])
    by_player = _team_by_player(rosters)
    rounds = _round_row_map(result)
    kills = (result.get("events") or {}).get("kills") or []
    damages = (result.get("events") or {}).get("damages") or []
    blinds = (result.get("events") or {}).get("blinds") or []
    score = _team_score(result, rosters)
    round_winners = {row["round"]: row for row in (score.get("roundWinners") or [])}

    event_map = {
        "smoke": (result.get("events") or {}).get("smokes") or [],
        "flash": (result.get("events") or {}).get("flashbangs") or [],
        "he": (result.get("events") or {}).get("hegrenades") or [],
        "molotov": (result.get("events") or {}).get("infernos") or [],
    }

    phase_stats: dict[str, dict[str, dict[str, Any]]] = defaultdict(dict)

    for grenade_type, rows in event_map.items():
        for row in rows:
            thrower = _name(row, "user_name", "thrower_name", "player_name", "name", "attacker_name")
            if thrower not in players:
                continue

            round_num = _round_num(row)
            if not round_num:
                continue

            tick = _tick(row)
            phase = _round_phase(result, round_num, tick)
            bucket = phase_stats[phase].setdefault(
                grenade_type,
                {
                    "type": grenade_type,
                    "phase": phase,
                    "throws": 0,
                    "damage": 0,
                    "killsAfterThrow": 0,
                    "deathsAfterThrow": 0,
                    "enemiesFlashed": 0,
                    "flashDuration": 0.0,
                    "roundsUsed": set(),
                    "wonRounds": set(),
                },
            )

            bucket["throws"] += 1
            bucket["roundsUsed"].add(round_num)
            target_won = (round_winners.get(round_num) or {}).get("winnerTeam", "") == team.get("key")
            if target_won:
                bucket["wonRounds"].add(round_num)

            tickrate = max(1, _i(result.get("tickrate"), 64))
            impact_window = tick + tickrate * (3 if grenade_type == "flash" else 8)

            for damage in damages:
                if _round_num(damage) != round_num or _name(damage, "attacker_name", "attacker", "attackerName", "player_name") != thrower:
                    continue
                damage_tick = _tick(damage)
                if tick <= damage_tick <= impact_window:
                    bucket["damage"] += _i(_get(damage, "dmg_health_real", "dmg_health", "health_damage", "damage", default=0))

            for kill in kills:
                kill_tick = _tick(kill)
                if _round_num(kill) != round_num or not (tick <= kill_tick <= impact_window):
                    continue
                if _attacker(kill) == thrower:
                    bucket["killsAfterThrow"] += 1
                if _victim(kill) == thrower:
                    bucket["deathsAfterThrow"] += 1

            if grenade_type == "flash":
                for blind in blinds:
                    if _round_num(blind) != round_num:
                        continue
                    if _name(blind, "attacker_name", "attacker", "thrower_name", "player_name") != thrower:
                        continue
                    blind_tick = _tick(blind)
                    if tick <= blind_tick <= impact_window:
                        victim_name = _name(blind, "user_name", "victim_name", "victim", "player_name")
                        if by_player.get(victim_name) != team.get("key"):
                            bucket["enemiesFlashed"] += 1
                            bucket["flashDuration"] += _f(_get(blind, "blind_duration", "flash_duration", "duration", default=0))

    flat_rows = []
    for phase, items in phase_stats.items():
        for grenade_type, row in items.items():
            rounds_used = sorted(_i(item) for item in row["roundsUsed"])
            throws = max(1, row["throws"])
            flat_rows.append(
                {
                    "type": grenade_type,
                    "phase": phase,
                    "throws": row["throws"],
                    "roundsUsed": rounds_used,
                    "roundsWon": sorted(_i(item) for item in row["wonRounds"]),
                    "roundWinRate": round(len(row["wonRounds"]) / max(1, len(rounds_used)) * 100, 1),
                    "damage": row["damage"],
                    "damagePerThrow": round(row["damage"] / throws, 1),
                    "killsAfterThrow": row["killsAfterThrow"],
                    "deathsAfterThrow": row["deathsAfterThrow"],
                    "enemiesFlashed": row["enemiesFlashed"],
                    "flashDuration": round(row["flashDuration"], 2),
                    "impactScore": round(
                        row["damage"] * 0.08
                        + row["killsAfterThrow"] * 3
                        + row["enemiesFlashed"] * 0.75
                        + len(row["wonRounds"]) * 1.5
                        - row["deathsAfterThrow"] * 1.5,
                        2,
                    ),
                }
            )

    flat_rows.sort(key=lambda row: (row["impactScore"], row["roundWinRate"], row["throws"]), reverse=True)
    return {
        "bySituation": flat_rows,
        "bestSituations": flat_rows[:5],
        "worstSituations": sorted(flat_rows, key=lambda row: (row["impactScore"], row["damagePerThrow"], -row["deathsAfterThrow"]))[:5],
        "availablePhases": sorted(phase_stats.keys()),
    }


def _utility_profile_for_rounds(profile: dict[str, Any], allowed_rounds: set[int]) -> dict[str, Any]:
    rows = []
    for row in profile.get("bySituation") or []:
        rounds_used = [round_num for round_num in (row.get("roundsUsed") or []) if _i(round_num) in allowed_rounds]
        rounds_won = [round_num for round_num in (row.get("roundsWon") or []) if _i(round_num) in allowed_rounds]
        if not rounds_used:
            continue
        rows.append(
            {
                **row,
                "roundsUsed": rounds_used,
                "roundsWon": rounds_won,
                "roundWinRate": round(len(rounds_won) / max(1, len(rounds_used)) * 100, 1),
            }
        )

    rows.sort(key=lambda row: (row.get("impactScore", 0), row.get("roundWinRate", 0), row.get("throws", 0)), reverse=True)
    return {
        "bySituation": rows,
        "bestSituations": rows[:5],
        "worstSituations": sorted(rows, key=lambda row: (row.get("impactScore", 0), row.get("damagePerThrow", 0), -row.get("deathsAfterThrow", 0)))[:5],
        "availablePhases": sorted({row.get("phase") for row in rows if row.get("phase")}),
    }


def _per_side_sections(result: dict[str, Any], team: dict[str, Any], rosters: list[dict[str, Any]], side_breakdown: dict[str, Any], utility_profile: dict[str, Any]) -> dict[str, Any]:
    sections = {}
    for side in ("t", "ct"):
        rounds = _rounds_for_team_side(result, rosters, team.get("key"), side)
        sections[side] = {
            "side": side,
            "rounds": sorted(rounds),
            "stats": side_breakdown.get(side) or {},
            "roundPatterns": _team_round_patterns(result, team.get("key"), rosters, allowed_rounds=rounds),
            "zones": _aggregate_team_zones_for_side(result, team, side),
            "utility": _utility_profile_for_rounds(utility_profile, rounds),
        }
    return sections


def _key_round_for_team(result: dict[str, Any], target_team_key: str, rosters: list[dict[str, Any]]) -> dict[str, Any] | None:
    by_player = _team_by_player(rosters)
    score = _team_score(result, rosters)
    round_winners = {
        row["round"]: row
        for row in score.get("roundWinners") or []
    }

    kills_by_round = defaultdict(list)

    for kill in (result.get("events") or {}).get("kills") or []:
        round_num = _round_num(kill)

        if round_num:
            kills_by_round[round_num].append(kill)

    candidates = []

    for round_num, kills in kills_by_round.items():
        if not kills:
            continue

        winner_team = (round_winners.get(round_num) or {}).get("winnerTeam", "")
        target_won = winner_team == target_team_key

        kills_sorted = sorted(kills, key=_tick)
        opening = kills_sorted[0]
        opening_attacker = _attacker(opening)
        opening_victim = _victim(opening)
        opening_team = by_player.get(opening_attacker)
        opening_death_team = by_player.get(opening_victim)

        target_deaths = 0
        target_kills = 0

        for kill in kills_sorted:
            if by_player.get(_attacker(kill)) == target_team_key:
                target_kills += 1

            if by_player.get(_victim(kill)) == target_team_key:
                target_deaths += 1

        score_value = 0
        reasons = []

        if not target_won:
            score_value += 4
            reasons.append("selected_team_lost_round")

        if opening_team == target_team_key and not target_won:
            score_value += 6
            reasons.append("lost_after_opening_kill")

        if opening_death_team == target_team_key:
            score_value += 3
            reasons.append("opening_death")

        if target_deaths >= 4 and not target_won:
            score_value += 3
            reasons.append("heavy_round_loss")

        if target_kills >= 3 and not target_won:
            score_value += 3
            reasons.append("kills_without_conversion")

        if score_value > 0:
            candidates.append(
                {
                    "round": round_num,
                    "score": score_value,
                    "winnerTeam": winner_team,
                    "targetWon": target_won,
                    "openingKill": {
                        "attacker": opening_attacker,
                        "victim": opening_victim,
                        "attackerTeam": opening_team,
                        "victimTeam": opening_death_team,
                    },
                    "targetKills": target_kills,
                    "targetDeaths": target_deaths,
                    "reasons": reasons,
                }
            )

    if not candidates:
        return None

    candidates.sort(key=lambda row: (row["score"], row["round"]), reverse=True)
    best = candidates[0]

    readable_reasons = {
        "selected_team_lost_round": "обрана команда програла цей раунд",
        "lost_after_opening_kill": "обрана команда отримала opening kill, але не конвертувала перевагу",
        "opening_death": "раунд почався з opening death для обраної команди",
        "heavy_round_loss": "у раунді було багато смертей обраної команди",
        "kills_without_conversion": "обрана команда зробила багато фрагів, але не закрила раунд",
    }

    best["reason"] = ", ".join(readable_reasons.get(item, item) for item in best["reasons"])
    return best


def build_match_analysis_facts(result: dict[str, Any], team_key: str = "team_a") -> dict[str, Any]:
    rosters = build_team_rosters(result)

    target_team = next((team for team in rosters if team.get("key") == team_key), rosters[0])
    opponent_team = next((team for team in rosters if team.get("key") != target_team.get("key")), rosters[1] if len(rosters) > 1 else {})

    score = _team_score(result, rosters)
    match_status = _match_status(score)
    target_stats = _team_stats(result, target_team)
    opponent_stats = _team_stats(result, opponent_team)
    key_round = _key_round_for_team(result, target_team["key"], rosters)
    worst_zones = _zone_problems_for_team(result, target_team)
    side_breakdown = _team_side_breakdown(result, target_team)
    round_patterns = _team_round_patterns(result, target_team["key"], rosters)
    zone_control = _aggregate_team_zones(result, target_team)
    utility_profile = _team_utility_profile(result, target_team, rosters)
    side_sections = _per_side_sections(result, target_team, rosters, side_breakdown, utility_profile)

    problems = []

    if target_stats["openingDeaths"] > target_stats["openingKills"]:
        problems.append("обрана команда частіше віддавала opening death, ніж забирала opening kill")

    if target_stats["untradedDeaths"] >= max(3, target_stats["deaths"] * 0.3):
        problems.append("було багато смертей без трейду")

    if target_stats["ratingAvg"] < opponent_stats["ratingAvg"]:
        problems.append("середній rating був нижчий, ніж у суперника")

    if target_stats["utilityDamage"] < opponent_stats["utilityDamage"]:
        problems.append("utility damage був нижчий, ніж у суперника")

    if worst_zones:
        problems.append(f"найбільше проблем по смертях було в зоні {worst_zones[0].get('zoneName') or worst_zones[0].get('name')}")

    if round_patterns["openingConversion"]["withAdvantage"] < 50 and (round_patterns["openingAdvantageWon"] + round_patterns["openingAdvantageLost"]) >= 3:
        problems.append("opening advantages were converted poorly")

    if round_patterns["openingConversion"]["afterOpeningDeath"] < 25 and (round_patterns["openingDisadvantageWon"] + round_patterns["openingDisadvantageLost"]) >= 3:
        problems.append("team rarely recovered after losing the first duel")

    if round_patterns["multiKillLossRounds"] >= 2:
        problems.append("there were several high-frag rounds without round conversion")

    if zone_control["hotZones"]:
        hottest_zone = zone_control["hotZones"][0]
        if _i(hottest_zone.get("deaths")) >= 3:
            problems.append(f"map control broke down most often in {hottest_zone.get('zoneName')}")

    worst_utility = utility_profile.get("worstSituations") or []
    if worst_utility and worst_utility[0].get("throws"):
        row = worst_utility[0]
        problems.append(f"lowest-value utility was {row.get('type')} in {row.get('phase')} phase")

    positives = []

    if target_stats["openingKills"] > 0:
        positives.append(f"команда забрала {target_stats['openingKills']} opening kills")

    if target_stats["tradeKills"] > 0:
        positives.append(f"було {target_stats['tradeKills']} trade kills")

    if target_stats["topPlayers"]:
        positives.append(
            "найкраще по цифрах виглядали: "
            + ", ".join(player.get("name", "unknown") for player in target_stats["topPlayers"])
        )

    if target_stats["utilityDamage"] > 0:
        positives.append(f"utility damage: {target_stats['utilityDamage']}")

    if round_patterns["openingConversion"]["withAdvantage"] >= 60 and (round_patterns["openingAdvantageWon"] + round_patterns["openingAdvantageLost"]) >= 3:
        positives.append("opening advantages were converted well")

    if zone_control["strongZones"]:
        positives.append(f"best-controlled zone was {zone_control['strongZones'][0].get('zoneName')}")

    best_utility = utility_profile.get("bestSituations") or []
    if best_utility:
        row = best_utility[0]
        positives.append(f"best utility timing was {row.get('type')} in {row.get('phase')} phase")

    return {
        "type": "match",
        "mapName": result.get("mapName"),
        "selectedTeamKey": target_team["key"],
        "targetTeam": target_team,
        "opponentTeam": opponent_team,
        "teams": rosters,
        "score": score,
        "summary": {
            "mapName": result.get("mapName"),
            "score": score,
            "matchStatus": match_status,
            "selectedTeam": target_team,
            "opponentTeam": opponent_team,
        },
        "matchStatus": match_status,
        "targetTeamStats": target_stats,
        "opponentTeamStats": opponent_stats,
        "sideBreakdown": side_breakdown,
        "sideSections": side_sections,
        "roundPatterns": round_patterns,
        "zoneControl": zone_control,
        "utilityProfile": utility_profile,
        "keyRound": key_round,
        "problems": problems,
        "positives": positives,
        "worstZones": worst_zones,
        "topPlayers": target_stats["topPlayers"],
        "weakPlayers": target_stats["weakPlayers"],
    }


def build_player_analysis_facts(result: dict[str, Any], player_name: str) -> dict[str, Any]:
    players = result.get("players") or []
    player = next((row for row in players if row.get("name") == player_name), None)

    if not player:
        return {
            "type": "player",
            "playerName": player_name,
            "error": "player not found",
        }

    rosters = build_team_rosters(result)
    player_team = None

    for team in rosters:
        if player_name in (team.get("players") or []):
            player_team = team
            break

    return {
        "type": "player",
        "playerName": player_name,
        "player": player,
        "team": player_team,
        "teams": rosters,
        "sideSplit": player.get("sideSplit") or {},
        "zones": {
            "bestZone": player.get("bestZone"),
            "worstZone": player.get("worstZone"),
            "mostPlayedZone": player.get("mostPlayedZone"),
        },
        "utility": {
            "utilityDamage": player.get("utilityDamage", 0),
            "heDamage": player.get("heDamage", 0),
            "molotovDamage": player.get("molotovDamage", 0),
            "flashAssists": player.get("flashAssists", 0),
            "enemiesFlashed": player.get("enemiesFlashed", 0),
        },
        "multiKills": player.get("multiKills") or {},
    }
