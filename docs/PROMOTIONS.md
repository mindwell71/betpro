# Promotions, free bets and agent competitions

All three are managed in the admin panel. **Bonus and promotion rules apply to all customers:** staff cannot
choose a player to receive a bonus, free bet or free spins. Every reward is paid **once**: the database refuses a
second payment for the same deposit, period or level, so re-running a job never pays twice.

## Promotions (admin → Promotions)

| Type | When it pays | Rules |
| --- | --- | --- |
| Deposit bonus | Immediately when staff record a deposit | % of the deposit, maximum bonus, minimum deposit, first deposit only (optional) |
| Cashback | Daily (next day) or weekly (Monday, for Mon–Sun) | % of **net losses** (real-money stakes − what was paid back), minimum loss, maximum |
| Big Friday | Saturday, for the Friday that just ended | Minimum Friday stakes; fixed amount, or % of Friday stakes up to a maximum |
| Offer (players claim) | When the player presses **Claim** on the Promotions page, or when staff press **Give to all players** | Reward (bonus cash or free bet), claim target, claim start/end, "taken back at" time |

- Every promotion pays either **cash** (to the balance, from the `promotions` system account) or a **free bet**.
- Days and weeks follow `REPORTS_TIMEZONE` (Africa/Harare).
- The worker runs cashback, Big Friday and free-bet expiry every 10 minutes. **Run now** does the same immediately.
- Free-bet stakes never count towards cashback or Big Friday.

## Offers players claim

1. Admin → Promotions → New promotion → Type **Offer players claim**.
2. Set the reward ($ bonus or $ free bet), the **claim target** and the dates:
   - **Bet at least $X**: real-money stakes placed after the offer starts (free bets and bonus tickets don't count, void tickets don't count).
   - **Deposit at least $X**: deposits made after the offer starts.
   - **Place at least N tickets**, or **No target** (anyone can claim).
   - **Claiming starts / ends**: when players can see and claim it.
   - **Unused rewards taken back at**: whatever the player has not used by then is removed automatically (the bonus expiry job and the free-bet expiry job do this).
3. Signed-in players see the offer with a progress bar and a **Claim** button. Each player can claim once.
4. **Give to all players** gives the reward to every active player who isn't frozen, with no target. It runs in the background; players who already have it are skipped, so pressing it twice never pays twice.
5. **Take back unused** removes, right now, the unused part of this offer's bonuses and every unused free bet from this offer. Winnings already made stay with the player.

Anti-fraud: claims are refused while an account is frozen. With the **Same promotion claimed on one network** rule set to Freeze or Suspend, a second account claiming the same offer from the same network address is refused (see below).

## Anti-fraud (admin → Anti-fraud)

Checks run automatically at the moment they matter and, depending on the action you choose for each rule, the account is:

- **Flagged**: an alert for staff, nothing else happens.
- **Frozen**: the player can log in and see their account, but cannot bet, cash out, withdraw or claim offers. They get a notification saying their account is under review.
- **Suspended**: signed out everywhere and cannot log in.

| Rule | Checked when | Default |
| --- | --- | --- |
| Too many tickets per minute | Placing a ticket | Freeze above 20 per minute |
| EcoCash number shared by accounts | Requesting a withdrawal | Freeze (the other accounts using the number are flagged) |
| Withdrawal without betting the deposit | Requesting a withdrawal | Flag when stakes since the last deposit are below 100% of it |
| Many accounts from one network | Registering | Flag above 5 new accounts per network address in 24 h |
| Same promotion claimed on one network | Claiming an offer | Flag |

Many people in Zimbabwe share one mobile-network address, so the two network rules are on **Flag** by default; switch them to Freeze only if you see abuse.

Each alert has two buttons: **Not fraud** closes it and unfreezes the player once no other freeze/suspend alert is open; **Fraud – suspend** suspends the account. Staff can also **Freeze/Unfreeze** any player from the Players list or the player page. Every decision is in the audit log.

## Free bets (admin → Free bets)

- A free bet is a stake paid by BetProStar. It must be used in full on one ticket, with total odds at or above its minimum, before it expires.
- **If it wins**, the player receives all of the net winnings (gross − stake). The stake is not paid. BetProStar takes no commission from winnings.
- **If the ticket is voided**, the free bet becomes available again, or expired if its date has passed.
- Free-bet tickets earn agents no commission.
- Free bets come only from promotions, with the same rules for every customer. Staff cannot give one to a chosen player; they can cancel an unused one.

## Agent competitions (admin → Agent competitions)

- Each competition measures agents on one of four metrics between a start and an end: new sign-ups, customers making a first deposit, customer deposits ($) or customer stakes ($, real money only).
- Up to 5 levels, each with a target and a bonus.
- When an agent reaches a level, the bonus is added to their commission as a `competition_bonus` (checked every 10 minutes, or with **Check now**).
- Agents see their progress, the next target and an anonymous leaderboard on their dashboard. Staff see names on the standings page.
