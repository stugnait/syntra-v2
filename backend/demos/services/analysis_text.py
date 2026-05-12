from __future__ import annotations

import json
import os
from pathlib import Path
from typing import Any


DEFAULT_MODEL = "gemini-2.5-flash"


def _load_local_env() -> None:
    candidates = [
        Path.cwd() / ".env",
        Path(__file__).resolve().parents[2] / ".env",
        Path(__file__).resolve().parents[3] / ".env",
    ]

    for path in candidates:
        if not path.exists():
            continue

        try:
            lines = path.read_text(encoding="utf-8").splitlines()
        except Exception:
            continue

        for line in lines:
            raw = line.strip()
            if not raw or raw.startswith("#") or "=" not in raw:
                continue

            key, value = raw.split("=", 1)
            key = key.strip()
            value = value.strip().strip('"').strip("'")

            if key and value and not os.environ.get(key):
                os.environ[key] = value


_load_local_env()


def _safe_json(data: Any) -> str:
    return json.dumps(data, ensure_ascii=False, indent=2, default=str)


def _prompt_json(data: Any) -> str:
    return json.dumps(data, ensure_ascii=False, separators=(",", ":"), default=str)


def _short(value: Any, fallback: str = "—") -> str:
    text = str(value or "").strip()
    return text if text else fallback


def _friendly_ai_fallback_note() -> str:
    return "AI-модель зараз недоступна, тому показаний локальний fact-based fallback."


def _score_text(score: Any) -> str:
    if isinstance(score, dict):
        if score.get("text"):
            return str(score.get("text"))

        ct = score.get("ct")
        t = score.get("t")
        if ct is not None and t is not None:
            return f"CT {ct} - T {t}"

    return _short(score)


def _pct(value: Any) -> str:
    text = _short(value)
    if text == "—":
        return text
    return text if text.endswith("%") else f"{text}%"


def _zone_name(zone: Any) -> str:
    if not isinstance(zone, dict):
        return _short(zone, "")
    return _short(zone.get("zoneName") or zone.get("name") or zone.get("zone"), "")


def _zone_label(zone: Any) -> str:
    if not isinstance(zone, dict):
        return _short(zone)

    name = _zone_name(zone) or "невідома зона"
    deaths = zone.get("deaths")
    kills = zone.get("kills")
    kd = zone.get("kd")
    details = []

    if deaths is not None:
        details.append(f"{deaths} deaths")
    if kills is not None:
        details.append(f"{kills} kills")
    if kd is not None:
        details.append(f"KD {_short(kd)}")

    return f"{name} ({', '.join(details)})" if details else name


def _first_row(rows: Any) -> dict[str, Any]:
    return rows[0] if isinstance(rows, list) and rows and isinstance(rows[0], dict) else {}


def _team_label(facts: dict[str, Any]) -> str:
    team = facts.get("targetTeam") or (facts.get("summary") or {}).get("selectedTeam") or {}
    return _short(team.get("label") or team.get("name") or team.get("key"), "обрана команда")


def _side_title(side: str) -> str:
    if side == "t":
        return "T-side"
    if side == "ct":
        return "CT-side"
    return "невідомо"


def _side_fallback_paragraph(side: str, section: dict[str, Any]) -> str:
    stats = section.get("stats") or {}
    patterns = section.get("roundPatterns") or {}
    opening = patterns.get("openingConversion") or {}
    strong_zone = _first_row((section.get("zones") or {}).get("strongZones"))
    risk_zone = _first_row((section.get("zones") or {}).get("hotZones"))
    best_utility = _first_row((section.get("utility") or {}).get("bestSituations"))
    worst_utility = _first_row((section.get("utility") or {}).get("worstSituations"))

    title = _side_title(side)
    bits = []

    if stats:
        bits.append(
            f"за цифрами сторона дала rating {_short(stats.get('ratingAvg'))}, ADR {_short(stats.get('adrAvg'))} і KD {_short(stats.get('kd'))}"
        )

    if opening:
        bits.append(
            f"конверсія після opening kill — {_pct(opening.get('withAdvantage'))}, а виграші після opening death — {_pct(opening.get('afterOpeningDeath'))}"
        )

    if strong_zone:
        bits.append(f"найстабільніше виглядала зона {_zone_label(strong_zone)}")

    if risk_zone:
        bits.append(f"найбільше провалів накопичилось у зоні {_zone_label(risk_zone)}")

    if best_utility:
        bits.append(
            f"найкорисніша utility-ситуація — {best_utility.get('type')} у {best_utility.get('phase')} phase з winrate {_pct(best_utility.get('roundWinRate'))}"
        )

    if worst_utility and worst_utility != best_utility:
        bits.append(
            f"найменше value дала {worst_utility.get('type')} у {worst_utility.get('phase')} phase"
        )

    if not bits:
        return f"{title}: недостатньо side-specific фактів, щоб робити окремий сильний висновок без припущень."

    return f"{title}: " + ". ".join(bits) + "."


