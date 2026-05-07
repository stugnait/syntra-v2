import uuid
from django.conf import settings
from django.db import models


class AuthToken(models.Model):
    key = models.CharField(max_length=80, unique=True, db_index=True)
    user = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name='api_tokens')
    created_at = models.DateTimeField(auto_now_add=True)
    last_used_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        ordering = ['-created_at']

    def __str__(self):
        return f'{self.user} token'


class DemoJob(models.Model):
    class Status(models.TextChoices):
        QUEUED = 'queued', 'Queued'
        PROCESSING = 'processing', 'Processing'
        DONE = 'done', 'Done'
        ERROR = 'error', 'Error'

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    owner = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.CASCADE,
        related_name='demo_jobs',
        null=True,
        blank=True,
    )
    original_filename = models.CharField(max_length=255)
    demo_file = models.FileField(upload_to='demos/')
    status = models.CharField(max_length=24, choices=Status.choices, default=Status.QUEUED)
    progress = models.PositiveSmallIntegerField(default=0)
    stage = models.CharField(max_length=120, blank=True, default='queued')
    error_message = models.TextField(blank=True, default='')
    result = models.JSONField(null=True, blank=True)
    tick_step = models.PositiveIntegerField(default=64)
    source = models.CharField(max_length=32, blank=True, default='manual')
    external_match_id = models.CharField(max_length=120, blank=True, default='')
    target_steam_id = models.CharField(max_length=64, blank=True, default='')
    target_faceit_id = models.CharField(max_length=120, blank=True, default='')
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ['-created_at']

    def __str__(self):
        return f'{self.original_filename} — {self.status}'


class UserSubscription(models.Model):
    class Plan(models.TextChoices):
        FREE = 'free', 'Free'
        STARTER = 'starter', 'Starter'
        PRO = 'pro', 'Pro'

    class Status(models.TextChoices):
        ACTIVE = 'active', 'Active'
        EXPIRED = 'expired', 'Expired'
        CANCELED = 'canceled', 'Canceled'

    user = models.OneToOneField(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name='subscription')
    plan = models.CharField(max_length=24, choices=Plan.choices, default=Plan.FREE)
    status = models.CharField(max_length=24, choices=Status.choices, default=Status.ACTIVE)
    current_period_start = models.DateTimeField(null=True, blank=True)
    current_period_end = models.DateTimeField(null=True, blank=True)
    wayforpay_order_reference = models.CharField(max_length=120, blank=True, default='')
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ['-updated_at']

    def __str__(self):
        return f'{self.user} - {self.plan}'


class Payment(models.Model):
    class Status(models.TextChoices):
        PENDING = 'pending', 'Pending'
        APPROVED = 'approved', 'Approved'
        DECLINED = 'declined', 'Declined'
        REFUNDED = 'refunded', 'Refunded'
        EXPIRED = 'expired', 'Expired'
        ERROR = 'error', 'Error'

    user = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name='payments')
    plan = models.CharField(max_length=24, choices=UserSubscription.Plan.choices)
    order_reference = models.CharField(max_length=120, unique=True, db_index=True)
    amount = models.DecimalField(max_digits=10, decimal_places=2)
    currency = models.CharField(max_length=8, default='UAH')
    status = models.CharField(max_length=24, choices=Status.choices, default=Status.PENDING)
    checkout_url = models.TextField(blank=True, default='')
    gateway = models.CharField(max_length=32, default='wayforpay')
    raw_request = models.JSONField(default=dict, blank=True)
    raw_response = models.JSONField(default=dict, blank=True)
    raw_notification = models.JSONField(default=dict, blank=True)
    paid_at = models.DateTimeField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ['-created_at']

    def __str__(self):
        return f'{self.order_reference} - {self.status}'


class DemoUploadUsage(models.Model):
    user = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name='demo_upload_usage')
    job = models.ForeignKey(DemoJob, on_delete=models.SET_NULL, related_name='usage_events', null=True, blank=True)
    source = models.CharField(max_length=32, blank=True, default='manual')
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ['-created_at']
        indexes = [
            models.Index(fields=['user', 'created_at'], name='demos_demou_user_id_5fb254_idx'),
        ]

    def __str__(self):
        return f'{self.user} demo usage at {self.created_at}'


