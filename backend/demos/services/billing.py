from __future__ import annotations

from dataclasses import dataclass
from datetime import timedelta
from decimal import Decimal, ROUND_HALF_UP
from typing import Any

from django.conf import settings
from django.contrib.auth.models import AnonymousUser
from django.db import transaction
from django.utils import timezone

from demos.models import DemoJob, DemoUploadUsage, Payment, UserSubscription


@dataclass(frozen=True)
class Plan:
    key: str
    name: str
    display_price: str
    usd_amount: Decimal
    monthly_demo_limit: int | None
    can_use_ai: bool
    can_edit_zones: bool
    can_faceit_import: bool
    can_manual_upload: bool = True


PLANS: dict[str, Plan] = {
    UserSubscription.Plan.FREE: Plan(
        key=UserSubscription.Plan.FREE,
        name='Free',
        display_price='$0/mo',
        usd_amount=Decimal('0'),
        monthly_demo_limit=30,
        can_use_ai=False,
        can_edit_zones=False,
        can_faceit_import=False,
    ),
    UserSubscription.Plan.STARTER: Plan(
        key=UserSubscription.Plan.STARTER,
        name='Starter',
        display_price='$5/mo',
        usd_amount=Decimal('5'),
        monthly_demo_limit=150,
        can_use_ai=False,
        can_edit_zones=False,
        can_faceit_import=True,
    ),
    UserSubscription.Plan.PRO: Plan(
        key=UserSubscription.Plan.PRO,
        name='Pro',
        display_price='$20/mo',
        usd_amount=Decimal('20'),
        monthly_demo_limit=None,
        can_use_ai=True,
        can_edit_zones=True,
        can_faceit_import=True,
    ),
}


def _decimal(value: Any, default: str = '0') -> Decimal:
    try:
        return Decimal(str(value or default)).quantize(Decimal('0.01'), rounding=ROUND_HALF_UP)
    except Exception:
        return Decimal(default).quantize(Decimal('0.01'), rounding=ROUND_HALF_UP)


def _month_start():
    now = timezone.now()
    return now.replace(day=1, hour=0, minute=0, second=0, microsecond=0)


def plan_for_key(plan_key: str | None) -> Plan:
    return PLANS.get(str(plan_key or '').strip().lower(), PLANS[UserSubscription.Plan.FREE])


def active_subscription(user) -> UserSubscription | None:
    if not user or isinstance(user, AnonymousUser) or not getattr(user, 'is_authenticated', False):
        return None
    try:
        subscription = user.subscription
    except UserSubscription.DoesNotExist:
        return None
    if subscription is None:
        return None
    if subscription.plan == UserSubscription.Plan.FREE:
        return subscription
    if subscription.status != UserSubscription.Status.ACTIVE:
        return None
    if subscription.current_period_end and subscription.current_period_end <= timezone.now():
        return None
    return subscription


def current_plan(user) -> Plan:
    subscription = active_subscription(user)
    if subscription is None:
        return PLANS[UserSubscription.Plan.FREE]
    return plan_for_key(subscription.plan)


def monthly_demo_usage(user) -> int:
    return DemoUploadUsage.objects.filter(user=user, created_at__gte=_month_start()).count()


def ensure_free_subscription(user) -> UserSubscription:
    subscription, _created = UserSubscription.objects.get_or_create(
        user=user,
        defaults={
            'plan': UserSubscription.Plan.FREE,
            'status': UserSubscription.Status.ACTIVE,
        },
    )
    return subscription


