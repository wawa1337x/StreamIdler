/*
 * StreamIdler for Sunbird
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

// The part of the original "stream farm" that a Sunbird plugin can do: it can't open a hidden window, join a call or start
// Go Live, so you run the stream and your partner account watches it by hand. This keeps the books on that: how long your
// Go Live had your partner watching, when it's time to restart it so Discord records the hours, and what looks wrong.

import * as calls from "./calls";
import { cfg, reportEveryMs } from "./config";
import { me, meChanged, partnerId } from "./identity";
import { logger } from "./log";
import { notify } from "./notice";
import { every, load, save } from "./runtime";
import { streamEnds } from "./science";
import { Emitter, formatDuration, isRecord, MINUTE } from "./util";

const log = logger("farm");

const KEY = "farm.totals";
const TICK_MS = 5_000;
const SAVE_EVERY_MS = MINUTE;
const DOWN_NOTICE_MS = 15 * MINUTE;
const REMIND_AGAIN_MS = 15 * MINUTE;
/** Discord can batch analytics, so a report for a stream that ended a few minutes ago still belongs to it. */
export const FARM_GRACE_MS = 10 * MINUTE;
/** A farm stream counts as ended as the farm only if the farm was seen up this recently before it went (Friends mode: FARM_GRACE_MS). */
const FARM_SEEN_MS = 4 * TICK_MS;
/** A call that had someone else in it this recently before the end was not the farm. */
const OTHER_MS = MINUTE;
/** How long after a stream ended a streamer report may take to show up before it's called missing. */
export const REPORT_WAIT_MS = 3 * MINUTE;
const MIN_REPORTED_MS = 30_000;

export type Phase = "off" | "idle" | "waiting" | "counting";

export interface FarmView {
    /** A partner is set and this account is not it, or Friends mode is on. */
    configured: boolean;
    /** This account has a Go Live running. */
    live: boolean;
    stream: calls.StreamInfo | null;
    /** In the call, and (outside Friends mode) nobody but this account and the partner is in it or watching. */
    callOk: boolean;
    /** Someone besides this account and the partner is in the call or watching. Never set in Friends mode, where anyone may. */
    crowded: boolean;
    /** A watcher is in the call: the partner, or in Friends mode anyone but this account. */
    partnerIn: boolean;
    /** A watcher (the partner, or in Friends mode anyone) is among the viewers, or null when this build doesn't say who watches. */
    watching: boolean | null;
    viewersKnown: boolean;
    /** Live, in a call with only the partner, and the partner watching (or in the call when watching can't be told). In Friends mode: live in a call with anyone watching. */
    farm: boolean;
    /** Why time isn't counting right now, "" when it is. */
    reason: string;
}

export interface FarmStatus extends FarmView {
    phase: Phase;
    sessionMs: number;
    watchedSinceReport: number;
    totalMs: number;
    /** Time until the next restart reminder, or null when there is none to give. */
    nextReportMs: number | null;
    notCountingFor: number | null;
    lastReportAt: number;
}

const emptyView = (reason: string, configured = false): FarmView => ({
    configured,
    live: false,
    stream: null,
    callOk: false,
    crowded: false,
    partnerIn: false,
    watching: null,
    viewersKnown: calls.viewersKnown(),
    farm: false,
    reason
});

let view: FarmView = emptyView("starting");
let phase: Phase = "off";
let lastTick = 0;
let sessionMs = 0;
let watchedSinceReport = 0;
let totals: Record<string, number> = {};
let unsaved = 0;
let lastSave = 0;
let notCountingSince = 0;
let downNoticeShown = false;
let lastRemindAt = 0;
let micToldFor = "";
let lastFarmLiveAt = 0;
let lastNotFarmAt = 0;
let lastEnd = { at: 0, farm: false };
let lastReportAt = 0;
let expectReport: { by: number; counted: number } | null = null;

/** Emits when a stream of this account that looked like the farm just ended. */
export const farmEnded = new Emitter<{ at: number }>();
export const statusChanged = new Emitter<FarmStatus>();

/** Friends mode: your own Go Live in any call counts while anyone else watches it, with no partner account. */
export const friendsMode = () => cfg.addTimeFriends === true;

