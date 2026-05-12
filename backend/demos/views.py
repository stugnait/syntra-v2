from __future__ import annotations

import json
import logging
import secrets
import threading
import time
import uuid
from collections import Counter, defaultdict
from datetime import datetime, timezone as datetime_timezone
from decimal import Decimal
from pathlib import Path
from typing import Any
from urllib.parse import urlencode, urlsplit

from django.conf import settings
from django.contrib.auth import authenticate, get_user_model
from django.core.files import File
from django.core.files.base import ContentFile
from django.db import OperationalError, close_old_connections
from django.http import FileResponse, HttpResponseRedirect, JsonResponse
from django.utils import timezone
from django.views.decorators.csrf import csrf_exempt
from django.views.decorators.http import require_GET, require_POST, require_http_methods

from .models import AuthToken, DemoJob, ExternalMatch, Payment, PlayerIdentity, UserSubscription

try:
    from .models import MatchPlayerStats
except Exception:
    MatchPlayerStats = None

from .services.parse_demo import get_map_image_path, parse_demo_file
from .services.billing import (
    PLANS,
    activate_subscription_from_payment,
    can_upload_demos,
    current_plan,
    entitlement_payload,
    gateway_amount_for_plan,
    plan_for_key,
    record_demo_upload,
    remaining_upload_slots,
    serialize_plan,
)
from .services.wayforpay import (
    WayForPayConfigError,
    WayForPayRequestError,
    accept_response,
    create_checkout_url,
    verify_service_signature,
)

from .services.faceit import (
    FaceitApiError,
    download_demo_to_temp,
    find_player,
    get_match,
    get_player_history,
    player_identity_from_faceit,
)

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

    def build_zone_stats(map_name: str, frames_by_round: dict[str, list[dict[str, Any]]], kills: list[dict[str, Any]], tickrate: int = 64, tick_step: int = 64, rounds: list[dict[str, Any]] | None = None):
        return {
            "zones": [],
            "zoneStatsByPlayer": {},
            "zoneStatsRows": [],
            "zoneDeathHeat": [],
            "zoneLeaderboard": [],
            "zoneKillDebug": {"error": "zones service not loaded"},
        }

User = get_user_model()
logger = logging.getLogger(__name__)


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


def _subscription_error(feature: str, required_plan: str = 'starter', status: int = 402) -> JsonResponse:
    return JsonResponse({
        'error': f'{feature} requires {required_plan.title()} subscription',
        'code': 'subscription_required',
        'requiredPlan': required_plan,
    }, status=status)


def _safe_client_return_url(value: Any) -> str:
    text = str(value or '').strip()
    if not text:
        return ''
    try:
        parsed = urlsplit(text)
    except Exception:
        return ''
    if parsed.scheme not in {'http', 'https'} or not parsed.netloc:
        return ''
    host = parsed.hostname or ''
    allowed_hosts = {'localhost', '127.0.0.1', '::1'}
    frontend_host = urlsplit(getattr(settings, 'FRONTEND_URL', '')).hostname or ''
    if frontend_host:
        allowed_hosts.add(frontend_host)
    merchant_host = str(getattr(settings, 'WAYFORPAY_MERCHANT_DOMAIN', '') or '').replace('https://', '').replace('http://', '').split('/')[0]
    if merchant_host:
        allowed_hosts.add(merchant_host)
    if host not in allowed_hosts:
        return ''
    path = parsed.path or '/'
    query = parsed.query
    return f'{parsed.scheme}://{parsed.netloc}{path}' + (f'?{query}' if query else '')


def _summary_float(value: Any, default: float = 0.0) -> float:
    try:
        parsed = float(value)
        return parsed if parsed == parsed and parsed not in (float('inf'), float('-inf')) else default
    except Exception:
        return default


def _summary_int(value: Any, default: int = 0) -> int:
    try:
        return int(value)
    except Exception:
        try:
            return int(float(value))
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


def _round_winner_side(value: Any) -> str:
    text = str(value or '').strip().lower()
    if text in {'ct', 'counter-terrorist', 'counterterrorist', 'counter_terrorist', '3'}:
        return 'ct'
    if text in {'t', 'terrorist', 'terrorists', '2'}:
        return 't'
    if 'ct' in text or 'counter' in text:
        return 'ct'
    if text.startswith('t') or 'terror' in text:
        return 't'
    return ''