def entitlement_payload(user) -> dict[str, Any]:
    ensure_free_subscription(user)
    plan = current_plan(user)
    subscription = active_subscription(user)
    used = monthly_demo_usage(user)
    limit = plan.monthly_demo_limit
    remaining = None if limit is None else max(0, limit - used)
    return {
        'plan': {
            'key': plan.key,
            'name': plan.name,
            'displayPrice': plan.display_price,
            'monthlyDemoLimit': limit,
        },
        'subscription': {
            'status': subscription.status if subscription else UserSubscription.Status.ACTIVE,
            'currentPeriodStart': subscription.current_period_start.isoformat() if subscription and subscription.current_period_start else None,
            'currentPeriodEnd': subscription.current_period_end.isoformat() if subscription and subscription.current_period_end else None,
        },
        'usage': {
            'monthStart': _month_start().isoformat(),
            'demosUsed': used,
            'demosRemaining': remaining,
        },
        'features': {
            'manualUpload': plan.can_manual_upload,
            'faceitImport': plan.can_faceit_import,
            'aiAnalysis': plan.can_use_ai,
            'customZones': plan.can_edit_zones,
            'unlimitedDemos': limit is None,
        },
    }


def can_upload_demos(user, requested_count: int = 1) -> tuple[bool, dict[str, Any]]:
    payload = entitlement_payload(user)
    limit = payload['plan']['monthlyDemoLimit']
    used = payload['usage']['demosUsed']
    if limit is None:
        return True, payload
    allowed = used + max(1, int(requested_count or 1)) <= limit
    return allowed, payload


def remaining_upload_slots(user) -> int | None:
    payload = entitlement_payload(user)
    limit = payload['plan']['monthlyDemoLimit']
    if limit is None:
        return None
    return max(0, int(payload['usage']['demosRemaining'] or 0))


def record_demo_upload(user, job: DemoJob, source: str = 'manual') -> None:
    DemoUploadUsage.objects.create(user=user, job=job, source=source or job.source or 'manual')


def gateway_amount_for_plan(plan: Plan) -> tuple[Decimal, str, Decimal | None, str]:
    currency = str(getattr(settings, 'WAYFORPAY_CURRENCY', 'UAH') or 'UAH').upper()
    env_name = 'WAYFORPAY_PRO_AMOUNT' if plan.key == UserSubscription.Plan.PRO else 'WAYFORPAY_STARTER_AMOUNT'
    configured = getattr(settings, env_name, '')
    if configured:
        amount = _decimal(configured)
    elif currency == 'UAH':
        amount = (plan.usd_amount * _decimal(getattr(settings, 'WAYFORPAY_USD_TO_UAH', '40'), '40')).quantize(Decimal('0.01'))
    else:
        amount = plan.usd_amount
    alternative_amount = plan.usd_amount if currency != 'USD' else None
    return amount, currency, alternative_amount, 'USD'


@transaction.atomic
def activate_subscription_from_payment(payment: Payment) -> UserSubscription:
    now = timezone.now()
    subscription, _created = UserSubscription.objects.select_for_update().get_or_create(
        user=payment.user,
        defaults={'plan': payment.plan},
    )
    base_start = now
    if (
        subscription.plan == payment.plan
        and subscription.current_period_end
        and subscription.current_period_end > now
    ):
        base_start = subscription.current_period_end

    subscription.plan = payment.plan
    subscription.status = UserSubscription.Status.ACTIVE
    subscription.current_period_start = now
    subscription.current_period_end = base_start + timedelta(days=30)
    subscription.wayforpay_order_reference = payment.order_reference
    subscription.save()
    return subscription


def serialize_plan(plan: Plan) -> dict[str, Any]:
    amount, currency, alternative_amount, alternative_currency = gateway_amount_for_plan(plan)
    return {
        'key': plan.key,
        'name': plan.name,
        'displayPrice': plan.display_price,
        'amount': str(amount),
        'currency': currency,
        'alternativeAmount': str(alternative_amount) if alternative_amount is not None else None,
        'alternativeCurrency': alternative_currency if alternative_amount is not None else None,
        'monthlyDemoLimit': plan.monthly_demo_limit,
        'features': {
            'manualUpload': plan.can_manual_upload,
            'faceitImport': plan.can_faceit_import,
            'aiAnalysis': plan.can_use_ai,
            'customZones': plan.can_edit_zones,
            'unlimitedDemos': plan.monthly_demo_limit is None,
        },
    }
