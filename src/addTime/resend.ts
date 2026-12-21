/*
 * StreamIdler for Sunbird
 * Port of cordmuffin's StreamIdler. Copyright (c) 2026 cordmuffin contributors and StreamIdler contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

// EXPERIMENTAL. Sends the newest real report of this account's farm stream again, raised to this hour's claim, so a job
// doesn't need a stream restart every hour. The original replayed it through Discord's own tracker; a plugin has no tracker,
// so this builds the request itself from the last analytics batch it saw. Whether Discord credits such a replay has not been
// verified against a real Discord.

import { logger } from "../log";
import { forget, load, save } from "../runtime";
import * as science from "../science";
import { type Props } from "../science";
import { errorText, HOUR_MS, isRecord, jsonCopy } from "../util";
import { MIN_REAL_S } from "./constants";
import { settleClaim, tryRaise } from "./raiser";

const log = logger("resend");

const KEY = "addtime.report";
// Sending the same report again was credited in full at ages of one, two, three and five hours, and sending the same one
// five times over didn't wear it out. Past that a stream is ended instead. Sends land near :04, so the ages actually used are
// the whole hours one to five; the half hour is only slack.
export const MAX_AGE_MS = 5 * HOUR_MS + 30 * 60_000;

// Stamped by the client when a report is handed to its tracker. The saved ones are the old hour's, so they're made new.
const STAMPED = ["client_track_timestamp", "client_send_timestamp"];

interface Saved {
    props: Props;
    /** When the stream this report describes ended. */
    at: number;
    /** The account it belongs to: another account's report would be sent as that account's time. */
    userId: string;
}

let saved: Saved | null = null;

const usable = (p: Props) =>
    typeof p.media_session_id === "string" && p.media_session_id !== ""
    && typeof p.duration === "number" && p.duration >= MIN_REAL_S
    && typeof p.max_viewers === "number" && p.max_viewers >= 1;

const isSaved = (v: unknown): v is Saved =>
    isRecord(v) && isRecord(v.props) && typeof v.at === "number" && typeof v.userId === "string" && usable(v.props);

export function loadReport(): void {
    saved = load<Saved | null>(KEY, null, isSaved);
}

/** Keeps the newest real report of this account's own farm stream, as it was before any raise. */
export function saveReport(props: Props, userId: string): void {
    if (!userId || !usable(props)) return;
    const copy = jsonCopy(props);
    if (!copy) return;
    saved = { props: copy, at: Date.now(), userId };
    save(KEY, saved);
}

export function forgetReport(): void {
    saved = null;
    forget(KEY);
}

export const hasReport = () => saved !== null;

/** How long ago the saved report's stream ended, or null when there is nothing to send again. */
export function reportAge(userId: string, now = Date.now()): number | null {
    if (!saved || saved.userId !== userId) return null;
    const age = now - saved.at;
    return age >= 0 ? age : null;
}

/** Whether the saved report will still be young enough to send again at `at`, a time to come. */
export function reportUsableAt(userId: string, at: number): boolean {
    const age = reportAge(userId, at);
    return age !== null && age < MAX_AGE_MS;
}

/** Whether this hour's time can be sent without a stream restart: a fresh enough report, a token to send with, and analytics getting through. */
export function canResend(userId: string, now = Date.now()): boolean {
    const age = reportAge(userId, now);
    return age !== null && age < MAX_AGE_MS && science.envelopeReady() && science.alive(now);
}

/** A new id in the old one's shape: same length, digits for digits, upper for upper, lower for lower. */
export function freshUuid(old: string): string {
    const pick = (chars: string) => chars[Math.floor(Math.random() * chars.length)];
    let out = "";
    for (const ch of old) {
        if (/[0-9]/.test(ch)) out += pick("0123456789");
        else if (/[A-Z]/.test(ch)) out += pick("ABCDEFGHIJKLMNOPQRSTUVWXYZ");
        else if (/[a-z]/.test(ch)) out += pick("abcdefghijklmnopqrstuvwxyz");
        else out += ch;
    }
    return out;
}

/**
 * Sends the saved report again, raised to this hour's claim. Resolves to whether Discord took it. The ledger row is settled
 * with the status of this very request, so unlike an in-flight raise nothing has to be guessed.
 */
export async function resendReport(userId: string, now = Date.now()): Promise<boolean> {
    if (!saved || !canResend(userId, now)) return false;
    const props = jsonCopy(saved.props);
    if (!props) return false;
    for (const key of STAMPED) if (key in saved.props) props[key] = now;
    if (typeof props.client_uuid === "string") props.client_uuid = freshUuid(props.client_uuid);
    const claim = tryRaise(props, "");
    if (!claim) return false;
    try {
        const status = await science.post([{ type: "video_stream_ended", properties: props }]);
        settleClaim(claim, status);
        log.info(`sent the saved stream report again (${Math.round((now - saved.at) / 60_000)} min old), answered ${status}`);
        return status >= 200 && status < 300;
    } catch (e) {
        log.error("couldn't send the saved stream report again:", errorText(e));
        settleClaim(claim, 0);
        return false;
    }
}

export const MAX_REPORT_AGE_MS = MAX_AGE_MS;

/** Test hook. */
export function resetReport(): void {
    saved = null;
    forget(KEY);
}