def _match_score_from_rounds(rounds: list[dict[str, Any]]) -> dict[str, Any]:
    score = {'ct': 0, 't': 0}
    for round_row in rounds or []:
        side = _round_winner_side(round_row.get('winner') or round_row.get('winningSide'))
        if side:
            score[side] += 1
    return {
        'ct': score['ct'],
        't': score['t'],
        'label': f"{score['ct']}:{score['t']}",
        'total': score['ct'] + score['t'],
    }


def _summary_player(player: dict[str, Any]) -> dict[str, Any]:
    kills = _summary_int(player.get('kills'))
    deaths = _summary_int(player.get('deaths'))
    assists = _summary_int(player.get('assists'))
    rounds_played = max(1, _summary_int(player.get('roundsPlayed')))
    return {
        'name': str(player.get('name') or 'Player'),
        'steamId': str(player.get('steamId') or player.get('steamid') or ''),
        'teamName': str(player.get('team') or player.get('teamName') or ''),
        'kills': kills,
        'deaths': deaths,
        'assists': assists,
        'kd': round(kills / max(1, deaths), 2),
        'kpr': round(kills / rounds_played, 2),
        'adr': round(_summary_float(player.get('adr')), 1),
        'rating2': round(_summary_float(player.get('rating2') or player.get('rating')), 2),
        'kast': round(_summary_float(player.get('kast')), 1),
        'impact': round(_summary_float(player.get('impact')), 2),
        'headshotRate': round(_summary_float(player.get('headshotRate')), 1),
        'accuracy': round(_summary_float(player.get('accuracy')), 1),
        'utilityDamage': _summary_int(player.get('utilityDamage')),
        'utilityThrows': _summary_int(player.get('utilityThrows')),
        'openingKills': _summary_int(player.get('openingKills')),
        'openingDeaths': _summary_int(player.get('openingDeaths')),
        'untradedDeaths': _summary_int(player.get('untradedDeaths')),
    }