def _opening_problem_text(patterns: dict[str, Any]) -> str:
    opening = patterns.get("openingConversion") or {}
    parts = []

    if patterns.get("openingAdvantageLost"):
        parts.append(
            f"{patterns.get('openingAdvantageLost')} раз(и) команда отримувала opening kill, але втрачала раунд"
        )
    if patterns.get("openingDisadvantageLost"):
        parts.append(
            f"{patterns.get('openingDisadvantageLost')} раз(и) opening death завершувався програним раундом"
        )
    if opening:
        parts.append(
            f"конверсія переваги {_pct(opening.get('withAdvantage'))}, recovery після opening death {_pct(opening.get('afterOpeningDeath'))}"
        )

    return "; ".join(parts)


def _compact_dict(row: Any, keys: list[str]) -> dict[str, Any]:
    if not isinstance(row, dict):
        return {}

    return {
        key: row.get(key)
        for key in keys
        if row.get(key) not in (None, "", [], {})
    }


def _compact_rows(rows: Any, keys: list[str], limit: int = 3) -> list[dict[str, Any]]:
    if not isinstance(rows, list):
        return []

    compacted = []
    for row in rows[:limit]:
        compact = _compact_dict(row, keys)
        if compact:
            compacted.append(compact)

    return compacted


def _without_empty(value: Any) -> Any:
    if isinstance(value, dict):
        return {
            key: cleaned
            for key, item in value.items()
            if (cleaned := _without_empty(item)) not in (None, "", [], {})
        }

    if isinstance(value, list):
        return [
            cleaned
            for item in value
            if (cleaned := _without_empty(item)) not in (None, "", [], {})
        ]

    return value


def _compact_team(team: Any) -> dict[str, Any]:
    compact = _compact_dict(team, ["key", "label", "name", "players", "initialSide"])
    players = compact.get("players")
    if isinstance(players, list):
        compact["players"] = [str(player) for player in players[:5]]
    return compact


def _compact_score(score: Any) -> Any:
    if not isinstance(score, dict):
        return score

    return _compact_dict(score, ["team_a", "team_b", "text", "ct", "t"])


def _compact_team_stats(stats: Any) -> dict[str, Any]:
    return _compact_dict(
        stats,
        [
            "label",
            "key",
            "rounds",
            "kills",
            "deaths",
            "assists",
            "kd",
            "adrAvg",
            "ratingAvg",
            "kastAvg",
            "impactAvg",
            "openingKills",
            "openingDeaths",
            "tradeKills",
            "tradedDeaths",
            "untradedDeaths",
            "utilityDamage",
            "flashAssists",
            "enemiesFlashed",
        ],
    )


def _compact_player(row: Any) -> dict[str, Any]:
    return _compact_dict(
        row,
        [
            "name",
            "rounds",
            "kills",
            "deaths",
            "assists",
            "kd",
            "adr",
            "kast",
            "rating2",
            "impact",
            "openingKills",
            "openingDeaths",
            "tradeKills",
            "tradedDeaths",
            "untradedDeaths",
            "utilityDamage",
        ],
    )


