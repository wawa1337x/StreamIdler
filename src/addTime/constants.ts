/*
 * StreamIdler for Sunbird
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

// 43199 s was credited in full; 43200 s and above was credited as zero, not trimmed. One minute is kept as a margin.
export const MAX_CLAIM_S = 43_140;
export const MIN_REAL_S = 30;
// Reports this close to an hour boundary could land in the neighbouring hour on Discord's side (clock skew, or Discord
// using the event timestamp), so they are left as they are.
export const EDGE_MS = 3 * 60_000;
// Sends at :52 and at :04 of neighbouring hours both counted for their own hour. A stream ended in minute 53 still has
// 3 minutes for its report to go out.
export const FIRST_MINUTE = 4;
export const LAST_MINUTE = 53;
// One more try in the same hour when the first send is known not to have counted.
export const MAX_TRIES = 2;
export const MIN_HOURS = 1;
export const MAX_HOURS = 9999;
// A send is a minute short of 12 h, so a job in whole hours ends with a few minutes over. Not worth another hour's wait.
export const LEFTOVER_S = 180;
