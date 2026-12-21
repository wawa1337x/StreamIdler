/*
 * StreamIdler for Sunbird
 * Port of cordmuffin's StreamIdler. Copyright (c) 2026 cordmuffin contributors and StreamIdler contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

// Raises the length of this account's own stream report before it reaches Discord. THIS SENDS NUMBERS THAT DID NOT HAPPEN,
// which is the kind of thing Discord bans for. It only ever touches a real stream report of this account, only while a job
// runs, only for a stream that looked like the farm, and at most once per UTC hour.

import { logger } from "../log";
import * as science from "../science";
import { type Props } from "../science";
import { HOUR_MS, jsonCopy, utcHour } from "../util";
import { EDGE_MS, MAX_CLAIM_S, MAX_TRIES, MIN_REAL_S } from "./constants";
import { addRow, hourTaken, type LedgerRow, type RowStatus, rowsInHour, settleRow, statusOk } from "./ledger";

const log = logger("raiser");

export interface RaiserHooks {
    /** Why a report can't be raised here right now, "" when it can. */
    whyNot(): string;
    /** A real report of this account's own stream (the farm's, or in Friends mode any watched one), copied before it was raised, to be sent again in later hours. Also called when the hour already had its send. */
    onRaised(props: Props): void;
    /** What this hour's report should claim: min(cap, what the job has left), 0 without a job. */
    claimSeconds(): number;
    /** startedAt of the running job, stored on each row so a late answer can't count toward a different job. */
    jobId(): number;
    onStreamerReport(): void;
    onResult(row: LedgerRow, ok: boolean): void;
}

export const idleRaiserHooks: RaiserHooks = {
    whyNot: () => "no job is running",
    onRaised: () => { },
    claimSeconds: () => 0,
    jobId: () => 0,
    onStreamerReport: () => { },
    onResult: () => { }
};

let hooks: RaiserHooks = idleRaiserHooks;
export const configureRaiser = (h: RaiserHooks) => void (hooks = h);

const skip = (why: string) => {
    log.info(`stream report left as it is: ${why}`);
    return null;
};

/**
 * Raises `p` in place when everything allows it, and returns the ledger row id of the send. `whyNot` is why this report may
 * not be touched at all, "" when it may, and "" for a report this plugin sends again itself.
 */
export function tryRaise(p: Props, whyNot: string): string | null {
    if (whyNot) return skip(whyNot);
    // Only a report in the shape the client writes is touched: a number written as text, or anything else odd, is left alone.
    const real = p.duration;
    const viewers = p.max_viewers;
    if (typeof real !== "number" || !Number.isFinite(real)) return skip("the report's duration isn't a number");
    if (real < MIN_REAL_S) return skip(`the stream ran for less than ${MIN_REAL_S}s`);
    if (typeof viewers !== "number" || !Number.isFinite(viewers)) return skip("the report's viewer count isn't a number");
    if (viewers < 1) return skip("nobody watched the stream");
    const goal = Math.min(MAX_CLAIM_S, Math.floor(hooks.claimSeconds()));
    if (!(goal > 0)) return skip("no job is running");
    const now = Date.now();
    const into = now % HOUR_MS;
    if (into < EDGE_MS || into > HOUR_MS - EDGE_MS) return skip("too close to the edge of the hour");
    const hour = utcHour(now);
    if (hourTaken(hour)) return skip("this hour already has a send");
    if (rowsInHour(hour) >= MAX_TRIES) return skip("this hour already had its tries");
    const job = hooks.jobId();

    // Over the cap Discord credits nothing, so it's trimmed to the cap and still counts.
    if (real > MAX_CLAIM_S) {
        p.duration = MAX_CLAIM_S;
        if (typeof p.duration_aggregation === "number") p.duration_aggregation = Math.min(MAX_CLAIM_S, p.duration_aggregation);
        log.info(`trimming stream report from ${real}s to ${MAX_CLAIM_S}s`);
        return addRow({ hour, sentAt: now, real, claimed: MAX_CLAIM_S, viewers, status: "pending", job });
    }

    // Already covers what's left: it goes out as it is and counts at its real value.
    if (real >= goal) {
        log.info(`stream report of ${real}s already covers the ${goal}s left, sending it as it is`);
        return addRow({ hour, sentAt: now, real, claimed: real, viewers, status: "pending", job });
    }

    const delta = goal - real;
    p.duration = goal;
    if (typeof p.duration_aggregation === "number") p.duration_aggregation = Math.min(MAX_CLAIM_S, p.duration_aggregation + delta);
    log.info(`raising stream report from ${real}s to ${goal}s`);
    return addRow({ hour, sentAt: now, real, claimed: goal, viewers, status: "pending", job });
}

/** What the analytics watcher calls for a streamer report on its way out. Changes `props` and returns a claim id, or leaves it alone. */
export function raiseReport(props: Props): string | null {
    try {
        hooks.onStreamerReport();
    } catch (e) {
        log.error("stream report listener failed:", String((e as Error)?.message ?? e));
    }
    if (hooks === idleRaiserHooks) return null;
    let whyNot = "";
    try {
        whyNot = hooks.whyNot();
    } catch (e) {
        whyNot = "the stream check failed";
        log.error("stream report check failed:", String((e as Error)?.message ?? e));
    }
    // Copied before raising, so what's kept is the stream's real length. It is kept whenever the stream was one that may
    // be raised, also when this hour already had its send, so a real report is never wasted.
    const real = whyNot ? null : jsonCopy(props);
    const claim = tryRaise(props, whyNot);
    if (real) {
        try {
            hooks.onRaised(real);
        } catch (e) {
            log.error("couldn't keep the stream report:", String((e as Error)?.message ?? e));
        }
    }
    return claim;
}

/** A send's outcome: an HTTP status, or "unconfirmed" when no answer was seen in time. */
export function settleClaim(claim: string, status: number | "unconfirmed"): void {
    let final: Exclude<RowStatus, "pending">;
    if (typeof status === "number") final = status > 0 ? status : "failed";
    // No answer for this one: it counts only while analytics are visibly being answered, so a blocked or dropped
    // report never counts toward a job.
    else final = science.alive() ? "unconfirmed" : "failed";
    const ok = statusOk(final);
    if (ok) log.info("stream report accepted:", final);
    else log.warn("stream report failed:", final, "- this hour stays open");
    const row = settleRow(claim, final);
    if (!row) return;
    try {
        hooks.onResult(row, ok);
    } catch (e) {
        log.error("couldn't count the send:", String((e as Error)?.message ?? e));
    }
}