def _compact_round_patterns(patterns: Any) -> dict[str, Any]:
    if not isinstance(patterns, dict):
        return {}

    return _compact_dict(
        patterns,
        [
            "rounds",
            "openingAdvantageWon",
            "openingAdvantageLost",
            "openingDisadvantageWon",
            "openingDisadvantageLost",
            "multiKillLossRounds",
            "tradeFragRounds",
            "untradedDeathRounds",
            "openingConversion",
        ],
    )


def _compact_zone_profile(zones: Any) -> dict[str, Any]:
    if not isinstance(zones, dict):
        return {}

    zone_keys = ["zoneName", "name", "zone", "kills", "deaths", "kd", "seconds", "visits", "roundsVisited"]
    return {
        key: _compact_rows(zones.get(key), zone_keys)
        for key in ("hotZones", "strongZones", "timeLeaders")
        if _compact_rows(zones.get(key), zone_keys)
    }


def _compact_utility_profile(utility: Any) -> dict[str, Any]:
    if not isinstance(utility, dict):
        return {}

    utility_keys = [
        "type",
        "phase",
        "throws",
        "roundWinRate",
        "damage",
        "damagePerThrow",
        "killsAfterThrow",
        "deathsAfterThrow",
        "enemiesFlashed",
        "flashDuration",
        "impactScore",
    ]
    return {
        key: _compact_rows(utility.get(key), utility_keys)
        for key in ("bestSituations", "worstSituations")
        if _compact_rows(utility.get(key), utility_keys)
    } | _compact_dict(utility, ["availablePhases"])


def _compact_side_section(section: Any) -> dict[str, Any]:
    if not isinstance(section, dict):
        return {}

    return {
        "side": section.get("side"),
        "roundCount": len(section.get("rounds") or []),
        "stats": _compact_team_stats(section.get("stats")),
        "roundPatterns": _compact_round_patterns(section.get("roundPatterns")),
        "zones": _compact_zone_profile(section.get("zones")),
        "utility": _compact_utility_profile(section.get("utility")),
    }


def _compact_match_facts(facts: dict[str, Any]) -> dict[str, Any]:
    summary = facts.get("summary") or {}
    side_sections = facts.get("sideSections") or {}

    return _without_empty({
        "type": facts.get("type") or "match",
        "mapName": facts.get("mapName") or summary.get("mapName"),
        "selectedTeamKey": facts.get("selectedTeamKey"),
        "matchStatus": facts.get("matchStatus") or summary.get("matchStatus"),
        "score": _compact_score(facts.get("score") or summary.get("score")),
        "targetTeam": _compact_team(facts.get("targetTeam") or summary.get("selectedTeam")),
        "opponentTeam": _compact_team(facts.get("opponentTeam") or summary.get("opponentTeam")),
        "targetTeamStats": _compact_team_stats(facts.get("targetTeamStats")),
        "opponentTeamStats": _compact_team_stats(facts.get("opponentTeamStats")),
        "topPlayers": [_compact_player(player) for player in (facts.get("topPlayers") or [])[:3]],
        "weakPlayers": [_compact_player(player) for player in (facts.get("weakPlayers") or [])[:3]],
        "sideBreakdown": {
            "ct": _compact_team_stats((facts.get("sideBreakdown") or {}).get("ct")),
            "t": _compact_team_stats((facts.get("sideBreakdown") or {}).get("t")),
            **_compact_dict(facts.get("sideBreakdown"), ["betterSide", "worseSide"]),
        },
        "sideSections": {
            side: _compact_side_section(side_sections.get(side))
            for side in ("t", "ct")
            if side_sections.get(side)
        },
        "roundPatterns": _compact_round_patterns(facts.get("roundPatterns")),
        "zoneControl": _compact_zone_profile(facts.get("zoneControl")),
        "utilityProfile": _compact_utility_profile(facts.get("utilityProfile")),
        "keyRound": _compact_dict(
            facts.get("keyRound"),
            ["round", "roundNum", "reason", "targetWon", "targetKills", "targetDeaths", "openingKill", "reasons"],
        ),
        "positives": [str(item) for item in (facts.get("positives") or [])[:5]],
        "problems": [str(item) for item in (facts.get("problems") or [])[:6]],
        "worstZones": _compact_rows(
            facts.get("worstZones"),
            ["zoneName", "name", "zone", "player", "kills", "deaths", "kd", "seconds"],
            limit=5,
        ),
    })


