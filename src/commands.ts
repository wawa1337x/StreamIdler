/*
 * StreamIdler for Sunbird
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { MAX_REMIND_MIN } from "./addTime/scheduler";
import { freeNoticeText, showFreeNotice } from "./freeNotice";
import { logger } from "./log";
import { onCleanup } from "./runtime";
import * as tracking from "./tracking";
import { errorText } from "./util";
import { cancelReminderResult, clearLogFlow, dismissResult, jobLines, logLines, probeLines, remindResult, restartStatus, runAllow, runCheck, showStatus, startJobFlow, statusLines, stopJobFlow } from "./ui";

const log = logger("commands");

const words = (args: string) => args.trim().toLowerCase().split(/\s+/).filter(Boolean);

/** Which subcommand ran: Phoenix names it in ctx.subcommand, and the typed words stand in where it doesn't. */
export function route(args: string, ctx: Phoenix.CommandContext): string[] {
    return ctx.subcommand && ctx.subcommand.length > 0 ? ctx.subcommand.map(s => s.toLowerCase()) : words(args);
}

function hoursFrom(args: string, ctx: Phoenix.CommandContext): number | undefined {
    const opt = ctx.options?.hours;
    if (typeof opt === "number") return opt;
    const last = words(args).pop();
    const n = last === undefined ? NaN : Number(last);
    return Number.isFinite(n) ? n : undefined;
}

/** Minutes for `restart later`, 30 when none were given. */
function minutesFrom(args: string, ctx: Phoenix.CommandContext): number {
    const opt = ctx.options?.minutes;
    if (typeof opt === "number") return opt;
    const last = words(args).pop();
    const n = last === undefined ? NaN : Number(last);
    return Number.isFinite(n) ? n : 30;
}

const HELP = [
    "/streamidler status: what StreamIdler sees",
    "/streamidler check: read your privacy settings and Streaming badge",
    "/streamidler fix: turn on the privacy settings the badge needs (asks first)",
    "/streamidler probe: which hooks this Phoenix offers",
    "/streamidler log: the Add Streaming Time send log",
    "/streamidler addtime start [hours] | stop | status | clear",
    "/streamidler restart [later [minutes] | dismiss | cancel]: Friends mode, when your stream needs ending and starting again",
    "/streamidler about: that StreamIdler is free, who makes it and where its official page is"
];

export async function run(args: string, ctx: Phoenix.CommandContext): Promise<void> {
    const path = route(args, ctx);
    const [head, sub] = path;
    switch (head) {
        case "status":
            ctx.reply(statusLines().join("\n"));
            return;
        case "check":
            await runCheck();
            return;
        case "fix":
            await runAllow();
            return;
        case "badge":
            ctx.reply((await badgeText()) || "No badge label yet. Run /streamidler check.");
            return;
        case "probe":
            ctx.reply(probeLines().join("\n"));
            return;
        case "log":
            ctx.reply(logLines().join("\n"));
            return;
        case "addtime":
            switch (sub) {
                case "start": {
                    const why = await startJobFlow(hoursFrom(args, ctx));
                    if (why) ctx.reply(why === "cancelled" ? "Cancelled." : why);
                    return;
                }
                case "stop":
                    stopJobFlow();
                    return;
                case "clear":
                    clearLogFlow();
                    return;
                default:
                    ctx.reply(jobLines().join("\n"));
                    return;
            }
        case "about":
            if (!await showFreeNotice()) ctx.reply(freeNoticeText());
            return;
        case "restart":
            switch (sub) {
                case "later":
                    ctx.reply(remindResult(minutesFrom(args, ctx)));
                    return;
                case "dismiss":
                    ctx.reply(dismissResult());
                    return;
                case "cancel":
                    ctx.reply(cancelReminderResult());
                    return;
                default:
                    ctx.reply(restartStatus());
                    return;
            }
        default:
            if (!head) {
                await showStatus();
                return;
            }
            ctx.reply(HELP.join("\n"));
    }
}

async function badgeText(): Promise<string> {
    await tracking.refreshBadge(true);
    const state = tracking.state();
    return state.badgeLabel ? `Badge: ${state.badgeLabel}` : state.badgeMissing ? "This account has no Streaming badge yet." : "";
}

export function registerCommands(): void {
    try {
        const remove = phoenix.commands.register({
            name: "streamidler",
            description: "StreamIdler: status, tracking check, Add Streaming Time, Friends mode restarts",
            subcommands: [
                { name: "status", description: "Show what StreamIdler sees" },
                { name: "check", description: "Read your privacy settings and Streaming badge" },
                { name: "fix", description: "Turn on the privacy settings the badge needs (asks first)" },
                { name: "badge", description: "Show the Streaming badge's own count" },
                { name: "probe", description: "Which hooks this Phoenix offers and the analytics events seen" },
                { name: "log", description: "Show the Add Streaming Time send log" },
                { name: "about", description: "StreamIdler is free: who makes it and its official GitHub page" },
                {
                    name: "addtime",
                    description: "Add Streaming Time (sends made-up report lengths, can get an account banned)",
                    subcommands: [
                        {
                            name: "start",
                            description: "Start a job",
                            options: [{ name: "hours", description: "Hours to add, 1 to 9999", type: "integer", minValue: 1, maxValue: 9999 }]
                        },
                        { name: "stop", description: "Stop the running job" },
                        { name: "status", description: "Show the job" },
                        { name: "clear", description: "Clear the send log" }
                    ]
                },
                {
                    name: "restart",
                    description: "Friends mode: when your stream needs ending and starting again",
                    subcommands: [
                        {
                            name: "later",
                            description: "Remind me to restart my stream",
                            options: [{ name: "minutes", description: `Minutes from now, 1 to ${MAX_REMIND_MIN} (default 30)`, type: "integer", minValue: 1, maxValue: MAX_REMIND_MIN }]
                        },
                        { name: "dismiss", description: "Hide the restart prompt until my next Go Live" },
                        { name: "cancel", description: "Cancel the reminder" },
                        { name: "status", description: "Show whether a restart is needed" }
                    ]
                }
            ],
            execute: async (args, ctx) => {
                try {
                    await run(args, ctx);
                } catch (e) {
                    log.error("command failed:", errorText(e));
                    ctx.reply(`That didn't work: ${errorText(e)}`);
                }
            }
        });
        onCleanup(() => remove());
    } catch (e) {
        log.warn("couldn't register /streamidler:", errorText(e));
    }
}
