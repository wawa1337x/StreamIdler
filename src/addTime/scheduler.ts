/*
 * StreamIdler for Sunbird
 * Port of cordmuffin's StreamIdler. Copyright (c) 2026 cordmuffin contributors and StreamIdler contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

// Decides when this hour's send should happen and, since a plugin can't end Go Live itself, asks you to do it. With the
// experimental resend on it sends the saved report again by itself instead. It never acts unless a job is running, your
// own Go Live is up in a call with only your partner, and the partner is watching (in Friends mode: up in any call, with
// anyone watching). Friends mode never nags every hour: it shows one restart prompt per Go Live instead.

import { cfg } from "../config";
import { farmEnded, farmView, friendsMode, isCounting, lastFarmEnd } from "../farm";
import { me } from "../identity";
import { logger } from "../log";
import { every, load, save } from "../runtime";
import { errorText, formatClock, HOUR_MS, hoursText, isRecord, MINUTE, num, utcHour } from "../util";
import { FIRST_MINUTE, LAST_MINUTE, MAX_TRIES } from "./constants";
import { currentJob, notify, sentSeconds } from "./job";
import { hourDone, hourTaken } from "./ledger";
import { canResend, MAX_REPORT_AGE_MS, reportAge, reportUsableAt, resendReport } from "./resend";

const log = logger("scheduler");

const TICK_MS = 30_000;
const MIN_LIVE_MS = 60_000;
const REPORT_WAIT_MS = 5 * MINUTE;
const NUDGE_AGAIN_MS = 12 * MINUTE;
const MAX_NUDGES = 2;
const STATE_KEY = "addtime.scheduler";
const MISS_NOTE = "No time was added in the last hour because the send didn't go through.";

let stopTimer: (() => void) | undefined;
let enabled: () => boolean = () => false;
let liveSeenAt = 0;
let reportSeenAt = 0;
let stallHour = -1;
let stallNote = "";
let stallWhy: Blocker = "";
let stallTold = false;

// Friends mode's restart prompt. Memory only, as in the original: a Discord restart starts it over.
const RESTART_SETTLE_MS = 2 * MINUTE;
const PROMPT_TICK_MS = 5_000;
const WATCH_AGAIN = "Your friend may need to click Watch again.";
/** The Go Live the user dismissed the prompt for. */
let dismissedFor = "";
/** When the reminder the user asked for goes off, 0 for none. */
let remindAt = 0;
/** The Go Live that already got its one heads-up notification. */
let headsUpFor = "";
let stopPromptTimer: (() => void) | undefined;

/** Persisted so a restart can't nudge or send more often than allowed in the same UTC hour. */
interface SchedState {
    endedHour: number;
    /** How many times the stream was ended inside the send window of endedHour. */
    tries: number;
    pendingCheck: { at: number; hour: number; } | null;
    /** The hour the saved report was last sent again in. */
    resentHour: number;
    nudgedHour: number;
    nudges: number;
    nudgedAt: number;
}

const fresh = (): SchedState => ({ endedHour: -1, tries: 0, pendingCheck: null, resentHour: -1, nudgedHour: -1, nudges: 0, nudgedAt: 0 });
let state: SchedState = fresh();

function setState(patch: Partial<SchedState>): void {
    state = { ...state, ...patch };
    save(STATE_KEY, state);
}

function loadState(): void {
    state = fresh();
    const stored = load<Record<string, unknown> | null>(STATE_KEY, null, isRecord);
    if (!stored) return;
    const pc = stored.pendingCheck;
    state = {
        endedHour: num(stored.endedHour, -1),
        tries: num(stored.tries, 0),
        pendingCheck: isRecord(pc) && typeof pc.at === "number" && typeof pc.hour === "number" ? { at: pc.at, hour: pc.hour } : null,
        resentHour: num(stored.resentHour, -1),
        nudgedHour: num(stored.nudgedHour, -1),
        nudges: num(stored.nudges, 0),
        nudgedAt: num(stored.nudgedAt, 0)
    };
}

const minuteOf = (now: number) => new Date(now).getUTCMinutes();
const inWindow = (now: number) => minuteOf(now) >= FIRST_MINUTE && minuteOf(now) <= LAST_MINUTE;
const hourStart = (hour: number) => hour * HOUR_MS;
const windowOpen = (hour: number) => hourStart(hour) + FIRST_MINUTE * MINUTE;

export function noteStreamerReport(): void {
    liveSeenAt = 0;
    reportSeenAt = Date.now();
}

/** Any accepted send ends a stall, whichever restart sent it. */
export function noteSendResult(ok: boolean): void {
    if (ok) stallTold = false;
}

/** A second end in an hour is only for a first one known to have failed, never while its answer is still out. */
const canRetry = (hour: number) => state.endedHour === hour && state.tries < MAX_TRIES && !state.pendingCheck && !hourTaken(hour);