def _compact_player_facts(facts: dict[str, Any]) -> dict[str, Any]:
    player = facts.get("player") or {}
    zones = facts.get("zones") or {}

    return _without_empty({
        "type": facts.get("type") or "player",
        "playerName": facts.get("playerName"),
        "player": _compact_player(player),
        "team": _compact_team(facts.get("team")),
        "sideSplit": {
            "t": _compact_player((facts.get("sideSplit") or player.get("sideSplit") or {}).get("t")),
            "ct": _compact_player((facts.get("sideSplit") or player.get("sideSplit") or {}).get("ct")),
        },
        "zones": {
            "bestZone": _compact_dict(zones.get("bestZone") or player.get("bestZone"), ["zoneName", "name", "kills", "deaths", "kd", "seconds"]),
            "worstZone": _compact_dict(zones.get("worstZone") or player.get("worstZone"), ["zoneName", "name", "kills", "deaths", "kd", "seconds"]),
            "mostPlayedZone": _compact_dict(zones.get("mostPlayedZone") or player.get("mostPlayedZone"), ["zoneName", "name", "kills", "deaths", "kd", "seconds"]),
        },
        "utility": _compact_dict(
            facts.get("utility") or player.get("utility") or player,
            ["utilityDamage", "heDamage", "molotovDamage", "flashAssists", "enemiesFlashed", "enemyFlashDuration"],
        ),
    })


