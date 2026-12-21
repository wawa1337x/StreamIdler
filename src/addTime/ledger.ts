/*
 * StreamIdler for Sunbird
 * Port of cordmuffin's StreamIdler. Copyright (c) 2026 cordmuffin contributors and StreamIdler contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { logger } from "../log";
import { forget, load, save } from "../runtime";
import { Emitter, HOUR_MS, isRecord, utcHour } from "../util";

const log = logger("ledger");

const KEY = "addtime.ledger";
const MAX_ROWS = 200;

/** "unconfirmed": the report went out and analytics were being answered, but no answer for this one was seen. */
export type RowStatus = number | "failed" | "pending" | "unconfirmed";

export interface LedgerRow {
    id: string;
    /** UTC hour index: Math.floor(ms / 3_600_000). */
    hour: number;
    sentAt: number;
    real: number;
    claimed: number;
    viewers: number;
    status: RowStatus;
    /** startedAt of the job the report was sent for. */
    job: number;
}

let rows: LedgerRow[] = [];
let seq = 0;

export const changed = new Emitter<void>();

export const ledgerRows = (): readonly LedgerRow[] => rows;

export const statusOk = (s: RowStatus) => s === "unconfirmed" || typeof s === "number" && s >= 200 && s < 300;

export const hourDone = (hour: number) => rows.some(r => r.hour === hour && statusOk(r.status));

/** Pending counts as taken, so a second report in the same hour isn't raised while the first one's answer is out. */
export const hourTaken = (hour: number) => hourDone(hour) || rows.some(r => r.hour === hour && r.status === "pending");

export const rowsInHour = (hour: number) => rows.filter(r => r.hour === hour).length;

export const pendingFor = (job: number) => rows.some(r => r.job === job && r.status === "pending");

const isRow = (r: unknown): r is LedgerRow => isRecord(r) && typeof r.id === "string" && typeof r.hour === "number"
    && typeof r.sentAt === "number" && typeof r.real === "number" && typeof r.claimed === "number" && typeof r.viewers === "number";

function persist(): void {
    save(KEY, rows);
}

/** Reads the saved log. A row still pending was cut off by a restart before Discord answered, so it never counted as done. */
export function loadLedger(): void {
    const stored = load<unknown[]>(KEY, [], Array.isArray);
    rows = stored.filter(isRow).map(r => ({
        ...r,
        job: typeof r.job === "number" ? r.job : 0,
        status: r.status === "pending" ? "failed" as const : r.status
    })).slice(-MAX_ROWS);
    changed.emit();
}

export function addRow(row: Omit<LedgerRow, "id">): string {
    const id = `${row.sentAt}-${++seq}`;
    rows = [...rows, { ...row, id }].slice(-MAX_ROWS);
    persist();
    changed.emit();
    return id;
}

/** First answer wins: a row is settled once, from pending only. Returns the settled row. */
export function settleRow(id: string, status: Exclude<RowStatus, "pending">): LedgerRow | null {
    const row = rows.find(r => r.id === id && r.status === "pending");
    if (!row) return null;
    const settled = { ...row, status };
    rows = rows.map(r => r.id === id ? settled : r);
    persist();
    changed.emit();
    return settled;
}

/** Rows from this and the last UTC hour stay: they're what stops a second send in an hour that already has one. */
export function clearLedger(now = Date.now()): void {
    const recent = utcHour(now) - 1;
    const before = rows.length;
    rows = rows.filter(r => r.status === "pending" || r.hour >= recent);
    persist();
    changed.emit();
    log.info(`log cleared (${before - rows.length} rows removed)`);
}

/** Test hook. */
export function resetLedger(): void {
    rows = [];
    seq = 0;
    forget(KEY);
    changed.clear();
}

export { HOUR_MS };
