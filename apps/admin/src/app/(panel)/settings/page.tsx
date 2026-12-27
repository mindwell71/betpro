import { apiRequest, canWrite, type Me, type SettingsResponse } from '@/lib/api';
import { resetBettingSettingsAction } from '../../actions';
import { ActionButton } from '@/components/action-button';
import { Card, PageHeader } from '@/components/ui';
import { LocalTime } from '@/components/local-time';
import { SettingsForm } from './settings-form';
import { RulesForm } from './rules-form';
import { WhatsappForm } from './whatsapp-form';
import { TelegramForm } from './telegram-form';
import { MaintenanceForm, type MaintenanceValue } from './maintenance-form';

export const metadata = { title: 'Betting settings' };

export default async function SettingsPage() {
  const [me, s, maintenance] = await Promise.all([apiRequest<Me>('/me'), apiRequest<SettingsResponse>('/settings'), apiRequest<MaintenanceValue>('/maintenance')]);
  const writable = canWrite(me.role);
  return (
    <>
      <PageHeader title="Betting settings & rules" subtitle="Limits and switches for the sportsbook, and the rules players read. Every change is recorded in the audit log." />
      {!s.betting.bettingEnabled && (
        <p role="alert" className="mb-4 rounded-lg bg-red-50 px-4 py-3 text-sm font-semibold text-red-700">Betting is paused: players cannot place new bets.</p>
      )}
      <Card className="mb-4 p-4">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-bold">Betting settings</h2>
          <form action={resetBettingSettingsAction}>
            <ActionButton disabled={!writable} title="Use the server defaults for every setting">Reset all to defaults</ActionButton>
          </form>
        </div>
        <SettingsForm s={s.betting} d={s.defaults} disabled={!writable} />
      </Card>
      <Card className={`mb-4 p-4 ${maintenance.enabled ? 'ring-2 ring-red-500' : ''}`}>
        <h2 className="mb-3 font-bold" id="maintenance">Maintenance mode</h2>
        <MaintenanceForm value={maintenance} disabled={!writable} />
      </Card>
      <Card className="mb-4 p-4">
        <h2 className="mb-3 font-bold">WhatsApp group</h2>
        <WhatsappForm url={s.whatsappGroupUrl ?? null} disabled={!writable} />
      </Card>
      <Card className="mb-4 p-4">
        <h2 className="mb-3 font-bold">Telegram group</h2>
        <TelegramForm url={s.telegramGroupUrl ?? null} disabled={!writable} />
      </Card>
      <Card className="p-4">
        <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="font-bold">Betting rules</h2>
          {s.rules.updatedAt && <span className="text-xs text-muted">Last changed <LocalTime iso={s.rules.updatedAt} /></span>}
        </div>
        <RulesForm text={s.rules.text} isDefault={s.rules.isDefault} disabled={!writable} />
      </Card>
    </>
  );
}