def _fallback_match_text(facts: dict[str, Any]) -> str:
    summary = facts.get("summary") or facts.get("matchSummary") or {}
    key_round = facts.get("keyRound") or {}
    problems = facts.get("problems") or facts.get("teamProblems") or []
    worst_zones = facts.get("worstZones") or facts.get("zoneProblems") or []
    positives = facts.get("positives") or []
    top_players = facts.get("topPlayers") or []
    weak_players = facts.get("weakPlayers") or []
    side_sections = facts.get("sideSections") or {}
    target_stats = facts.get("targetTeamStats") or {}
    side_breakdown = facts.get("sideBreakdown") or {}
    round_patterns = facts.get("roundPatterns") or {}
    zone_control = facts.get("zoneControl") or {}
    utility_profile = facts.get("utilityProfile") or {}

    map_name = _short(summary.get("mapName") or facts.get("mapName"), "невідомій мапі")
    score = summary.get("score") or facts.get("score")
    team_name = _team_label(facts)
    best_zone = _first_row((zone_control.get("strongZones") or []))
    risk_zone = _first_row((zone_control.get("hotZones") or worst_zones or []))
    best_utility = _first_row(utility_profile.get("bestSituations") or [])
    t_section = side_sections.get("t") or {}
    ct_section = side_sections.get("ct") or {}
    score_part = f" Рахунок/відрізок: {_score_text(score)}." if score else ""

    overview_parts = [
        f"аналізуємо {team_name} на {map_name}.{score_part}",
    ]

    if side_breakdown.get("betterSide") or side_breakdown.get("worseSide"):
        overview_parts.append(
            f"За side split краще виглядала {_side_title(side_breakdown.get('betterSide'))}, слабше — {_side_title(side_breakdown.get('worseSide'))}."
        )

    opening_text = _opening_problem_text(round_patterns)
    if opening_text:
        overview_parts.append(f"Після першого контакту картина така: {opening_text}.")

    if risk_zone:
        overview_parts.append(
            f"По контролю карти головна проблемна зона — {_zone_label(risk_zone)}."
        )

    if target_stats.get("untradedDeaths") is not None:
        overview_parts.append(
            f"Untraded deaths по команді: {_short(target_stats.get('untradedDeaths'))}, тому головний фокус — трейди і дистанції підтримки."
        )

    t_text = _side_fallback_paragraph("t", t_section) if t_section else "T-side: немає достатньо T-side фактів для окремого висновку без припущень."
    ct_text = _side_fallback_paragraph("ct", ct_section) if ct_section else "CT-side: немає достатньо CT-side фактів для окремого висновку без припущень."

    good_parts = []
    if positives:
        good_parts.extend(str(item) for item in positives[:4])
    if top_players:
        names = [str(player.get("name") or player.get("player") or "unknown") if isinstance(player, dict) else str(player) for player in top_players[:3]]
        good_parts.append(f"стабільніші індивідуальні цифри були у {', '.join(names)}")
    if best_zone:
        good_parts.append(f"найкраще контрольована зона — {_zone_label(best_zone)}")
    if best_utility:
        good_parts.append(
            f"utility була корисною у {best_utility.get('phase')} phase: {best_utility.get('type')}, damage/throw {_short(best_utility.get('damagePerThrow'))}, winrate {_pct(best_utility.get('roundWinRate'))}"
        )

    problem_parts = []
    if problems:
        problem_parts.extend(str(item) for item in problems[:5])
    if weak_players:
        names = [str(player.get("name") or player.get("player") or "unknown") if isinstance(player, dict) else str(player) for player in weak_players[:3]]
        problem_parts.append(f"просідання по impact/rating було у {', '.join(names)}")
    if worst_zones:
        problem_parts.append(
            "найбільше смертей по позиціях: " + ", ".join(_zone_label(zone) for zone in worst_zones[:3])
        )

    key_round_text = ""
    if key_round:
        round_num = key_round.get("round") or key_round.get("roundNum") or "—"
        reason = key_round.get("reason") or key_round.get("title") or ""
        key_round_text = f"Ключовий раунд: раунд {round_num}"
        if reason:
            key_round_text += f" — {reason}"
        key_round_text += "."

    fix_parts = [
        "зменшити кількість untraded deaths через чіткі правила другого номера після entry-контакту",
        "переглянути дистанції між гравцями у проблемних зонах карти",
        "окремо відпрацювати конверсію opening kill у виграний раунд",
    ]
    if risk_zone:
        fix_parts.append(f"перебудувати підтримку/перетяжки навколо зони {_zone_name(risk_zone) or 'з найбільшою кількістю смертей'}")
    if best_utility:
        fix_parts.append(f"закріпити utility-патерни, які вже дають value у {best_utility.get('phase')} phase")

    paragraphs = [
        "Кого аналізуємо: " + " ".join(overview_parts),
        "Загальний висновок: " + " ".join(overview_parts[1:] or overview_parts),
        t_text,
        ct_text,
        "Хороші сторони: " + ("; ".join(good_parts) if good_parts else "є окремі позитивні факти, але недостатньо даних для ширшого висновку без припущень.") + ".",
        "Проблеми: " + ("; ".join(problem_parts) if problem_parts else "основні просідання не виділились достатньо явно у facts JSON.") + ".",
    ]

    if key_round_text:
        paragraphs.append(key_round_text)

    paragraphs.append("Рекомендації: " + "; ".join(fix_parts) + ".")

    return "\n\n".join(paragraphs)


