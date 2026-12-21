# Changelog

## 0.3.0

Synced with cordmuffin's StreamIdler change of December 19 to 20, 2026 (its free notice), and the status box got job buttons.

- The status box (header button, `/streamidler`) now has **Start job (N h)** while no job runs and **Stop job** while one does, next to **Check tracking and badge**. Start job uses the *Hours to add* setting and the same confirmation as the command and the settings button, and the box opens again afterwards with the new state. The job buttons show once both switches are on, and a job that is still kept can always be stopped
- A one-time **free notice** a few seconds after the first start: StreamIdler is free, who makes the original, where the real copy lives, and that anyone who paid for it was scammed (the original added the same notice). *Official GitHub* opens the page (desktop) or copies the link, and `/streamidler about` shows it again. The port's own address is read from `package.json` (`repository`) and put into the bundle by the build; while it still says `YOUR-USER` the notice only names the original's page
- The "only tested against a fake Discord" warning is gone from the plugin's manifest, its settings notice, the README and the release notes: the maintainer ran it on a real Discord Phoenix and it worked. The ban-risk warning stays. `docs/porting-notes.md` now separates what was seen working from what still isn't checked
- 14 new test scenarios and two more QuickJS steps; each new guard was checked by breaking it on purpose

## 0.2.0

Synced with cordmuffin's StreamIdler changes of December 12 to 14, 2026 (commits up to 8e2a141).

- New **Friends mode** (off by default): Add Streaming Time on your own Go Live in any call while anyone watches it, with no second account. A job can start without a partner ID, any watcher counts, a call of any size is fine, and the mic reminder is skipped. Every Go Live of yours with a viewer can have its report raised while a job runs, so the job's confirmation says so
- Friends mode restart prompt: one notification per Go Live when a restart is needed, a panel with **Remind me later** and **Dismiss**, and `/streamidler restart [later [minutes] | dismiss | cancel]`. The original's **Quick restart** and its restart box's *Restart now* are not possible in a plugin, which can't end or start Go Live
- The real report of an eligible stream is now kept for the resend even when its hour already had its send, so a later hour sends the newest report (farm and Friends mode)
- No more "1.5 to 3 hours" promise: Discord adds the hours on its own schedule, which can take most of a day. The Done notice, the README and the settings say so
- 18 new test scenarios (81 in all) and one more QuickJS step; each new guard was checked by breaking it on purpose

## 0.1.0

First port of cordmuffin's StreamIdler to a Sunbird plugin for Discord Phoenix.

- Follows your Go Live to a partner account and counts the time it was really watched
- Restart reminders, mic reminder, "nothing counted" and "no report seen leaving" notices
- Checks what holds Streaming badge hours back (privacy toggles, No Telemetry, analytics answers), reads the badge, and turns the privacy toggles on after a confirmation
- Optional Add Streaming Time (made-up report lengths): two switches, a confirmation per job, one send per UTC hour, only for streams that look like the farm
- Experimental resend of the saved report (off by default)
- `/streamidler`, a status panel (desktop) and a header button
- At this point only tested against a mock Sunbird runtime and a bare QuickJS engine (it has run on a real Discord Phoenix since, see 0.3.0)
