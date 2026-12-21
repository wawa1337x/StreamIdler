/*
 * StreamIdler for Sunbird
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

// Who is in which voice channel and who is streaming to whom, read from the gateway events Phoenix hands to plugins.
// Nothing here starts, stops or joins anything: Sunbird plugins can only watch.

import { me } from "./identity";
import { logger } from "./log";
import { isAlive } from "./runtime";
import { Emitter, errorText, isRecord, snowflake } from "./util";

const log = logger("calls");

export interface VoiceInfo {
    userId: string;
    guildId: string | null;
    channelId: string;
    selfMute: boolean;
    selfDeaf: boolean;
    selfStream: boolean;
    at: number;
}

export interface StreamInfo {
    /** `call:<channel>:<owner>` or `guild:<guild>:<channel>:<owner>`, the same keys Discord uses. */
    key: string;
    ownerId: string;
    guildId: string | null;
    channelId: string;
    startedAt: number;
    /** User IDs watching, or null while no event has said (the stream was only seen through a voice state). */
    viewers: string[] | null;
    paused: boolean;
}

export interface StreamEnded {
    stream: StreamInfo;
    reason: string;
    at: number;
}

const voice = new Map<string, VoiceInfo>();
const streams = new Map<string, StreamInfo>();

export const started = new Emitter<StreamInfo>();
export const ended = new Emitter<StreamEnded>();
export const changed = new Emitter<void>();

/** Which hooks this build of Phoenix offered, by event name. */
export const hooked: Record<string, boolean> = {};

// A voice state without self_stream arriving right after a stream started is the update that came first, not the end.
const START_GRACE_MS = 5_000;

export const voiceOf = (userId: string): VoiceInfo | null => voice.get(userId) ?? null;
export const streamsOf = (userId: string): StreamInfo[] => [...streams.values()].filter(s => s.ownerId === userId);
export const allStreams = (): StreamInfo[] => [...streams.values()];
export const myStream = (): StreamInfo | null => {
    const id = me();
    return id ? streamsOf(id)[0] ?? null : null;
};

export function participants(channelId: string, guildId: string | null): string[] {
    const out: string[] = [];
    for (const v of voice.values()) if (v.channelId === channelId && v.guildId === guildId) out.push(v.userId);
    return out;
}

export const streamKey = (guildId: string | null, channelId: string, ownerId: string) =>
    guildId ? `guild:${guildId}:${channelId}:${ownerId}` : `call:${channelId}:${ownerId}`;

export function parseStreamKey(key: unknown): { guildId: string | null; channelId: string; ownerId: string } | null {
    if (typeof key !== "string") return null;
    const parts = key.split(":");
    if (parts[0] === "call" && parts.length === 3) {
        const channelId = snowflake(parts[1]);
        const ownerId = snowflake(parts[2]);
        return channelId && ownerId ? { guildId: null, channelId, ownerId } : null;
    }
    if (parts[0] === "guild" && parts.length === 4) {
        const guildId = snowflake(parts[1]);
        const channelId = snowflake(parts[2]);
        const ownerId = snowflake(parts[3]);
        return guildId && channelId && ownerId ? { guildId, channelId, ownerId } : null;
    }
    return null;
}

function endStream(key: string, reason: string, now = Date.now()): void {
    const stream = streams.get(key);
    if (!stream) return;
    streams.delete(key);
    log.info("stream ended:", reason);
    ended.emit({ stream, reason, at: now });
    changed.emit();
}

function endOwned(ownerId: string, keepChannel: string | null, reason: string, now: number, minAge = 0): void {
    for (const s of streamsOf(ownerId)) {
        if (keepChannel && s.channelId === keepChannel) continue;
        if (now - s.startedAt < minAge) continue;
        endStream(s.key, reason, now);
    }
}

function ensureStream(ownerId: string, guildId: string | null, channelId: string, now: number): StreamInfo {
    const key = streamKey(guildId, channelId, ownerId);
    let stream = streams.get(key);
    if (!stream) {
        stream = { key, ownerId, guildId, channelId, startedAt: now, viewers: null, paused: false };
        streams.set(key, stream);
        log.info("stream started");
        started.emit(stream);
        changed.emit();
    }
    return stream;
}

