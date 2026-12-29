from django.contrib import admin

from .models import Bet, ChatMessage, ChatMute, GameSettings, Round, WalletTransaction
from .realtime import publish


@admin.register(GameSettings)
class GameSettingsAdmin(admin.ModelAdmin):
    def has_add_permission(self, request):
        return False

    def has_delete_permission(self, request, obj=None):
        return False

    def changelist_view(self, request, extra_context=None):
        GameSettings.load()         # so there is always a row to edit
        return super().changelist_view(request, extra_context)


class ReadOnlyAdmin(admin.ModelAdmin):
    def has_add_permission(self, request):
        return False

    def has_change_permission(self, request, obj=None):
        return False

    def has_delete_permission(self, request, obj=None):
        return False


@admin.register(Round)
class RoundAdmin(ReadOnlyAdmin):
    list_display = ('id', 'status', 'result', 'bet_count', 'total_stake', 'total_payout', 'crashed_at')
    list_filter = ('status',)
    # Staff can't see where a live round will crash.
    exclude = ('server_seed', 'crash_point')
    readonly_fields = ('result',)

    @admin.display(description='Crash point')
    def result(self, obj):
        return f'{obj.crash_point}x' if obj.status == Round.Status.CRASHED else 'in play'


@admin.register(Bet)
class BetAdmin(ReadOnlyAdmin):
    list_display = ('id', 'round_id', 'player_id', 'stake', 'status', 'cashout_multiplier', 'payout', 'created_at')
    list_filter = ('status',)
    search_fields = ('=player_id',)


@admin.register(WalletTransaction)
class WalletTransactionAdmin(ReadOnlyAdmin):
    list_display = ('uuid', 'kind', 'status', 'player_id', 'amount', 'currency', 'attempts', 'last_error', 'created_at')
    list_filter = ('status', 'kind')
    search_fields = ('=player_id', '=uuid')


@admin.register(ChatMessage)
class ChatMessageAdmin(ReadOnlyAdmin):
    list_display = ('id', 'kind', 'player_id', 'name', 'body', 'hidden', 'created_at')
    list_filter = ('hidden', 'kind')
    search_fields = ('=player_id', 'body')
    actions = ['hide']

    @admin.action(description='Hide from chat')
    def hide(self, request, queryset):
        for pk in list(queryset.filter(hidden=False).values_list('pk', flat=True)):
            ChatMessage.objects.filter(pk=pk).update(hidden=True)
            publish({'type': 'chat_hide', 'id': pk})


admin.site.register(ChatMute, list_display=('player_id', 'until'), search_fields=('=player_id',))
