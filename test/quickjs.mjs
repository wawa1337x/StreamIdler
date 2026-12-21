// Loads the built plugin into a real QuickJS engine (the kind Sunbird embeds) with a small `phoenix` written in plain
// JavaScript, then walks one whole Add Streaming Time job through it. test/run.mjs runs the same code in Node with a much
// richer fake; this proves the bundle only needs what QuickJS has (no DOM, no timers, no Intl, no URLSearchParams).
// Usage: node test/quickjs.mjs [bundle.js]
import assert from "node:assert/strict";
import fs from "node:fs";
import { getQuickJS } from "quickjs-emscripten";
import { repoUrl } from "../tools/manifest.mjs";

const FILE = process.argv[2] || process.env.PLUGIN || "stream-idler.js";
const ME = "100000000000000001";
const PARTNER = "200000000000000002";
const CALL = "300000000000000003";
const MIN = 60_000;

const PRELUDE = String.raw`
(() => {
"use strict";
const seen = { logs: [], toasts: [], notices: [], sheets: [], dialogs: [], copied: [], commands: [], panels: [], buttons: [], reqHooks: [], resHooks: [], listeners: {}, unload: [], schema: null };
globalThis.__seen = seen;
let NOW = Date.parse("2026-12-12T10:10:00Z");
Date.now = () => NOW;
const timers = [];
let seq = 0;
globalThis.__now = () => NOW;
// Fires the earliest timer due by \`limit\`, else just moves the clock there. The host drains promise jobs between calls.
globalThis.__fireNext = limit => {
    timers.sort((a, b) => a.at - b.at || a.id - b.id);
    if (timers.length > 0 && timers[0].at <= limit) {
        const t = timers.shift();
        NOW = Math.max(NOW, t.at);
        t.resolve();
        return true;
    }
    NOW = Math.max(NOW, limit);
    return false;
};
globalThis.__choice = 0;
const store = new Map();
const initial = JSON.parse(globalThis.__settingsJson || "{}");
const values = {};
const logger = level => (...args) => void seen.logs.push({ level, text: args.map(String).join(" ") });
const handles = new Proxy({}, { get: (target, key) => typeof key === "string" ? (target[key] ??= { sig: key }) : undefined });
const reply = (status, body) => ({ status, ok: status >= 200 && status < 300, text: () => JSON.stringify(body), json: () => body });
globalThis.phoenix = {
    log: { debug: logger("debug"), info: logger("info"), warn: logger("warn"), error: logger("error") },
    storage: {
        get: key => store.has(key) ? JSON.parse(store.get(key)) : undefined,
        set: (key, value) => void store.set(key, JSON.stringify(value)),
        delete: key => void store.delete(key),
        keys: () => [...store.keys()]
    },
    settings: {
        define(spec) {
            seen.schema = spec;
            const out = {};
            for (const [key, s] of Object.entries(spec)) {
                if (s.type === "button" || s.type === "notice") continue;
                const fallback = s.type === "select" ? s.options[0].value : s.type === "switch" ? false : s.type === "number" ? 0 : "";
                values[key] = key in initial ? initial[key] : s.default ?? fallback;
                Object.defineProperty(out, key, { enumerable: true, get: () => values[key], set: v => void (values[key] = v) });
            }
            return out;
        },
        requestRestart() { },
        cancelRestart() { }
    },
    sleep: ms => new Promise(resolve => timers.push({ at: NOW + Math.max(0, ms), id: ++seq, resolve })),
    onUnload: fn => void seen.unload.push(fn),
    onAccountSwitch: () => { },
    gateway: handles,
    on(sig, fn) { (seen.listeners[sig.sig] ??= []).push(fn); },
    discord: {
        me: async () => ({ id: "${ME}", username: "me" }),
        get: async () => reply(404, null),
        post: async () => reply(204, null),
        onRequest(filter, handler) { const hook = { filter, handler, live: true }; seen.reqHooks.push(hook); return () => { hook.live = false; }; },
        onResponse(filter, handler) { const hook = { filter, handler, live: true }; seen.resHooks.push(hook); return () => { hook.live = false; }; }
    },
    ui: {
        toast: text => void seen.toasts.push(text),
        copy: text => void seen.copied.push(text),
        notify: options => { seen.notices.push(options); return () => { }; },
        showSheet: async options => { seen.sheets.push(options); return -1; },
        choose: async options => { seen.dialogs.push(options); return globalThis.__choice; },
        addUserPanel: panel => { seen.panels.push(panel); const handle = () => { }; handle.update = () => { }; return handle; },
        addHeaderButton: options => { seen.buttons.push(options); const remove = () => { }; remove.update = () => { }; return remove; }
    },
    commands: { register: spec => { seen.commands.push(spec); return () => { }; }, list: () => [] }
};

globalThis.__emit = (name, payload) => { for (const fn of seen.listeners[name] ?? []) fn(JSON.parse(JSON.stringify(payload))); };
globalThis.__command = (args, ctx) => {
    const replies = [];
    const out = { replies, done: false, error: "" };
    Promise.resolve(seen.commands[0].execute(args, { ...ctx, reply: text => { replies.push(text); return "local"; } }))
        .then(() => { out.done = true; }, e => { out.done = true; out.error = String(e && e.message || e); });
    return out;
};
// An analytics batch as the app would send it: request hooks, then (unless dropped) response hooks. Returns the body that left.
globalThis.__science = (events, status) => {
    let body = JSON.stringify({ token: "TOKEN-123", events });
    for (const hook of seen.reqHooks) {
        if (!hook.live) continue;
        const out = hook.handler({ method: "POST", path: "/science", body, json: () => JSON.parse(body) });
        if (out && out.body !== undefined) body = typeof out.body === "string" ? out.body : JSON.stringify(out.body);
    }
    for (const hook of seen.resHooks) if (hook.live) hook.handler({ method: "POST", path: "/science", status, body: "", json: () => null });
    return body;
};
})();
`;