export function applyVoice(raw: unknown, now = Date.now()): void {
    if (!isRecord(raw)) return;
    const userId = snowflake(raw.user_id);
    if (!userId) return;
    const channelId = snowflake(raw.channel_id);
    const guildId = snowflake(raw.guild_id) || null;
    if (!channelId) {
        const had = voice.delete(userId);
        endOwned(userId, null, "left the call", now);
        if (had) changed.emit();
        return;
    }
    const selfStream = raw.self_stream === true;
    voice.set(userId, {
        userId,
        guildId,
        channelId,
        selfMute: raw.self_mute === true,
        selfDeaf: raw.self_deaf === true,
        selfStream,
        at: now
    });
    // Moving to another channel ends a stream left behind in the old one.
    endOwned(userId, channelId, "moved to another channel", now);
    if (selfStream) ensureStream(userId, guildId, channelId, now);
    else endOwned(userId, null, "stopped sharing", now, START_GRACE_MS);
    changed.emit();
}

function applyVoiceList(list: unknown): void {
    if (!Array.isArray(list)) return;
    for (const state of list) applyVoice(state);
}

function applyBatch(raw: unknown): void {
    if (Array.isArray(raw)) return applyVoiceList(raw);
    if (!isRecord(raw)) return;
    // Phoenix's batch shape isn't documented: take whichever list of voice states it carries.
    applyVoiceList(raw.voice_states ?? raw.states ?? raw.updates);
}

function applyCallCreate(raw: unknown): void {
    if (isRecord(raw)) applyVoiceList(raw.voice_states);
}

function applyCallDelete(raw: unknown, now = Date.now()): void {
    if (!isRecord(raw)) return;
    const channelId = snowflake(raw.channel_id);
    if (!channelId) return;
    for (const v of [...voice.values()]) {
        if (v.channelId === channelId && v.guildId === null) {
            voice.delete(v.userId);
            endOwned(v.userId, null, "the call ended", now);
        }
    }
    changed.emit();
}

export function applyStream(kind: "create" | "update" | "delete", raw: unknown, now = Date.now()): void {
    if (!isRecord(raw)) return;
    const parsed = parseStreamKey(raw.stream_key);
    if (!parsed) return;
    const key = String(raw.stream_key);
    if (kind === "delete") {
        endStream(key, typeof raw.reason === "string" && raw.reason ? raw.reason : "deleted", now);
        return;
    }
    let stream = streams.get(key);
    if (!stream) {
        stream = { key, ownerId: parsed.ownerId, guildId: parsed.guildId, channelId: parsed.channelId, startedAt: now, viewers: null, paused: false };
        streams.set(key, stream);
        log.info("stream started");
        started.emit(stream);
    }
    if (Array.isArray(raw.viewer_ids)) stream.viewers = raw.viewer_ids.map(snowflake).filter(Boolean);
    else if (kind === "create" && stream.viewers === null) stream.viewers = [];
    if (typeof raw.paused === "boolean") stream.paused = raw.paused;
    changed.emit();
}

function listen(name: string, handler: (payload: unknown) => void): boolean {
    try {
        const sig = (phoenix.gateway as unknown as Record<string, Phoenix.Sig<unknown> | undefined>)[name];
        if (!sig) return false;
        phoenix.on(sig, payload => {
            if (!isAlive()) return;
            try {
                handler(payload);
            } catch (e) {
                log.error(`${name} handler failed:`, errorText(e));
            }
        });
        return true;
    } catch (e) {
        log.warn(`couldn't listen to ${name}:`, errorText(e));
        return false;
    }
}

/** Event names this watches, and what builds of Phoenix may call them. */
export const EVENTS = [
    "voiceStateUpdate",
    "voiceStateUpdateBatch",
    "callCreate",
    "callDelete",
    "streamCreate",
    "streamUpdate",
    "streamDelete"
] as const;

export function start(): void {
    hooked.voiceStateUpdate = listen("voiceStateUpdate", p => applyVoice(p));
    hooked.voiceStateUpdateBatch = listen("voiceStateUpdateBatch", applyBatch);
    hooked.callCreate = listen("callCreate", applyCallCreate);
    hooked.callDelete = listen("callDelete", p => applyCallDelete(p));
    hooked.streamCreate = listen("streamCreate", p => applyStream("create", p));
    hooked.streamUpdate = listen("streamUpdate", p => applyStream("update", p));
    hooked.streamDelete = listen("streamDelete", p => applyStream("delete", p));
}

/** Whether this build tells who is watching a stream. Without it "watching" can only be guessed from the call. */
export const viewersKnown = () => !!hooked.streamCreate || !!hooked.streamUpdate;

/** Test hook. */
export function reset(): void {
    voice.clear();
    streams.clear();
    started.clear();
    ended.clear();
    changed.clear();
    for (const k of Object.keys(hooked)) delete hooked[k];
}
