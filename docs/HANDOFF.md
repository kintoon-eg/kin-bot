# KIN BOT: handoff for whoever runs it next

Written 11 Dec 2026, when the bot changed hands between builder agents. Read this
first, then the code. It is the map, not the manual: `src/commands.js` is the
source of truth for what the bot answers.

## What runs where

- Repo: `github.com/kintoon-eg/kin-bot`, branch `main`, Docker build from
  the root `Dockerfile` (the linked-device build; the Cloud API one is `Dockerfile.cloud-api`).
- Host: Render free web service `kin-bot`, id `srv-dcdik1mk1f9s738n2kr0`, region
  Frankfurt, `https://kin-bot-3tv9.onrender.com`.
- WhatsApp: a linked device on Kin's own number (`+201125649962`). The bot's
  session lives in Upstash Redis, encrypted with `SESSION_SECRET`, so a restart
  does not need a new QR. **Never delete the session**; losing it means Kin has
  to link the phone again.
- Free plan facts: the instance sleeps after ~15 minutes of no traffic, so the
  first reply after a quiet spell can take a minute. Only this one service fits
  on the free plan.

## Deploy recipe

1. Edit and commit in a clone of the repo.
2. Push: `GIT_SSH_COMMAND="ssh -i <deploy-key> -o IdentitiesOnly=yes" git push git@github.com:kintoon-eg/kin-bot.git HEAD:main`
   The deploy key is a write-enabled deploy key on that one repo only.
3. Render does **not** auto-deploy: open the service and press **Manual Deploy**
   (or save any env var, which deploys too).
4. Verify from the logs, not from hope: a healthy boot prints
   `session restored from store: N files`, then `connected to WhatsApp`, and
   `KIN BOT (linked device) status server on port 10000`.

## Environment flags

Every capability sits behind its own flag. Set them in the Render dashboard.

| Key | Meaning |
| --- | --- |
| `AI_ENABLED` | `0` turns the free-chat AI reply off. Kin wants it off; the bot is commands-only. |
| `VOICE_ENABLED`, `VOICE_REPLY_ENABLED` | Incoming voice notes / voice replies. Both `0`. |
| `AI_SELFTEST` | Token for the guarded test routes below. Absent means those routes 404. |
| `PAIR_TOKEN` | Token for `/status`, `/qr`, `/pair`. |
| `MENU_MEDIA_PATH` | `assets/menu.mp4`, the video the menu goes out with. |
| `SESSION_SECRET`, `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN` | Session store. Losing these loses the WhatsApp session. |

## Test routes

- `GET /health` returns `ok`. Render's health check uses it; keep it.
- `GET /status?key=PAIR_TOKEN` returns `{connected, hasQr, pairCode, lastStatus}`.
- `POST /cmdtest?text=<command>` with header `x-selftest: <AI_SELFTEST>` runs the
  real handler on a synthetic message and returns what it sent. It sends to
  Kin's DM, so use it sparingly. Add `&self=1` to run it as if typed on the bot's
  own phone. Read the per-send `ok` field: a send that failed is reported with
  `ok:false` and its error, so "sent" in the response is not proof on its own.
- `POST /vstest?seconds=20` with the same header builds a voice sticker from
  `assets/menu.mp4` and sends it to Kin's DM.

## The voice sticker

`.ملصق صوتي` (reply to a video) sends an animated webp sticker plus the clip's own
audio as a separate opus voice message, because a WhatsApp sticker cannot carry
sound by itself. WhatsApp's limits are 500 KB per animated sticker and frames of
at least 8 ms; its sticker guidance says animation should stay under 10 seconds,
and the client in practice plays longer ones. The default is 15 seconds, which
fits at 320 px, 10 fps, webp quality 34 (about 480 KB on a busy clip). The
ladder has three bands by length: up to 12 s at quality 40, 13-17 s at 34, past
17 s at 8 fps and quality 28, each stepping down in size until the file fits.
The audio is cut to the animation length that was actually written, not to the
seconds requested, so the two end together. Changing the length
or the ladder means re-measuring the bytes, not guessing them.

## .صوت (text to a voice note)

`.صوت <text> .رجل` or `.صوت <text> .ست` replies with a real voice note. Engines
are tried in order in `src/ai/say.js`: Edge neural voices (ar-EG-ShakirNeural /
ar-EG-SalmaNeural, free, best Arabic, but the endpoint answers 403 to some
datacenter addresses), then Groq's Arabic model for ".ست" only (one voice, a
woman's), then Gemini's speech model (Charon / Kore). If none answers, the bot
says so in Arabic rather than sending a mismatched voice. `TTS_ENABLED=0` turns
the command off. Text is capped at 300 characters.

## Rules that come from Kin

- The menu in `src/menu.js` is his own design. Do not reformat, rewrap or
  "tidy" it. Change a line only when he asks for that line.
- Never claim a fix without evidence from the live logs or a rendered frame.
- Keep every capability behind its own env flag, and never print a key.
- Do not delete the WhatsApp session.
- Silence for anything that is not a command (11 Dec): no "مش فاهم الأمر" reply, in
  DMs or groups. A message that parses to no command is logged as
  `ignored: ...` and answered with nothing. That line never carries the message
  body: only the masked sender, the chat kind, the message shape, a character
  count and whether it began with a dot. Keep it that way; people write personal
  things to this number. Group welcome and goodbye are membership events and
  still fire.
- Commands typed on the bot's own phone are accepted in DMs, including the chat
  with itself: fromMe there is the owner, not the bot. They never run in groups,
  and only when the text is a real command, so a normal conversation from that
  phone is never answered. The loop guard lives in `src/baileys-client.js`: each
  send is recorded by id and text, an incoming fromMe message that matches a
  recent send is dropped as an echo, and fromMe handling is capped at six a
  minute as a backstop.

## Known issues that are not bugs

- `Error: No image processing library available` (level 40) on image sends: the
  image still goes out; the log line is Baileys failing to build a thumbnail.
- `SignalError: no sender key record` (`NO_SESSION`) on group messages right
  after a restart: the group's sender keys have not been redistributed yet. It
  settles as members post in the group.
- `conflict type=replaced` followed by `this session was replaced by another
  instance; not reconnecting`: the guard against the 440 loop. Leave it.
