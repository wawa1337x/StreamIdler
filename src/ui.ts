/*
 * StreamIdler for Sunbird
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { MAX_HOURS, MIN_HOURS } from "./addTime/constants";
import { currentJob, sendsLeft, sendsTotal, sentSeconds, splitSends, startJob, stopJob, whyNotStart } from "./addTime/job";
import { clearLedger, ledgerRows, type RowStatus } from "./addTime/ledger";
import { cancelReminder, dismissPrompt, finishAt, firstSlot, plan, remindLater, restartPrompt, whyNoPrompt } from "./addTime/scheduler";
import * as calls from "./calls";
import { cfg, reportEveryMs } from "./config";
import * as farm from "./farm";
import { me } from "./identity";
import { logger } from "./log";
import { notify } from "./notice";
import { every, onCleanup } from "./runtime";
import * as science from "./science";
import * as tracking from "./tracking";
import { ago, clamp, errorText, formatClock, formatDuration, hoursText, MINUTE } from "./util";

const log = logger("ui");

function statusOf(s: RowStatus): string {
    if (s === "pending") return "waiting for Discord's answer";
    if (s === "unconfirmed") return "no answer seen, counted";
    if (s === "failed") return "failed";
    return `answered ${s}`;
}

/** The Add Streaming Time part of the status, one line each. */
export function jobLines(now = Date.now()): string[] {
    const job = currentJob();
    if (!job) {
        return [cfg.addTimeUnlocked && cfg.unlocked ? "Add Streaming Time: no job running." : "Add Streaming Time: off."];
    }
    const lines = [`Add Streaming Time: ${hoursText(sentSeconds(job))} of ${hoursText(job.total)} h sent (${job.sent.length} of ${sendsTotal(job)} sends)`];
    const p = plan(now);
    lines.push(`  ${p.note}`);
    const left = sendsLeft(job);
    if (left > 0) {
        const next = p.nextEndAt ?? firstSlot(now);
        lines.push(`  Next send around ${formatClock(next)}${left > 1 ? `, all done around ${formatClock(finishAt(next, left))}` : ""}.`);
    }
    if (me() !== job.userId) lines.push("  The job belongs to another account, so nothing happens on this one.");
    return lines;
}

/** Friends mode's restart prompt, as status lines: what it asks, or the reminder that is set. */
function restartLines(now: number): string[] {
    const p = restartPrompt(now);
    return p.show ? [`  ${p.remindAt ? "" : "Restart needed. "}${p.text}`] : [];
}

function farmLines(now: number): string[] {
    const f = farm.status(now);
    const friends = farm.friendsMode();
    const label = friends ? "Friends" : "Farm";
    const lines: string[] = [];
    switch (f.phase) {
        case "off": lines.push(`${label}: off. ${f.reason}.`); break;
        case "idle": lines.push(`${label}: no Go Live running.`); break;
        case "waiting": lines.push(`${label}: Go Live is up but not counting: ${f.reason}.`); break;
        default: lines.push(friends
            ? `Friends: counting (${f.watching === true ? "someone is watching" : "someone is in the call"}).`
            : `Farm: counting (your partner ${f.watching === true ? "is watching" : "is in the call"}).`);
    }
    if (f.stream) {
        lines.push(`  Go Live since ${formatClock(f.stream.startedAt)} (${formatDuration(now - f.stream.startedAt)}).`);
        if (f.crowded) lines.push("  Someone besides you and your partner is in the call or watching, so Add Streaming Time won't touch this stream.");
        if (!f.viewersKnown) lines.push("  This build doesn't say who watches, so \"watching\" is only guessed from who is in the call.");
    }
    if (friends) lines.push(...restartLines(now));
    lines.push(`  Counted: ${formatDuration(f.sessionMs)} this stream, ${formatDuration(f.watchedSinceReport)} not reported yet, ${formatDuration(f.totalMs)} in total on this account.`);
    const every = reportEveryMs();
    if (!cfg.reminders || every === 0) lines.push("  Restart reminders are off.");
    else if (f.nextReportMs !== null) lines.push(`  Next restart reminder in ${formatDuration(f.nextReportMs)}.`);
    return lines;
}

