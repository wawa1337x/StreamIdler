/*
 * StreamIdler for Sunbird
 * Port of cordmuffin's StreamIdler. Copyright (c) 2026 cordmuffin contributors and StreamIdler contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

export const SECOND = 1_000;
export const MINUTE = 60_000;
export const HOUR_MS = 3_600_000;

/** UTC hour index, the unit Discord's badge counts one report in. */
export const utcHour = (t = Date.now()) => Math.floor(t / HOUR_MS);

/** A Discord snowflake, or "" when `text` isn't one. */
export const snowflake = (text: unknown): string => {
    if (typeof text !== "string") return "";
    const trimmed = text.trim();
    return /^\d{17,20}$/.test(trimmed) ? trimmed : "";
};

export const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

export const num = (v: unknown, fallback: number): number => typeof v === "number" && Number.isFinite(v) ? v : fallback;

export const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

const pad = (n: number) => String(n).padStart(2, "0");

/** "35s", "4m 10s", "1h 05m", "2d 3h". QuickJS has no Intl, so this is done by hand. */
export function formatDuration(ms: number): string {
    const total = Math.max(0, Math.round(ms / SECOND));
    const s = total % 60;
    const m = Math.floor(total / 60) % 60;
    const h = Math.floor(total / 3600) % 24;
    const d = Math.floor(total / 86400);
    if (d > 0) return `${d}d ${h}h`;
    if (h > 0) return `${h}h ${pad(m)}m`;
    if (m > 0) return `${m}m ${pad(s)}s`;
    return `${s}s`;
}

/** "13:04 UTC". */
export function formatClock(ms: number): string {
    const d = new Date(ms);
    return `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())} UTC`;
}

/** "3 min ago", "just now". */
export function ago(ms: number, now = Date.now()): string {
    const diff = Math.max(0, now - ms);
    if (diff < 45 * SECOND) return "just now";
    return `${formatDuration(diff)} ago`;
}

/** Hours with one decimal, "11.9 hours". */
export const hoursText = (seconds: number) => (Math.round(seconds / 360) / 10).toString();
export const hoursWord = (seconds: number) => `${hoursText(seconds)} ${Math.round(seconds / 360) === 10 ? "hour" : "hours"}`;

export function jsonCopy<T>(value: T): T | null {
    try {
        return JSON.parse(JSON.stringify(value)) as T;
    } catch {
        return null;
    }
}

/** A tiny typed event emitter. A throwing listener never stops the others. */
export class Emitter<T = void> {
    private listeners = new Set<(value: T) => void>();

    on(listener: (value: T) => void): () => void {
        this.listeners.add(listener);
        return () => void this.listeners.delete(listener);
    }

    emit(value: T): void {
        for (const listener of [...this.listeners]) {
            try {
                listener(value);
            } catch (e) {
                phoenix.log.error("listener failed:", String((e as Error)?.message ?? e));
            }
        }
    }

    clear(): void {
        this.listeners.clear();
    }
}

export const errorText = (e: unknown): string => String((e as Error)?.message ?? e);
