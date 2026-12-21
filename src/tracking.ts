/*
 * StreamIdler for Sunbird
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

// Why Streaming badge hours can go missing, and how to see it. Discord adds the badge up from the report each client
// sends when a stream ends, and its badge article asks for "Use data to personalize my Discord experience". The report only
// helps if analytics reach Discord at all: Sunbird's bundled No Telemetry plugin drops POST /science and is on by default.
// Settings can look right while something else stops the reports, so what is really sent and answered is watched too.

import { cfg } from "./config";
import { me } from "./identity";
import { logger } from "./log";
import { every } from "./runtime";
import * as science from "./science";
import { ago, errorText, HOUR_MS, isRecord, MINUTE, num } from "./util";

const log = logger("tracking");

const USAGE = "usage_statistics";
const PERSONALIZE = "personalization";
const CONSENT_URL = "/users/@me/consent";
const STREAMING_BADGE = 19;
const RETRY_MS = MINUTE;
const BADGE_EVERY_MS = HOUR_MS;
const CONSENTS_EVERY_MS = HOUR_MS;
/** Analytics are only called silent after the plugin has watched for this long. */
const SILENT_AFTER_MS = 15 * MINUTE;
const MAX_REPORTS = 15;

export interface ReportRow {
    at: number;
    participant: string;
    duration: number | null;
    viewers: number | null;
    /** The length actually sent when it was raised, else null. */
    claimed: number | null;
    /** The HTTP status, "pending" while waiting, or "unconfirmed" when no answer was seen. */
    status: number | "pending" | "unconfirmed";
}

export interface TrackingState {
    usageData: boolean | null;
    personalized: boolean | null;
    consentsAt: number;
    badgeLabel: string;
    badgeMissing: boolean;
    badgeUnreadable: boolean;
    badgeAt: number;
    reports: ReportRow[];
}

let usageData: boolean | null = null;
let personalized: boolean | null = null;
let consentsFor = "";
let consentsAt = 0;
let consentsTriedAt = 0;
let consentsBusy: Promise<boolean> | null = null;

let badgeLabel = "";
let badgeFor = "";
let badgeAt = 0;
let badgeMissing = false;
let badgeFails = 0;
let badgeBusy: Promise<boolean> | null = null;

let reports: ReportRow[] = [];

const ok = (status: number) => status >= 200 && status < 300;

function consentFlag(body: Record<string, unknown>, key: string): boolean | null {
    const entry = body[key];
    return isRecord(entry) && typeof entry.consented === "boolean" ? entry.consented : null;
}

function readConsents(body: unknown): boolean {
    if (!isRecord(body)) return false;
    const usage = consentFlag(body, USAGE);
    const personal = consentFlag(body, PERSONALIZE);
    if (usage === null && personal === null) return false;
    usageData = usage;
    personalized = personal;
    consentsFor = me();
    consentsAt = Date.now();
    return true;
}

/** Reads this account's privacy consents. Resolves to whether Discord answered with something usable. */
export function loadConsents(force = false): Promise<boolean> {
    const id = me();
    const now = Date.now();
    if (!id) return Promise.resolve(false);
    if (!force && consentsFor === id && now - consentsAt < CONSENTS_EVERY_MS) return Promise.resolve(true);
    if (consentsBusy) return consentsBusy;
    if (!force && now - consentsTriedAt < RETRY_MS) return Promise.resolve(false);
    consentsTriedAt = now;
    consentsBusy = (async () => {
        try {
            const res = await phoenix.discord.get(CONSENT_URL);
            if (!res.ok) return false;
            return readConsents(res.json());
        } catch (e) {
            log.warn("couldn't read the privacy settings:", errorText(e));
            return false;
        } finally {
            consentsBusy = null;
        }
    })();
    return consentsBusy;
}

export interface AllowResult {
    changed: string[];
    ok: boolean;
    error?: string;
}

/**
 * Turns on "Use data to improve Discord" and "Use data to personalize my Discord experience" for this account, the same
 * as Discord's own privacy settings do. Only ever called after the user said yes.
 */
export async function allowTracking(): Promise<AllowResult> {
    const known = await loadConsents(true);
    if (!known) return { changed: [], ok: false, error: "couldn't read your current privacy settings" };
    const grant = [...usageData === true ? [] : [USAGE], ...personalized === true ? [] : [PERSONALIZE]];
    if (grant.length === 0) return { changed: [], ok: true };
    try {
        const res = await phoenix.discord.post(CONSENT_URL, { grant, revoke: [] });
        if (!res.ok) return { changed: [], ok: false, error: `Discord answered ${res.status}` };
        try {
            if (!readConsents(res.json())) await loadConsents(true);
        } catch {
            await loadConsents(true);
        }
        return { changed: grant, ok: true };
    } catch (e) {
        return { changed: [], ok: false, error: errorText(e) };
    }
}