class PlayerIdentity(models.Model):
    owner = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.CASCADE,
        related_name='player_identities',
    )
    steam_id = models.CharField(max_length=64, blank=True, default='', db_index=True)
    faceit_player_id = models.CharField(max_length=120, blank=True, default='', db_index=True)
    faceit_nickname = models.CharField(max_length=120, blank=True, default='')
    is_primary = models.BooleanField(default=True)
    raw = models.JSONField(default=dict, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ['-is_primary', '-updated_at']
        constraints = [
            models.UniqueConstraint(
                fields=['owner', 'faceit_player_id'],
                name='unique_faceit_identity_per_owner',
            )
        ]

    def __str__(self):
        label = self.faceit_nickname or self.faceit_player_id or self.steam_id or 'identity'
        return f'{self.owner} - {label}'


class ExternalMatch(models.Model):
    class Source(models.TextChoices):
        FACEIT = 'faceit', 'FACEIT'

    class Status(models.TextChoices):
        DISCOVERED = 'discovered', 'Discovered'
        DOWNLOADING = 'downloading', 'Downloading'
        QUEUED = 'queued', 'Queued'
        PARSING = 'parsing', 'Parsing'
        DONE = 'done', 'Done'
        SKIPPED = 'skipped', 'Skipped'
        ERROR = 'error', 'Error'

    owner = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.CASCADE,
        related_name='external_matches',
    )
    identity = models.ForeignKey(
        PlayerIdentity,
        on_delete=models.SET_NULL,
        related_name='external_matches',
        null=True,
        blank=True,
    )
    source = models.CharField(max_length=32, choices=Source.choices, default=Source.FACEIT)
    external_match_id = models.CharField(max_length=120, db_index=True)
    demo_index = models.PositiveSmallIntegerField(default=0)
    map_name = models.CharField(max_length=120, blank=True, default='')
    finished_at = models.DateTimeField(null=True, blank=True)
    demo_url = models.TextField(blank=True, default='')
    signed_demo_url = models.TextField(blank=True, default='')
    status = models.CharField(max_length=24, choices=Status.choices, default=Status.DISCOVERED)
    error_message = models.TextField(blank=True, default='')
    demo_job = models.ForeignKey(
        DemoJob,
        on_delete=models.SET_NULL,
        related_name='external_matches',
        null=True,
        blank=True,
    )
    raw = models.JSONField(default=dict, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ['-finished_at', '-created_at']
        constraints = [
            models.UniqueConstraint(
                fields=['owner', 'source', 'external_match_id', 'demo_index'],
                name='unique_external_match_demo_per_owner',
            )
        ]

    def __str__(self):
        return f'{self.source}:{self.external_match_id}#{self.demo_index} - {self.status}'


class MatchPlayerStats(models.Model):
    job = models.ForeignKey(
        DemoJob,
        on_delete=models.CASCADE,
        related_name='player_stats',
    )

    player_name = models.CharField(max_length=160, db_index=True)
    steam_id = models.CharField(max_length=64, blank=True, default='')
    team_name = models.CharField(max_length=120, blank=True, default='')

    kills = models.IntegerField(default=0)
    deaths = models.IntegerField(default=0)
    assists = models.IntegerField(default=0)

    kd = models.FloatField(default=0)
    adr = models.FloatField(default=0)
    rating2 = models.FloatField(default=0)
    impact = models.FloatField(default=0)
    kast = models.FloatField(default=0)

    # Тут лежить все: sideSplit, zones, utility, multikills, trades, etc.
    metrics = models.JSONField(default=dict, blank=True)

    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ['-rating2', '-kills', 'player_name']
        constraints = [
            models.UniqueConstraint(
                fields=['job', 'player_name'],
                name='unique_player_stats_per_demo_job',
            )
        ]

    def __str__(self):
        return f'{self.player_name} — {self.job.original_filename}'
