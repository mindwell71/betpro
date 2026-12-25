-- purge_player(id): removes a player and every record of them (bets, wallet movements, deposits,
-- withdrawals, bonuses, free bets, casino and Zoom bets, chats, notifications, agent account, job
-- applications). Wallet movements are removed whole (every side of them), and the balances of the
-- other accounts those movements touched are recalculated, so the books stay balanced.
-- Commission other agents earned from this player is kept (unlinked from the player).
-- Business partners linked to the player are kept, unlinked. Returns false if there is no such player.
CREATE OR REPLACE FUNCTION purge_player(p_user integer) RETURNS boolean
LANGUAGE plpgsql AS $$
DECLARE
  v_agents integer[];
  v_tx bigint[];
  v_accounts integer[];
BEGIN
  PERFORM 1 FROM users WHERE id = p_user FOR UPDATE;
  IF NOT FOUND THEN RETURN false; END IF;

  -- Their own agent account, if they were an agent.
  SELECT coalesce(array_agg(id), '{}') INTO v_agents FROM agents WHERE user_id = p_user;
  IF cardinality(v_agents) > 0 THEN
    UPDATE users SET referred_by_agent_id = NULL WHERE referred_by_agent_id = ANY (v_agents);
    DELETE FROM agent_adjustments WHERE agent_id = ANY (v_agents);
    DELETE FROM agent_payouts WHERE agent_id = ANY (v_agents);
    DELETE FROM agent_commissions WHERE agent_id = ANY (v_agents);
    DELETE FROM referral_clicks WHERE agent_id = ANY (v_agents);
    DELETE FROM agents WHERE id = ANY (v_agents);
  END IF;
  -- Commission another agent earned from this player stays theirs.
  UPDATE agent_commissions SET customer_id = NULL WHERE customer_id = p_user;

  -- Wallet movements that touch the player's accounts, removed whole.
  SELECT coalesce(array_agg(DISTINCT e.transaction_id), '{}') INTO v_tx
    FROM ledger_entries e JOIN wallet_accounts w ON w.id = e.account_id WHERE w.user_id = p_user;
  SELECT coalesce(array_agg(DISTINCT e.account_id), '{}') INTO v_accounts
    FROM ledger_entries e WHERE e.transaction_id = ANY (v_tx);
  DELETE FROM ledger_entries WHERE transaction_id = ANY (v_tx);
  DELETE FROM ledger_transactions WHERE id = ANY (v_tx);
  DELETE FROM wallet_accounts WHERE user_id = p_user;
  UPDATE wallet_accounts w
     SET balance_cents = coalesce((SELECT sum(e.amount_cents) FROM ledger_entries e WHERE e.account_id = w.id), 0)
   WHERE w.id = ANY (v_accounts);

  -- Bets.
  DELETE FROM settlement_history WHERE ticket_id IN (SELECT id FROM tickets WHERE user_id = p_user);
  DELETE FROM tickets WHERE user_id = p_user;
  DELETE FROM zoom_bets WHERE user_id = p_user;
  DELETE FROM casino_transactions WHERE user_id = p_user;

  -- Bonuses and free bets (tickets that used them are gone already).
  DELETE FROM promotion_grants WHERE user_id = p_user;
  DELETE FROM streak_days WHERE user_id = p_user;
  DELETE FROM vip_payouts WHERE user_id = p_user;
  DELETE FROM bonus_grants WHERE user_id = p_user;
  DELETE FROM free_bets WHERE user_id = p_user;
  DELETE FROM free_spins WHERE user_id = p_user;

  -- Money in and out.
  DELETE FROM payments WHERE user_id = p_user;
  DELETE FROM withdrawals WHERE user_id = p_user;
  DELETE FROM manual_deposits WHERE user_id = p_user;

  -- Job applications and their documents' records.
  DELETE FROM job_application_files WHERE user_id = p_user OR application_id IN (SELECT id FROM job_applications WHERE user_id = p_user);
  DELETE FROM job_applications WHERE user_id = p_user;

  -- Codes sent to their phone.
  DELETE FROM phone_codes WHERE phone = (SELECT phone FROM users WHERE id = p_user);

  -- The player. Sessions, notifications, chats, push, fraud alerts and agent requests go with it;
  -- business partners and partner requests are unlinked.
  DELETE FROM users WHERE id = p_user;
  RETURN true;
END $$;
--> statement-breakpoint
-- Players deleted before this change were only anonymised: remove them completely too.
SELECT purge_player(id) FROM users WHERE status::text = 'deleted';
