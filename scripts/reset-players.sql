-- Deletes every player and everything players did (test data), before going live.
-- Kept: admin logins, betting settings, API keys, sports/leagues/matches/odds, promotions and
-- their rules, Zoom/Virtual leagues, partner packages, and business finance (capital, expenses,
-- partners). Runs in one transaction: if anything fails, nothing is deleted.
-- Works on any version of the database: tables that don't exist yet are skipped.
BEGIN;

DO $$
DECLARE
  wanted text[] := ARRAY[
    'user_sessions', 'phone_codes', 'push_subscriptions', 'notifications',
    'wallet_accounts', 'ledger_transactions', 'ledger_entries',
    'tickets', 'ticket_selections', 'settlement_history',
    'payments', 'withdrawals', 'manual_deposits', 'manual_deposit_allocations',
    'bonus_grants', 'promotion_grants', 'free_bets', 'free_spins', 'streak_days', 'vip_payouts',
    'casino_transactions', 'zoom_bets', 'zoom_bet_legs',
    'agent_applications', 'agent_commissions', 'agent_payouts', 'agent_adjustments', 'agent_signup_adjustments', 'referral_clicks',
    'chat_conversations', 'chat_messages', 'chat_reads', 'chat_images', 'chat_blocks', 'chat_reports',
    'fraud_alerts', 'job_applications', 'job_application_files', 'partner_enquiries',
    'admin_audit_log'];
  present text[];
BEGIN
  SELECT array_agg(quote_ident(t)) INTO present FROM unnest(wanted) t WHERE to_regclass('public.' || t) IS NOT NULL;

  -- Business partners stay in the finance books; only their link to a player account goes.
  IF to_regclass('public.business_partners') IS NOT NULL THEN
    UPDATE business_partners SET user_id = NULL WHERE user_id IS NOT NULL;
  END IF;

  -- No CASCADE: if a table not listed here still points at a player, this stops with an error
  -- (and deletes nothing) instead of deleting more than intended.
  EXECUTE 'TRUNCATE TABLE ' || array_to_string(present, ', ') || ' RESTART IDENTITY';

  -- Agents and players last: they point at each other, and business partners may point at players.
  UPDATE users SET referred_by_agent_id = NULL WHERE referred_by_agent_id IS NOT NULL;
  DELETE FROM agents;
  -- Workers and their pay go with their player accounts (ON DELETE CASCADE).
  DELETE FROM users;
  PERFORM setval(pg_get_serial_sequence('agents', 'id'), 1, false);
  IF to_regclass('public.workers') IS NOT NULL THEN
    PERFORM setval(pg_get_serial_sequence('workers', 'id'), 1, false);
    PERFORM setval(pg_get_serial_sequence('worker_earnings', 'id'), 1, false);
  END IF;
  PERFORM setval(pg_get_serial_sequence('users', 'id'), 1, false);
END $$;

COMMIT;
