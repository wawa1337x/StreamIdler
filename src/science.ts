/*
 * StreamIdler for Sunbird
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

// Discord counts the Streaming badge from the `video_stream_ended` analytics event a client sends when a stream ends.
// This watches the client's own POST /science batches (and Discord's answers to them). It reads, and only while a
// raiser is installed does it ever change one. Nothing is sent from here except through post().

import { cfg } from "./config";
import { meChanged } from "./identity";
import { logger } from "./log";
import { every, isAlive, onCleanup } from "./runtime";
import { Emitter, errorText, isRecord, jsonCopy } from "./util";

const log = logger("science");

/** How long a request may go unanswered before it's written off. */
export const ANSWER_WAIT_MS = 2 * 60_000;
/** A 2xx answer this recent proves analytics get through (nothing is blocking them). */
export const ALIVE_MS = 30 * 60_000;
const MAX_TYPES = 60;
const MAX_PENDING = 40;

export type Props = Record<string, unknown>;

export interface StreamEnd {
    at: number;
    /** "streamer" for the one who streamed, "receiver" for a watcher. */
    participant: string;
    /** A copy taken before anything could change it. */
    props: Props;
    /** Ledger row id when this report was raised. */
    claim: string | null;
    /** The duration it left with when raised, else null. */
    claimed: number | null;
}

export interface ReportAnswer {
    report: StreamEnd;
    /** The HTTP status, or 0 when no answer was seen in time. */
    status: number;
}

/** Called for a streamer report before it leaves. May change `props`; returns a claim id when it did. */
export type Raiser = (props: Props) => string | null;
/** Called with a claim's outcome: the HTTP status, or "unconfirmed" when no answer was seen. */
export type Settler = (claim: string, status: number | "unconfirmed") => void;

let raiser: Raiser | null = null;
let settler: Settler | null = null;

export function setRaiser(next: Raiser | null, settle: Settler | null): void {
    raiser = next;
    settler = settle;
}

/** Every video_stream_ended in an outgoing batch, as it left. */
export const streamEnds = new Emitter<StreamEnd>();
/** The answer to a batch that carried one. */
export const reportAnswers = new Emitter<ReportAnswer>();

interface Pending {
    at: number;
    claim: string | null;
    reports: StreamEnd[];
}

const pending: Pending[] = [];
let lastSeenAt = 0;
let lastAnswerAt = 0;
let lastOkAt = 0;
let lastStatus = 0;
let requestCount = 0;
let answerCount = 0;
let startedAt = 0;
// The batch's top-level fields besides `events` (the analytics token). Memory only: never saved and never logged.
let envelope: Props | null = null;
let envelopeAt = 0;
let ownBody = "";
let bigIntWarned = false;
const types = new Map<string, { count: number; last: number }>();

const ok = (status: number) => status >= 200 && status < 300;

/** A 2xx answer to an analytics request was seen lately. */
export const alive = (now = Date.now()) => lastOkAt > 0 && now - lastOkAt < ALIVE_MS;

export interface ScienceStats {
    requests: number;
    answers: number;
    lastSeenAt: number;
    lastAnswerAt: number;
    lastOkAt: number;
    lastStatus: number;
    startedAt: number;
    envelope: boolean;
}

export function stats(): ScienceStats {
    return { requests: requestCount, answers: answerCount, lastSeenAt, lastAnswerAt, lastOkAt, lastStatus, startedAt, envelope: envelope !== null };
}

export const envelopeReady = () => envelope !== null;

/** Event type names seen in analytics batches, most frequent first. Names only. */
export function seenTypes(): Array<{ type: string; count: number; last: number }> {
    return [...types.entries()].map(([type, v]) => ({ type, ...v })).sort((a, b) => b.count - a.count);
}

export function resetSeen(): void {
    types.clear();
}

