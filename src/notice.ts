/*
 * StreamIdler for Sunbird
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { logger } from "./log";
import { errorText } from "./util";

const log = logger("notice");

// A toast cuts text off after about two lines, so anything longer goes to a notification banner.
const TOAST_FITS = 60;

export function notify(text: string, title = "StreamIdler"): void {
    log.info(text);
    try {
        if (text.length <= TOAST_FITS) phoenix.ui.toast(text);
        else phoenix.ui.notify({ title, body: text, durationMs: 12_000 });
    } catch (e) {
        log.warn("couldn't show a notice:", errorText(e));
    }
}