def _demo_summary_from_result(result: dict[str, Any] | None) -> dict[str, Any]:
    if not isinstance(result, dict):
        return {}
    rounds = result.get('rounds') or []
    players = [_summary_player(player) for player in (result.get('players') or []) if isinstance(player, dict)]
    players.sort(key=lambda row: (row.get('rating2') or 0, row.get('kills') or 0), reverse=True)
    round_count = len(rounds)
    avg_kd = sum(player['kd'] for player in players) / max(1, len(players))
    avg_adr = sum(player['adr'] for player in players) / max(1, len(players))
    avg_kills = sum(player['kills'] for player in players) / max(1, len(players))
    return {
        'mapName': result.get('mapName') or 'unknown',
        'rounds': round_count,
        'players': len(players),
        'rows': result.get('rows') or {},
        'hasMapImage': bool(result.get('hasMapImage')),
        'advancedStatsVersion': result.get('advancedStatsVersion'),
        'score': result.get('score') or _match_score_from_rounds(rounds),
        'topPlayers': players[:10],
        'averages': {
            'kd': round(avg_kd, 2),
            'adr': round(avg_adr, 1),
            'kills': round(avg_kills, 1),
        },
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
        'source': job.source or 'manual',
        'externalMatchId': job.external_match_id,
        'targetSteamId': job.target_steam_id,
        'targetFaceitId': job.target_faceit_id,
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
    UserSubscription.objects.create(user=user, plan=UserSubscription.Plan.FREE)
    token = AuthToken.objects.create(user=user, key=secrets.token_urlsafe(48))
    return JsonResponse({'token': token.key, 'user': _serialize_user(user), 'billing': entitlement_payload(user)}, status=201)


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
    return JsonResponse({'token': token.key, 'user': _serialize_user(user), 'billing': entitlement_payload(user)})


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
    return JsonResponse({'user': _serialize_user(user), 'billing': entitlement_payload(user)})


@require_GET
def billing_plans(_request):
    return JsonResponse({
        'plans': [
            serialize_plan(plan)
            for plan in (PLANS[UserSubscription.Plan.FREE], PLANS[UserSubscription.Plan.STARTER], PLANS[UserSubscription.Plan.PRO])
        ],
    })


@require_GET
def billing_me(request):
    user, error = _require_user(request)
    if error:
        return error
    return JsonResponse(entitlement_payload(user))


@csrf_exempt
@require_POST
def billing_checkout(request):
    user, error = _require_user(request)
    if error:
        return error

    data = _json_body(request)
    plan_key = str(data.get('plan') or '').strip().lower()
    client_return_url = _safe_client_return_url(data.get('clientReturnUrl'))
    plan = plan_for_key(plan_key)
    if plan.key == UserSubscription.Plan.FREE:
        subscription, _created = UserSubscription.objects.update_or_create(
            user=user,
            defaults={
                'plan': UserSubscription.Plan.FREE,
                'status': UserSubscription.Status.ACTIVE,
                'current_period_start': None,
                'current_period_end': None,
            },
        )
        return JsonResponse({'subscription': entitlement_payload(user), 'plan': subscription.plan})

    amount, currency, _alternative_amount, _alternative_currency = gateway_amount_for_plan(plan)
    order_reference = f'CS2-{user.id}-{plan.key}-{uuid.uuid4().hex[:12]}'
    payment = Payment.objects.create(
        user=user,
        plan=plan.key,
        order_reference=order_reference,
        amount=Decimal(str(amount)),
        currency=currency,
    )

    try:
        checkout_url, request_payload, response_payload = create_checkout_url(
            payment,
            request=request,
            client_return_url=client_return_url,
        )
    except (WayForPayConfigError, WayForPayRequestError) as exc:
        payment.status = Payment.Status.ERROR
        payment.raw_response = {'error': str(exc)}
        payment.save(update_fields=['status', 'raw_response', 'updated_at'])
        return _error(str(exc), status=502)

    payment.checkout_url = checkout_url
    payment.raw_request = request_payload
    payment.raw_response = response_payload
    payment.save(update_fields=['checkout_url', 'raw_request', 'raw_response', 'updated_at'])

    return JsonResponse({
        'payment': {
            'orderReference': payment.order_reference,
            'status': payment.status,
            'checkoutUrl': checkout_url,
            'amount': str(payment.amount),
            'currency': payment.currency,
            'plan': payment.plan,
        }
    }, status=201)


@csrf_exempt
@require_POST
def wayforpay_webhook(request):
    data = _json_body(request)
    order_reference = str(data.get('orderReference') or '').strip()
    if not order_reference:
        return JsonResponse({'error': 'orderReference is required'}, status=400)

    if not verify_service_signature(data):
        return JsonResponse({'error': 'Invalid WayForPay signature'}, status=400)

    try:
        payment = Payment.objects.select_related('user').get(order_reference=order_reference)
    except Payment.DoesNotExist:
        return JsonResponse(accept_response(order_reference))

    status = str(data.get('transactionStatus') or '').strip()
    reason_code = str(data.get('reasonCode') or '').strip()
    payment.raw_notification = data

    if status == 'Approved' and reason_code == '1100':
        payment.status = Payment.Status.APPROVED
        payment.paid_at = timezone.now()
        payment.save(update_fields=['status', 'paid_at', 'raw_notification', 'updated_at'])
        activate_subscription_from_payment(payment)
    elif status in {'Refunded', 'Voided'}:
        payment.status = Payment.Status.REFUNDED
        payment.save(update_fields=['status', 'raw_notification', 'updated_at'])
    elif status in {'Expired'}:
        payment.status = Payment.Status.EXPIRED
        payment.save(update_fields=['status', 'raw_notification', 'updated_at'])
    else:
        payment.status = Payment.Status.DECLINED
        payment.save(update_fields=['status', 'raw_notification', 'updated_at'])

    return JsonResponse(accept_response(order_reference))


@csrf_exempt
@require_http_methods(["GET", "POST"])
def wayforpay_return(request):
    data = request.POST.dict() if request.method == 'POST' else request.GET.dict()
    order_reference = str(data.get('orderReference') or '').strip()
    status = str(data.get('transactionStatus') or data.get('status') or '').strip()
    client_return_url = _safe_client_return_url(request.GET.get('next') or data.get('next'))

    params = {'billing': 'return'}
    if order_reference:
        params['orderReference'] = order_reference
    if status:
        params['status'] = status

    frontend_url = (client_return_url or getattr(settings, 'FRONTEND_URL', 'http://localhost:3000')).rstrip('/')
    return HttpResponseRedirect(f'{frontend_url}/?{urlencode(params)}')


def _serialize_identity(identity: PlayerIdentity) -> dict[str, Any]:
    return {
        'id': identity.id,
        'steamId': identity.steam_id,
        'faceitPlayerId': identity.faceit_player_id,
        'faceitNickname': identity.faceit_nickname,
        'isPrimary': identity.is_primary,
        'createdAt': identity.created_at.isoformat(),
        'updatedAt': identity.updated_at.isoformat(),
    }


def _serialize_external_match(row: ExternalMatch) -> dict[str, Any]:
    return {
        'id': row.id,
        'source': row.source,
        'externalMatchId': row.external_match_id,
        'demoIndex': row.demo_index,
        'mapName': row.map_name,
        'finishedAt': row.finished_at.isoformat() if row.finished_at else None,
        'status': row.status,
        'errorMessage': row.error_message,
        'jobId': str(row.demo_job_id) if row.demo_job_id else '',
        'createdAt': row.created_at.isoformat(),
        'updatedAt': row.updated_at.isoformat(),
    }


def _faceit_finished_at(value: Any):
    try:
        timestamp = int(value or 0)
    except Exception:
        timestamp = 0
    if timestamp <= 0:
        return None
    return datetime.fromtimestamp(timestamp, tz=datetime_timezone.utc)


def _faceit_match_id(row: dict[str, Any]) -> str:
    return str(row.get('match_id') or row.get('id') or '').strip()


def _faceit_demo_urls(details: dict[str, Any]) -> list[str]:
    urls = details.get('demo_url') or details.get('demo_urls') or []
    if isinstance(urls, str):
        urls = [urls]
    return [str(url).strip() for url in urls if str(url or '').strip()]


def _faceit_map_name(history_row: dict[str, Any], details: dict[str, Any]) -> str:
    for source in (history_row, details):
        value = source.get('map') or source.get('map_name') or source.get('game_map')
        if value:
            if isinstance(value, list):
                return str(value[0] if value else '')
            return str(value)
    voting = details.get('voting') if isinstance(details.get('voting'), dict) else {}
    map_vote = voting.get('map') if isinstance(voting.get('map'), dict) else {}
    return str(map_vote.get('pick') or '')


@csrf_exempt
@require_POST
def faceit_link(request):
    user, error = _require_user(request)
    if error:
        return error

    data = _json_body(request)
    nickname = str(data.get('nickname') or data.get('faceitNickname') or '').strip()
    steam_id = str(data.get('steamId') or data.get('steam_id') or '').strip()

    try:
        faceit_player = find_player(nickname=nickname, steam_id=steam_id)
        identity_data = player_identity_from_faceit(faceit_player)
    except FaceitApiError as exc:
        return _error(str(exc), status=400)

    if not identity_data.get('faceit_player_id'):
        return _error('FACEIT player_id was not found in API response', status=400)

    PlayerIdentity.objects.filter(owner=user).update(is_primary=False)
    identity, _created = PlayerIdentity.objects.update_or_create(
        owner=user,
        faceit_player_id=identity_data['faceit_player_id'],
        defaults={
            'steam_id': identity_data.get('steam_id') or steam_id,
            'faceit_nickname': identity_data.get('faceit_nickname') or nickname,
            'is_primary': True,
            'raw': identity_data.get('raw') or {},
        },
    )

    return JsonResponse({'identity': _serialize_identity(identity)})


@require_GET
def faceit_account(request):
    user, error = _require_user(request)
    if error:
        return error

    identities = list(PlayerIdentity.objects.filter(owner=user))
    matches = ExternalMatch.objects.filter(owner=user).select_related('demo_job')[:50]
    return JsonResponse({
        'identities': [_serialize_identity(identity) for identity in identities],
        'primaryIdentity': _serialize_identity(identities[0]) if identities else None,
        'matches': [_serialize_external_match(row) for row in matches],
    })


def _import_faceit_demo(user, identity: PlayerIdentity, external: ExternalMatch, resource_url: str) -> None:
    temp_path = None
    try:
        ExternalMatch.objects.filter(id=external.id).update(
            status=ExternalMatch.Status.DOWNLOADING,
            error_message='',
        )

        temp_path, signed_url = download_demo_to_temp(resource_url)
        filename = f'faceit_{external.external_match_id}_{external.demo_index}.dem'
        job = DemoJob.objects.create(
            owner=user,
            original_filename=filename,
            tick_step=64,
            source='faceit',
            external_match_id=external.external_match_id,
            target_steam_id=identity.steam_id,
            target_faceit_id=identity.faceit_player_id,
        )

        with temp_path.open('rb') as handle:
            job.demo_file.save(filename, File(handle), save=True)
        record_demo_upload(user, job, source='faceit')

        ExternalMatch.objects.filter(id=external.id).update(
            status=ExternalMatch.Status.PARSING,
            signed_demo_url=signed_url,
            demo_job=job,
        )

        _run_parse_job(str(job.id))
        job.refresh_from_db()

        if job.status == DemoJob.Status.DONE:
            ExternalMatch.objects.filter(id=external.id).update(
                status=ExternalMatch.Status.DONE,
                error_message='',
            )
        else:
            ExternalMatch.objects.filter(id=external.id).update(
                status=ExternalMatch.Status.ERROR,
                error_message=job.error_message or 'Parse failed',
            )
    except Exception as exc:
        ExternalMatch.objects.filter(id=external.id).update(
            status=ExternalMatch.Status.ERROR,
            error_message=str(exc),
        )
    finally:
        if temp_path is not None:
            try:
                temp_path.unlink(missing_ok=True)
            except Exception:
                pass


def _run_faceit_sync(user_id: int, identity_id: int, limit: int) -> None:
    close_old_connections()

    try:
        user = User.objects.get(id=user_id)
        identity = PlayerIdentity.objects.get(id=identity_id, owner=user)
        history = get_player_history(identity.faceit_player_id, limit=limit)

        for row in history:
            if not isinstance(row, dict):
                continue

            match_id = _faceit_match_id(row)
            if not match_id:
                continue

            try:
                details = get_match(match_id)
            except Exception as exc:
                ExternalMatch.objects.update_or_create(
                    owner=user,
                    source=ExternalMatch.Source.FACEIT,
                    external_match_id=match_id,
                    demo_index=0,
                    defaults={
                        'identity': identity,
                        'status': ExternalMatch.Status.ERROR,
                        'error_message': str(exc),
                        'raw': row,
                    },
                )
                continue

            demo_urls = _faceit_demo_urls(details)
            if not demo_urls:
                ExternalMatch.objects.update_or_create(
                    owner=user,
                    source=ExternalMatch.Source.FACEIT,
                    external_match_id=match_id,
                    demo_index=0,
                    defaults={
                        'identity': identity,
                        'map_name': _faceit_map_name(row, details),
                        'finished_at': _faceit_finished_at(row.get('finished_at') or details.get('finished_at')),
                        'status': ExternalMatch.Status.SKIPPED,
                        'error_message': 'FACEIT match has no demo_url yet.',
                        'raw': {'history': row, 'match': details},
                    },
                )
                continue

            for index, demo_url in enumerate(demo_urls):
                external, _created = ExternalMatch.objects.update_or_create(
                    owner=user,
                    source=ExternalMatch.Source.FACEIT,
                    external_match_id=match_id,
                    demo_index=index,
                    defaults={
                        'identity': identity,
                        'map_name': _faceit_map_name(row, details),
                        'finished_at': _faceit_finished_at(row.get('finished_at') or details.get('finished_at')),
                        'demo_url': demo_url,
                        'raw': {'history': row, 'match': details},
                    },
                )

                if external.demo_job_id or external.status in {ExternalMatch.Status.DOWNLOADING, ExternalMatch.Status.PARSING, ExternalMatch.Status.DONE}:
                    continue

                _import_faceit_demo(user, identity, external, demo_url)
    finally:
        close_old_connections()


@csrf_exempt
@require_POST
def faceit_sync(request):
    user, error = _require_user(request)
    if error:
        return error

    plan = current_plan(user)
    if not plan.can_faceit_import:
        return _subscription_error('FACEIT imports', required_plan='starter')

    data = _json_body(request)
    try:
        limit = max(1, min(int(data.get('limit') or 5), 20))
    except Exception:
        limit = 5

    slots = remaining_upload_slots(user)
    if slots is not None:
        if slots <= 0:
            return _error('Monthly demo upload limit reached. Upgrade your plan to import more demos.', status=402)
        limit = min(limit, slots)

    identity = PlayerIdentity.objects.filter(owner=user, is_primary=True).first()
    if identity is None:
        identity = PlayerIdentity.objects.filter(owner=user).first()
    if identity is None:
        return _error('Link FACEIT account first.', status=400)

    thread = threading.Thread(
        target=_run_faceit_sync,
        args=(user.id, identity.id, limit),
        daemon=True,
    )
    thread.start()

    return JsonResponse({
        'ok': True,
        'identity': _serialize_identity(identity),
        'message': f'FACEIT sync started for last {limit} matches.',
    }, status=202)


def _run_parse_job(job_id: str):
    close_old_connections()
    job = DemoJob.objects.get(id=job_id)

    def progress(value: int, stage: str):
        _retry_locked(
            lambda: DemoJob.objects.filter(id=job_id).update(
                status=DemoJob.Status.PROCESSING,
                progress=max(0, min(99, int(value))),
                stage=stage,
            )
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

        _retry_locked(
            lambda: DemoJob.objects.filter(id=job_id).update(
                status=DemoJob.Status.DONE,
                progress=100,
                stage='done',
                error_message='',
                result=result,
            )
        )

        job.refresh_from_db()
        try:
            save_match_player_stats(job, result)
        except Exception as stats_exc:
            logger.warning('Player stats save failed for job %s: %s', job_id, stats_exc)
    except Exception as exc:
        try:
            _retry_locked(
                lambda: DemoJob.objects.filter(id=job_id).update(
                    status=DemoJob.Status.ERROR,
                    progress=100,
                    stage='error',
                    error_message=str(exc),
                )
            )
        except Exception:
            logger.exception('Failed to mark demo job %s as error after parse failure', job_id)
    finally:
        close_old_connections()


@csrf_exempt
@require_POST
def upload_demo(request):
    user, error = _require_user(request)
    if error:
        return error

    allowed, billing = can_upload_demos(user)
    if not allowed:
        limit = billing['plan']['monthlyDemoLimit']
        used = billing['usage']['demosUsed']
        return JsonResponse({
            'error': f'Monthly demo upload limit reached ({used}/{limit}). Upgrade your plan to upload more demos.',
            'code': 'demo_limit_reached',
            'billing': billing,
        }, status=402)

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
    record_demo_upload(user, job, source='manual')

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
@require_http_methods(["DELETE"])
def delete_demo(request, job_id):
    user, error = _require_user(request)
    if error:
        return error

    try:
        job = DemoJob.objects.get(id=job_id, owner=user)
    except DemoJob.DoesNotExist:
        return _error('Job not found', status=404)

    if job.demo_file:
        job.demo_file.delete(save=False)

    job.delete()
    return JsonResponse({'ok': True, 'jobId': str(job_id)})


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
        rounds=result.get('rounds') or [],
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


def _stats_identity(row) -> str:
    steam_id = str(row.steam_id or '').strip()
    if steam_id:
        return f'steam:{steam_id}'
    return f'name:{str(row.player_name or "").strip().lower()}'


def _metric(row, key: str, default: Any = 0) -> Any:
    metrics = row.metrics if isinstance(row.metrics, dict) else {}
    value = metrics.get(key, default)
    return default if value in (None, '') else value


def _metric_int(row, key: str, default: int = 0) -> int:
    try:
        return int(_metric(row, key, default))
    except Exception:
        try:
            return int(float(_metric(row, key, default)))
        except Exception:
            return default


def _metric_float(row, key: str, default: float = 0.0) -> float:
    try:
        value = float(_metric(row, key, default))
        return value if value == value and value not in (float('inf'), float('-inf')) else default
    except Exception:
        return default


def _round(value: float, digits: int = 2) -> float:
    return round(float(value or 0), digits)


def _player_match_row(row) -> dict[str, Any]:
    metrics = row.metrics if isinstance(row.metrics, dict) else {}
    job_result = row.job.result if isinstance(row.job.result, dict) else {}
    rounds_played = _metric_int(row, 'roundsPlayed') or len(job_result.get('rounds') or [])
    damage = _metric_int(row, 'damage') or int(round(float(row.adr or 0) * max(1, rounds_played)))

    return {
        'jobId': str(row.job_id),
        'fileName': row.job.original_filename,
        'createdAt': row.job.created_at.isoformat(),
        'mapName': job_result.get('mapName') or 'unknown',
        'playerName': row.player_name,
        'steamId': row.steam_id,
        'roundsPlayed': rounds_played,
        'kills': row.kills,
        'deaths': row.deaths,
        'assists': row.assists,
        'kd': row.kd,
        'adr': row.adr,
        'rating2': row.rating2,
        'impact': row.impact,
        'kast': row.kast,
        'damage': damage,
        'headshotKills': _metric_int(row, 'headshotKills'),
        'headshotRate': _metric_float(row, 'headshotRate'),
        'shotsFired': _metric_int(row, 'shotsFired'),
        'hits': _metric_int(row, 'hits'),
        'accuracy': _metric_float(row, 'accuracy'),
        'utilityThrows': _metric_int(row, 'utilityThrows'),
        'utilityDamage': _metric_int(row, 'utilityDamage'),
        'enemiesFlashed': _metric_int(row, 'enemiesFlashed'),
        'enemyFlashDuration': _metric_float(row, 'enemyFlashDuration'),
        'tradeKills': _metric_int(row, 'tradeKills'),
        'tradedDeaths': _metric_int(row, 'tradedDeaths'),
        'untradedDeaths': _metric_int(row, 'untradedDeaths'),
        'openingKills': _metric_int(row, 'openingKills'),
        'openingDeaths': _metric_int(row, 'openingDeaths'),
        'multiKills': metrics.get('multiKills') or {},
        'bestZone': metrics.get('bestZone'),
        'worstZone': metrics.get('worstZone'),
        'sideSplit': metrics.get('sideSplit') or {},
    }


def _aggregate_player(rows) -> dict[str, Any]:
    ordered = sorted(rows, key=lambda row: row.job.created_at, reverse=True)
    display = ordered[0]
    match_rows = [_player_match_row(row) for row in ordered]
    matches = len(match_rows)
    rounds = sum(max(0, row.get('roundsPlayed') or 0) for row in match_rows)
    rounds = max(1, rounds)
    kills = sum(row['kills'] for row in match_rows)
    deaths = sum(row['deaths'] for row in match_rows)
    assists = sum(row['assists'] for row in match_rows)
    damage = sum(row['damage'] for row in match_rows)
    headshot_kills = sum(row['headshotKills'] for row in match_rows)
    shots = sum(row['shotsFired'] for row in match_rows)
    hits = sum(row['hits'] for row in match_rows)
    untraded_deaths = sum(row['untradedDeaths'] for row in match_rows)
    utility_damage = sum(row['utilityDamage'] for row in match_rows)
    utility_throws = sum(row['utilityThrows'] for row in match_rows)
    enemies_flashed = sum(row['enemiesFlashed'] for row in match_rows)
    flash_duration = sum(row['enemyFlashDuration'] for row in match_rows)
    trade_kills = sum(row['tradeKills'] for row in match_rows)
    opening_kills = sum(row['openingKills'] for row in match_rows)
    opening_deaths = sum(row['openingDeaths'] for row in match_rows)

    def weighted_average(key: str) -> float:
        weight_sum = sum(max(1, row.get('roundsPlayed') or 0) for row in match_rows)
        if not weight_sum:
            return 0
        return sum(float(row.get(key) or 0) * max(1, row.get('roundsPlayed') or 0) for row in match_rows) / weight_sum

    maps = Counter(row['mapName'] for row in match_rows)
    multi_kills = Counter()
    for row in match_rows:
        for key, value in (row.get('multiKills') or {}).items():
            multi_kills[key] += int(value or 0)

    current = match_rows[:15]
    previous = match_rows[15:30]

    def period(rows_for_period: list[dict[str, Any]]) -> dict[str, Any]:
        if not rows_for_period:
            return {'matches': 0}
        p_rounds = max(1, sum(max(0, row.get('roundsPlayed') or 0) for row in rows_for_period))
        p_kills = sum(row['kills'] for row in rows_for_period)
        p_deaths = sum(row['deaths'] for row in rows_for_period)
        p_damage = sum(row['damage'] for row in rows_for_period)
        p_weight = sum(max(1, row.get('roundsPlayed') or 0) for row in rows_for_period)
        return {
            'matches': len(rows_for_period),
            'roundsPlayed': p_rounds,
            'kd': _round(p_kills / max(1, p_deaths), 2),
            'adr': _round(p_damage / p_rounds, 1),
            'rating2': _round(sum(float(row.get('rating2') or 0) * max(1, row.get('roundsPlayed') or 0) for row in rows_for_period) / max(1, p_weight), 2),
            'kast': _round(sum(float(row.get('kast') or 0) * max(1, row.get('roundsPlayed') or 0) for row in rows_for_period) / max(1, p_weight), 1),
            'killsPerRound': _round(p_kills / p_rounds, 2),
        }

    return {
        'playerName': display.player_name,
        'steamId': display.steam_id,
        'matches': matches,
        'roundsPlayed': rounds,
        'firstSeenAt': ordered[-1].job.created_at.isoformat(),
        'lastSeenAt': ordered[0].job.created_at.isoformat(),
        'totals': {
            'kills': kills,
            'deaths': deaths,
            'assists': assists,
            'damage': damage,
            'headshotKills': headshot_kills,
            'shotsFired': shots,
            'hits': hits,
            'utilityThrows': utility_throws,
            'utilityDamage': utility_damage,
            'enemiesFlashed': enemies_flashed,
            'enemyFlashDuration': _round(flash_duration, 2),
            'tradeKills': trade_kills,
            'untradedDeaths': untraded_deaths,
            'openingKills': opening_kills,
            'openingDeaths': opening_deaths,
            'multiKills': dict(multi_kills),
        },
        'averages': {
            'kd': _round(kills / max(1, deaths), 2),
            'adr': _round(damage / rounds, 1),
            'rating2': _round(weighted_average('rating2'), 2),
            'impact': _round(weighted_average('impact'), 2),
            'kast': _round(weighted_average('kast'), 1),
            'killsPerRound': _round(kills / rounds, 2),
            'deathsPerRound': _round(deaths / rounds, 2),
            'assistsPerRound': _round(assists / rounds, 2),
            'headshotRate': _round(headshot_kills / max(1, kills) * 100, 1),
            'accuracy': _round(hits / max(1, shots) * 100, 1) if shots else 0,
            'untradedDeathRate': _round(untraded_deaths / max(1, deaths) * 100, 1),
            'utilityDamagePerMatch': _round(utility_damage / max(1, matches), 1),
            'enemiesFlashedPerMatch': _round(enemies_flashed / max(1, matches), 1),
        },
        'periods': {
            'current15': period(current),
            'previous15': period(previous),
        },
        'maps': [{'mapName': name, 'matches': count} for name, count in maps.most_common()],
        'chart': list(reversed([
            {
                'createdAt': row['createdAt'],
                'mapName': row['mapName'],
                'rating2': row['rating2'],
                'adr': row['adr'],
                'kd': row['kd'],
                'kast': row['kast'],
                'killsPerRound': _round(row['kills'] / max(1, row['roundsPlayed']), 2),
            }
            for row in match_rows[:30]
        ])),
        'recentMatches': match_rows[:20],
    }


@require_GET
def account_player_stats(request):
    user, error = _require_user(request)
    if error:
        return error

    if MatchPlayerStats is None:
        return _error('MatchPlayerStats model is missing. Add model + migration first.', status=500)

    for job in (
        DemoJob.objects
        .filter(owner=user, status=DemoJob.Status.DONE, result__isnull=False, player_stats__isnull=True)
        .distinct()[:50]
    ):
        save_match_player_stats(job, job.result or {})

    rows = (
        MatchPlayerStats.objects
        .select_related('job')
        .filter(job__owner=user, job__status=DemoJob.Status.DONE)
        .order_by('-job__created_at')
    )

    groups = defaultdict(list)
    for row in rows:
        groups[_stats_identity(row)].append(row)

    profiles = [_aggregate_player(group_rows) for group_rows in groups.values()]
    profiles.sort(key=lambda item: (item['matches'], item['lastSeenAt']), reverse=True)

    requested = str(request.GET.get('player') or request.GET.get('steamId') or '').strip().lower()
    selected = None
    if requested:
        selected = next(
            (
                profile for profile in profiles
                if profile.get('playerName', '').lower() == requested
                or str(profile.get('steamId') or '').lower() == requested
            ),
            None,
        )

    if selected is None:
        primary_identity = PlayerIdentity.objects.filter(owner=user, is_primary=True).first()
        primary_steam_id = str(getattr(primary_identity, 'steam_id', '') or '').strip().lower()
        if primary_steam_id:
            selected = next(
                (
                    profile for profile in profiles
                    if str(profile.get('steamId') or '').strip().lower() == primary_steam_id
                ),
                None,
            )

    if selected is None and profiles:
        selected = profiles[0]

    return JsonResponse({
        'players': [
            {
                'playerName': profile['playerName'],
                'steamId': profile['steamId'],
                'matches': profile['matches'],
                'roundsPlayed': profile['roundsPlayed'],
                'lastSeenAt': profile['lastSeenAt'],
                'averages': profile['averages'],
                'totals': profile['totals'],
            }
            for profile in profiles
        ],
        'selectedPlayer': selected,
        'summary': {
            'players': len(profiles),
            'matches': DemoJob.objects.filter(owner=user, status=DemoJob.Status.DONE).count(),
            'playerStatRows': rows.count(),
        },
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

        if not current_plan(user).can_edit_zones:
            return _subscription_error('Custom zones', required_plan='pro')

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

    if not current_plan(user).can_use_ai:
        return _subscription_error('AI analysis', required_plan='pro')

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
