/*
 * StreamIdler for Sunbird
 * Port of cordmuffin's StreamIdler. Copyright (c) 2026 cordmuffin contributors and StreamIdler contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { cfg } from "../config";
import { me, partnerId } from "../identity";
import { logger } from "../log";
import { notify as baseNotify } from "../notice";
import { forget, load, save } from "../runtime";
import { Emitter, hoursText, hoursWord, isRecord } from "../util";
import { LEFTOVER_S, MAX_CLAIM_S, MIN_HOURS } from "./constants";
import { type LedgerRow, pendingFor, statusOk } from "./ledger";

const log = logger("job");

const KEY = "addtime.job";
const TITLE = "Add Streaming Time";

export interface SentRow {
    hour: number;
    at: number;
    claimed: number;
}

export interface StreamJob {
    userId: string;
    /** Seconds. */
    total: number;
    remaining: number;
    sent: SentRow[];
    startedAt: number;
}

let job: StreamJob | null = null;
// startedAt doubles as the job's id on log rows, so two jobs in one millisecond still get different ones.
let lastStartedAt = 0;
let running = false;

export const changed = new Emitter<void>();

export const notify = (text: string) => baseNotify(text, TITLE);

export const currentJob = () => job;
export const jobRunning = () => job !== null;
export const pluginRunning = () => running;
export const setPluginRunning = (on: boolean) => void (running = on);

export const sentSeconds = (j: StreamJob) => j.total - j.remaining;

/** How a total splits into sends of just under 12 h each. */
export function splitSends(totalS: number) {
    const full = Math.floor(totalS / MAX_CLAIM_S);
    const left = totalS - full * MAX_CLAIM_S;
    const rest = full > 0 && left < LEFTOVER_S ? 0 : left;
    return { count: full + (rest > 0 ? 1 : 0), full, rest };
}

export const sendsLeft = (j: StreamJob) => splitSends(j.remaining).count;
export const sendsTotal = (j: StreamJob) => j.sent.length + sendsLeft(j);

export function formatWait(ms: number): string {
    const minutes = Math.round(ms / 60_000);
    if (minutes < 1) return "under a minute";
    if (minutes < 60) return `about ${minutes} min`;
    const hours = Math.floor(minutes / 60);
    return `about ${minutes % 60 ? `${hours} h ${minutes % 60} min` : `${hours} h`}`;
}

const isJob = (j: unknown): j is StreamJob => isRecord(j) && typeof j.userId === "string" && typeof j.total === "number"
    && typeof j.remaining === "number" && Array.isArray(j.sent) && typeof j.startedAt === "number";

function setJob(next: StreamJob | null): void {
    job = next;
    if (next) save(KEY, next);
    else forget(KEY);
    changed.emit();
}

/** Reads the kept job, if any. */
export function loadJob(): StreamJob | null {
    const saved = load<StreamJob | null>(KEY, null, isJob);
    if (saved && saved.remaining > 0) {
        job = { ...saved, sent: saved.sent.filter(r => isRecord(r) && typeof r.claimed === "number") };
        lastStartedAt = Math.max(lastStartedAt, saved.startedAt);
    } else {
        job = null;
    }
    changed.emit();
    return job;
}

/** Why a job can't start right now, "" when it can. */
export function whyNotStart(totalS: number): string {
    if (job) return "A job is already running.";
    if (!running) return "Add Streaming Time isn't running.";
    if (!cfg.unlocked) return "Turn on \"I understand the risk\" first.";
    if (!cfg.addTimeUnlocked) return "Turn on \"Allow Add Streaming Time\" first.";
    if (!me()) return "StreamIdler doesn't know which account this is yet.";
    if (!cfg.addTimeFriends) {
        if (!partnerId()) return "Set the partner account ID first, or turn on Friends mode.";
        if (partnerId() === me()) return "This is the partner account. Switch to the account that streams.";
    }
    if (!(Math.round(totalS) >= MIN_HOURS * 3600)) return `Add at least ${MIN_HOURS} hour.`;
    return "";
}

export function startJob(totalS: number): boolean {
    const total = Math.round(totalS);
    if (whyNotStart(total)) return false;
    const startedAt = lastStartedAt = Math.max(Date.now(), lastStartedAt + 1);
    setJob({ userId: me(), total, remaining: total, sent: [], startedAt });
    log.info(`adding ${total}s of streaming time`);
    return true;
}

function end(): StreamJob | null {
    const j = job;
    if (!j) return null;
    setJob(null);
    return j;
}

export function stopJob(): void {
    const j = end();
    if (!j) return;
    const sent = sentSeconds(j);
    log.info(`stopped with ${sent}s of ${j.total}s sent`);
    const waiting = pendingFor(j.startedAt) ? " One more send is still waiting for Discord's answer; it counts if it goes through." : "";
    notify((sent
        ? `Stopped: ${hoursText(sent)} of ${hoursWord(j.total)} were sent in ${j.sent.length} send${j.sent.length === 1 ? "" : "s"} and still count.`
        : "Stopped. Nothing was sent yet.") + waiting);
}

/** A send Discord accepted (2xx, or unconfirmed while analytics are being answered) comes off what's left. */
export function noteResult(row: LedgerRow, ok: boolean): void {
    if (!ok || !job || row.job !== job.startedAt) return;
    const claimed = Math.min(row.claimed, job.remaining);
    const next = { ...job, remaining: job.remaining - claimed, sent: [...job.sent, { hour: row.hour, at: row.sentAt, claimed: row.claimed }] };
    if (next.remaining >= LEFTOVER_S) return setJob(next);
    job = next;
    end();
    log.info(`done: ${next.total}s in ${next.sent.length} sends`);
    notify(`Done: ${hoursWord(next.total)} sent in ${next.sent.length} send${next.sent.length === 1 ? "" : "s"}. Discord adds them to your badge on its own schedule, which can take up to a day.`);
}

/**
 * Accepted sends for this job the saved job missed (it was saved before the answer came, or the answer came while the
 * plugin was off), so they come off what's left instead of being sent again.
 */
export function reconcileJob(rows: readonly LedgerRow[]): void {
    for (const row of rows) {
        const j = job;
        if (!j) return;
        if (row.job === j.startedAt && statusOk(row.status) && !j.sent.some(s => s.hour === row.hour && s.at === row.sentAt)) noteResult(row, true);
    }
}

export const claimSeconds = () => job ? Math.min(MAX_CLAIM_S, job.remaining) : 0;
export const jobId = () => job?.startedAt ?? 0;

/** Test hook. */
export function resetJob(): void {
    job = null;
    lastStartedAt = 0;
    running = false;
    forget(KEY);
    changed.clear();
}