const QuickJS = await getQuickJS();
const runtime = QuickJS.newRuntime();
runtime.setMemoryLimit(128 * 1024 * 1024);
runtime.setMaxStackSize(1024 * 1024);
const vm = runtime.newContext();

function evaluate(code, name = "snippet.js") {
    const result = vm.evalCode(code, name);
    const handle = vm.unwrapResult(result);
    const value = vm.dump(handle);
    handle.dispose();
    return value;
}

function pump() {
    while (runtime.hasPendingJob()) {
        const result = runtime.executePendingJobs();
        if (result.error) {
            const why = vm.dump(result.error);
            result.error.dispose();
            throw new Error(`a promise job failed: ${JSON.stringify(why)}`);
        }
    }
}

async function advance(ms) {
    const limit = evaluate("__now()") + ms;
    for (;;) {
        const fired = evaluate(`__fireNext(${limit})`);
        pump();
        if (!fired) break;
    }
    pump();
}

const json = value => JSON.stringify(value);
const seen = path => evaluate(`JSON.stringify(__seen.${path})`);
const parsed = path => JSON.parse(seen(path));

let failed = 0;
async function step(name, fn) {
    try {
        await fn();
        console.log(`ok    ${name}`);
    } catch (e) {
        failed++;
        console.log(`FAIL  ${name}\n      ${String(e.message ?? e).split("\n").join("\n      ")}`);
    }
}

// Settings the user would have turned on, handed to the fake before the plugin reads them.
const settings = { unlocked: true, addTimeUnlocked: true, partner: PARTNER };
{
    const handle = vm.newString(json(settings));
    vm.setProp(vm.global, "__settingsJson", handle);
    handle.dispose();
}

await step("prelude and bundle evaluate in QuickJS", () => {
    evaluate(PRELUDE, "prelude.js");
    evaluate(fs.readFileSync(FILE, "utf8"), FILE);
    pump();
    const errors = parsed("logs").filter(l => l.level === "error");
    assert.deepEqual(errors, []);
    assert.equal(evaluate("__seen.commands.length"), 1);
    assert.equal(evaluate("__seen.reqHooks.length"), 1);
    assert.equal(evaluate("__seen.resHooks.length"), 1);
    assert.equal(evaluate("__seen.buttons.length"), 1);
    assert.equal(evaluate("__seen.panels.length"), 1);
    assert.ok(evaluate("Object.keys(__seen.schema).length") > 15);
});

await step("the account is learned and /streamidler status answers", async () => {
    await advance(1000);
    const out = evaluate(`globalThis.__r = __command("", { subcommand: ["status"] }); 0`);
    void out;
    pump();
    const r = JSON.parse(evaluate("JSON.stringify(__r)"));
    assert.equal(r.done, true, r.error);
    assert.match(r.replies[0], /Farm: no Go Live running\./);
    assert.match(r.replies[0], /Add Streaming Time: no job running\./);
});

await step("a job starts after its confirmation", async () => {
    evaluate(`__choice = 0; globalThis.__r = __command("", { subcommand: ["addtime", "start"], options: { hours: 12 } }); 0`);
    pump();
    const r = JSON.parse(evaluate("JSON.stringify(__r)"));
    assert.equal(r.done, true, r.error);
    assert.deepEqual(r.replies, []);
    assert.equal(evaluate(`JSON.stringify(phoenix.storage.get("addtime.job"))`).includes('"total":43200'), true);
    assert.match(parsed("dialogs")[0].message, /not what happened/);
});

