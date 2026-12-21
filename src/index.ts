/*
 * StreamIdler for Sunbird
 * A port of cordmuffin's StreamIdler (Equicord, Discord Stable) to Discord Phoenix with Sunbird.
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { startAddTime } from "./addTime";
import * as calls from "./calls";
import { registerCommands } from "./commands";
import { actions, cfg } from "./config";
import * as farm from "./farm";
import { startFreeNotice } from "./freeNotice";
import { me, partnerId, startIdentity } from "./identity";
import { logger } from "./log";
import { notify } from "./notice";
import { shutdown } from "./runtime";
import * as science from "./science";
import * as tracking from "./tracking";
import { clearLogFlow, resetCountersFlow, runAllow, runCheck, showLog, showProbe, showStatus, startJobFlow, startUi, stopJobFlow } from "./ui";
import { errorText, snowflake } from "./util";

const log = logger("main");

function safely(name: string, fn: () => void): void {
    try {
        fn();
    } catch (e) {
        log.error(`${name} failed to start:`, errorText(e));
    }
}

function main(): void {
    log.info("starting");
    Object.assign(actions, {
        partnerChanged: (value: string) => {
            const id = snowflake(value);
            if (value.trim() && !id) notify("That doesn't look like a user ID. It is 17 to 20 digits.");
            else if (id && id === me()) notify("That is this account's own ID. Use your second account's ID instead.");
            farm.tick();
        },
        check: () => void runCheck(),
        allowTracking: () => void runAllow(),
        status: () => void showStatus(),
        probe: () => void showProbe(),
        startJob: () => void startJobFlow(),
        stopJob: () => stopJobFlow(),
        jobLog: () => void showLog(),
        clearJobLog: () => clearLogFlow(),
        resetCounters: () => resetCountersFlow()
    });

    safely("identity", startIdentity);
    safely("calls", calls.start);
    safely("analytics watch", science.start);
    safely("tracking", tracking.start);
    safely("farm", farm.start);
    safely("add streaming time", startAddTime);
    safely("commands", registerCommands);
    safely("ui", startUi);
    safely("free notice", startFreeNotice);

    phoenix.onUnload(() => {
        log.info("unloading");
        shutdown();
    });
    log.info(`ready. partner ${partnerId() ? "set" : "not set"}, risk ${cfg.unlocked ? "accepted" : "not accepted yet"}, hooks: ${Object.entries(calls.hooked).filter(([, v]) => v).map(([k]) => k).join(", ") || "none"}`);
}

main();

