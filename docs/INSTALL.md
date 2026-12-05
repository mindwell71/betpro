# Install BetProStar: the simple guide

No experience needed. You will copy and paste a few lines and answer 2 questions.
It takes about **30 minutes**, most of it waiting.

**You need:**
- your Contabo VPS with **Ubuntu 24.04** and at least **4 GB of memory** (8 GB recommended): its **IP address** and
  **root password** (in the Contabo email or customer panel). Nothing else needs setting up at Contabo: the
  installer adds the firewall, swap memory, Docker and HTTPS. If you chose another system when ordering, use
  **Reinstall** in the Contabo customer panel and pick Ubuntu 24.04 first;
- your **domain** (for example `betprostar.com`) and access to the company where you bought it;
- **Termius** on your phone or computer.

---

## Stage 1 — Point your domain at the server (5 minutes, then wait)

1. Log in to the company where you bought your domain (Namecheap, GoDaddy, etc.).
2. Open **DNS settings** for your domain.
3. Add these **2 records** (type **A**, value = your VPS IP address):

   | Type | Name / Host | Value |
   | --- | --- | --- |
   | A | `@` | your VPS IP |
   | A | `www` | your VPS IP |

4. **Delete** any other record for `@` or `www` that points somewhere else: old **A** records, a **CNAME** for `www`
   and every **AAAA** record (Hostinger adds these for its parking page; leaving them makes Google and some phones
   open the parking page instead of your site). Keep **MX/TXT** (email) records.
5. Save. It can take **10–60 minutes** to start working. Carry on with Stage 2 meanwhile.

---

## Stage 2 — Connect to the server with Termius (2 minutes)

1. In Termius tap **New Host**.
2. **Address:** your VPS IP. **Username:** `root`. **Password:** your root password.
3. Save and tap the host to connect. You now see a black screen with a blinking cursor. That is where you paste commands.

> Tip: to paste in Termius, long-press (phone) or right-click (computer). Press **Enter** after each command.

---

## Stage 3 — Install BetProStar (one command, then wait 15–25 minutes)

Paste this whole line and press Enter:

```bash
apt-get update && apt-get install -y git && git clone https://github.com/mindwell71/betpro.git /opt/betprostar && sudo bash /opt/betprostar/scripts/install.sh
```

It asks you **2 questions**:

1. **Your website domain** → type it without `www`, e.g. `betprostar.com`, then Enter.
2. **Your email** → this becomes your admin login, then Enter.

Then it does everything by itself: updates, firewall, Docker, the website, HTTPS (the padlock), your owner account and nightly backups. Lots of text scrolls past; that is normal.

At the end you see a green **"BetProStar is installed!"** and a box like this:

```
Admin account ready: you@example.com (owner)
Temporary password:  Kq7…
```

**Write the password down now.** It is shown only once.

> If it says *"HTTPS is not on yet because your domain does not point to this server"*: your Stage 1 records
> are not active yet. Wait 30 minutes, then run just this:
> ```bash
> sudo bash /opt/betprostar/scripts/install.sh
> ```
> (Same 2 questions; press Enter to keep your answers. Nothing is lost.)

---

## Stage 4 — Open your admin panel and add your keys (10 minutes)

1. On your phone or computer open **https://yourdomain.com/admin** (use your domain, e.g. https://betprostar.com/admin).
2. Sign in with your email and the temporary password. Go to **My account** and choose a new password.
3. Open **Keys & integrations** and fill in:
   - **API-Football**: paste your key (from dashboard.api-football.com) → **Save** → **Test connection**.
     Matches appear on your site within a few minutes.
   - **SMS**: for Zimbabwe choose **SMSPoP** (smspop.co.zw: Econet and NetOne): apply for a sender ID such as
     BETPROSTAR (Econet and NetOne each approve it, up to 7 working days), buy credits with EcoCash, then
     *API Tokens → Generate New Token* and enter the token and sender ID. Other choices: **Africa's Talking**,
     **Beem Africa** or Twilio. Fill in the fields → **Save** → send a
     test SMS to your own phone. *Players cannot register until this works.* For Beem with Zimbabwe numbers, ask
     Beem (support@beem.africa) to turn on **Multicountry SMS**, then enter its username, password and your
     approved sender ID (the default "INFO" no longer works).
   - **Push notifications**: type `mailto:` followed by your email (e.g. `mailto:you@example.com`) →
     **Generate keys**.
   - **Payments: Paynow** (deposits with EcoCash, OneMoney, InnBucks and Visa/Mastercard): log in to
     paynow.co.zw → **Settings → 3rd Party Integrations** → create a **USD** integration. Paste its
     **Integration ID**, **Integration Key** and your Paynow account email → **Save** → **Test connection**.
     Deposits are added to a player's balance only after Paynow confirms them as paid.
4. Open **Payments** in the admin menu whenever players ask to withdraw: send the money to their EcoCash
   number, then tap **Approve** (or **Reject** with a reason: the money goes back to their balance).
   Players are told withdrawals take 2 to 5 minutes, so check this page often.
5. Open **https://yourdomain.com** and register a player account with your own phone number to check
   that everything works.

🎉 **Done. BetProStar is live.**

---

## Optional: get found on Google (10 minutes)

The site already tells search engines everything they need (page titles and descriptions, a sitemap,
match details and a sharing picture). To get listed faster:

1. Open **search.google.com/search-console** and sign in with a Google account.
2. Choose **Domain**, type your domain (e.g. `betprostar.com`) and follow the steps: Google gives you a
   **TXT** record to add at your domain company (Hostinger: **DNS / Nameservers → DNS records → Add record →
   Type TXT, Name @**). Click **Verify** (it can take up to an hour).
3. In Search Console open **Sitemaps**, enter `https://betprostar.com/sitemap.xml` (your domain) and click
   **Submit**. That address is a sitemap index: Google then finds all the others by itself (pages, sports, matches
   per sport, live). You may also submit them one by one, e.g. `https://betprostar.com/sitemaps/matches-football.xml`.
   Never submit normal pages as sitemaps (Google says "appears to be an HTML page").
   To push a single page, use **URL inspection** instead.

New matches are added to the sitemap automatically. It takes Google a few days to a few weeks to show a new site.

## Later: updating to a new version

When new features are ready, connect with Termius (Stage 2) and paste:

```bash
sudo bash /opt/betprostar/scripts/update.sh
```

It saves a backup first, downloads the new version and restarts. Your players, money and settings are kept.

## If something goes wrong

- **The installer stopped with red text:** copy the last 30 lines and send them to me.
- **The site does not open:** check the 2 DNS records from Stage 1, wait 30 minutes, run the install command from
  Stage 3's tip box again.
- **A player forgot their password or changed number:** admin panel → **Players** → the player → **Account**:
  reset the password (leave it empty for a temporary one) or fix the phone number. **Log in as this player** shows
  you their account exactly as they see it (look-only, 30 minutes).
- **Forgot your admin password:** in Termius paste
  ```bash
  cd /opt/betprostar && docker compose -f docker-compose.prod.yml --env-file .env.production exec api node dist/cli/create-admin.js you@example.com owner
  ```
  (use your email). It prints a new temporary password.

**Never share** the file `/opt/betprostar/.env.production`: it holds your passwords. Backups are saved every night in
`/root/betprostar-backups`.

All commands in one list: [COMMANDS.md](COMMANDS.md). For technical details see [DEPLOYMENT.md](DEPLOYMENT.md).
