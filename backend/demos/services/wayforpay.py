from __future__ import annotations

import hashlib
import hmac
import json
import time
from decimal import Decimal
from typing import Any
from urllib.error import HTTPError, URLError
from urllib.parse import parse_qsl, urlencode, urlsplit, urlunsplit
from urllib.request import Request, urlopen

from django.conf import settings

from demos.models import Payment
from demos.services.billing import gateway_amount_for_plan, plan_for_key


WAYFORPAY_PURCHASE_URL = 'https://secure.wayforpay.com/pay'


class WayForPayConfigError(RuntimeError):
    pass


class WayForPayRequestError(RuntimeError):
    pass


def _money(value: Decimal | str | float | int) -> str:
    return f'{Decimal(str(value)).quantize(Decimal("0.01")):.2f}'


def _signature(parts: list[Any], secret_key: str | None = None) -> str:
    secret = (secret_key if secret_key is not None else settings.WAYFORPAY_SECRET_KEY).encode('utf-8')
    message = ';'.join(str(part) for part in parts).encode('utf-8')
    return hmac.new(secret, message, hashlib.md5).hexdigest()


def _require_config() -> tuple[str, str, str]:
    account = settings.WAYFORPAY_MERCHANT_ACCOUNT
    domain = settings.WAYFORPAY_MERCHANT_DOMAIN
    secret = settings.WAYFORPAY_SECRET_KEY
    if not account or not domain or not secret:
        raise WayForPayConfigError(
            'WayForPay is not configured. Add WAYFORPAY_MERCHANT_ACCOUNT, '
            'WAYFORPAY_MERCHANT_DOMAIN and WAYFORPAY_SECRET_KEY to backend/.env.'
        )
    return account, domain, secret


def _with_query_param(url: str, key: str, value: str) -> str:
    if not value:
        return url
    parts = urlsplit(url)
    query = dict(parse_qsl(parts.query, keep_blank_values=True))
    query[key] = value
    return urlunsplit((parts.scheme, parts.netloc, parts.path, urlencode(query), parts.fragment))


def build_purchase_payload(payment: Payment, request=None, client_return_url: str = '') -> dict[str, Any]:
    account, domain, _secret = _require_config()
    plan = plan_for_key(payment.plan)
    amount, currency, alternative_amount, alternative_currency = gateway_amount_for_plan(plan)
    order_date = int(time.time())
    product_name = f'CS2 Demo Analyzer {plan.name} subscription'
    product_count = '1'
    product_price = _money(amount)

    service_url = settings.WAYFORPAY_SERVICE_URL
    if not service_url and request is not None:
        service_url = request.build_absolute_uri('/api/billing/wayforpay/webhook/')

    return_url = settings.WAYFORPAY_RETURN_URL
    if not return_url and request is not None:
        return_url = request.build_absolute_uri('/api/billing/wayforpay/return/')
    if client_return_url:
        return_url = _with_query_param(return_url, 'next', client_return_url)

    payload: dict[str, Any] = {
        'merchantAccount': account,
        'merchantAuthType': 'SimpleSignature',
        'merchantDomainName': domain,
        'merchantTransactionSecureType': 'AUTO',
        'orderReference': payment.order_reference,
        'orderDate': order_date,
        'amount': product_price,
        'currency': currency,
        'productName[]': [product_name],
        'productCount[]': [product_count],
        'productPrice[]': [product_price],
        'clientAccountId': str(payment.user_id),
        'clientEmail': payment.user.email or '',
        'language': settings.WAYFORPAY_LANGUAGE or 'UA',
        'returnUrl': return_url,
    }

    if service_url:
        payload['serviceUrl'] = service_url

    if alternative_amount is not None:
        payload['alternativeAmount'] = _money(alternative_amount)
        payload['alternativeCurrency'] = alternative_currency

    payload['merchantSignature'] = _signature([
        account,
        domain,
        payment.order_reference,
        order_date,
        product_price,
        currency,
        product_name,
        product_count,
        product_price,
    ])
    return payload


def create_checkout_url(payment: Payment, request=None, client_return_url: str = '') -> tuple[str, dict[str, Any], dict[str, Any]]:
    payload = build_purchase_payload(payment, request=request, client_return_url=client_return_url)
    data = urlencode(payload, doseq=True).encode('utf-8')
    req = Request(
        f'{WAYFORPAY_PURCHASE_URL}?behavior=offline',
        data=data,
        headers={
            'Accept': 'application/json',
            'Content-Type': 'application/x-www-form-urlencoded',
        },
        method='POST',
    )

    try:
        with urlopen(req, timeout=25) as response:
            raw = response.read().decode('utf-8')
            response_payload = json.loads(raw or '{}')
    except HTTPError as exc:
        detail = exc.read().decode('utf-8', errors='replace')
        raise WayForPayRequestError(f'WayForPay HTTP {exc.code}: {detail[:500]}') from exc
    except URLError as exc:
        raise WayForPayRequestError(f'WayForPay request failed: {exc.reason}') from exc
    except json.JSONDecodeError as exc:
        raise WayForPayRequestError('WayForPay returned invalid JSON') from exc

    checkout_url = str(response_payload.get('url') or response_payload.get('invoiceUrl') or '').strip()
    if not checkout_url:
        reason = response_payload.get('reason') or response_payload.get('message') or response_payload
        raise WayForPayRequestError(f'WayForPay did not return checkout URL: {reason}')

    return checkout_url, payload, response_payload


def verify_service_signature(payload: dict[str, Any]) -> bool:
    expected = _signature([
        payload.get('merchantAccount', ''),
        payload.get('orderReference', ''),
        payload.get('amount', ''),
        payload.get('currency', ''),
        payload.get('authCode', ''),
        payload.get('cardPan', ''),
        payload.get('transactionStatus', ''),
        payload.get('reasonCode', ''),
    ])
    provided = str(payload.get('merchantSignature') or '').strip()
    return bool(provided) and hmac.compare_digest(provided, expected)


def accept_response(order_reference: str) -> dict[str, Any]:
    now = int(time.time())
    status = 'accept'
    return {
        'orderReference': order_reference,
        'status': status,
        'time': now,
        'signature': _signature([order_reference, status, now]),
    }
