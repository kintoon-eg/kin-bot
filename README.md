# KIN BOT

A small WhatsApp bot. Two commands:

- `.اوامر` replies with the command list.
- `.تحميل <link>` downloads the video behind a TikTok, YouTube or Instagram link and sends it back.

Node only, no dependencies, no browser, no database. It fits a 512 MB free host.

## Limits that come with the free route

These are plain facts, not bugs. Read them before setting expectations.

- The bot's number is Meta's test number, not his. Only five phone numbers can ever talk to it, the ones added in API Setup, and the sender shows up as a foreign number with no business name.
- Meta allows 1,000 free service messages per business number each month, and every reply the bot sends counts as one. At two or three replies per download that is roughly 250 to 300 downloads a month. After that, WhatsApp stops delivering the bot's replies until the 1st of the next month. Nothing is charged, because there is no payment method on the account.
- Video is capped at 16 MB by WhatsApp. TikTok clips and Reels fit; most YouTube videos do not.
- The free host sleeps after 15 minutes of quiet, so the first reply after a gap can take a minute.

## What it does not do

- It cannot send a video larger than 16 MB. WhatsApp's Cloud API accepts video only as mp4 or 3gp up to 16 MB, and does not accept video as a document (documents are limited to txt, doc/docx, xls/xlsx, ppt/pptx, pdf). The bot tries smaller formats first and refuses politely when even the smallest is too big.
- It does not re-encode video. A 0.1 CPU free host cannot. ffmpeg is in the image only so yt-dlp can copy two tracks into one mp4.
- It does not keep state. No database, no history, nothing to back up. Duplicate webhooks are ignored in memory for the life of the process.

## Files

```
server.js            HTTP server, webhook verification, dispatch
src/config.js        environment variables, allowed numbers
src/whatsapp.js      Cloud API calls: text, media upload, video
src/downloader.js    yt-dlp attempts, size caps, error classification
src/commands.js      Arabic command parsing and URL detection
src/messages.js      every reply the bot can send (edit the wording here)
src/queue.js         concurrency limiter
test/                unit and webhook tests, run with npm test
Dockerfile           node 22 + pinned yt-dlp + ffmpeg
```

## Before you start

You need:

1. A Facebook account.
2. An email address for GitHub and Render (free to create).
3. Nothing else. No card at any step.

## Step 1: Meta app and the free test number

1. Go to developers.facebook.com, register as a developer, then My Apps, Create App.
2. Choose the business type, then add the **WhatsApp** product.
3. When Meta asks for a business portfolio, let it create one.
4. Open **WhatsApp > API Setup**. Meta has already created:
   - a test phone number and its **Phone Number ID**
   - a test WhatsApp Business Account
   - a temporary token that expires in about 24 hours
5. Copy the Phone Number ID. You will need it for `PHONE_NUMBER_ID`.

## Step 2: Add the recipient

The test number can only message numbers you add, up to five.

1. On **API Setup**, in the To field, choose **Manage phone number list**.
2. Add the number that will use the bot, in international form with the plus sign, for example `+201125649962`.
3. A code arrives in WhatsApp on that phone. Enter it.
4. Repeat for anyone else who should be able to use the bot.

Only these numbers can talk to the bot. The bot also ignores anyone not listed in `ALLOWED_NUMBERS`.

## Step 3: A token that does not expire

The token on API Setup dies after a day. Make a permanent one:

1. In the app dashboard, open **Business Settings > Users > System Users**, add a system user (admin).
2. Assign the app and the WhatsApp account to that system user.
3. Generate a token with `whatsapp_business_messaging` and `whatsapp_business_management`.
4. Copy it once. That is `WHATSAPP_TOKEN`.

## Step 4: Put the code on GitHub

Create a private repository and push this folder. Do not commit `.env`.

```bash
git init
git add .
git commit -m "KIN BOT"
git remote add origin https://github.com/<you>/kin-bot.git
git push -u origin main
```

## Step 5: Deploy on Render, free

1. Sign up at render.com with the GitHub account. No card is asked for.
2. **New > Web Service**, pick the repository.
3. Language: **Docker**. Instance type: **Free**.
4. Add environment variables:

   | Key | Value |
   | --- | --- |
   | `WHATSAPP_TOKEN` | the system user token from step 3 |
   | `PHONE_NUMBER_ID` | from step 1 |
   | `VERIFY_TOKEN` | any random string you invent, keep it |
   | `ALLOWED_NUMBERS` | `201125649962` (digits only, comma separated) |
   | `GRAPH_VERSION` | `v26.0` unless Meta's API Setup shows a newer one |

5. Deploy. Wait for the log line `KIN BOT listening on port 3000`.
6. Copy the service URL, something like `https://kin-bot-xxxx.onrender.com`.
7. Check it: open `https://kin-bot-xxxx.onrender.com/health` in a browser. It should say `ok`.