def _fallback_player_text(facts: dict[str, Any]) -> str:
    player = facts.get("player") or facts.get("playerSummary") or {}
    zones = facts.get("zones") or {}
    side_split = facts.get("sideSplit") or player.get("sideSplit") or {}
    utility = facts.get("utility") or player.get("utility") or {}

    name = player.get("name") or facts.get("playerName") or "Гравець"
    lines = [
        f"{name} відіграв з Rating 2.0 {_short(player.get('rating2'))}, ADR {_short(player.get('adr'))}, KAST {_short(player.get('kast'))}% і impact {_short(player.get('impact'))}.",
        f"По базових цифрах: K/D {_short(player.get('kd'))}, opening kills/deaths: {player.get('openingKills', 0)}/{player.get('openingDeaths', 0)}, untraded deaths: {player.get('untradedDeaths', 0)}.",
    ]

    if side_split:
        t = side_split.get("t") or {}
        ct = side_split.get("ct") or {}
        lines.append(
            f"По сторонах: за T — rating {_short(t.get('rating2'))}, ADR {_short(t.get('adr'))}; за CT — rating {_short(ct.get('rating2'))}, ADR {_short(ct.get('adr'))}."
        )

    best_zone = zones.get("bestZone") or player.get("bestZone")
    worst_zone = zones.get("worstZone") or player.get("worstZone")
    most_played = zones.get("mostPlayedZone") or player.get("mostPlayedZone")

    if best_zone:
        lines.append(
            f"Найкраще виглядав у зоні {_short(best_zone.get('zoneName') or best_zone.get('name'))}: {best_zone.get('kills', 0)} kills / {best_zone.get('deaths', 0)} deaths."
        )
    if worst_zone:
        lines.append(
            f"Найпроблемніша зона — {_short(worst_zone.get('zoneName') or worst_zone.get('name'))}: {worst_zone.get('deaths', 0)} deaths, {worst_zone.get('kills', 0)} kills."
        )
    if most_played:
        lines.append(
            f"Найбільше часу проводив у зоні {_short(most_played.get('zoneName') or most_played.get('name'))}."
        )

    lines.append(
        f"Utility value: {utility.get('utilityDamage', player.get('utilityDamage', 0))} damage, flash assists: {utility.get('flashAssists', player.get('flashAssists', 0))}, enemies flashed: {utility.get('enemiesFlashed', player.get('enemiesFlashed', 0))}."
    )
    lines.append(
        "Головний висновок: треба дивитись на opening duels, untraded deaths і конкретні зони, де гравець найчастіше помирав або не створював impact."
    )
    return "\n\n".join(lines)


def _gemini_generate(prompt: str) -> tuple[str | None, str]:
    _load_local_env()

    api_key = os.getenv("GEMINI_API_KEY", "").strip() or os.getenv("GOOGLE_API_KEY", "").strip()
    model = os.getenv("GEMINI_ANALYSIS_MODEL", DEFAULT_MODEL).strip() or DEFAULT_MODEL

    if not api_key:
        return None, "GEMINI_API_KEY is empty. Перевір backend/.env і перезапусти backend."

    try:
        from google import genai
        from google.genai import types
    except Exception as exc:
        return None, f"google-genai import failed: {exc}. Run: pip install google-genai"

    try:
        client = genai.Client(api_key=api_key)
        response = client.models.generate_content(
            model=model,
            contents=prompt,
            config=types.GenerateContentConfig(
                temperature=0.65,
                max_output_tokens=1400,
            ),
        )

        text = getattr(response, "text", None)
        if text and str(text).strip():
            return str(text).strip(), ""

        try:
            text = response.candidates[0].content.parts[0].text
            if text and str(text).strip():
                return str(text).strip(), ""
        except Exception:
            pass

        return None, "Gemini returned empty text"
    except Exception as exc:
        return None, f"Gemini request failed: {exc}"


