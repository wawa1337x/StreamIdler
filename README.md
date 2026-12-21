# StreamIdler for Sunbird

> ⚠️ **Vibecoded + unofficial.** Written with AI. Streaming-badge tools can get your account warned or banned. Use an account you can afford to lose.

A port of the **StreamIdler** plugin from [cordmuffin](https://github.com/LostMorality/cordmuffin/tree/main/custom-creations/streamIdler) (Equicord, Discord Stable) to **Discord Phoenix**, as a [Sunbird](https://github.com/sunbird-tools/sunbird) plugin.

The Equicord version runs a hidden second Discord account and streams to it by itself. A Sunbird plugin can't open windows, log in accounts, join calls or start Go Live, so this one does the part that can be done from a plugin: **you** run the stream to your own second account, and StreamIdler keeps the books, nags you at the right moments and checks what makes Streaming badge hours disappear.

## What it does

- Follows your Go Live to your partner account (your second account) and counts only the time it was really being watched: you're live, the call is just you two, and the partner is among the viewers
- Reminds you to end Go Live and start it again every 30 minutes to 4 hours (you pick), because Discord adds the time to the badge from the report a client sends **when a stream ends**
- Reminds you to mute your mic, and tells you when nothing has counted for 15 minutes or when a stream ended and no report was seen leaving
- Checks what holds Streaming badge hours back: both privacy toggles (*Use data to improve Discord*, *Use data to personalize my Discord experience*), whether Sunbird's bundled **No Telemetry** plugin is dropping analytics (it's on by default), and whether Discord answers analytics at all
- Shows Discord's own badge count (for example "12 hours streamed to others"), the last stream reports it saw and what Discord answered to each
- **Allow tracking for the badge** button: turns the two privacy toggles on, but only after you confirm
- Status panel above the account row (desktop), a StreamIdler header button, and `/streamidler`. The status box has **Check tracking and badge** and, once Add Streaming Time is switched on, **Start job** (with the *Hours to add* setting) or **Stop job**
- Optional **Add Streaming Time**: raises the length of your own stream report. That is a made-up number, see the warning below. Off by default, behind two switches
- Optional **Friends mode** for Add Streaming Time: it works on your own Go Live in any call while anyone watches it, with no second account. See [Friends mode](#friends-mode)
- Tells you once, after its first start, that it is free and where the real copy lives (people sell plugins like this one). `/streamidler about` shows it again

## What it can't do

| The Equicord version | Here |
|---|---|
| Logs in a second account and runs it hidden | Not possible in a plugin. Keep the second account on another device or in a browser |
| Calls your second account, goes live, restarts the stream by itself | Not possible. You do it, StreamIdler tells you when |
| Streams its own small window, shows a game name, AFK black screen, keeps the PC awake, mutes sounds | Not possible (no window, DOM or native access) |
| Fixes itself when the stream or an account drops | It only notices and tells you |
| Friends mode: **Quick restart** stops and starts your Go Live for you, and a box at the top of Discord offers *Restart now* | Not possible, a plugin can't end or start Go Live. It asks once per Go Live (a notification and the panel) and offers *Remind me later* and *Dismiss* |
| Call widget, settings panels, floating job box | A user panel (desktop), header button, status sheets and `/streamidler` |

Details of what happened to each module are in [docs/porting-notes.md](docs/porting-notes.md).

## Install

Option 1 (auto-updates): Settings → Sunbird → add a plugin repository:

```
YOUR-USER/StreamIdler
```

Option 2: install from URL:

```
https://raw.githubusercontent.com/YOUR-USER/StreamIdler/main/stream-idler.js
```

Option 3: download `stream-idler.js` from the [latest release](https://github.com/YOUR-USER/StreamIdler/releases/latest) and install from file.

Then: turn it on → open its settings → paste your **partner account ID** (Developer Mode, right-click the account, Copy User ID; not needed in Friends mode) → turn on **I understand the risk** → press **Check tracking and badge**.

If the check says analytics requests don't get out, turn off Sunbird's bundled **No Telemetry** plugin. While it's on, Discord never receives the stream reports and no hours count, farmed or real.

## A session

1. The account shown in Phoenix is the streamer. The partner account is logged in somewhere else.
2. Call the partner, start Go Live, and have the partner join the call and watch the stream (it can be muted and deafened).
3. StreamIdler's status shows `Farm: counting (your partner is watching)`. If the call has anyone else in it, or the partner stops watching, it says so and stops counting.
4. Every hour (or the interval you chose) a notice asks you to end Go Live and start it again, so Discord gets the report. `/streamidler status` then shows the report it saw leave and Discord's answer.
5. The badge doesn't move right away: Discord adds the hours on its own schedule, which can be a few hours or most of a day, so judge it the next day. `/streamidler badge` reads it.

## Permissions

- `discord`: reads your privacy settings (`/users/@me/consent`) and badge list (`/users/<you>/badges`); turns the privacy toggles on only after you confirm; watches the app's own analytics requests (`POST /science`) and their answers. It rewrites one only while an Add Streaming Time job runs, and sends one of its own only with the experimental resend switch on
- `gateway`: voice and stream events, to see who is in your call and who watches

No `http` permission: nothing leaves your account's own Discord session, and there is no other server involved.

Nothing talks to Discord on its own until **I understand the risk** is on. Before that StreamIdler only watches events, apart from the reads you ask for with the **Check** button or `/streamidler check`.

## Settings

| Setting | Default | What it does |
|---|---|---|
| I understand the risk | off | Turns on the hourly privacy and badge reads and makes Add Streaming Time possible |
| Partner account ID | empty | The second account that watches your Go Live. Not needed in Friends mode |
| Report every | every hour | How often to remind you to end and restart Go Live (30 min, 1 h, 2 h, 4 h, or never) |
| Restart reminders / Problem notices / Mic reminder | on | The three kinds of notices |
| Check tracking and badge, Allow tracking for the badge, Show status, Reset counters | | Buttons |
| Allow Add Streaming Time | off | Second switch for the dangerous part |
| Hours to add | 12 | Size of a new job, 1 to 9999. The status box's **Start job** uses it too |
| Friends mode | off | Add Streaming Time on your own Go Live in any call while anyone watches it, with no partner account ([details](#friends-mode)) |
| Experimental: send the saved report again | off | Re-sends your last real report each hour instead of asking you to restart Go Live |
| Skip the farm check | off | Also raises streams that don't look like a call with only you and your partner |
| Start job, Stop job, Show send log, Clear send log | | Buttons. The status box has Start job and Stop job as well |
| Log analytics event names | off | Counts event type names (names only) for `/streamidler probe` |
| Probe | | Lists which call, stream and analytics hooks this Phoenix build offers |

## Commands

```
/streamidler status                what StreamIdler sees
/streamidler check                 read your privacy settings and Streaming badge
/streamidler fix                   turn on the privacy settings the badge needs (asks first)
/streamidler badge                 Discord's own count for the Streaming badge
/streamidler probe                 which hooks this Phoenix offers
/streamidler log                   the Add Streaming Time send log
/streamidler addtime start [hours] | stop | status | clear
/streamidler restart [later [minutes] | dismiss | cancel]
                                   Friends mode: is a restart needed, remind me later, hide it, cancel the reminder
/streamidler about                 that StreamIdler is free, who makes it, its official GitHub page
```

`/streamidler` on its own (and the header button) opens the status box.

## Add Streaming Time

> ⚠️ **This sends numbers that did not happen.** Once per UTC hour it changes the `duration` of the stream report your own client is about to send to Discord, up to just under 12 hours (Discord credits nothing for a report of 12 hours or more). The original plugin's own README calls this "the kind of thing Discord bans for", and it is. Only use it on an account you are fine losing.

How it is held back:

- Two switches (**I understand the risk** and **Allow Add Streaming Time**), a partner account (or Friends mode), a confirmation dialog, and a running job. Without a job nothing is ever changed
- Only the **streamer report of the displayed account** is touched, never a viewer's, and only if it came from a stream that looked like the farm: a call with only you and your partner, nobody else watching, the partner watching, and at least one viewer. A report that leaves just after that stream ended still counts, but not when a new Go Live with other people in the call is up by then. **Skip the farm check** lifts that. With **Friends mode** on the rule is a different one, see below
- At most one send per UTC hour (that's all Discord counts), away from the edges of the hour, and a failed send is retried once. A send only counts toward the job when Discord answered it with a 2xx, or when analytics are visibly being answered and no answer for that one was seen
- Reports with numbers too big to rewrite safely, or whose duration or viewer count isn't a plain number, are left alone
- The real report of an eligible stream is kept for the resend even when its hour already had its send (that one isn't raised twice), so a later hour sends the newest real report
- A send marked as answered 2xx in the log means Discord accepted it. When the badge catches up is up to Discord, and can take most of a day

The experimental **send the saved report again** switch builds and sends the request itself, from the last analytics envelope it saw, instead of asking you to restart Go Live every hour. Whether Discord credits such a replay has not been verified against a real Discord. It only runs while analytics are visibly being answered, so it can't get around No Telemetry.

## Friends mode

Add Streaming Time without a second account. Turn on **Friends mode**, start a job, then go live in any call and have someone watch. The rules are the farm version's: one send per UTC hour, in minutes 4 to 53, once you've been live for a minute with someone watching. Your friend doesn't need StreamIdler or anything else, they just watch.

> ⚠️ **Friends mode swaps the farm check for "someone is watching your own Go Live".** While a job runs, every Go Live of yours with a viewer, in a call of any size, can have its report raised. Stop the job (or turn Friends mode off) when you stream for real.

- The partner account isn't needed, and the mic reminder is skipped (with friends the mic is meant to be open)
- Counting and the status say `Friends:` instead of `Farm:`, and any watcher counts
- A stream that ends qualifies when someone was seen watching it in the ten minutes before it ended, because a friend may leave a moment before you end the stream. (The farm's partner has to be watching until the end.) The report's own viewer count still has to be at least 1
- Turning Friends mode off during a job hands the job back to the farm rules, and turning it on takes it back
- Without the experimental resend, every hour's send needs a stream that was ended and started again inside the window, as with the farm. With it, the saved report is sent again each hour and a restart is only needed about every 5 hours, when that report gets too old (it works for about 5 and a half hours)
- **A plugin can't stop or start Go Live, so the original's Quick restart doesn't exist here.** StreamIdler asks instead, and your friend may need to click **Watch** again afterwards:
  - One notification per Go Live when a restart is needed (a friend leaving and coming back doesn't send another one), no repeating nudges
  - The panel (desktop) turns into **restart needed** with **Remind me later** (15 min, 30 min, 1 hour or 2 hours; one notification then), **Dismiss** (hides it until your next Go Live) and **Status**. With the resend on it says until when time keeps being added, for example `Time stops being added at 14:40 UTC unless you end Go Live and start it again`
  - The same from commands: `/streamidler restart`, `/streamidler restart later [minutes]` (1 to 480, 30 by default), `/streamidler restart dismiss`, `/streamidler restart cancel`
  - Ending Go Live takes a pending reminder with it, and a just-done restart isn't asked for again until its report has been kept
  - These prompts live in memory only, so a Discord restart starts them over

## Troubleshooting

- **"Farm: no Go Live running" while you are live**: this Phoenix build may not offer the stream events. `/streamidler probe` lists the hooks it found; attach its output to an issue
- **"Analytics: 0 requests seen"** after a while: the bundled No Telemetry plugin is on, or this build doesn't send analytics the way Discord's desktop client does
- **Someone was already in the call when you turned StreamIdler on**: it only learns who is where from events it sees afterwards, so it can't know about them. Turn it on before you join the call, or leave and rejoin
- **The badge doesn't move**: Discord adds the hours on its own schedule, which can take most of a day. Give it a full day. If it still doesn't move, run **Check tracking and badge**: it names the first thing that is wrong

## Development

```
npm ci
npm run check     # typecheck, build, tests
```

- `src/` is TypeScript, bundled by esbuild into one plugin file, `stream-idler.js`, which is committed so the raw-URL install works. `npm run build:check` fails if it is out of date
- `npm run typecheck` downloads Sunbird's `phoenix.d.ts` (pinned in `tools/fetch-types.mjs`) and checks `src/` against the real plugin API
- `npm test` runs the bundle in a mock Sunbird runtime (`test/run.mjs`: fake clock, Discord and analytics channel, about 90 scenarios) and then in a real QuickJS engine (`test/quickjs.mjs`)
- A release is a tag `v<version>` (matching `package.json`): the workflow attaches `stream-idler.js` and `external.json`, which is what **Option 1** reads
- Before publishing, replace `YOUR-USER` everywhere, `package.json`'s `repository` included: the free notice shows that address. Then run `npm run build` and commit the new `stream-idler.js`, or `npm run build:check` (and the release) fails. Until then the notice only names the original's page

## Credits and license

Port of **StreamIdler** from [cordmuffin](https://github.com/LostMorality/cordmuffin) by LostMorality and the cordmuffin contributors. Thanks to the [Sunbird](https://github.com/sunbird-tools/sunbird) authors, and to pyoid's [sunbird-questify-completer](https://github.com/pyoid/sunbird-questify-completer) for the layout this repo follows.

GPL-3.0-or-later, like the original. See [LICENSE](LICENSE).

Not affiliated with Discord, Sunbird or Equicord. Bugs → GitHub issues.
