/*
 * StreamIdler for Sunbird
 * Port of cordmuffin's StreamIdler. Copyright (c) 2026 cordmuffin contributors and StreamIdler contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { cfg } from "../config";
import { farmWhy } from "../farm";
import { me, meChanged } from "../identity";
import { logger } from "../log";
import { onCleanup } from "../runtime";
import * as science from "../science";
import { claimSeconds, currentJob, jobId, loadJob, noteResult, notify, reconcileJob, sendsTotal, sentSeconds, setPluginRunning } from "./job";
import { type LedgerRow, ledgerRows, loadLedger } from "./ledger";
import { configureRaiser, idleRaiserHooks, raiseReport, settleClaim } from "./raiser";
import { loadReport, saveReport } from "./resend";
import { noteSendResult, noteStreamerReport, startScheduler, stopScheduler } from "./scheduler";
import { hoursText } from "../util";

const log = logger("addtime");

let running = false;
let announced = false;

/** Only the account that started the job earns, and only after both switches were turned on. */
export const isEnabled = (): boolean => {
    const job = currentJob();
    return running && job !== null && me() === job.userId && cfg.unlocked && cfg.addTimeUnlocked;
};

// A real report of this account's own farm stream is kept so later hours can send it again instead of asking for a restart.
function onRaised(props: Record<string, unknown>): void {
    saveReport(props, me());
}

function onResult(row: LedgerRow, ok: boolean): void {
    noteSendResult(ok);
    noteResult(row, ok);
}

function announce(): void {
    const job = currentJob();
    if (announced || !job || me() !== job.userId) return;
    announced = true;
    notify(`Continuing to add streaming time: ${hoursText(sentSeconds(job))} of ${hoursText(job.total)} h sent (${job.sent.length} of ${sendsTotal(job)}).`);
}

export function startAddTime(): void {
    if (running) return;
    running = true;
    announced = false;
    setPluginRunning(true);
    configureRaiser({
        whyNot: () => isEnabled() ? farmWhy() : "no job is running on this account",
        onRaised,
        claimSeconds,
        jobId,
        onStreamerReport: noteStreamerReport,
        onResult
    });
    science.setRaiser(raiseReport, settleClaim);
    loadLedger();
    loadReport();
    if (loadJob()) reconcileJob(ledgerRows());
    startScheduler(isEnabled);
    if (me()) announce();
    meChanged.on(announce);
    onCleanup(stopAddTime);
    log.info("ready");
}

export function stopAddTime(): void {
    if (!running) return;
    running = false;
    setPluginRunning(false);
    stopScheduler();
    // A send still waiting for its answer must still come off the kept job when it's accepted.
    configureRaiser({ ...idleRaiserHooks, onResult: noteResult });
    science.setRaiser(null, settleClaim);
}

export { currentJob };