function reportLines(now: number): string[] {
    const t = tracking.state();
    const lines: string[] = [];
    const recent = t.reports.slice(-3).reverse();
    if (recent.length === 0) lines.push("Reports: none seen since StreamIdler started.");
    for (const r of recent) {
        const len = r.duration === null ? "?" : formatDuration(r.duration * 1000);
        const sent = r.claimed !== null ? `, sent as ${formatDuration(r.claimed * 1000)}` : "";
        lines.push(`Report ${ago(r.at, now)}: ${r.participant === "streamer" ? "you streamed" : r.participant || "stream"} ${len}${sent}, ${r.viewers ?? "?"} viewers, ${r.status === "pending" ? "waiting for Discord's answer" : r.status === "unconfirmed" ? "no answer seen" : `answered ${r.status}`}.`);
    }
    return lines;
}

export function statusLines(now = Date.now()): string[] {
    const lines = [...farmLines(now), ...reportLines(now)];
    const t = tracking.state();
    lines.push(t.badgeLabel ? `Badge: ${t.badgeLabel}` : t.badgeMissing ? "Badge: this account has no Streaming badge yet." : "Badge: not checked yet (press Check).");
    const s = science.stats();
    lines.push(`Analytics: ${s.requests} requests seen, ${s.answers} answered${science.alive(now) ? "" : ", none answered lately"}.`);
    const problems = tracking.problems(now);
    for (const p of problems) lines.push(`Problem: ${p}`);
    lines.push(...jobLines(now));
    return lines;
}

export const statusText = (now = Date.now()) => statusLines(now).join("\n");

export function probeLines(): string[] {
    const lines = ["Hooks this Phoenix build offered:"];
    for (const name of calls.EVENTS) lines.push(`  ${name}: ${calls.hooked[name] ? "yes" : "no"}`);
    let handles = "";
    try {
        handles = Object.keys(phoenix.gateway).filter(k => /stream|voice|call|rtc|science/i.test(k)).sort().join(", ");
    } catch {
        // The handles can't be listed on every build.
    }
    lines.push(`Gateway handles that look relevant: ${handles || "none listed"}`);
    const s = science.stats();
    lines.push(`Analytics: ${s.requests} requests, ${s.answers} answers, last status ${s.lastStatus || "none"}, token seen: ${s.envelope ? "yes" : "no"}.`);
    const types = science.seenTypes();
    if (types.length === 0) lines.push("Event types: none recorded. Turn on \"Log analytics event names\" and use Discord for a while.");
    else {
        lines.push("Event types seen (names only):");
        for (const t of types.slice(0, 25)) lines.push(`  ${t.type} x${t.count}`);
    }
    return lines;
}

export function logLines(): string[] {
    const rows = [...ledgerRows()].reverse().slice(0, 20);
    if (rows.length === 0) return ["No sends yet."];
    return rows.map(r => `${formatClock(r.sentAt)}: real ${formatDuration(r.real * 1000)} -> sent ${hoursText(r.claimed)} h, ${r.viewers} viewer${r.viewers === 1 ? "" : "s"}, ${statusOf(r.status)}`);
}

async function sheet(title: string, text: string, options?: string[]): Promise<number> {
    try {
        return await phoenix.ui.showSheet({ title, text, options });
    } catch (e) {
        log.warn("couldn't show a sheet:", errorText(e));
        notify(text, title);
        return -1;
    }
}

async function confirm(title: string, message: string, yes: string): Promise<boolean> {
    try {
        return await phoenix.ui.choose({ title, message, options: [yes, "Cancel"] }) === 0;
    } catch (e) {
        log.warn("couldn't ask:", errorText(e));
        return false;
    }
}

/** What the status box offers for Add Streaming Time: stop the running job, or start one. Nothing while the feature is off. */
function jobChoice(): { label: string; run: () => unknown } | null {
    // A job that is still kept can always be stopped, even after a switch was turned off.
    if (currentJob()) return { label: "Stop job", run: stopJobFlow };
    if (!cfg.unlocked || !cfg.addTimeUnlocked) return null;
    const hours = jobHours();
    return { label: Number.isFinite(hours) ? `Start job (${hours} h)` : "Start job", run: () => startJobFlow() };
}

// The box shows a snapshot, so it opens again after a job button to show the new state. Each round needs a tap of
// the user's; the cap only guards against a host that keeps answering at once.
const STATUS_ROUNDS = 6;

export async function showStatus(): Promise<void> {
    for (let round = 0; round < STATUS_ROUNDS; round++) {
        const job = jobChoice();
        const picked = await sheet("StreamIdler", statusText(), job ? ["Check tracking and badge", job.label] : ["Check tracking and badge"]);
        if (picked === 0) return runCheck();
        if (picked !== 1 || !job) return;
        await job.run();
    }
}

