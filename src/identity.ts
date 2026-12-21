/*
 * StreamIdler for Sunbird
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { cfg } from "./config";
import { logger } from "./log";
import { every } from "./runtime";
import { Emitter, errorText, snowflake } from "./util";

const log = logger("identity");

let userId = "";

/** The account Phoenix is showing right now, "" until it is known. */
export const me = () => userId;

/** The second account, "" while the setting is empty or isn't a user ID. */
export const partnerId = () => snowflake(cfg.partner);

export const meChanged = new Emitter<string>();

export function setMe(id: unknown): void {
    const next = snowflake(id);
    if (!next || next === userId) return;
    userId = next;
    log.info("account is now", next);
    meChanged.emit(next);
}

async function lookup(): Promise<boolean> {
    try {
        const user = await phoenix.discord.me();
        if (user?.id) {
            setMe(user.id);
            return true;
        }
    } catch {
        // Rejects until the app has made a request of its own; tried again shortly.
    }
    return false;
}

export function startIdentity(): void {
    // Desktop keeps every signed-in account connected, so a READY can belong to the account that isn't on screen.
    // It only names the account while none is known; the app's own answer and account switches decide after that.
    try {
        phoenix.on(phoenix.gateway.ready, p => {
            if (!userId) setMe(p?.user?.id);
        });
    } catch (e) {
        log.warn("couldn't watch READY:", errorText(e));
    }
    try {
        if (typeof phoenix.onAccountSwitch === "function") phoenix.onAccountSwitch(id => setMe(id));
    } catch (e) {
        log.warn("couldn't watch account switches:", errorText(e));
    }
    void lookup();
    let tries = 0;
    // Until it is known every 5 s, then every 2 minutes in case a switch went by without a notice.
    every(5_000, async () => {
        tries++;
        if (!userId || tries % 24 === 0) await lookup();
    }, "identity");
}
