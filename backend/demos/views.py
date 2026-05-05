from __future__ import annotations

import json
import secrets
import threading
from pathlib import Path
from typing import Any

from django.contrib.auth import authenticate, get_user_model
from django.core.files.base import ContentFile
from django.db import close_old_connections
from django.http import FileResponse, JsonResponse
from django.utils import timezone
from django.views.decorators.csrf import csrf_exempt
from django.views.decorators.http import require_GET, require_POST

from .models import AuthToken, DemoJob

try:
    from .models import MatchPlayerStats
except Exception:
    MatchPlayerStats = None

from .services.parse_demo import get_map_image_path, parse_demo_file

try:
    from .services.advanced_stats import enrich_result_with_advanced_stats, save_match_player_stats
except Exception:
    def enrich_result_with_advanced_stats(result: dict[str, Any]) -> dict[str, Any]:
        return result

    def save_match_player_stats(job: DemoJob, result: dict[str, Any]) -> None:
        return None


try:
    from .services.analysis_facts import (
        build_match_analysis_facts,
        build_player_analysis_facts,
    )
    from .services.analysis_text import (
        generate_match_analysis_text,
        generate_player_analysis_text,
    )

    def generate_analysis_text(kind: str, facts: dict):
        kind = str(kind or "").strip().lower()

        if kind == "player":
            return {
                "provider": "gemini_or_fallback",
                "text": generate_player_analysis_text(facts),
                "error": "",
            }

        return {
            "provider": "gemini_or_fallback",
            "text": generate_match_analysis_text(facts),
            "error": "",
        }

except Exception as exc:
    ANALYSIS_IMPORT_ERROR = str(exc)

    def build_match_analysis_facts(result):
        return {
            "type": "match",
            "error": f"analysis services not loaded: {ANALYSIS_IMPORT_ERROR}",
        }

    def build_player_analysis_facts(result, player_name):
        return {
            "type": "player",
            "playerName": player_name,
            "error": f"analysis services not loaded: {ANALYSIS_IMPORT_ERROR}",
        }

    def generate_analysis_text(kind, facts):
        return {
            "provider": "fallback",
            "text": (
                "Analysis service is not loaded. "
                "Перевір backend/demos/services/analysis_facts.py та analysis_text.py. "
                f"Backend error: {ANALYSIS_IMPORT_ERROR}"
            ),
            "error": ANALYSIS_IMPORT_ERROR,
        }
try:
    from .services.zones import (
        attach_zones_to_frames,
        build_zone_stats,
        load_zones_for_map,
        save_zones_for_map,
        zone_file_path,
    )
except Exception:
    def load_zones_for_map(map_name: str):
        return []

    def save_zones_for_map(map_name: str, zones: list[dict[str, Any]]):
        return zones

    def zone_file_path(map_name: str):
        return Path("zones") / f"{map_name}.json"

    def attach_zones_to_frames(map_name: str, frames_by_round: dict[str, list[dict[str, Any]]]):
        return {"zones": [], "framesByRound": frames_by_round}

    def build_zone_stats(map_name: str, frames_by_round: dict[str, list[dict[str, Any]]], kills: list[dict[str, Any]], tickrate: int = 64, tick_step: int = 64):
        return {
            "zones": [],
            "zoneStatsByPlayer": {},
            "zoneStatsRows": [],
            "zoneDeathHeat": [],
            "zoneLeaderboard": [],
            "zoneKillDebug": {"error": "zones service not loaded"},
        }

User = get_user_model()


def _json_body(request) -> dict[str, Any]:
    try:
        if not request.body:
            return {}
        return json.loads(request.body.decode('utf-8'))
    except Exception:
        return {}


def _error(message: str, status: int = 400) -> JsonResponse:
    return JsonResponse({'error': message}, status=status)


def _get_bearer_token(request) -> str:
    header = request.headers.get('Authorization', '')
    if not header.startswith('Bearer '):
        return ''
    return header.replace('Bearer ', '', 1).strip()


def _request_user(request):
    token_key = _get_bearer_token(request)
    if not token_key:
        return None
    try:
        token = AuthToken.objects.select_related('user').get(key=token_key)
    except AuthToken.DoesNotExist:
        return None
    AuthToken.objects.filter(id=token.id).update(last_used_at=timezone.now())
    return token.user


def _require_user(request):
    user = _request_user(request)
    if not user or not user.is_active:
        return None, _error('Unauthorized', status=401)
    return user, None


