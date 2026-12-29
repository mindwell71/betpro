from django.urls import path

from . import host_views as host
from . import views

urlpatterns = [
    path('api/health/', views.HealthView.as_view()),
    path('api/session/', views.SessionView.as_view()),
    path('api/state/', views.StateView.as_view()),
    path('api/balance/', views.BalanceView.as_view()),
    path('api/bets/', views.BetView.as_view()),
    path('api/bets/<int:pk>/cashout/', views.BetActionView.as_view(action='cashout')),
    path('api/bets/<int:pk>/cancel/', views.BetActionView.as_view(action='cancel')),
    path('api/my-bets/', views.MyBetsView.as_view()),
    path('api/rounds/previous/', views.PreviousRoundView.as_view()),
    path('api/rounds/<int:pk>/', views.RoundView.as_view()),
    path('api/top/', views.TopWinsView.as_view()),
    path('api/chat/', views.ChatView.as_view()),
    path('host/v1/sessions/', host.SessionsView.as_view()),
    path('host/v1/sessions/revoke/', host.RevokeView.as_view()),
    path('host/v1/transactions/', host.TransactionsView.as_view()),
    path('host/v1/stats/', host.StatsView.as_view()),
    path('host/v1/status/', host.StatusView.as_view()),
    path('host/v1/settings/', host.SettingsView.as_view()),
]
