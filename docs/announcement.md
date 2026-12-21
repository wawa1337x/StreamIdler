> ⚠️ Vibecoded + unofficial. Written with AI. Streaming-badge tools can get your account warned or banned. Use an account you can afford to lose.

StreamIdler follows your Go Live to your own second account, counts the time it was really watched, tells you when to end the stream so Discord records it, and checks what keeps Streaming-badge hours from counting. It can't run the second account for you like the Equicord version does: a plugin can't open windows, log in accounts or start Go Live, so you run the stream and it keeps the books.

## What it does
- Counts only real watched time: you're live, the call is just you two, your partner is among the viewers
- Restart reminders (every 30 min to 4 h), mic reminder, "nothing has counted for 15 min" and "no report was seen leaving" notices
- Checks the privacy toggles the badge needs, Sunbird's bundled No Telemetry plugin and whether Discord answers analytics
- Shows Discord's own badge count and the last stream reports with Discord's answers
- Status panel (desktop), a StreamIdler button and /streamidler. The status box has Check tracking and badge and, once Add Streaming Time is on, Start job or Stop job
- Optional Add Streaming Time, which raises your own stream report's length. That is a made-up number. Off by default, behind two switches and a confirmation
- Optional Friends mode for Add Streaming Time: works on your own Go Live in any call while anyone watches, with no second account. It can't restart your stream for you (a plugin can't), so it asks once per Go Live and offers Remind me later and Dismiss
- A one-time notice that it is free and where the real copy lives, since people sell plugins like this one. /streamidler about shows it again

## Install
Option 1 (auto-updates): Settings → Sunbird → add a plugin repository:
wawa1337x/StreamIdler
Option 2: install from URL:
https://raw.githubusercontent.com/wawa1337x/StreamIdler/main/stream-idler.js
Option 3: download stream-idler.js from the release and install from file.
Then: turn it on → open its settings → paste your partner account ID (not needed in Friends mode) → turn on I understand the risk → press Check tracking and badge. If it says analytics are blocked, turn off the bundled No Telemetry plugin.

## Permissions
- discord: privacy-setting and badge reads as you, the privacy toggles only after you confirm, and the app's own analytics requests (rewritten only while an Add Streaming Time job runs)
- gateway: voice and stream events

## Links
Repo + full README: https://github.com/wawa1337x/StreamIdler
Release: https://github.com/wawa1337x/StreamIdler/releases/latest
-# Port of cordmuffin's StreamIdler by LostMorality and contributors. Not affiliated with Discord, Sunbird or Equicord. Bugs → GitHub issues.