def _serialize_user(user) -> dict[str, Any]:
    return {
        'id': user.id,
        'username': user.username,
        'email': user.email or '',
    }


def _demo_summary_from_result(result: dict[str, Any] | None) -> dict[str, Any]:
    if not isinstance(result, dict):
        return {}
    return {
        'mapName': result.get('mapName') or 'unknown',
        'rounds': len(result.get('rounds') or []),
        'players': len(result.get('players') or []),
        'rows': result.get('rows') or {},
        'hasMapImage': bool(result.get('hasMapImage')),
        'advancedStatsVersion': result.get('advancedStatsVersion'),
    }


def _serialize_job(job: DemoJob, include_result: bool = True) -> dict[str, Any]:
    payload = {
        'jobId': str(job.id),
        'fileName': job.original_filename,
        'status': job.status,
        'progress': job.progress,
        'stage': job.stage,
        'errorMessage': job.error_message,
        'tickStep': job.tick_step,
        'createdAt': job.created_at.isoformat(),
        'updatedAt': job.updated_at.isoformat(),
        'summary': _demo_summary_from_result(job.result),
    }
    if include_result and job.status == DemoJob.Status.DONE:
        payload['result'] = job.result
    return payload


@require_GET
def health(_request):
    return JsonResponse({'status': 'ok'})


@csrf_exempt
@require_POST
def register(request):
    data = _json_body(request)
    username = str(data.get('username') or '').strip()
    email = str(data.get('email') or '').strip()
    password = str(data.get('password') or '')

    if len(username) < 3:
        return _error('Username має бути мінімум 3 символи')
    if len(password) < 6:
        return _error('Password має бути мінімум 6 символів')
    if User.objects.filter(username__iexact=username).exists():
        return _error('Такий username вже існує')

    user = User.objects.create_user(username=username, email=email, password=password)
    token = AuthToken.objects.create(user=user, key=secrets.token_urlsafe(48))
    return JsonResponse({'token': token.key, 'user': _serialize_user(user)}, status=201)


@csrf_exempt
@require_POST
def login(request):
    data = _json_body(request)
    username = str(data.get('username') or '').strip()
    password = str(data.get('password') or '')

    user = authenticate(request, username=username, password=password)
    if not user:
        return _error('Невірний username або password', status=401)
    token = AuthToken.objects.create(user=user, key=secrets.token_urlsafe(48))
    return JsonResponse({'token': token.key, 'user': _serialize_user(user)})


@csrf_exempt
@require_POST
def logout(request):
    user, error = _require_user(request)
    if error:
        return error
    token_key = _get_bearer_token(request)
    AuthToken.objects.filter(user=user, key=token_key).delete()
    return JsonResponse({'ok': True})


@require_GET
def me(request):
    user, error = _require_user(request)
    if error:
        return error
    return JsonResponse({'user': _serialize_user(user)})


def _run_parse_job(job_id: str):
    close_old_connections()
    job = DemoJob.objects.get(id=job_id)

    def progress(value: int, stage: str):
        DemoJob.objects.filter(id=job_id).update(
            status=DemoJob.Status.PROCESSING,
            progress=max(0, min(99, int(value))),
            stage=stage,
        )

    try:
        progress(5, 'queued')
        file_path = Path(job.demo_file.path)
        result = parse_demo_file(
            file_path,
            original_filename=job.original_filename,
            tick_step=job.tick_step,
            progress=progress,
        )

        result = enrich_result_with_advanced_stats(result)

        DemoJob.objects.filter(id=job_id).update(
            status=DemoJob.Status.DONE,
            progress=100,
            stage='done',
            error_message='',
            result=result,
        )

        job.refresh_from_db()
        save_match_player_stats(job, result)
    except Exception as exc:
        DemoJob.objects.filter(id=job_id).update(
            status=DemoJob.Status.ERROR,
            progress=100,
            stage='error',
            error_message=str(exc),
        )
    finally:
        close_old_connections()


@csrf_exempt
@require_POST
def upload_demo(request):
    user, error = _require_user(request)
    if error:
        return error

    file = request.FILES.get('file')
    if not file:
        return _error('Upload .dem file in field "file"')
    if not file.name.lower().endswith('.dem'):
        return _error('Only .dem files are allowed')

    tick_step_raw = request.POST.get('tickStep') or request.POST.get('tick_step') or 64
    try:
        tick_step = max(1, min(int(tick_step_raw), 256))
    except Exception:
        tick_step = 64

    job = DemoJob(owner=user, original_filename=file.name, tick_step=tick_step)
    job.demo_file.save(file.name, ContentFile(file.read()), save=True)

    thread = threading.Thread(target=_run_parse_job, args=(str(job.id),), daemon=True)
    thread.start()

    return JsonResponse(_serialize_job(job, include_result=False), status=202)


