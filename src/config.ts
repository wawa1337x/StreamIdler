/*
 * StreamIdler for Sunbird
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

// What the settings buttons run. Filled in by index.ts, so this file never imports the modules that read the settings.
export const actions = {
    partnerChanged: (_id: string) => { },
    check: () => { },
    allowTracking: () => { },
    status: () => { },
    probe: () => { },
    startJob: () => { },
    stopJob: () => { },
    jobLog: () => { },
    clearJobLog: () => { },
    resetCounters: () => { }
};

export const REPORT_EVERY = ["30", "60", "120", "240", "0"] as const;

export const cfg = phoenix.settings.define({
    riskNotice: {
        type: "notice",
        variant: "danger",
        title: "Unofficial, and it can get an account banned",
        description: "Streaming-badge tools can get an account warned or banned. Use an account you can afford to lose."
    },
    unlocked: {
        type: "switch",
        title: "I understand the risk",
        description: "Turns on everything that talks to Discord on its own (privacy and badge checks every hour, Add Streaming Time). While it's off StreamIdler only watches your calls and streams.",
        default: false
    },
    partner: {
        type: "text",
        title: "Partner account ID",
        description: "The user ID of your second account, the one that watches your Go Live. Not needed in Friends mode. Turn on Developer Mode in Discord, right-click the account and Copy User ID. Press the keyboard's go key to save.",
        default: "",
        onChange: (value: string) => actions.partnerChanged(value)
    },
    reportEvery: {
        type: "select",
        title: "Report every",
        description: "Discord adds streaming time to your badge when a stream ends, so StreamIdler reminds you to end Go Live and start it again this often. \"Only when I end it\" turns the reminders off.",
        options: [
            { value: "30", label: "Every 30 minutes" },
            { value: "60", label: "Every hour" },
            { value: "120", label: "Every 2 hours" },
            { value: "240", label: "Every 4 hours" },
            { value: "0", label: "Only when I end it" }
        ],
        default: "60"
    },
    reminders: {
        type: "switch",
        title: "Restart reminders",
        description: "Tell me when it's time to end Go Live and start it again so Discord records what was streamed.",
        default: true
    },
    warnings: {
        type: "switch",
        title: "Problem notices",
        description: "Tell me when nothing has counted for 15 minutes, when a report went missing, or when analytics look blocked.",
        default: true
    },
    micReminder: {
        type: "switch",
        title: "Mic reminder",
        description: "Remind me to mute myself when my Go Live starts with the mic open. StreamIdler can't mute you itself.",
        default: true
    },
    checkNow: {
        type: "button",
        title: "Check tracking and badge",
        description: "Reads your privacy settings and your Streaming badge, and says if something is holding the hours back.",
        onPress: () => actions.check()
    },
    allowTracking: {
        type: "button",
        title: "Allow tracking for the badge",
        description: "Asks first, then turns on \"Use data to improve Discord\" and \"Use data to personalize my Discord experience\" for this account, which Discord's badge article asks for.",
        onPress: () => actions.allowTracking()
    },
    showStatus: {
        type: "button",
        title: "Show status",
        description: "What StreamIdler sees right now: call, stream, viewers, counted time and reports.",
        onPress: () => actions.status()
    },
    resetCounters: {
        type: "button",
        title: "Reset counters",
        description: "Sets the counted time of this account back to zero. Reports and Add Streaming Time are not touched.",
        onPress: () => actions.resetCounters()
    },
    addTimeNotice: {
        type: "notice",
        variant: "danger",
        title: "Add Streaming Time sends made-up numbers",
        description: "It raises the length of your own stream report before Discord receives it, up to about 12 hours per UTC hour. That is not what happened, and it is the kind of thing Discord bans for. It also needs a real Go Live that your partner account watches (or, in Friends mode, that anyone watches) and analytics that aren't blocked (Sunbird's bundled No Telemetry plugin blocks them and is on by default). Leave it off unless you accept losing the account."
    },
    addTimeUnlocked: {
        type: "switch",
        title: "Allow Add Streaming Time",
        description: "Needs \"I understand the risk\" too. Nothing is ever changed without a job running and your own stream, watched by your partner or, in Friends mode, by anyone.",
        default: false
    },
    addTimeHours: {
        type: "number",
        title: "Hours to add",
        description: "How many hours a new job adds in total, from 1 to 9999. One report adds up to 11.9 hours and only one report per UTC hour counts. Press the keyboard's go key to save.",
        default: 12
    },
    addTimeFriends: {
        type: "switch",
        title: "Friends mode",
        description: "Add Streaming Time runs on your own Go Live in any call while someone else watches it, with no second account. Be aware that every Go Live of yours with a viewer can then have its report raised while a job runs. Your stream still has to be ended and started again by you (every hour, or about every 5 hours with the experimental resend below), since a plugin can't do that for you.",
        default: false
    },
    addTimeResend: {
        type: "switch",
        title: "Experimental: send the saved report again",
        description: "Instead of asking you to restart Go Live every hour, send your last real report again by itself while your stream runs. Only works while Discord answers analytics requests. Replays are unverified against real Discord.",
        default: false
    },
    addTimeAnyStream: {
        type: "switch",
        title: "Skip the farm check",
        description: "Also raise a stream report when StreamIdler can't tell that it came from a stream that fits the mode (a call with only you and your partner, or in Friends mode a stream someone watches). Only for builds of Phoenix that don't report calls and viewers properly.",
        default: false
    },
    addTimeStart: {
        type: "button",
        title: "Start job",
        description: "Starts a job with the hours above.",
        onPress: () => actions.startJob()
    },
    addTimeStop: {
        type: "button",
        title: "Stop job",
        description: "Stops the running job. Sends that already went out still count.",
        onPress: () => actions.stopJob()
    },
    addTimeLog: {
        type: "button",
        title: "Show send log",
        description: "The last sends: hour, real and claimed length, and what Discord answered.",
        onPress: () => actions.jobLog()
    },
    addTimeClearLog: {
        type: "button",
        title: "Clear send log",
        description: "Forgets old sends. This and the previous UTC hour stay, since they stop a second send in an hour that already has one.",
        onPress: () => actions.clearJobLog()
    },
    debugEvents: {
        type: "switch",
        title: "Log analytics event names",
        description: "Keeps a count of the analytics event types Discord sends (names only), for /streamidler probe.",
        default: false
    },
    probe: {
        type: "button",
        title: "Probe",
        description: "Lists which call, stream and analytics hooks this build of Phoenix offers.",
        onPress: () => actions.probe()
    }
});

export const reportEveryMs = () => Number(cfg.reportEvery) * 60_000;
