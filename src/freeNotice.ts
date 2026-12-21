/*
 * StreamIdler for Sunbird
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { logger } from "./log";
import { after, load, save } from "./runtime";
import { errorText } from "./util";

const log = logger("free-notice");

// People sell plugins like this one and hand over a link to the free repo. The original StreamIdler tells every user
// once that it is free, who makes it and where the real copy lives, and this port does the same.
// __REPO_URL__ is this port's repository: package.json names it and tools/build.mjs puts it in.
declare const __REPO_URL__: string;

const SEEN_KEY = "notice.free";
const AUTHOR = "nolifepops";
const ORIGINAL_REPO = "https://github.com/LostMorality/cordmuffin";
// Gives the app a moment to finish loading before a dialog goes on top of it.
const SHOW_AFTER_MS = 8_000;

// package.json keeps the YOUR-USER placeholder until the repository is published, and a placeholder is never shown.
const PORT_REPO = __REPO_URL__.includes("YOUR-USER") ? "" : __REPO_URL__;
const OFFICIAL_REPO = PORT_REPO || ORIGINAL_REPO;

export function freeNoticeText(): string {
    return [
        `StreamIdler is free and open source (GPL-3.0). This is a Sunbird port of cordmuffin's StreamIdler, which ${AUTHOR} makes on Discord. It has never been sold.`,
        "If you paid anyone for it, you were scammed. Report the seller to Discord and ask your bank or payment app for your money back.",
        "Only download it from its official GitHub page. Copies from anywhere else can hide a token stealer.",
        PORT_REPO ? `This port: ${PORT_REPO}\nThe original: ${ORIGINAL_REPO}` : `The original: ${ORIGINAL_REPO}`
    ].join("\n\n");
}

function openOfficial(): void {
    try {
        // Desktop Phoenix only for now; the other platforms have no openUrl and get the link on the clipboard.
        if (typeof phoenix.ui.openUrl === "function") {
            phoenix.ui.openUrl(OFFICIAL_REPO);
            return;
        }
    } catch (e) {
        log.warn("couldn't open the link:", errorText(e));
    }
    try {
        phoenix.ui.copy(OFFICIAL_REPO);
        phoenix.ui.toast("Link copied");
    } catch (e) {
        log.warn("couldn't copy the link:", errorText(e));
    }
}

let open = false;

/** Shows the notice. False when it couldn't be shown (or one is already up), so a caller can fall back to plain text. */
export async function showFreeNotice(): Promise<boolean> {
    if (open) return false;
    open = true;
    try {
        const picked = await phoenix.ui.choose({ title: "StreamIdler is free", message: freeNoticeText(), options: ["I understand", "Official GitHub"] });
        // Seen once it was shown, however it was closed. A dialog that never appeared is tried again at the next start.
        save(SEEN_KEY, true);
        if (picked === 1) openOfficial();
        return true;
    } catch (e) {
        log.warn("couldn't show the free notice:", errorText(e));
        return false;
    } finally {
        open = false;
    }
}

/** Shows the notice once, a little after the first start. */
export function startFreeNotice(): void {
    if (load(SEEN_KEY, false, v => v === true)) return;
    after(SHOW_AFTER_MS, showFreeNotice, "free notice");
}