def generate_match_analysis_text(facts: dict[str, Any]) -> str:
    prompt_facts = _compact_match_facts(facts)
    prompt = f"""
Ти CS2 demo аналітик.

Треба написати coach-style розбір для обраної команди. Аналізуй саме команду, а не абстрактну CT/T сторону, але всередині звіту ОБОВ'ЯЗКОВО розділи гру на T-side і CT-side окремо.

У facts JSON є:
- targetTeam — команда, яку треба аналізувати
- opponentTeam — команда суперника
- targetTeam.players — список гравців обраної команди
- opponentTeam.players — список гравців суперника
- targetTeamStats — загальна статистика обраної команди
- opponentTeamStats — загальна статистика суперника
- sideBreakdown — загальний split по CT/T
- sideSections.t — окремі facts по T-side
- sideSections.ct — окремі facts по CT-side
- keyRound — ключовий раунд саме для обраної команди
- positives — хороші сторони обраної команди
- problems — проблеми обраної команди

Критично:
- Не вигадуй фактів.
- Не додавай того, чого немає у facts JSON.
- Якщо метрики немає — не згадуй її.
- Пиши українською.
- Пиши як тренерський розбір після гри: коротко, прямо, без води.
- Не підміняй назву команди словами "CT side" або "T side".
- Але T-side і CT-side обов'язково розбери окремими секціями.
- Кожен важливий висновок прив'язуй до конкретної метрики, zone pattern, side split, round pattern або utility pattern.
- Якщо facts.matchStatus.completed = false, не пиши, що команда виграла матч. Формулюй як частковий відрізок, поточна перевага або рахунок на момент завершення семплу.
- Якщо одна і та сама зона була і активною, і проблемною, поясни це причинно: команда часто грала через неї, але саме там втрачала контроль.
- Не роби логічних суперечностей між загальним висновком і деталями по сторонах.
- Без markdown-таблиць.

Структура:
1. Кого аналізуємо.
2. Загальний висновок.
3. T-side.
Тут окремо поясни, що працювало і що ламалося за T-side. Спирайся в першу чергу на sideSections.t.
4. CT-side.
Тут окремо поясни, що працювало і що ламалося за CT-side. Спирайся в першу чергу на sideSections.ct.
5. Хороші сторони.
6. Проблеми.
7. Ключовий раунд.
8. Що фіксити.

Додатковий фокус:
- Use sideBreakdown to compare CT and T quality separately.
- Use sideSections to keep T-side and CT-side conclusions separate.
- Use roundPatterns for opening conversion, comeback rate after opening death, and lost high-frag rounds.
- Use zoneControl / sideSections.*.zones to explain map control, strongest zones, and repeated collapse zones.
- Use utilityProfile / sideSections.*.utility to explain which grenade types worked best or worst in opening, mid, and late phases.
- When possible, connect utility to map control and round conversion, not just raw damage.

Еталон стилю і глибини:
- Пиши абзацами з підписами "Загальний висновок:", "T-side:", "CT-side:", "Хороші сторони:", "Проблеми:", "Рекомендації:".
- Висновок має звучати як тренерський after-action review: де команда втрачала контроль карти, що відбувалось після першого контакту, які зони повторювано ламалися, що давала utility, і що тренувати далі.
- Не копіюй приклад дослівно і не вигадуй connector/mid, якщо цих зон немає у facts. Якщо така зона є у zoneControl або sideSections.*.zones — назви її прямо.
- Якщо є openingConversion, обов'язково поясни різницю між opening kill conversion і recovery після opening death.
- Якщо є untradedDeaths, обов'язково поясни це як проблему підтримки/дистанцій між гравцями.

Facts JSON:
{_prompt_json(prompt_facts)}
""".strip()

    text, _error = _gemini_generate(prompt)
    if text:
        return text

    fallback = _fallback_match_text(facts)
    return f"{fallback}\n\n{_friendly_ai_fallback_note()}"


def generate_player_analysis_text(facts: dict[str, Any]) -> str:
    prompt_facts = _compact_player_facts(facts)
    prompt = f"""
Ти CS2 demo аналітик.

Напиши живий аналіз вибраного гравця українською мовою.
Стиль: конкретно, без води, як нормальний розбір демки.

Критично:
- Не вигадуй фактів.
- Не додавай того, чого немає у facts JSON.
- Якщо метрики немає — не згадуй її.
- Не використовуй markdown-таблиці.
- Поясни не тільки цифри, а що вони означають у грі.
- Можеш писати у 4-7 коротких абзацах.

Потрібно пояснити:
1. Як гравець відіграв загалом.
2. Що робив добре.
3. Де просідав.
4. Які зони/раунди були проблемними.
5. Що йому варто покращити.

Facts JSON:
{_prompt_json(prompt_facts)}
""".strip()

    text, _error = _gemini_generate(prompt)
    if text:
        return text

    fallback = _fallback_player_text(facts)
    return f"{fallback}\n\n{_friendly_ai_fallback_note()}"


def generate_analysis_text(kind: str, facts: dict[str, Any]) -> dict[str, Any]:
    normalized = str(kind or "").strip().lower()

    if normalized == "player":
        text = generate_player_analysis_text(facts)
    else:
        text = generate_match_analysis_text(facts)

    provider = "gemini"
    if _friendly_ai_fallback_note() in text:
        provider = "fallback"

    return {
        "provider": provider,
        "text": text,
        "error": "",
    }