@require_GET
def list_demos(request):
    user, error = _require_user(request)
    if error:
        return error
    jobs = DemoJob.objects.filter(owner=user).order_by('-created_at')[:100]
    return JsonResponse({'demos': [_serialize_job(job, include_result=False) for job in jobs]})


@require_GET
def demo_status(request, job_id):
    user, error = _require_user(request)
    if error:
        return error
    try:
        job = DemoJob.objects.get(id=job_id, owner=user)
    except DemoJob.DoesNotExist:
        return _error('Job not found', status=404)
    return JsonResponse(_serialize_job(job, include_result=True))


@csrf_exempt
@require_POST
def recalculate_zones(request, job_id):
    user, error = _require_user(request)
    if error:
        return error

    try:
        job = DemoJob.objects.get(id=job_id, owner=user)
    except DemoJob.DoesNotExist:
        return _error('Job not found', status=404)

    result = job.result or {}
    map_name = result.get('mapName') or 'unknown'
    frames_by_round = result.get('framesByRound') or {}
    events = result.get('events') or {}
    kills = events.get('kills') or []
    tickrate = int(result.get('tickrate') or 64)
    config = result.get('config') or {}
    tick_step = config.get('tickStep') or config.get('tick_step') or job.tick_step or 64

    zone_attach_result = attach_zones_to_frames(map_name, frames_by_round)
    frames_by_round = zone_attach_result['framesByRound']

    zone_stats_result = build_zone_stats(
        map_name=map_name,
        frames_by_round=frames_by_round,
        kills=kills,
        tickrate=tickrate,
        tick_step=tick_step,
    )

    result['framesByRound'] = frames_by_round
    result['zones'] = zone_stats_result.get('zones', [])
    result['zoneStatsByPlayer'] = zone_stats_result.get('zoneStatsByPlayer', {})
    result['zoneStatsRows'] = zone_stats_result.get('zoneStatsRows', [])
    result['zoneDeathHeat'] = zone_stats_result.get('zoneDeathHeat', [])
    result['zoneLeaderboard'] = zone_stats_result.get('zoneLeaderboard', [])
    result['zoneKillDebug'] = zone_stats_result.get('zoneKillDebug', {})

    result = enrich_result_with_advanced_stats(result)

    job.result = result
    job.save(update_fields=['result', 'updated_at'])
    save_match_player_stats(job, result)

    return JsonResponse(_serialize_job(job, include_result=True))


@require_GET
def demo_player_stats(request, job_id):
    user, error = _require_user(request)
    if error:
        return error

    if MatchPlayerStats is None:
        return _error('MatchPlayerStats model is missing. Add model + migration first.', status=500)

    try:
        job = DemoJob.objects.get(id=job_id, owner=user)
    except DemoJob.DoesNotExist:
        return _error('Job not found', status=404)

    rows = MatchPlayerStats.objects.filter(job=job).order_by('-rating2', '-kills', 'player_name')

    return JsonResponse({
        'jobId': str(job.id),
        'fileName': job.original_filename,
        'players': [
            {
                'playerName': row.player_name,
                'steamId': row.steam_id,
                'teamName': row.team_name,
                'kills': row.kills,
                'deaths': row.deaths,
                'assists': row.assists,
                'kd': row.kd,
                'adr': row.adr,
                'rating2': row.rating2,
                'impact': row.impact,
                'kast': row.kast,
                'metrics': row.metrics,
            }
            for row in rows
        ],
    })


@csrf_exempt
def zones_for_map(request, map_name: str):
    if request.method == 'GET':
        zones = load_zones_for_map(map_name)
        return JsonResponse({
            'mapName': map_name,
            'zones': zones,
            'count': len(zones),
            'path': str(zone_file_path(map_name)),
        })

    if request.method == 'POST':
        user, error = _require_user(request)
        if error:
            return error

        data = _json_body(request)
        zones = data.get('zones', [])

        if not isinstance(zones, list):
            return _error("Field 'zones' must be a list")

        saved = save_zones_for_map(map_name, zones)

        return JsonResponse({
            'mapName': map_name,
            'zones': saved,
            'count': len(saved),
            'path': str(zone_file_path(map_name)),
        })

    return _error('Method not allowed', status=405)


