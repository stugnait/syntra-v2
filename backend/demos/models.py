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
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ['-created_at']

    def __str__(self):
        return f'{self.original_filename} — {self.status}'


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