await step("a Go Live to the partner is followed and counted", async () => {
    const emit = (name, payload) => evaluate(`__emit(${json(name)}, ${json(payload)}); 0`);
    emit("voiceStateUpdate", { user_id: PARTNER, channel_id: CALL });
    emit("voiceStateUpdate", { user_id: ME, channel_id: CALL, self_mute: true, self_stream: true });
    emit("streamCreate", { stream_key: `call:${CALL}:${ME}`, viewer_ids: [PARTNER] });
    await advance(2 * MIN);
    evaluate(`globalThis.__r = __command("", { subcommand: ["status"] }); 0`);
    pump();
    const status = JSON.parse(evaluate("JSON.stringify(__r)")).replies[0];
    assert.match(status, /Farm: counting \(your partner is watching\)\./);
    const counted = /Counted: (?:(\d+)m )?(\d+)s this stream/.exec(status);
    assert.ok(counted, status);
    const seconds = Number(counted[1] ?? 0) * 60 + Number(counted[2]);
    assert.ok(seconds >= 115 && seconds <= 125, `counted ${seconds}s of about 120`);
    const notices = [...parsed("toasts"), ...parsed("notices").map(n => n.body)];
    assert.ok(notices.some(n => n.includes("Send window open")), "asked for the restart: " + json(notices));
});

await step("the stream's report is raised to just under 12 h and the job finishes", async () => {
    const emit = (name, payload) => evaluate(`__emit(${json(name)}, ${json(payload)}); 0`);
    emit("voiceStateUpdate", { user_id: ME, channel_id: CALL, self_mute: true });
    emit("streamDelete", { stream_key: `call:${CALL}:${ME}`, reason: "user_requested" });
    await advance(5000);
    const event = { type: "video_stream_ended", properties: { participant_type: "streamer", duration: 120, duration_aggregation: 120, max_viewers: 1, media_session_id: "s-1", client_uuid: "AbCd12+xYz0=", os: "windows" } };
    const sent = JSON.parse(evaluate(`__science([${json(event)}], 204)`));
    pump();
    assert.equal(sent.token, "TOKEN-123");
    assert.equal(sent.events[0].properties.duration, 43140);
    assert.equal(sent.events[0].properties.duration_aggregation, 43140);
    assert.equal(sent.events[0].properties.os, "windows");
    assert.equal(evaluate(`phoenix.storage.get("addtime.job")`), undefined, "the job is over");
    const notices = [...parsed("toasts"), ...parsed("notices").map(n => n.body)];
    assert.ok(notices.some(n => n.includes("Done: 12 hours")), json(notices));
    assert.ok(!seen("logs").includes("TOKEN-123"), "the token never reaches a log line");
});

await step("the restart commands answer in QuickJS too", async () => {
    for (const [sub, options] of [[["restart"], undefined], [["restart", "later"], { minutes: 15 }], [["restart", "dismiss"], undefined], [["restart", "cancel"], undefined]]) {
        evaluate(`globalThis.__r = __command("", { subcommand: ${json(sub)}, options: ${json(options ?? {})} }); 0`);
        pump();
        const r = JSON.parse(evaluate("JSON.stringify(__r)"));
        assert.equal(r.done, true, r.error);
        assert.equal(r.replies.length, 1, sub.join(" "));
    }
    evaluate(`globalThis.__r = __command("", { subcommand: ["restart", "later"], options: { minutes: 15 } }); 0`);
    pump();
    assert.equal(JSON.parse(evaluate("JSON.stringify(__r)")).replies[0], "No job is running.");
});

await step("the free notice came once, a few seconds after the start, and is remembered", () => {
    const shown = parsed("dialogs").filter(d => d.title === "StreamIdler is free");
    assert.equal(shown.length, 1);
    assert.deepEqual(shown[0].options, ["I understand", "Official GitHub"]);
    assert.match(shown[0].message, /you were scammed/);
    assert.equal(evaluate(`phoenix.storage.get("notice.free")`), true);
});

await step("/streamidler about shows it again, and Official GitHub falls back to the clipboard", async () => {
    // This fake has no ui.openUrl (not every platform does), so the link is copied.
    evaluate(`__choice = 1; globalThis.__r = __command("", { subcommand: ["about"] }); 0`);
    pump();
    const r = JSON.parse(evaluate("JSON.stringify(__r)"));
    assert.equal(r.done, true, r.error);
    assert.deepEqual(r.replies, []);
    assert.equal(parsed("dialogs").filter(d => d.title === "StreamIdler is free").length, 2);
    const official = repoUrl && !repoUrl.includes("YOUR-USER") ? repoUrl : "https://github.com/LostMorality/cordmuffin";
    assert.deepEqual(parsed("copied"), [official]);
    assert.ok(parsed("toasts").includes("Link copied"));
    evaluate("__choice = 0; 0");
});

await step("nothing was logged as an error along the way", () => {
    const errors = parsed("logs").filter(l => l.level === "error");
    assert.deepEqual(errors, []);
});

await step("unloading stops everything", async () => {
    evaluate("for (const fn of __seen.unload) fn(); 0");
    pump();
    await advance(3 * 3600_000);
    assert.equal(evaluate("__seen.reqHooks.every(h => !h.live) && __seen.resHooks.every(h => !h.live)"), true);
    const before = parsed("logs").length;
    await advance(3 * 3600_000);
    assert.equal(parsed("logs").length, before, "no timer is still running");
});

vm.dispose();
runtime.dispose();
console.log(failed ? `\n${failed} failed` : "\nQuickJS: all passed");
process.exit(failed ? 1 : 0);