/** Discord's own number for the Streaming badge, like "22 hours streamed to others", which is the only one that counts. */
export function refreshBadge(force = false): Promise<boolean> {
    const id = me();
    if (!id) return Promise.resolve(false);
    if (!force && id === badgeFor && Date.now() - badgeAt < BADGE_EVERY_MS) return Promise.resolve(true);
    if (badgeBusy) return badgeBusy;
    if (id !== badgeFor) {
        badgeLabel = "";
        badgeMissing = false;
        badgeFails = 0;
    }
    badgeAt = Date.now();
    badgeFor = id;
    badgeBusy = (async () => {
        try {
            const res = await phoenix.discord.get(`/users/${id}/badges`);
            if (!res.ok) throw new Error(`status ${res.status}`);
            const body = res.json<unknown>();
            const list = isRecord(body) && Array.isArray(body.badges) ? body.badges : Array.isArray(body) ? body : null;
            if (badgeFor !== id) return false;
            const badge = list ? list.find(b => isRecord(b) && b.badge_id === STREAMING_BADGE) : undefined;
            badgeLabel = isRecord(badge) && typeof badge.info_label === "string" ? badge.info_label : "";
            badgeMissing = list !== null && !badge;
            badgeFails = 0;
            return true;
        } catch (e) {
            // Tried again after 5 minutes, then 10, 20, 40 and at most hourly, instead of every minute.
            if (badgeFor === id) badgeAt = Date.now() - BADGE_EVERY_MS + Math.min(60, 5 * 2 ** badgeFails++) * MINUTE;
            log.warn("couldn't read the Streaming badge:", errorText(e));
            return false;
        } finally {
            badgeBusy = null;
        }
    })();
    return badgeBusy;
}

export const streamingBadgeLabel = () => me() && me() === badgeFor ? badgeLabel : "";

export function state(): TrackingState {
    const mine = me() !== "" && me() === consentsFor;
    return {
        usageData: mine ? usageData : null,
        personalized: mine ? personalized : null,
        consentsAt: mine ? consentsAt : 0,
        badgeLabel: streamingBadgeLabel(),
        badgeMissing: badgeMissing && badgeFor === me(),
        badgeUnreadable: badgeFails >= 3 && badgeFor === me(),
        badgeAt,
        reports
    };
}

function record(row: ReportRow): void {
    reports = [...reports, row].slice(-MAX_REPORTS);
}

/** What looks wrong, in plain words. An empty list means nothing was found, not that hours are being counted. */
export function problems(now = Date.now()): string[] {
    const out: string[] = [];
    const t = state();
    if (t.usageData === false) out.push("\"Use data to improve Discord\" is off in your privacy settings.");
    if (t.personalized === false) out.push("\"Use data to personalize my Discord experience\" is off. Discord's badge article asks for it.");
    const s = science.stats();
    const watched = s.startedAt > 0 ? now - s.startedAt : 0;
    if (watched >= SILENT_AFTER_MS) {
        if (s.requests === 0) {
            out.push(`No analytics request has gone out in ${ago(s.startedAt, now).replace(" ago", "")}. Sunbird's bundled No Telemetry plugin drops them and is on by default; turn it off in Sunbird's settings to let reports out.`);
        } else if (s.answers === 0) {
            out.push("Analytics requests go out but Discord has not answered any. Something may be dropping them (the bundled No Telemetry plugin, or another blocker).");
        } else if (!science.alive(now)) {
            out.push(`The last analytics answer was ${ago(s.lastOkAt || s.lastAnswerAt, now)}, so reports may not be getting through.`);
        }
    }
    const last = [...reports].reverse().find(r => r.participant === "streamer");
    if (last && last.status !== "pending" && last.status !== "unconfirmed" && !ok(last.status)) {
        out.push(`The last stream report you sent was answered with ${last.status}.`);
    }
    if (last && last.status === "unconfirmed") out.push("The last stream report went out but no answer was seen, so it may have been dropped.");
    return out;
}

export function start(): void {
    science.streamEnds.on(report => {
        const duration = num(report.props.duration, NaN);
        const viewers = num(report.props.max_viewers, NaN);
        record({
            at: report.at,
            participant: report.participant,
            duration: Number.isFinite(duration) ? duration : null,
            viewers: Number.isFinite(viewers) ? viewers : null,
            claimed: report.claimed,
            status: "pending"
        });
    });
    science.reportAnswers.on(({ report, status }) => {
        const result: ReportRow["status"] = status === 0 ? "unconfirmed" : status;
        reports = reports.map(r => r.at === report.at && r.participant === report.participant && r.status === "pending" ? { ...r, status: result } : r);
    });
    // Only an unlocked plugin reads anything by itself. The buttons and /streamidler check always work.
    every(MINUTE, () => {
        if (!cfg.unlocked || !me()) return;
        void loadConsents();
        void refreshBadge();
    }, "tracking");
}

/** Test hook. */
export function reset(): void {
    usageData = personalized = null;
    consentsFor = "";
    consentsAt = consentsTriedAt = badgeAt = 0;
    consentsBusy = badgeBusy = null;
    badgeLabel = badgeFor = "";
    badgeMissing = false;
    badgeFails = 0;
    reports = [];
}