function resolvePending(now: number): void {
    const check = state.pendingCheck;
    if (!check) return;
    if (hourDone(check.hour)) {
        setState({ pendingCheck: null });
        return;
    }
    // The report went out and didn't count (too short, nobody watching, or Discord refused it), or never came.
    const dead = reportSeenAt >= check.at && !hourTaken(check.hour);
    if (!dead && now - check.at < REPORT_WAIT_MS) return;
    const waiting = hourTaken(check.hour);
    setState({ pendingCheck: null });
    if (waiting) log.info("the farm's stream ended and its report is still waiting for Discord's answer");
    else log.warn(`the farm's stream ended but its report didn't count; ${canRetry(check.hour) ? "trying once more this hour" : "the next try is next hour"}`);
}

/** The farm's stream ended inside a send window, so its report is expected: watched until it counts or is written off. */
function onFarmEnd(at: number): void {
    if (!enabled() || !inWindow(at)) return;
    const hour = utcHour(at);
    setState({ endedHour: hour, tries: state.endedHour === hour ? state.tries + 1 : 1, pendingCheck: { at, hour } });
    liveSeenAt = 0;
}

type Blocker = "" | "off" | "farm" | "watch" | "call" | "viewer" | "done" | "ended" | "minute" | "live";

function blocker(now: number): Blocker {
    if (!enabled()) return "off";
    const v = farmView();
    if (!v.live || !v.callOk) return friendsMode() ? "call" : "farm";
    const hour = utcHour(now);
    if (hourTaken(hour)) return "done";
    if (state.endedHour === hour && !canRetry(hour)) return "ended";
    if (!inWindow(now)) return "minute";
    if (!isCounting()) return friendsMode() ? "viewer" : "watch";
    if (!liveSeenAt || now - liveSeenAt < MIN_LIVE_MS) return "live";
    return "";
}

/** One notice when an hour ends without a send for a reason the user can fix, and no more until a send goes out. */
function watchStall(now: number, why: Blocker): void {
    if (why === "off") {
        stallHour = -1;
        stallNote = "";
        stallWhy = "";
        return;
    }
    const hour = utcHour(now);
    if (stallHour !== -1 && hour > stallHour) {
        const still = why === "farm";
        const note = stallWhy ? still ? stallNote : "" : state.endedHour === stallHour ? MISS_NOTE : "";
        if (note && !stallTold && !hourTaken(stallHour)) {
            stallTold = true;
            notify(note);
        }
        stallNote = "";
        stallWhy = "";
    }
    stallHour = hour;
    if (!inWindow(now)) return;
    // Friends mode waits for you to go live whenever you do, so only the farm's missing stream is ever pointed out.
    stallWhy = why === "farm" ? why : "";
    stallNote = stallWhy ? plan(now).note : "";
}

const progress = () => {
    const job = currentJob();
    return job ? `${hoursText(sentSeconds(job))} of ${hoursText(job.total)} h sent so far.` : "";
};

function nudge(now: number, hour: number, prefix = ""): void {
    const same = state.nudgedHour === hour;
    const due = !same || state.nudges < MAX_NUDGES && now - state.nudgedAt >= NUDGE_AGAIN_MS;
    if (!due) return;
    setState({ nudgedHour: hour, nudges: same ? state.nudges + 1 : 1, nudgedAt: now });
    notify(`${prefix}Send window open: end your Go Live and start it again now so this hour's report goes out. ${progress()}`.trim());
}

/** A stream's session: the key alone is the same after a restart in the same call, the time it was first seen is not. */
const sessionId = () => {
    const s = farmView().stream;
    return s ? `${s.key}@${s.startedAt}` : "";
};

const promptDismissed = () => dismissedFor !== "" && dismissedFor === sessionId();

/** The time the next send can go out: now while this hour's window is open and has no send, else when the next hour's opens. */
function nextSendAt(now: number): number {
    const hour = utcHour(now);
    const open = !hourTaken(hour) && (state.endedHour !== hour || canRetry(hour)) && minuteOf(now) <= LAST_MINUTE;
    return open ? Math.max(now, windowOpen(hour)) : windowOpen(hour + 1);
}

/** Whether the next send needs a real report from a stream that was ended and started again: no saved one will cover it. */
function needsRestart(id: string, now: number): boolean {
    const hour = utcHour(now);
    const at = nextSendAt(now);
    if (utcHour(at) === hour) {
        // Without the resend only a restart inside the window counts: before it the report is too close to the hour's edge.
        if (!cfg.addTimeResend) return at <= now;
        // A send is still to go out this hour. The saved report does it, unless it was already used this hour or can't be.
        const covered = state.resentHour !== hour && (at > now ? reportUsableAt(id, at) : canResend(id, now));
        return !covered;
    }
    // This hour is settled, so a restart is only wanted ahead of time, when the saved report will be too old for the next send.
    return cfg.addTimeResend && !reportUsableAt(id, at);
}