Free Render services spin down after 15 minutes without traffic and wake in about a minute. Meta retries failed webhooks for up to 7 days, so a sleeping service means a slow first reply, not a lost command.

## Step 6: Point Meta at the webhook

1. App dashboard > **WhatsApp > Configuration > Webhook**, Edit.
2. Callback URL: `https://kin-bot-xxxx.onrender.com/webhook`
3. Verify token: the same string as `VERIFY_TOKEN`.
4. Click Verify and save. Meta calls the URL once and expects the challenge back.
5. In **Webhook fields**, subscribe to **messages**.

If verification fails, the token does not match, or the service was asleep. Open `/health` first to wake it, then verify again.

## Step 7: Switch the app to Live

Development mode does not deliver every webhook. Before switching, fill in **App settings > Basic**: display name, contact email, app icon, privacy policy URL, terms of service URL, category. The privacy and terms pages must load publicly and return 200. A GitHub Pages file works.

Then flip **App mode** from Development to Live. No App Review and no business verification are needed for your own WhatsApp account.

## Step 8: Try it

From the allowed phone, send `.اوامر` to the test number. The first reply can take a minute if the service was asleep.

## Changing the command list

- The words people type: `src/commands.js`.
- What the bot answers: `src/messages.js`.

Both are plain strings. Add a command by matching its word in `parseCommand` and adding its reply in `messages.js`.

## Troubleshooting

| What you see | What it means |
| --- | --- |
| Error 131030 | That number is not on the test number's allowed list. Add and confirm it in API Setup. |
| Error 131047 | More than 24 hours passed since the user's last message, so WhatsApp will not carry a free-form reply. Send any message to the bot to reopen the window. |
| Error 190 | The token expired. Use the system user token from step 3. |
| The bot never replies | The webhook is not verified, the `messages` field is not subscribed, the app is still in Development, or the service is asleep. Check `/health`. |
| "الموقع رفض التحميل" | YouTube refused the server's IP. Normal on free hosts. TikTok links usually still work. |
| Every YouTube link fails | Update yt-dlp: change `YTDLP_VERSION` in the Dockerfile to the newest release from github.com/yt-dlp/yt-dlp/releases and redeploy. |
| "الفيديو أكبر من 16 ميجا" | The video has no format small enough. Ask for a shorter clip. |

## Keeping yt-dlp current

The Dockerfile pins a version on purpose: a broken release should not reach production silently. When downloads start failing, bump `ARG YTDLP_VERSION` and redeploy. That is the single most common maintenance task for this bot.

## If YouTube keeps refusing

Mount a `cookies.txt` exported from a logged-in browser and set `YTDLP_COOKIES_FILE` to its path. Cookies expire within days, and using them puts that account at some risk, so treat this as a last resort.

## Privacy and safety

- The bot only answers numbers in `ALLOWED_NUMBERS`. Everyone else is ignored and logged with a masked number.
- Tokens live in environment variables, never in the repository.
- Downloading from YouTube, TikTok and Instagram breaks those platforms' terms of service. It is fine for personal use in practice, but the bot can stop working at any time and the host's IP will get blocked first.

---

# Route 2: linked device (Baileys)

This build runs the same bot as a **linked device** on his own WhatsApp number, the
way WhatsApp Web works. His WhatsApp Business app, his account, his chats and his
groups stay exactly as they are: nothing is deleted, nothing is re-registered, and
he scans a QR once.

Read this before choosing it.

## The risk, plainly

- WhatsApp's Messaging Guidelines (updated 23 September 2026) list "use of
  unofficial clients" and automation as adversarial behaviour, and the Terms of
  Service forbid reverse engineering and non-personal use without permission.
- In practice WhatsApp disconnects these sessions with a message saying an
  unofficial integration was detected, and it can ban the number permanently.
  There is no appeal and no support channel.
- The number at risk is his main WhatsApp. If it is banned, he loses his chats,
  his groups and his business profile with it.
- The session can be cut at any time, without warning and without a code change
  on our side. This is not a stable foundation, it is a working one today.

If any of that is not acceptable, use route 1 instead.

## What is different from route 1

| | Route 1 (Cloud API) | Route 2 (linked device) |
| --- | --- | --- |
| Number | Meta's test number, or a spare SIM | His own number, as a linked device |
| Groups | Not possible for him (OBA, 8 people) | Any group he adds it to, including 50 people |
| Video | 16 MB, no document fallback | 64 MB video, 100 MB as a document |
| Cost | Free, 1,000 replies a month | Free, no message limit |
| Ban risk | None | Real, see above |
| Chats | Untouched | Untouched |
| Setup | Meta app, token, webhook | Scan one QR |

## Files

```
baileys.js              entry: connection, QR/pairing code, status server
src/baileys-client.js   socket, reconnect, sends (text, image, file)
src/handler.js          all message rules: DMs, groups, limits, menu
src/session-store.js    encrypted session copy in Upstash Redis
src/rate-limit.js       per-user limits
src/menu.js             the ".اوامر" layout, all wording in one place
src/message-text.js     reading text out of Baileys messages
assets/menu.mp4         the menu header (his character animation), sent untouched
```