def _analysis_slot(result: dict[str, Any]) -> dict[str, Any]:
    analysis = result.get('analysis')
    if not isinstance(analysis, dict):
        analysis = {}
    if not isinstance(analysis.get('players'), dict):
        analysis['players'] = {}
    return analysis


@require_GET
def demo_analysis(request, job_id):
    user, error = _require_user(request)
    if error:
        return error

    try:
        job = DemoJob.objects.get(id=job_id, owner=user)
    except DemoJob.DoesNotExist:
        return _error('Job not found', status=404)

    result = job.result or {}
    return JsonResponse({
        'jobId': str(job.id),
        'fileName': job.original_filename,
        'analysis': result.get('analysis') or {'players': {}},
    })


@csrf_exempt
@require_POST
def generate_demo_analysis(request, job_id):
    user, error = _require_user(request)

    if error:
        return error

    try:
        job = DemoJob.objects.get(id=job_id, owner=user)
    except DemoJob.DoesNotExist:
        return _error("Job not found", status=404)

    if job.status != DemoJob.Status.DONE or not job.result:
        return _error("Demo is not parsed yet", status=400)

    try:
        payload = json.loads(request.body.decode("utf-8") or "{}")
    except Exception:
        payload = {}

    analysis_type = str(payload.get("type") or "match").strip().lower()
    result = job.result or {}

    analysis = result.get("analysis")

    if not isinstance(analysis, dict):
        analysis = {}

    if not isinstance(analysis.get("players"), dict):
        analysis["players"] = {}

    if not isinstance(analysis.get("matchByTeam"), dict):
        analysis["matchByTeam"] = {}

    def normalize_generated(generated):
        if isinstance(generated, dict):
            return {
                "text": str(generated.get("text") or "").strip(),
                "provider": str(generated.get("provider") or "unknown"),
                "error": str(generated.get("error") or ""),
            }

        return {
            "text": str(generated or "").strip(),
            "provider": "unknown",
            "error": "",
        }

    # =========================
    # PLAYER ANALYSIS
    # =========================
    if analysis_type == "player":
        player_name = str(payload.get("playerName") or "").strip()

        if not player_name:
            players = result.get("players") or []

            if players:
                player_name = str(players[0].get("name") or "").strip()

        if not player_name:
            return _error("playerName is required", status=400)

        facts = build_player_analysis_facts(result, player_name)
        generated = normalize_generated(generate_analysis_text("player", facts))

        analysis_item = {
            "type": "player",
            "playerName": player_name,
            "text": generated["text"],
            "facts": facts,
            "provider": generated["provider"],
            "error": generated["error"],
        }

        analysis["players"][player_name] = analysis_item

        result["analysis"] = analysis
        job.result = result
        job.save(update_fields=["result", "updated_at"])

        return JsonResponse({
            "jobId": str(job.id),
            "type": "player",
            "playerName": player_name,
            "analysis": analysis,
            "analysisItem": analysis_item,
        })

    # =========================
    # MATCH / TEAM ANALYSIS
    # =========================
    team_key = str(payload.get("teamKey") or "team_a").strip().lower()

    if team_key not in {"team_a", "team_b"}:
        team_key = "team_a"

    try:
        facts = build_match_analysis_facts(result, team_key=team_key)
    except TypeError:
        # fallback якщо у тебе ще стара build_match_analysis_facts без team_key
        facts = build_match_analysis_facts(result)

    generated = normalize_generated(generate_analysis_text("match", facts))

    target_team = facts.get("targetTeam") or {}
    team_label = target_team.get("label") or team_key

    analysis_item = {
        "type": "match",
        "teamKey": team_key,
        "teamLabel": team_label,
        "text": generated["text"],
        "facts": facts,
        "provider": generated["provider"],
        "error": generated["error"],
    }

    analysis["matchByTeam"][team_key] = analysis_item

    # compatibility для старого фронта
    analysis["match"] = analysis_item

    result["analysis"] = analysis
    job.result = result
    job.save(update_fields=["result", "updated_at"])

    return JsonResponse({
        "jobId": str(job.id),
        "type": "match",
        "teamKey": team_key,
        "teamLabel": team_label,
        "analysis": analysis,
        "analysisItem": analysis_item,
    })


@require_GET
def map_image(_request, map_name: str):
    image = get_map_image_path(map_name)
    if image is None:
        return _error(f'Map image not found for {map_name}', status=404)
    return FileResponse(open(image, 'rb'), content_type='image/png')
