from django.contrib import admin
from .models import AuthToken, DemoJob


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