// Re-serializing a body is only safe when no number in it is too big for a double, or it would be rounded.
const BIG_INT = /[:[,]\s*-?\d{16,}(?![\d.eE])/;
export const hasBigInt = (body: string) => BIG_INT.test(body);

function rememberType(type: string, now: number): void {
    const known = types.get(type);
    if (known) {
        known.count++;
        known.last = now;
        return;
    }
    if (types.size >= MAX_TYPES) return;
    types.set(type, { count: 1, last: now });
}

/** The envelope belongs to the account that was shown when it was seen, so it is dropped when another one is shown. */
export function forgetEnvelope(): void {
    envelope = null;
    envelopeAt = 0;
}

function captureEnvelope(data: Record<string, unknown>, now: number): void {
    const rest: Props = {};
    for (const [key, value] of Object.entries(data)) if (key !== "events") rest[key] = value;
    const copy = jsonCopy(rest);
    if (copy) {
        envelope = copy;
        envelopeAt = now;
    }
}

function settle(claim: string, status: number | "unconfirmed"): void {
    try {
        settler?.(claim, status);
    } catch (e) {
        log.error("couldn't settle a send:", errorText(e));
    }
}

/** Writes a request off as unanswered: its claim is settled as unconfirmed and its reports get status 0. */
function retire(entry: Pending): void {
    if (entry.claim) settle(entry.claim, "unconfirmed");
    for (const report of entry.reports) reportAnswers.emit({ report, status: 0 });
}

function expire(now: number): void {
    while (pending.length > 0 && now - pending[0].at > ANSWER_WAIT_MS) retire(pending.shift()!);
}

function onRequest(req: Phoenix.InterceptedRequest): Phoenix.RequestHookResult {
    if (!isAlive()) return;
    const body = req.body;
    if (ownBody && body === ownBody) return;
    const now = Date.now();
    lastSeenAt = now;
    requestCount++;
    const entry: Pending = { at: now, claim: null, reports: [] };
    pending.push(entry);
    // A queue this long means answers aren't coming back. The oldest is written off like any unanswered request, so a
    // claim riding on it is settled instead of staying "pending" for good.
    while (pending.length > MAX_PENDING) retire(pending.shift()!);

    const hasEnd = body.includes("video_stream_ended");
    const wantTypes = cfg.debugEvents;
    // Parsed only when there is a reason to: a stream report, the event-name census, or a fresh token for sending again.
    const wantEnvelope = cfg.addTimeResend && cfg.unlocked && now - envelopeAt > 60_000;
    if (!hasEnd && !wantTypes && !wantEnvelope) return;

    let data: unknown;
    try {
        data = JSON.parse(body);
    } catch {
        return;
    }
    if (!isRecord(data) || !Array.isArray(data.events)) return;
    if (wantEnvelope || hasEnd) captureEnvelope(data, now);
    if (wantTypes) {
        for (const event of data.events) if (isRecord(event) && typeof event.type === "string") rememberType(event.type, now);
    }
    if (!hasEnd) return;

    const rewritable = !hasBigInt(body);
    let changed = false;
    for (const event of data.events) {
        if (!isRecord(event) || event.type !== "video_stream_ended" || !isRecord(event.properties)) continue;
        const props = event.properties;
        const participant = typeof props.participant_type === "string" ? props.participant_type : "";
        const real = jsonCopy(props) ?? {};
        let claim: string | null = null;
        if (participant === "streamer" && raiser && !entry.claim) {
            if (!rewritable) {
                if (!bigIntWarned) {
                    bigIntWarned = true;
                    log.warn("a stream report holds numbers too large to rewrite safely, so it is left as it is");
                }
            } else {
                try {
                    claim = raiser(props);
                } catch (e) {
                    log.error("raiser failed:", errorText(e));
                }
                if (claim) {
                    entry.claim = claim;
                    changed = true;
                }
            }
        }
        const claimed = claim && typeof props.duration === "number" ? props.duration : null;
        const report: StreamEnd = { at: now, participant, props: real, claim, claimed };
        entry.reports.push(report);
        streamEnds.emit(report);
    }
    return changed ? { body: JSON.stringify(data) } : undefined;
}

function onResponse(res: Phoenix.InterceptedResponse): Phoenix.ResponseHookResult {
    if (!isAlive()) return;
    const now = Date.now();
    lastAnswerAt = now;
    lastStatus = res.status;
    answerCount++;
    if (ok(res.status)) lastOkAt = now;
    expire(now);
    // Answers carry nothing that names their request, so they are matched to requests in the order they were sent.
    const entry = pending.shift();
    if (!entry) return;
    if (entry.claim) settle(entry.claim, res.status);
    for (const report of entry.reports) reportAnswers.emit({ report, status: res.status });
}

/** Starts watching POST /science. Safe to call once. */
export function start(): void {
    startedAt = Date.now();
    const filter = { method: "POST", pathPrefix: "/science" };
    onCleanup(phoenix.discord.onRequest(filter, onRequest));
    onCleanup(phoenix.discord.onResponse(filter, onResponse));
    onCleanup(meChanged.on(forgetEnvelope));
    every(15_000, () => expire(Date.now()), "science expiry");
}

/**
 * Sends a batch of events itself, in the newest envelope seen, and returns Discord's status. Throws when no batch has
 * been seen yet (there is no analytics token to send with) or the request fails.
 */
export async function post(events: Array<{ type: string; properties: Props }>): Promise<number> {
    if (!envelope) throw new Error("no analytics batch seen yet, so there is no token to send with");
    const body = { ...envelope, events };
    ownBody = JSON.stringify(body);
    const res = await phoenix.discord.post("/science", body);
    const now = Date.now();
    lastAnswerAt = now;
    lastStatus = res.status;
    if (ok(res.status)) lastOkAt = now;
    return res.status;
}

/** Test hook. */
export function reset(): void {
    pending.length = 0;
    types.clear();
    lastSeenAt = lastAnswerAt = lastOkAt = lastStatus = requestCount = answerCount = startedAt = envelopeAt = 0;
    envelope = null;
    ownBody = "";
    bigIntWarned = false;
    raiser = null;
    settler = null;
    streamEnds.clear();
    reportAnswers.clear();
}
