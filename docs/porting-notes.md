# Porting notes

What happened to each part of cordmuffin's StreamIdler (Equicord, Discord Stable, 7,300 lines of TypeScript/React/Electron) when it was ported to a Sunbird plugin for Discord Phoenix.

A Sunbird plugin is one `.js` file running in QuickJS with a `phoenix` object. It has no DOM, no windows, no Electron, no `setTimeout` (it sleeps with `phoenix.sleep`), and it can only do what its declared permissions allow. This port asks for two: `discord` (REST calls as you, and hooks on the app's own requests) and `gateway` (events the client receives).

## Module by module

| Original | Fate | Where it went |
|---|---|---|
| `secondAccount.ts`, `viewerAgent.ts` (log in a second account, run it in a hidden window) | Dropped. A plugin can't open windows or sign accounts in | You keep the partner account on another device or in a browser; its ID is a setting |
| `native.ts` (Electron main-process helpers: window capture, click-through helper, folders), `keepAwake.ts`, `sounds.ts`, `layout.ts` | Dropped. No native access | |
| `stream.ts` (join the call, go live, reconnect, restart, 1,566 lines) | Reduced to its read-only half | `src/calls.ts` follows who is in which call and who watches which stream; `src/farm.ts` keeps the counters and the reminders |
| `afk.ts`, `profile.ts` (stream profile, game spoof), `CallWidget.tsx`, `StreamFarm.tsx` | Dropped or replaced | `src/ui.ts`: user panel (desktop), header button, status sheets; `src/commands.ts`: `/streamidler` |
| `index.tsx` (plugin definition and settings) | Ported | `src/index.ts`, `src/config.ts` (`phoenix.settings.define`) |
| `tracking.ts`, `TrackingWarning.tsx` (what the badge needs, warnings) | Ported | `src/tracking.ts`: consent reads and the confirmed fix, badge read, "analytics look blocked" checks |
| `toast.ts` | Ported | `src/notice.ts` |
| `addTime/raiser.ts`, `ledger.ts`, `job.ts`, `scheduler.ts`, `resend.ts`, `index.ts` | Ported, with a different hook point and extra guards | `src/addTime/*`, `src/science.ts` |
| `addTime/JobBox.tsx`, `Panel.tsx`, `AddStreamTime.tsx` (job box and panel) | Replaced | `/streamidler addtime …`, settings buttons, confirmation dialog, and **Start job** / **Stop job** in the status box (`showStatus()` in `src/ui.ts`) |
| `freeNotice.ts` (a one-time "cordmuffin is free" alert) | Ported | `src/freeNotice.ts`, see below |
| `addTime/friends.ts` (Friends mode: your own Go Live in any call, the restart prompt, Quick restart) | Partly ported | The "anyone watching your own Go Live" rule is `friendsMode()` in `src/farm.ts`; the restart prompt (state, reminders, one heads-up per Go Live) is in `src/addTime/scheduler.ts`. **Quick restart is dropped**: it stopped and started Go Live, which a plugin can't do |
| `addTime/RestartBox.tsx` (the box at the top of Discord: Restart now, Schedule, Dismiss) | Replaced | Panel lines and buttons (**Remind me later**, **Dismiss**) and one notification in `src/ui.ts` and `src/addTime/scheduler.ts`; `/streamidler restart …` in `src/commands.ts`. There is no *Restart now*, since the plugin can't restart the stream |

## The hook point changed

The original patched Discord's in-client analytics tracker. It could hold a `video_stream_ended` event, raise it and, for a later hour, replay it through the tracker.

Sunbird gives plugins `phoenix.discord.onRequest` and `onResponse` on the app's HTTP layer. So this port watches `POST /science`, finds `video_stream_ended` events in the batch, and rewrites the batch body in flight. Discord's answers don't name the request they answer, so they are matched to requests in the order they were sent (`src/science.ts`).

A plugin can't end Go Live, so where the original ended and restarted the farm's stream to get a fresh report each hour, this port asks you to do it (at most twice an hour; in Friends mode once per Go Live, see below). The experimental resend builds the `POST /science` request itself from the newest batch it saw (token kept in memory only, never logged or stored) and only runs while analytics are visibly being answered.

## Synced with the upstream changes of December 12 to 14, 2026

cordmuffin's StreamIdler got 16 commits for `custom-creations/streamIdler` after the first port (up to `8e2a141`), touching `addTime/{AddStreamTime.tsx, RestartBox.tsx, friends.ts, index.ts, job.ts, raiser.ts, scheduler.ts, styles.css}` and `index.tsx`. What each became here:

- **Friends mode** (`addTimeFriends`, off by default): Add Streaming Time on your own Go Live in any call while someone else watches, no second account. Ported as the rule "a Go Live of this account with any watcher counts as the farm" (`src/farm.ts`): any watcher counts, a call of any size is fine, no partner is needed to start a job (`whyNotStart`) or to count, and the mic reminder is skipped. The same view feeds the existing `farmWhy()` check, so a report that leaves just after such a stream ended still counts for ten minutes. As in the original, a stream that ends qualifies when someone was seen watching it in the ten minutes before (`onCallEnded`; the farm's partner has to be there until 20 seconds before the end)
- **The restart every ~5 hours.** The original restarted the stream itself ("Quick restart") or showed a box (*Restart now*, *Schedule*, *Dismiss*; one notification per Go Live). Here the plugin can only ask: `restartPrompt()` in `src/addTime/scheduler.ts` decides when a restart is needed (the next send has no saved report to use, or the saved one will be too old for it; without the experimental resend, a restart inside the send window), shows it in the panel and the status, notifies once per Go Live (the Go Live is told apart by stream key and the time it was first seen), and offers *Remind me later* (a notification at the chosen time; 15 min, 30 min, 1 h, 2 h from the panel, 1 to 480 min from the command) and *Dismiss* (until the next Go Live). The wait after a restart (the ended stream's report must be kept first) is `RESTART_SETTLE_MS`, two minutes as upstream, or until a streamer report has been seen. A failed resend in Friends mode is told once, right away, unless the prompt was dismissed. The periodic "Send window open" nudge is for the farm only
- **`raiser.ts`**: the check whether a report may be touched is now made by the caller, and the real report of an eligible stream is kept for the resend even when its hour already had its send (`raiseReport` in `src/addTime/raiser.ts`). Before, such a report was dropped and a later resend used an older one. Applies to the farm too
- **`job.ts`, `AddStreamTime.tsx`, README texts**: the badge delay is no longer promised as "1.5 to 3 hours" (Discord adds each send on its own schedule, which the original saw range from about 3 hours to over 10); the Done notice and the settings text say so, and the README says that a send answered 2xx means Discord accepted it
- **Not ported**: *Quick restart* and its `friendsRestart` setting (the plugin can't stop or start Go Live, so the behaviour is always "ask first"), the restart box's React UI and its CSS, `changeStreamProfile`/the farm window's role being kept in step with the job (`syncJobRole`: there is no hidden second account here), and the docs screenshots

Friends mode changes what may be raised: every Go Live of the account with a viewer, in any call, while a job runs. That is why it is its own switch, off by default, and why the job's confirmation dialog says so.

## Synced with the upstream change of December 19 to 20, 2026

cordmuffin's StreamIdler added `freeNotice.ts` (and one call to it at the start of `index.tsx`): once per install, an alert says that every cordmuffin plugin is made by nolifepops on Discord, is free and has never been sold, that anyone who paid was scammed, and that the only safe copy is the one on the official GitHub page. People sell these plugins and hand over a link to the free repo, so the notice is what tells a buyer. What it became here (`src/freeNotice.ts`):

- `DataStore` became `phoenix.storage` (key `notice.free`), `Alerts.show` became `phoenix.ui.choose` with the buttons *I understand* and *Official GitHub*, and `onceReady` became a short wait of eight seconds after the start, so the dialog doesn't land on an app that is still loading. The notice is marked as seen once the dialog was shown, however it was closed; if it couldn't be shown it comes again at the next start
- `VencordNative.openExternal` became `phoenix.ui.openUrl`, which Phoenix only has on desktop for now; elsewhere the link is copied with `phoenix.ui.copy` and a toast says so. The links are also written in the dialog's text
- The text follows the original's, but it names this port and the original, and doesn't say that nobody may sell the plugin (the GPL allows selling copies; the scam is the point). This port's address comes from `package.json` (`repository`) through a build-time constant, and is left out of the text while it still says `YOUR-USER`
- Not needed here: the global flag that stopped several cordmuffin plugins from each showing it, and the web-build check
- Added: `/streamidler about` shows the notice again (or prints it in the chat if no dialog can be shown), since a plugin can't easily clear its own storage to see it a second time

## Kept as it was

`MAX_CLAIM_S` 43,140 s (a report of 43,200 s or more is credited as zero), `MIN_REAL_S` 30 s, one send per UTC hour, sends away from the edges of the hour (3 minutes), sends expected in minutes 4 to 53, one retry per hour, a job in whole hours ends when under 3 minutes are left, the log kept per hour, and the job surviving a restart.

## Added in the port

- Nothing talks to Discord on its own until **I understand the risk** is on, and Add Streaming Time needs its own second switch plus a confirmation dialog for each job
- Only a stream that looked like the farm is raised (call with only you and the partner, nobody else watching, partner watching, at least one viewer), unless **Skip the farm check** is on. A report that leaves after that stream ended still counts for ten minutes, but not if a new Go Live with other people in its call is up by then
- A send counts toward a job only if Discord answered 2xx, or no answer was seen while analytics were visibly being answered. A dropped or blocked report never counts
- The experimental resend is off by default and can't work around Sunbird's No Telemetry plugin
- Bodies holding numbers too big for a double aren't rewritten, and a report whose duration or viewer count isn't a plain number, or whose `participant_type` isn't the string `streamer`, is left alone
- The analytics envelope (token) is kept in memory only and dropped whenever the shown account changes, so a send is never made in another account's token
- The partner ID is validated; the job belongs to the account that started it
- The status box offers **Start job (N h)** or **Stop job** beside **Check tracking and badge** once both switches are on (a job that is still kept can always be stopped). Start job uses the *Hours to add* setting and goes through the same confirmation as every other way to start a job, and the box opens again afterwards so it shows the new state

## Checked on a real Phoenix, and what isn't

The maintainer ran version 0.2.0 on a real Discord Phoenix and reports that it works. The status box from that run shows what was seen working: the analytics hooks (`Analytics: 323 requests seen, 323 answered`), the farm's counters (`3h 46m in total on this account`), stream reports with Discord's answers (`you streamed 1h 00m, 1 viewers, answered 204`), an Add Streaming Time send that was rewritten in flight and answered 204 (`you streamed 1m 55s, sent as 11h 59m, 1 viewers, answered 204`), the badge read (`Badge: 562 horas transmitidas a otros`) and the status box with its **Check tracking and badge** button. A 204 means Discord accepted the request, not that the hours were credited: the badge itself is what to watch.

That settles the first two assumptions below for the build it ran on. The rest are still unchecked, and `/streamidler probe` is there to find out on another build:

1. **Event names.** `phoenix.gateway` has one handle per event in the running client's registry. This port looks for `voiceStateUpdate`, `voiceStateUpdateBatch`, `callCreate`, `callDelete`, `streamCreate`, `streamUpdate` and `streamDelete`, and works with whichever exist. Without the stream events it falls back to the call's voice states and says that "watching" is only guessed. (The maintainer's build gave enough of them for the farm to count time.)
2. **The analytics body.** It assumes Phoenix sends `POST /science` as JSON `{ token, events: [{ type, properties }] }` like Discord's desktop client. Anything else is left alone. (On the maintainer's build it is, and a rewritten report was answered 204.)
3. **Credit for a replay.** Whether Discord credits a re-sent report (the experimental resend) is unverified, as is whether a raised report keeps counting once Discord's side changes
4. **Request/answer matching.** Answers are matched in order; with several analytics requests in flight at once a claim could be settled with the wrong answer (it then still needs a 2xx). A request nobody answers within two minutes, or that falls out of a queue of forty, is settled as "unconfirmed" (which counts only while analytics were visibly being answered). Something that drops only that one request (another plugin's hook, say) while the rest are answered would therefore let a job count a send that never left. The plugin's own sends are assumed not to pass through other plugins' hooks (true in the pinned Sunbird source); if a build did, an answer to one could be matched to another request
5. **Which stream a report belongs to.** The farm check judges the state when the report leaves: the farm is live, or it ended in the last ten minutes (and any new Go Live is in a call with only the partner). It doesn't compare the report's own fields (channel, media session) with the stream, so a late report of some other stream sent while the farm is up could be taken for the farm's
6. **Who was there before.** Who is in a call and who is watching is learned only from events seen after the plugin started. Someone already in the call or already watching at that moment is unknown to it
7. **A send in flight at unload.** If the plugin is unloaded between a send and its answer, nothing settles it. After a reload it is a failed try, so a second send can follow in the same hour (two sends an hour at most, as for any failed one), and the job may then end up one send longer than needed
8. **Friends mode watchers.** "Someone watches" comes from the stream's viewer list when this build reports it, and from who is in the call otherwise (so anyone in the call then counts). Whether Discord credits a report of a Go Live watched in a call of several people the same way as the farm's is taken from the original and is unverified here. The restart prompt's timing (live for a minute, two minutes after a restart) follows the original's numbers and has not been confirmed on a real Phoenix

## Tests

`npm test` runs the bundle in a mock Sunbird runtime (`test/run.mjs`) and in a real QuickJS engine (`test/quickjs.mjs`). The mock has a fake clock, a fake Discord, a fake analytics channel with request and response hooks, and recorders for everything shown. The scenarios cover counting, reminders, the guards, the answers, restarts, Friends mode and its restart prompt, the status box's job buttons, the free notice, the leak of secrets, unloading and the settings. Deliberately breaking the plugin (dropping the once-per-hour guard, the farm check, the second switch, a confirmation, the big-number guard, logging the token…) makes the matching scenario fail.
