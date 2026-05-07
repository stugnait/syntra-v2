from datetime import timedelta

from django.contrib import admin, messages
from django.contrib.auth import get_user_model
from django.contrib.auth.admin import UserAdmin as BaseUserAdmin
from django.utils import timezone

from .models import (
    AuthToken,
    DemoJob,
    DemoUploadUsage,
    ExternalMatch,
    MatchPlayerStats,
    Payment,
    PlayerIdentity,
    UserSubscription,
)

User = get_user_model()


class UserSubscriptionInline(admin.StackedInline):
    model = UserSubscription
    can_delete = False
    extra = 1
    max_num = 1
    fields = (
        'plan',
        'status',
        'current_period_start',
        'current_period_end',
        'wayforpay_order_reference',
        'created_at',
        'updated_at',
    )
    readonly_fields = ('created_at', 'updated_at')


def _grant_subscription(users, plan: str, days: int) -> int:
    now = timezone.now()
    period_end = now + timedelta(days=days)
    updated = 0
    for user in users:
        UserSubscription.objects.update_or_create(
            user=user,
            defaults={
                'plan': plan,
                'status': UserSubscription.Status.ACTIVE,
                'current_period_start': now,
                'current_period_end': period_end,
            },
        )
        updated += 1
    return updated


@admin.action(description='Grant Starter for 30 days')
def grant_starter_30(modeladmin, request, queryset):
    updated = _grant_subscription(queryset, UserSubscription.Plan.STARTER, 30)
    modeladmin.message_user(request, f'Granted Starter to {updated} user(s) for 30 days.', messages.SUCCESS)


@admin.action(description='Grant Pro for 30 days')
def grant_pro_30(modeladmin, request, queryset):
    updated = _grant_subscription(queryset, UserSubscription.Plan.PRO, 30)
    modeladmin.message_user(request, f'Granted Pro to {updated} user(s) for 30 days.', messages.SUCCESS)


@admin.action(description='Grant Pro for 90 days')
def grant_pro_90(modeladmin, request, queryset):
    updated = _grant_subscription(queryset, UserSubscription.Plan.PRO, 90)
    modeladmin.message_user(request, f'Granted Pro to {updated} user(s) for 90 days.', messages.SUCCESS)


@admin.action(description='Set selected users to Free')
def set_free_plan(modeladmin, request, queryset):
    updated = 0
    for user in queryset:
        UserSubscription.objects.update_or_create(
            user=user,
            defaults={
                'plan': UserSubscription.Plan.FREE,
                'status': UserSubscription.Status.ACTIVE,
                'current_period_start': None,
                'current_period_end': None,
            },
        )
        updated += 1
    modeladmin.message_user(request, f'Set {updated} user(s) to Free.', messages.SUCCESS)


class UserAdmin(BaseUserAdmin):
    inlines = (UserSubscriptionInline,)
    list_display = BaseUserAdmin.list_display + ('subscription_plan', 'subscription_status', 'subscription_ends_at')
    list_select_related = ('subscription',)
    actions = BaseUserAdmin.actions + (grant_starter_30, grant_pro_30, grant_pro_90, set_free_plan)

    @admin.display(description='Plan', ordering='subscription__plan')
    def subscription_plan(self, obj):
        return getattr(getattr(obj, 'subscription', None), 'plan', '-')

    @admin.display(description='Subscription status', ordering='subscription__status')
    def subscription_status(self, obj):
        return getattr(getattr(obj, 'subscription', None), 'status', '-')

    @admin.display(description='Subscription ends', ordering='subscription__current_period_end')
    def subscription_ends_at(self, obj):
        return getattr(getattr(obj, 'subscription', None), 'current_period_end', None) or '-'


try:
    admin.site.unregister(User)
except admin.sites.NotRegistered:
    pass

admin.site.register(User, UserAdmin)


@admin.register(DemoJob)
class DemoJobAdmin(admin.ModelAdmin):
    list_display = ('id', 'owner', 'original_filename', 'status', 'progress', 'created_at')
    list_filter = ('status', 'created_at')
    search_fields = ('original_filename', 'owner__username')
    readonly_fields = ('id', 'created_at', 'updated_at')


@admin.register(AuthToken)
class AuthTokenAdmin(admin.ModelAdmin):
    list_display = ('user', 'key', 'created_at', 'last_used_at')
    search_fields = ('user__username', 'key')
    readonly_fields = ('created_at', 'last_used_at')


@admin.register(PlayerIdentity)
class PlayerIdentityAdmin(admin.ModelAdmin):
    list_display = ('owner', 'faceit_nickname', 'steam_id', 'faceit_player_id', 'is_primary', 'updated_at')
    list_filter = ('is_primary', 'created_at')
    search_fields = ('owner__username', 'faceit_nickname', 'steam_id', 'faceit_player_id')
    readonly_fields = ('created_at', 'updated_at')


@admin.register(ExternalMatch)
class ExternalMatchAdmin(admin.ModelAdmin):
    list_display = ('source', 'external_match_id', 'demo_index', 'owner', 'status', 'demo_job', 'finished_at', 'updated_at')
    list_filter = ('source', 'status', 'created_at')
    search_fields = ('external_match_id', 'owner__username', 'identity__faceit_nickname', 'demo_job__original_filename')
    readonly_fields = ('created_at', 'updated_at')


@admin.register(MatchPlayerStats)
class MatchPlayerStatsAdmin(admin.ModelAdmin):
    list_display = ('player_name', 'steam_id', 'job', 'kills', 'deaths', 'adr', 'rating2', 'created_at')
    list_filter = ('created_at', 'job__status')
    search_fields = ('player_name', 'steam_id', 'job__original_filename', 'job__owner__username')
    readonly_fields = ('created_at', 'updated_at')


@admin.register(UserSubscription)
class UserSubscriptionAdmin(admin.ModelAdmin):
    list_display = ('user', 'plan', 'status', 'current_period_end', 'updated_at')
    list_filter = ('plan', 'status', 'current_period_end')
    search_fields = ('user__username', 'user__email', 'wayforpay_order_reference')
    readonly_fields = ('created_at', 'updated_at')


@admin.register(Payment)
class PaymentAdmin(admin.ModelAdmin):
    list_display = ('order_reference', 'user', 'plan', 'amount', 'currency', 'status', 'paid_at', 'created_at')
    list_filter = ('plan', 'status', 'currency', 'created_at')
    search_fields = ('order_reference', 'user__username', 'user__email')
    readonly_fields = ('created_at', 'updated_at', 'raw_request', 'raw_response', 'raw_notification')


@admin.register(DemoUploadUsage)
class DemoUploadUsageAdmin(admin.ModelAdmin):
    list_display = ('user', 'job', 'source', 'created_at')
    list_filter = ('source', 'created_at')
    search_fields = ('user__username', 'job__original_filename')
    readonly_fields = ('created_at',)
