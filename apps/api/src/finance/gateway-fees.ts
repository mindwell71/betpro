import { appSettings, eq, sql, type DbHandle } from '@betpro/db';

/** Payment gateway (Dischub) fee on every deposit made through it: 2% unless the owner changes it. */
export const DEFAULT_GATEWAY_FEE_BP = 200;
export const GATEWAY_FEE_KEY = 'gateway_fee';

export async function gatewayFeeBp(db: DbHandle['db']): Promise<number> {
  const [row] = await db.select({ value: appSettings.value }).from(appSettings).where(eq(appSettings.key, GATEWAY_FEE_KEY));
  const bp = Number((row?.value as { bp?: number } | undefined)?.bp);
  return Number.isInteger(bp) && bp >= 0 && bp <= 2000 ? bp : DEFAULT_GATEWAY_FEE_BP;
}

/**
 * Fees kept by the gateway on deposits paid through it, worked out per deposit (rounded to the cent).
 * `from`/`to` are moments (paid_at), or local days (fromDay/toDay, inclusive) in the reports time zone.
 */
export async function gatewayFeesCents(
  db: DbHandle['db'],
  bp: number,
  range: { from?: Date | null; to?: Date | null; fromDay?: string; toDay?: string; tz?: string; userId?: number } = {},
): Promise<number> {
  if (bp <= 0) return 0;
  const f = range.from?.toISOString() ?? null;
  const t = range.to?.toISOString() ?? null;
  const tz = range.tz ?? 'UTC';
  const [r] = await db.execute<{ fees: string }>(sql`
    select coalesce(sum(round(amount_cents * ${bp}::numeric / 10000)), 0) as fees from payments
    where status = 'paid' and paid_at is not null
      and paid_at > coalesce(${f}::timestamptz, '-infinity'::timestamptz) and paid_at < coalesce(${t}::timestamptz, 'infinity'::timestamptz)
      and (${range.fromDay ?? null}::date is null or (paid_at at time zone ${tz})::date >= ${range.fromDay ?? null}::date)
      and (${range.toDay ?? null}::date is null or (paid_at at time zone ${tz})::date <= ${range.toDay ?? null}::date)
      and (${range.userId ?? null}::int is null or user_id = ${range.userId ?? null}::int)`);
  return Number(r?.fees ?? 0);
}