export async function runCheck(): Promise<void> {
    const [consents, badge] = await Promise.all([tracking.loadConsents(true), tracking.refreshBadge(true)]);
    const t = tracking.state();
    const lines: string[] = [];
    lines.push(consents
        ? `Privacy: "Use data to improve Discord" is ${t.usageData === null ? "unknown" : t.usageData ? "on" : "off"}, "Use data to personalize my Discord experience" is ${t.personalized === null ? "unknown" : t.personalized ? "on" : "off"}.`
        : "Privacy: couldn't read your privacy settings right now.");
    lines.push(badge
        ? t.badgeLabel ? `Badge: ${t.badgeLabel}` : t.badgeMissing ? "Badge: this account has no Streaming badge yet." : "Badge: Discord gave no label for it."
        : "Badge: couldn't read it right now.");
    const problems = tracking.problems();
    lines.push(problems.length ? "" : "Nothing found that would hold the hours back. That doesn't prove they are being counted.");
    for (const p of problems) lines.push(`Problem: ${p}`);
    const fixable = t.usageData === false || t.personalized === false;
    const picked = await sheet("Tracking check", lines.join("\n").trim(), fixable ? ["Allow tracking for the badge"] : undefined);
    if (picked === 0) await runAllow();
}

export async function runAllow(): Promise<void> {
    const yes = await confirm(
        "Turn on tracking for this account?",
        "This changes your Discord privacy settings: it turns on \"Use data to improve Discord\" and \"Use data to personalize my Discord experience\". Discord's badge article asks for them. You can turn them off again in User Settings, Data & Privacy.",
        "Turn on"
    );
    if (!yes) return;
    const result = await tracking.allowTracking();
    if (!result.ok) notify(`Couldn't change your privacy settings: ${result.error ?? "unknown error"}.`);
    else if (result.changed.length === 0) notify("Both privacy settings were already on.");
    else notify("Privacy settings are on for this account.");
}

export async function showLog(): Promise<void> {
    await sheet("Add Streaming Time log", logLines().join("\n"));
}

export async function showProbe(): Promise<void> {
    await sheet("StreamIdler probe", probeLines().join("\n"));
}

/** The hours a new job adds: the number given, or the "Hours to add" setting, kept to what is allowed. */
function jobHours(hours?: number): number {
    const wanted = typeof hours === "number" && Number.isFinite(hours) ? hours : cfg.addTimeHours;
    return Math.round(clamp(wanted, MIN_HOURS, MAX_HOURS));
}

export function startJobFlow(hours?: number): Promise<string> {
    const h = jobHours(hours);
    return (async () => {
        const total = h * 3600;
        const why = whyNotStart(total);
        if (why) {
            notify(why, "Add Streaming Time");
            return why;
        }
        const sends = splitSends(total).count;
        const yes = await confirm(
            "Start Add Streaming Time?",
            `This raises your own stream reports to add ${h} hours in ${sends} send${sends === 1 ? "" : "s"}. That is not what happened, and Discord can warn or ban accounts for it.${cfg.addTimeFriends ? " In Friends mode that includes any Go Live of yours that someone watches while the job runs." : ""} Continue?`,
            "Start"
        );
        if (!yes) return "cancelled";
        if (!startJob(total)) {
            const again = whyNotStart(total) || "it couldn't start";
            notify(again, "Add Streaming Time");
            return again;
        }
        const slot = firstSlot();
        const where = cfg.addTimeFriends ? "Go Live in a call with someone watching" : "Go Live to your partner";
        notify(`Job started: ${h} hours in ${sends} send${sends === 1 ? "" : "s"}. ${where} and end it between minutes 4 and 53 of an hour. The first send can go out around ${formatClock(slot)}.`, "Add Streaming Time");
        return "";
    })();
}

export function stopJobFlow(): void {
    if (!currentJob()) notify("No job is running.", "Add Streaming Time");
    else stopJob();
}

export function clearLogFlow(): void {
    clearLedger();
    notify("Send log cleared. This and the previous hour stay.", "Add Streaming Time");
}

export function resetCountersFlow(): void {
    farm.resetCounters();
    notify("Counters reset for this account.");
}

