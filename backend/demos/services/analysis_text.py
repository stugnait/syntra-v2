from __future__ import annotations

import json
import os
from pathlib import Path
from typing import Any


DEFAULT_MODEL = "gemini-2.5-flash"


def _load_local_env() -> None:
    """
    Django dev-server не завжди сам читає .env.
    Тому вручну шукаємо .env у:
    - поточній папці запуску
    - backend/.env
    - root/.env
    """

    candidates = [
        Path.cwd() / ".env",
        Path(__file__).resolve().parents[2] / ".env",  # backend/.env
        Path(__file__).resolve().parents[3] / ".env",  # project root/.env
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


def _fallback_match_text(facts: dict[str, Any]) -> str:
    summary = facts.get("summary") or facts.get("matchSummary") or {}
    key_round = facts.get("keyRound") or {}
    problems = facts.get("problems") or facts.get("teamProblems") or []
    worst_zones = facts.get("worstZones") or facts.get("zoneProblems") or []
    top_players = facts.get("topPlayers") or []
    weak_players = facts.get("weakPlayers") or []
    side_breakdown = facts.get("sideBreakdown") or {}
    round_patterns = facts.get("roundPatterns") or {}
    utility_profile = facts.get("utilityProfile") or {}

    map_name = _short(summary.get("mapName") or facts.get("mapName"), "невідомій мапі")
    score = summary.get("score") or facts.get("score")

    lines = []

    lines.append(
        f"Матч на {map_name} треба дивитись окремо по двох сторонах — CT side і T side, "
        f"бо без цього незрозуміло, до кого саме відносяться висновки."
    )

    if score:
        lines.append(f"Фінальний рахунок: {_score_text(score)}.")

    lines.append(
        "По CT side варто перевірити, як команда тримала ключові зони, "
        "скільки було opening deaths і чи встигали трейдити після першого контакту."
    )

    lines.append(
        "По T side важливо дивитись, чи команда конвертувала opening kill у вихід на site, "
        "чи не застрягала в одних і тих самих зонах, і чи була користь від utility перед контактом."
    )

    if key_round:
        round_num = key_round.get("round") or key_round.get("roundNum") or "—"
        reason = key_round.get("reason") or key_round.get("title") or ""
        details = key_round.get("details") or key_round.get("description") or ""

        text = f"Ключовим виглядає раунд {round_num}."

        if reason:
            text += f" Причина: {reason}."

        if details:
            text += f" Деталі: {details}."

        lines.append(text)

    if problems:
        readable = ", ".join(str(item) for item in problems[:5])
        lines.append(f"Головні проблеми по демці: {readable}.")

    if worst_zones:
        zones = []

        for zone in worst_zones[:4]:
            if isinstance(zone, dict):
                name = zone.get("zoneName") or zone.get("name") or zone.get("zone") or "zone"
                deaths = zone.get("deaths")

                if deaths is not None:
                    zones.append(f"{name} ({deaths} deaths)")
                else:
                    zones.append(str(name))
            else:
                zones.append(str(zone))

        if zones:
            lines.append(f"Найбільше просідання по позиціях було тут: {', '.join(zones)}.")

    if top_players:
        names = []

        for player in top_players[:3]:
            if isinstance(player, dict):
                names.append(str(player.get("name") or player.get("player") or "unknown"))
            else:
                names.append(str(player))

        lines.append(
            f"Хороша сторона матчу: по індивідуальних цифрах найкраще виглядали {', '.join(names)}. "
            f"Саме їхні раунди/дуелі варто дивитись як позитивні приклади."
        )

    if weak_players:
        names = []

        for player in weak_players[:3]:
            if isinstance(player, dict):
                names.append(str(player.get("name") or player.get("player") or "unknown"))
            else:
                names.append(str(player))

        lines.append(
            f"Найбільше просідання по impact/rating було у {', '.join(names)}. "
            f"Тут треба перевірити opening deaths, untraded deaths і користь у ключових раундах."
        )

    lines.append(
        "Короткий висновок: для нормального розбору треба окремо оцінювати CT side і T side. "
        "Для кожної сторони варто дивитись opening duels, трейди, utility value, зони смертей "
        "і раунди, де була перевага, але її не конвертували."
    )

    return "\n\n".join(lines)

def _fallback_player_text(facts: dict[str, Any]) -> str:
    player = facts.get("player") or facts.get("playerSummary") or {}
    zones = facts.get("zones") or {}
    side_split = facts.get("sideSplit") or player.get("sideSplit") or {}
    utility = facts.get("utility") or player.get("utility") or {}

    name = player.get("name") or facts.get("playerName") or "Гравець"

    lines = []

    lines.append(
        f"{name} відіграв з Rating 2.0 {_short(player.get('rating2'))}, "
        f"ADR {_short(player.get('adr'))}, KAST {_short(player.get('kast'))}% "
        f"і impact {_short(player.get('impact'))}."
    )

    lines.append(
        f"По базових цифрах: K/D {_short(player.get('kd'))}, "
        f"opening kills/deaths: {player.get('openingKills', 0)}/{player.get('openingDeaths', 0)}, "
        f"untraded deaths: {player.get('untradedDeaths', 0)}."
    )

    if side_split:
        t = side_split.get("t") or {}
        ct = side_split.get("ct") or {}

        lines.append(
            f"По сторонах: за T — rating {_short(t.get('rating2'))}, ADR {_short(t.get('adr'))}; "
            f"за CT — rating {_short(ct.get('rating2'))}, ADR {_short(ct.get('adr'))}."
        )

    best_zone = zones.get("bestZone") or player.get("bestZone")
    worst_zone = zones.get("worstZone") or player.get("worstZone")
    most_played = zones.get("mostPlayedZone") or player.get("mostPlayedZone")

    if best_zone:
        lines.append(
            f"Найкраще виглядав у зоні "
            f"{_short(best_zone.get('zoneName') or best_zone.get('name'))}: "
            f"{best_zone.get('kills', 0)} kills / {best_zone.get('deaths', 0)} deaths."
        )

    if worst_zone:
        lines.append(
            f"Найпроблемніша зона — "
            f"{_short(worst_zone.get('zoneName') or worst_zone.get('name'))}: "
            f"{worst_zone.get('deaths', 0)} deaths, {worst_zone.get('kills', 0)} kills."
        )

    if most_played:
        lines.append(
            f"Найбільше часу проводив у зоні "
            f"{_short(most_played.get('zoneName') or most_played.get('name'))}."
        )

    lines.append(
        f"Utility value: {utility.get('utilityDamage', player.get('utilityDamage', 0))} damage, "
        f"flash assists: {utility.get('flashAssists', player.get('flashAssists', 0))}, "
        f"enemies flashed: {utility.get('enemiesFlashed', player.get('enemiesFlashed', 0))}."
    )

    lines.append(
        "Головний висновок: треба дивитись на opening duels, untraded deaths і конкретні зони, "
        "де гравець найчастіше помирав або не створював impact."
    )

    return "\n\n".join(lines)


def _gemini_generate(prompt: str) -> tuple[str | None, str]:
    _load_local_env()

    api_key = (
        os.getenv("GEMINI_API_KEY", "").strip()
        or os.getenv("GOOGLE_API_KEY", "").strip()
    )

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
    prompt = f"""
Ти CS2 demo аналітик.

Треба написати аналіз НЕ для CT/T сторони, а для конкретної обраної команди.

У facts JSON є:
- targetTeam — команда, яку треба аналізувати
- opponentTeam — команда суперника
- targetTeam.players — список гравців обраної команди
- opponentTeam.players — список гравців суперника
- targetTeamStats — статистика обраної команди
- opponentTeamStats — статистика суперника
- keyRound — ключовий раунд саме для обраної команди
- positives — хороші сторони обраної команди
- problems — проблеми обраної команди

Критично:
- Не пиши "CT side" або "T side" як головний обʼєкт аналізу.
- Пиши "Team A" / "Team B" і поруч перелік гравців.
- CT/T можна згадувати тільки як sideSplit, якщо це є у facts.
- Не вигадуй фактів.
- Не додавай того, чого немає у facts JSON.
- Якщо метрики нема — не згадуй її.
- Якщо facts.matchStatus.completed = false, не пиши, що команда "виграла матч" або що це "фінальна перемога".
- Для незавершеного або часткового рахунку формулюй це як "команда вела", "мала перевагу", "відрізок закінчився з рахунком", але не як завершений результат.
- Якщо одна й та сама зона є і найактивнішою, і проблемною, поясни це причинно: команда часто грала через неї, але саме там і втрачала контроль.
- Не подавай такі речі як логічну суперечність; подавай як tradeoff або точку ризику.
- Без markdown-таблиць.
- Пиши українською, живо, як нормальний розбір демки.

Структура:
1. Кого аналізуємо:
   - назва команди Team A або Team B
   - список гравців
   - проти кого грали

2. Загальний висновок:
   - як команда виглядала по rating/ADR/KAST/impact
   - що показує рахунок

3. Хороші сторони:
   - 2-4 позитиви з facts.positives
   - хто з гравців виглядав краще

4. Проблеми:
   - 3-5 проблем з facts.problems
   - opening deaths, untraded deaths, utility, zones

5. Ключовий раунд:
   - номер раунду
   - чому він ключовий саме для цієї команди

6. Що фіксити:
   - конкретні рекомендації для цієї команди

Coach-style mode:
- Write like a coach giving a post-match debrief, not like marketing or a school essay.
- Every important claim should point back to a metric, pattern, side split, zone pattern, or utility pattern from facts.
- If one point has both upside and downside, explain the tension in one place instead of praising and criticizing it separately.
- Avoid filler, hype, and repeated paraphrases of the same issue.
- Prefer short, direct paragraphs with actionable wording.

Extra focus:
- Use sideBreakdown to compare CT and T quality separately.
- Use roundPatterns for opening conversion, comeback rate after opening death, and lost high-frag rounds.
- Use zoneControl to explain map control, strongest zones, and repeated collapse zones.
- Use utilityProfile to explain which grenade types worked best or worst in opening, mid, and late phases.
- When possible, connect utility to map control and round conversion, not just raw damage.
- If matchStatus.completed is false, describe the score as a partial segment, lead, or current edge, not a final match win.

Facts JSON:
{_safe_json(facts)}
""".strip()

    text, error = _gemini_generate(prompt)

    if text:
        return text

    fallback = _fallback_match_text(facts)
    return f"{fallback}\n\n[{_friendly_ai_fallback_note()}]"


def generate_player_analysis_text(facts: dict[str, Any]) -> str:
    prompt = f"""
Ти CS2 demo аналітик.

Напиши живий аналіз вибраного гравця українською мовою.
Стиль: конкретно, без води, як нормальний розбір демки.

Критично:
- Не вигадуй фактів.
- Не додавай того, чого немає у facts JSON.
- Якщо метрики нема — не згадуй її.
- Не використовуй markdown-таблиці.
- Поясни не тільки цифри, а що вони означають у грі.
- Можеш писати у 4-7 коротких абзаців.

Потрібно пояснити:
1. Як гравець відіграв загалом.
2. Що робив добре.
3. Де просідав.
4. Які зони/раунди були проблемними.
5. Що йому варто покращити.

Facts JSON:
{_safe_json(facts)}
""".strip()

    text, error = _gemini_generate(prompt)

    if text:
        return text

    fallback = _fallback_player_text(facts)
    return f"{fallback}\n\n[{_friendly_ai_fallback_note()}]"


def generate_analysis_text(kind: str, facts: dict[str, Any]) -> dict[str, Any]:
    """
    Compatibility wrapper для views.py.
    Можна викликати:
    generate_analysis_text("match", facts)
    generate_analysis_text("player", facts)
    """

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