function evaluate(): FarmView {
    const meId = me();
    const partner = partnerId();
    const friends = friendsMode();
    if (!meId) return emptyView("waiting to learn which account this is");
    if (!friends) {
        if (!partner) return emptyView("set your partner account ID in the settings");
        if (partner === meId) return emptyView("this is the partner account, so there is nothing to count here", false);
    }
    const stream = calls.myStream();
    const viewersKnown = calls.viewersKnown();
    if (!stream) return { ...emptyView("no Go Live is running", true), viewersKnown };
    // A voice state saying this account stopped sharing wins over a stream that never got its delete event.
    const mine = calls.voiceOf(meId);
    if (mine && !mine.selfStream && calls.hooked.voiceStateUpdate && Date.now() - stream.startedAt > 10_000)
        return { ...emptyView("no Go Live is running", true), viewersKnown };
    const people = calls.participants(stream.channelId, stream.guildId);
    const inCall = people.includes(meId);
    // Who counts as watching: the partner, or in Friends mode anyone but this account.
    const isWatcher = (id: string) => id !== meId && (friends || id === partner);
    const others = people.filter(id => id !== meId && id !== partner);
    const partnerIn = people.some(isWatcher);
    const watching = stream.viewers ? stream.viewers.some(isWatcher) : null;
    // Outside Friends mode someone else watching counts too, even from outside the voice channel: that is more than a
    // stream to the partner. In Friends mode the call may be as full as it likes.
    const outsiders = (stream.viewers ?? []).filter(id => id !== meId && id !== partner);
    const crowded = !friends && (others.length > 0 || outsiders.length > 0);
    const callOk = inCall && !crowded;
    let reason = "";
    if (!inCall) reason = "StreamIdler can't see who is in your call";
    else if (watching === false) reason = friends ? "nobody is watching" : "your partner isn't watching";
    else if (watching === null && !partnerIn) reason = friends ? "nobody else is in the call" : "your partner isn't in the call";
    else if (stream.paused) reason = "the stream is paused";
    const farm = reason === "" && callOk;
    return { configured: true, live: true, stream, callOk, crowded, partnerIn, watching, viewersKnown, farm, reason };
}

function totalMs(): number {
    return totals[me()] ?? 0;
}

function snapshot(now: number): FarmStatus {
    const every = reportEveryMs();
    return {
        ...view,
        phase,
        sessionMs,
        watchedSinceReport,
        totalMs: totalMs(),
        nextReportMs: every > 0 && view.live ? Math.max(0, every - watchedSinceReport) : null,
        notCountingFor: notCountingSince ? Math.max(0, now - notCountingSince) : null,
        lastReportAt
    };
}

export const status = (now = Date.now()): FarmStatus => snapshot(now);

/** The streaming account is counting right now. */
export const isCounting = () => phase === "counting";
export const farmView = () => view;

function persist(now: number, force = false): void {
    if (!force && (unsaved <= 0 || now - lastSave < SAVE_EVERY_MS)) return;
    lastSave = now;
    unsaved = 0;
    save(KEY, totals);
}

export function tick(now = Date.now()): void {
    const elapsed = lastTick ? Math.min(Math.max(0, now - lastTick), 3 * TICK_MS) : 0;
    lastTick = now;
    view = evaluate();
    const counting = view.live && view.reason === "";
    const before = phase;
    phase = !view.configured ? "off" : !view.live ? "idle" : counting ? "counting" : "waiting";
    if (view.live && !view.callOk) lastNotFarmAt = now;
    if (view.farm) lastFarmLiveAt = now;

    if (counting) {
        sessionMs += elapsed;
        watchedSinceReport += elapsed;
        const id = me();
        totals[id] = (totals[id] ?? 0) + elapsed;
        unsaved += elapsed;
    } else if (!view.live) {
        sessionMs = 0;
    }

    // Streaming without anyone counting for a long time is almost always a partner who isn't watching.
    if (view.live && !counting) {
        notCountingSince ||= now;
        if (!downNoticeShown && now - notCountingSince >= DOWN_NOTICE_MS && cfg.warnings) {
            downNoticeShown = true;
            notify(`Your Go Live hasn't counted anything for ${formatDuration(now - notCountingSince)}: ${view.reason || "unknown reason"}.`);
        }
    } else {
        notCountingSince = 0;
        downNoticeShown = false;
    }

    const stream = view.stream;
    // The mic reminder is for a call with your own second account. With friends in the call the mic is meant to be open.
    if (stream && view.partnerIn && !friendsMode() && micToldFor !== stream.key) {
        micToldFor = stream.key;
        const voice = calls.voiceOf(me());
        if (cfg.micReminder && voice && !voice.selfMute) notify("Your mic is open in the call with your partner. Mute yourself so they don't hear you.");
    }
    if (!stream) micToldFor = "";

    const every = reportEveryMs();
    if (cfg.reminders && every > 0 && counting && watchedSinceReport >= every && now - lastRemindAt >= REMIND_AGAIN_MS) {
        lastRemindAt = now;
        notify(`${formatDuration(watchedSinceReport)} of streaming hasn't been reported yet. End Go Live and start it again so Discord records it.`);
    }

    if (expectReport && now >= expectReport.by) {
        const counted = expectReport.counted;
        expectReport = null;
        if (cfg.warnings) {
            notify(`Your Go Live ended after ${formatDuration(counted)} with ${friendsMode() ? "someone" : "your partner"} watching, but no stream report was seen leaving. Run Check tracking and badge: analytics may be blocked.`);
        }
    }

    persist(now);
    if (before !== phase) log.info(`farm is now ${phase}${view.reason ? `: ${view.reason}` : ""}`);
    statusChanged.emit(snapshot(now));
}