The downloader, the Arabic copy, the command parser and the queue are shared with
route 1.

## Setup

### 1. A free session store

A free host wipes its disk when it sleeps, so the session has to live somewhere
else or every restart needs a new QR.

1. Create an account at console.upstash.com. Free tier, no card, 250 MB and 500K
   commands a month, which is far more than this bot uses.
2. Create a Redis database, open its REST API section.
3. Copy `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN`.
4. Invent `SESSION_SECRET`, at least 16 characters. It encrypts the session before
   it is stored. Lose it and the stored session is unreadable.

If the store is unreachable the bot keeps running and keeps answering; it just
cannot restore the session after a restart, so it asks for a new QR. That is the
only thing a store outage costs.

### 2. Deploy on Render, free

Fastest: New > **Blueprint** > the repository. `render.yaml` already names the
right Dockerfile, the free plan and the four variables, so Render only asks for
the two Upstash values.

By hand instead:

1. Push this repository to GitHub.
2. New > Web Service > the repository > Language **Docker**.
3. Set the Dockerfile path to `Dockerfile.baileys`. The default `Dockerfile` builds
   the Cloud API app, which will crash here without Meta's variables.
4. Instance type **Free**.
5. Environment variables from `.env.example.baileys`: the two Upstash values,
   `SESSION_SECRET`, and `PAIR_TOKEN` (any random string you invent).
6. Deploy and watch the logs.

### 3. Keep it awake

A free Render service spins down after 15 minutes with no inbound traffic, and a
sleeping bot receives nothing. Point a free monitor at `https://<service>.onrender.com/health`
every 5 minutes (cron-job.org or UptimeRobot, both free and no card). Without this
the bot is only awake for a few minutes after someone talks to it.

Free instance hours are 750 a month per workspace. One service running around the
clock uses about 730, so do not run a second free service in the same workspace.

### 4. Pair

Two ways, pick one.

**Pairing code (easier on a server).** Set `PAIR_PHONE` to his number in
international form, digits only, for example `22361572133`. The logs print an
8-character code. On his phone: WhatsApp > Linked devices > Link a device > Link
with phone number, then type the code.

**QR.** Leave `PAIR_PHONE` empty. The logs print the QR as text. If the log view
mangles it, open
`https://<service>.onrender.com/qr?key=<PAIR_TOKEN>` in a browser and scan that.
`/pair?key=<PAIR_TOKEN>` shows the pairing code, `/status?key=<PAIR_TOKEN>` shows
whether it is connected. Without `PAIR_TOKEN` those pages are disabled, because
anyone holding the QR can link a device to the account.

After pairing, the session is saved to Upstash and a restart reconnects on its own.

### 5. Put it in the group

Add the number as a member of the group. A linked device receives every message in
a group it belongs to, so there is no privacy mode to switch off and no admin
rights needed. To limit it to particular groups, list their JIDs in
`ALLOWED_GROUPS`; empty means any group it is in.

## How it behaves in a group

- Only the explicit commands count. `.اوامر` and `.تحميل <link>` are answered; a
  link someone pastes with no command is left alone.
- Ordinary chatter is ignored completely.
- The menu greets the group by its name.
- One download at a time per chat, and a hard per-user limit: 3 downloads per 10
  minutes and 20 a day by default. The person is told once, not on every attempt.
- The bot never starts a conversation. Every message it sends is a reply in the
  chat that asked.

## When the session dies

- **Disconnected but not logged out.** It reconnects by itself with backoff.
- **Logged out** (WhatsApp removed the device, or the number was banned). The bot
  deletes the stored session and says so in the logs. To re-pair: remove the auth
  directory (`AUTH_DIR`, default `/tmp/kinbot-auth`) by redeploying, then pair
  again as in step 3. If the number is banned, re-pairing will not help; that
  number is gone.

## Honest limits

- 64 MB per video, 100 MB per document. Bigger is refused with a readable message.
- Telegram's sibling build aside, a free host still means a slow first reply after
  a quiet period.
- YouTube blocks datacenter IPs, so the "الموقع رفض التحميل" reply will appear and
  TikTok will be the reliable one.
- Fifty people sharing one number share one IP reputation and one ban risk.
- `.صور <كلمة>` gets its pictures from Openverse (`api.openverse.org`), which needs
  no key and indexes Creative Commons work. Its anonymous allowance is 100
  requests a minute and 1000 a day; past that the command answers "حصلت مشكلة"
  until the allowance refills. Search quality follows its index: Arabic words with
  a lot of Creative Commons photos (قطة، انمي، بحر) return good pictures, rare
  words can return nothing.
- `.بينتريست <link>` reads one pin page and sends its `og:image`. Pinterest search
  is not available: the search page is rendered by JavaScript and the search
  endpoint refuses plain requests, so only single pin links work.