export interface RestartPrompt {
    /** Show it: Friends mode, the next send needs a restart (or a reminder is set), and it wasn't dismissed for this Go Live. */
    show: boolean;
    /** When the reminder the user asked for goes off, 0 for none. */
    remindAt: number;
    /** When the saved report stops being usable, null when there is none. */
    expiresAt: number | null;
    /** What to tell the user, "" when there is nothing to show. */
    text: string;
}

/**
 * Friends mode: whether to ask the user to end Go Live and start it again. A plugin can't do that itself, so unlike the
 * original's "Quick restart" it only asks: once as a notification per Go Live, and as a line in the panel until it's
 * dismissed or the restart has been done.
 */
export function restartPrompt(now = Date.now()): RestartPrompt {
    const off: RestartPrompt = { show: false, remindAt: 0, expiresAt: null, text: "" };
    if (!enabled() || !friendsMode()) return off;
    const v = farmView();
    if (!v.live || !v.callOk) return off;
    const id = me();
    const age = reportAge(id, now);
    const expiresAt = age === null ? null : now - age + MAX_REPORT_AGE_MS;
    if (remindAt > 0) return { show: true, remindAt, expiresAt, text: `Restart reminder set for ${formatClock(remindAt)}. ${WATCH_AGAIN}` };
    // The ended stream's report takes a moment to be kept after a restart.
    const end = lastFarmEnd();
    const settled = !end.at || reportSeenAt >= end.at || now - end.at >= RESTART_SETTLE_MS;
    // Long enough live, with someone watching, for a restart's report to count and be kept.
    const ready = liveSeenAt > 0 && now - liveSeenAt >= MIN_LIVE_MS;
    if (!ready || !settled || promptDismissed() || !needsRestart(id, now)) return { ...off, expiresAt };
    const text = cfg.addTimeResend && expiresAt !== null && expiresAt > now
        ? `Time stops being added at ${formatClock(expiresAt)} unless you end Go Live and start it again. ${WATCH_AGAIN}`
        : `No time is being added until you end Go Live and start it again. ${WATCH_AGAIN}`;
    return { show: true, remindAt: 0, expiresAt, text };
}

/** Why the restart prompt can't be used right now, "" when it can. */
export function whyNoPrompt(): string {
    if (!enabled()) return "No job is running.";
    if (!friendsMode()) return "Restart reminders are part of Friends mode.";
    const v = farmView();
    return v.live && v.callOk ? "" : "Go Live in a call first.";
}

export const MAX_REMIND_MIN = 8 * 60;

/** Asks for a notification in `minutes` to restart the stream. Returns why not, "" when it's set. */
export function remindLater(minutes: number, now = Date.now()): string {
    const why = whyNoPrompt();
    if (why) return why;
    const m = Math.round(minutes);
    if (!(m >= 1 && m <= MAX_REMIND_MIN)) return `Pick between 1 and ${MAX_REMIND_MIN} minutes.`;
    remindAt = now + m * MINUTE;
    dismissedFor = "";
    // The reminder is the notification for this Go Live.
    headsUpFor = sessionId();
    return "";
}

/** Hides the restart prompt until the next Go Live. Returns why not, "" when done. */
export function dismissPrompt(): string {
    const why = whyNoPrompt();
    if (why) return why;
    dismissedFor = sessionId();
    remindAt = 0;
    return "";
}

/** Takes back a reminder set with remindLater. Returns why not, "" when it was set and is now gone. */
export function cancelReminder(): string {
    if (!remindAt) return "No reminder is set.";
    remindAt = 0;
    return "";
}

/** The one heads-up notification per Go Live. */
function claimHeadsUp(): boolean {
    const id = sessionId();
    if (!id || headsUpFor === id) return false;
    headsUpFor = id;
    return true;
}

/** The saved report couldn't go out again, so this hour's send needs a restart after all. Said once, unless dismissed. */
function resendFailed(): void {
    if (promptDismissed()) return;
    notify(`Couldn't send the saved report again. End Go Live and start it again now so this hour's report goes out. ${WATCH_AGAIN} ${progress()}`.trim());
}

function promptTick(): void {
    try {
        const now = Date.now();
        const friends = enabled() && friendsMode();
        // A Go Live that's gone takes its reminder with it: ending it by hand is what the reminder was for.
        if (!friends || !farmView().live) remindAt = 0;
        if (!friends) return;
        if (remindAt > 0 && now >= remindAt) {
            remindAt = 0;
            notify(`Time to restart your stream: end Go Live and start it again so the next send goes out. ${WATCH_AGAIN} ${progress()}`.trim());
            return;
        }
        const p = restartPrompt(now);
        if (p.show && !p.remindAt && claimHeadsUp())
            notify(`Your stream needs a restart to keep adding time: end Go Live and start it again. ${WATCH_AGAIN} The StreamIdler panel can remind you later.`);
    } catch (e) {
        log.error("restart prompt check failed:", errorText(e));
    }
}

