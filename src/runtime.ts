/*
 * StreamIdler for Sunbird
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { logger } from "./log";
import { errorText } from "./util";

const log = logger("runtime");

// QuickJS has no setTimeout/setInterval: everything timed goes through phoenix.sleep, which is capped at an hour.
const MAX_SLEEP_MS = 3_600_000;

let alive = true;
const cleanups: Array<() => void> = [];

/** False once the plugin was turned off or reloaded; loops and late callbacks check it before they act. */
export const isAlive = () => alive;

/** Registers something to undo when the plugin unloads. Returns a function that undoes it right away, once. */
export function onCleanup(fn: () => void): () => void {
    let done = false;
    const once = () => {
        if (done) return;
        done = true;
        try {
            fn();
        } catch (e) {
            log.error("cleanup failed:", errorText(e));
        }
    };
    cleanups.push(once);
    return once;
}

export function shutdown(): void {
    alive = false;
    for (const run of cleanups.splice(0).reverse()) run();
}

/** Test hook: makes the module usable again after shutdown(). Not used by the plugin itself. */
export function revive(): void {
    alive = true;
}

const nap = (ms: number) => phoenix.sleep(Math.min(MAX_SLEEP_MS, Math.max(1, Math.round(ms))));

/** Runs `fn` every `ms` until the returned function is called or the plugin unloads. A throwing `fn` never stops the loop. */
export function every(ms: number, fn: () => unknown, label: string): () => void {
    let live = true;
    const stop = () => {
        live = false;
    };
    onCleanup(stop);
    void (async () => {
        while (live && alive) {
            try {
                await nap(ms);
            } catch (e) {
                log.error(`${label}: sleep failed, loop stopped:`, errorText(e));
                return;
            }
            if (!live || !alive) return;
            try {
                await fn();
            } catch (e) {
                log.error(`${label} failed:`, errorText(e));
            }
        }
    })();
    return stop;
}

/** Runs `fn` once after `ms` unless cancelled or the plugin unloads first. */
export function after(ms: number, fn: () => unknown, label: string): () => void {
    let live = true;
    const stop = () => {
        live = false;
    };
    onCleanup(stop);
    void (async () => {
        try {
            await nap(ms);
        } catch (e) {
            log.error(`${label}: sleep failed:`, errorText(e));
            return;
        }
        if (!live || !alive) return;
        try {
            await fn();
        } catch (e) {
            log.error(`${label} failed:`, errorText(e));
        }
    })();
    return stop;
}

/** Reads a stored value, falling back when it's missing or doesn't pass `valid`. */
export function load<T>(key: string, fallback: T, valid: (v: unknown) => boolean): T {
    try {
        const value = phoenix.storage.get<unknown>(key);
        return value !== undefined && valid(value) ? value as T : fallback;
    } catch (e) {
        log.error(`couldn't read ${key}:`, errorText(e));
        return fallback;
    }
}

export function save(key: string, value: unknown): void {
    try {
        phoenix.storage.set(key, value);
    } catch (e) {
        log.error(`couldn't save ${key}:`, errorText(e));
    }
}

export function forget(key: string): void {
    try {
        phoenix.storage.delete(key);
    } catch (e) {
        log.error(`couldn't delete ${key}:`, errorText(e));
    }
}