function onCallEnded({ stream, at }: calls.StreamEnded): void {
    if (stream.ownerId !== me()) return;
    // The farm has to be up until the end. In Friends mode someone only has to have been seen watching in the last ten
    // minutes, as in the original: a friend may well leave a moment before the stream is ended.
    const seenWithin = friendsMode() ? FARM_GRACE_MS : FARM_SEEN_MS;
    const farm = lastFarmLiveAt >= at - seenWithin && at - lastNotFarmAt >= OTHER_MS;
    lastEnd = { at, farm };
    const counted = watchedSinceReport;
    watchedSinceReport = 0;
    sessionMs = 0;
    lastRemindAt = 0;
    persist(at, true);
    if (counted >= MIN_REPORTED_MS && farm && (friendsMode() || partnerId())) expectReport = { by: at + REPORT_WAIT_MS, counted };
    log.info(`own stream ended (${farm ? "farm" : "not the farm"}, ${formatDuration(counted)} counted)`);
    if (farm) farmEnded.emit({ at });
}

/**
 * Why a stream report of this account may not be raised, "" when it may. Only a stream that really was this account's farm,
 * in a call with nobody but the partner, is ever eligible (in Friends mode: any stream someone watches), unless "Skip the
 * farm check" is on.
 */
export function farmWhy(now = Date.now()): string {
    if (cfg.addTimeAnyStream) return "";
    if (view.live && view.farm) return "";
    // A report can arrive after the farm stream ended, when a new Go Live may already be up. That is the restart the
    // plugin asks for, so it still counts as the farm's report, but only while the new stream is in a call with no one
    // but the partner: a stream with other people in it that starts soon after is not the farm.
    if (lastEnd.farm && now - lastEnd.at < FARM_GRACE_MS && (!view.live || view.callOk)) return "";
    if (friendsMode()) {
        return view.live ? `your stream doesn't qualify: ${view.reason || "nobody is watching"}` : "no stream of yours ended lately with someone watching";
    }
    return view.live ? `your stream isn't the farm: ${view.reason || "someone else is in the call or watching"}` : "no stream of yours ended lately in a call with only your partner";
}

export const lastFarmEnd = () => lastEnd;

export function resetCounters(): void {
    const id = me();
    if (id) totals[id] = 0;
    sessionMs = 0;
    watchedSinceReport = 0;
    persist(Date.now(), true);
}

export function start(): void {
    totals = load<Record<string, number>>(KEY, {}, isRecord);
    calls.ended.on(onCallEnded);
    streamEnds.on(report => {
        if (report.participant !== "streamer") return;
        lastReportAt = report.at;
        expectReport = null;
        watchedSinceReport = 0;
        lastRemindAt = 0;
    });
    meChanged.on(() => {
        sessionMs = 0;
        watchedSinceReport = 0;
        lastEnd = { at: 0, farm: false };
        expectReport = null;
        tick();
    });
    every(TICK_MS, () => tick(), "farm");
    tick();
}

/** Test hook. */
export function reset(): void {
    view = emptyView("starting");
    phase = "off";
    lastTick = sessionMs = watchedSinceReport = unsaved = lastSave = notCountingSince = lastRemindAt = lastFarmLiveAt = lastNotFarmAt = lastReportAt = 0;
    totals = {};
    downNoticeShown = false;
    micToldFor = "";
    lastEnd = { at: 0, farm: false };
    expectReport = null;
    farmEnded.clear();
    statusChanged.clear();
}
