from django.urls import path
from . import views

urlpatterns = [
    path('health/', views.health),

    path('auth/register/', views.register),
    path('auth/login/', views.login),
    path('auth/logout/', views.logout),
    path('auth/me/', views.me),

    path('demos/', views.list_demos),
    path('demos/upload/', views.upload_demo),
    path('demos/<uuid:job_id>/status/', views.demo_status),
    path('demos/<uuid:job_id>/recalculate-zones/', views.recalculate_zones),
    path('demos/<uuid:job_id>/player-stats/', views.demo_player_stats),

    path('demos/<uuid:job_id>/analysis/', views.demo_analysis),
    path('demos/<uuid:job_id>/analysis/generate/', views.generate_demo_analysis),

    path('zones/<str:map_name>/', views.zones_for_map),
    path('maps/<str:map_name>/', views.map_image),
]