/** What "Remind me later" offers, in minutes. */
const REMIND_CHOICES = [
    { label: "In 15 minutes", minutes: 15 },
    { label: "In 30 minutes", minutes: 30 },
    { label: "In 1 hour", minutes: 60 },
    { label: "In 2 hours", minutes: 120 }
];

/** Friends mode: asks for a notification to restart the stream later. Returns what to tell the user. */
export function remindResult(minutes: number): string {
    return remindLater(minutes) || `Reminder set for ${formatClock(Date.now() + Math.round(minutes) * MINUTE)}. Then end Go Live and start it again.`;
}

/** Friends mode: hides the restart prompt until the next Go Live. */
export const dismissResult = (): string => dismissPrompt() || "Restart prompt hidden until your next Go Live.";

export const cancelReminderResult = (): string => cancelReminder() || "Reminder cancelled.";

/** `/streamidler restart`: whether the stream needs a restart now. */
export function restartStatus(now = Date.now()): string {
    const why = whyNoPrompt();
    if (why) return why;
    const p = restartPrompt(now);
    return p.show ? `${p.remindAt ? "" : "Restart needed. "}${p.text}` : "No restart is needed right now.";
}

async function remindMenu(): Promise<void> {
    const picked = await sheet("Remind me to restart", "When should StreamIdler remind you to end Go Live and start it again?", REMIND_CHOICES.map(c => c.label));
    const choice = REMIND_CHOICES[picked];
    if (choice) notify(remindResult(choice.minutes), "Add Streaming Time");
}

/** The panel cuts a line at its width, so a longer text is broken into short lines. */
function wrap(text: string, width = 36): string[] {
    const lines: string[] = [];
    let line = "";
    for (const word of text.split(/\s+/).filter(Boolean)) {
        if (line && line.length + 1 + word.length > width) {
            lines.push(line);
            line = word;
        } else {
            line = line ? `${line} ${word}` : word;
        }
    }
    if (line) lines.push(line);
    return lines;
}

function panelFor(now: number): Phoenix.UserPanel | null {
    const f = farm.status(now);
    const job = currentJob();
    if ((f.phase === "off" || f.phase === "idle") && !job) return null;
    const every = reportEveryMs();
    const prompt = restartPrompt(now);
    const sub: string[] = [];
    if (f.phase === "counting") sub.push(`${formatDuration(f.watchedSinceReport)} not reported yet`);
    else if (f.phase === "waiting") sub.push(f.reason);
    if (job) sub.push(`Job: ${hoursText(sentSeconds(job))} of ${hoursText(job.total)} h`);
    if (prompt.show) sub.push(...wrap(prompt.text));
    const status = { label: "Status", onPress: () => void showStatus() };
    const buttons: Phoenix.UserPanel["buttons"] = !prompt.show
        ? [status, { label: "Check", onPress: () => void runCheck() }]
        : prompt.remindAt
            ? [{ label: "Cancel reminder", onPress: () => notify(cancelReminderResult(), "Add Streaming Time") }, status]
            : [
                { label: "Remind me later", onPress: () => void remindMenu() },
                { label: "Dismiss", onPress: () => notify(dismissResult(), "Add Streaming Time") },
                status
            ];
    return {
        title: prompt.show ? prompt.remindAt ? "StreamIdler: reminder set" : "StreamIdler: restart needed"
            : f.phase === "counting" ? "StreamIdler: counting" : f.phase === "waiting" ? "StreamIdler: waiting" : "StreamIdler",
        subtitle: sub.join("\n") || undefined,
        progress: every > 0 && f.live ? { value: clamp(f.watchedSinceReport / every, 0, 1), start: formatDuration(f.watchedSinceReport), end: formatDuration(every) } : undefined,
        buttons
    };
}

/** The panel above the account row (desktop only) and a header button for everyone. Both are optional extras. */
export function startUi(): void {
    try {
        const handle = phoenix.ui.addUserPanel(panelFor(Date.now()) ?? { title: "StreamIdler" });
        if (!panelFor(Date.now())) handle.update(null);
        onCleanup(() => handle());
        every(5_000, () => handle.update(panelFor(Date.now())), "panel");
    } catch (e) {
        log.info("no user panel here:", errorText(e));
    }
    try {
        const remove = phoenix.ui.addHeaderButton({
            icon: "res://ic_mana_video",
            label: "StreamIdler",
            onPress: () => void showStatus()
        });
        onCleanup(() => remove());
    } catch (e) {
        log.info("no header button here:", errorText(e));
    }
}