function tick(): void {
    try {
        const now = Date.now();
        const v = farmView();
        if (enabled() && v.live && isCounting()) liveSeenAt ||= now;
        else liveSeenAt = 0;
        resolvePending(now);
        const why = blocker(now);
        watchStall(now, why);
        if (why !== "") return;
        const hour = utcHour(now);
        const id = me();
        if (cfg.addTimeResend && state.resentHour !== hour && canResend(id, now)) {
            setState({ resentHour: hour });
            void resendReport(id, now).then(ok => {
                if (ok) log.info("sent this hour's time with the saved report, leaving the stream running");
                else if (friendsMode()) resendFailed();
                else nudge(Date.now(), hour, "Couldn't send the saved report again. ");
            });
            return;
        }
        // Friends mode doesn't repeat a nudge: its restart prompt asks once per Go Live and then waits for you.
        if (!friendsMode()) nudge(now, hour);
    } catch (e) {
        log.error("scheduler tick failed:", String((e as Error)?.message ?? e));
    }
}

export function startScheduler(isEnabled: () => boolean): void {
    stopScheduler();
    enabled = isEnabled;
    loadState();
    farmEnded.on(({ at }) => onFarmEnd(at));
    stopTimer = every(TICK_MS, tick, "scheduler");
    stopPromptTimer = every(PROMPT_TICK_MS, promptTick, "restart prompt");
    tick();
}

export function stopScheduler(): void {
    stopTimer?.();
    stopTimer = undefined;
    stopPromptTimer?.();
    stopPromptTimer = undefined;
    dismissedFor = "";
    remindAt = 0;
    headsUpFor = "";
    liveSeenAt = 0;
    stallHour = -1;
    stallNote = "";
    stallWhy = "";
    stallTold = false;
}

/** Test hook. */
export function resetScheduler(): void {
    stopScheduler();
    state = fresh();
    reportSeenAt = 0;
    enabled = () => false;
}

export const schedulerState = () => state;
export const tickNow = tick;
/** Test hook. */
export const promptNow = promptTick;

export interface Plan {
    hourDone: boolean;
    hourPending: boolean;
    nextEndAt: number | null;
    note: string;
}

export function plan(now = Date.now()): Plan {
    const hour = utcHour(now);
    const done = hourDone(hour);
    const pending = !done && hourTaken(hour);
    const next = (at: number, note: string): Plan => ({ hourDone: done, hourPending: pending, nextEndAt: at, note });
    const none = (note: string): Plan => ({ hourDone: done, hourPending: pending, nextEndAt: null, note });
    const nextWindow = windowOpen(hour + 1);

    switch (blocker(now)) {
        case "off": return none("No job running.");
        case "farm": return none("Start Go Live to your partner account, in a call with only you two, to continue.");
        case "call": return none("Go Live in a call with someone watching to continue.");
        case "done": return next(nextWindow, pending ? "Waiting for Discord's answer on this hour's send." : "This hour's send is done.");
        case "ended": return next(nextWindow, state.pendingCheck ? "Stream ended, waiting for its report." : "The last send didn't go through. Trying again next hour.");
        case "minute": return next(minuteOf(now) < FIRST_MINUTE ? windowOpen(hour) : nextWindow, "Waiting a few minutes before sending.");
        case "watch": return none("Waiting for your partner to watch.");
        case "viewer": return none("Waiting for someone to watch your stream.");
        case "live": return next(Math.max(now, (liveSeenAt || now) + MIN_LIVE_MS), "Letting the stream run a bit first.");
        default: return next(now, cfg.addTimeResend && state.resentHour !== hour && canResend(me(), now)
            ? "Sending the saved report now, without stopping the stream."
            : "End Go Live and start it again now to send.");
    }
}

/** When the first send of a new job could go out: this hour if it has no send yet and the window is still open. */
export function firstSlot(now = Date.now()): number {
    const hour = utcHour(now);
    const at = Math.max(now + MIN_LIVE_MS, windowOpen(hour));
    const late = utcHour(at) !== hour || minuteOf(at) > LAST_MINUTE;
    if (late || hourTaken(hour) || state.endedHour === hour && !canRetry(hour)) return windowOpen(hour + 1);
    return at;
}

/** From when the next send can go out, one more send as soon as each following UTC hour's window opens. */
export const finishAt = (nextAt: number, sends: number) => sends > 1 ? windowOpen(utcHour(nextAt) + sends - 1) : nextAt;

