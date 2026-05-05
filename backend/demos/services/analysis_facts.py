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
    target_stats = _team_stats(result, target_team)
    opponent_stats = _team_stats(result, opponent_team)
    key_round = _key_round_for_team(result, target_team["key"], rosters)
    worst_zones = _zone_problems_for_team(result, target_team)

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
            "selectedTeam": target_team,
            "opponentTeam": opponent_team,
        },
        "targetTeamStats": target_stats,
        "opponentTeamStats": opponent_stats,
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