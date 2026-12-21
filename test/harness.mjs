// A mock Sunbird `phoenix` runtime for the plugin: fake clock and timers, an in-memory storage, a fake Discord (REST
// answers, gateway events, a /science channel with request and response hooks), and recorders for everything the plugin
// shows. The built bundle runs unchanged inside a Node `vm` context.
import fs from "node:fs";
import vm from "node:vm";

export const T0 = Date.parse("2026-12-12T10:10:00Z");
export const ME = "100000000000000001";
export const PARTNER = "200000000000000002";
export const CALL = "300000000000000003";
export const OTHER = "400000000000000004";
export const TOKEN = "SECRET-TOKEN-do-not-log-123";

export const ALL_EVENTS = [
    "ready", "userUpdate", "voiceStateUpdate", "voiceStateUpdateBatch", "callCreate", "callDelete",
    "streamCreate", "streamUpdate", "streamDelete"
];

const clone = v => v === undefined ? undefined : JSON.parse(JSON.stringify(v));
const flushOnce = () => new Promise(resolve => setImmediate(resolve));

export const streamKey = (owner = ME) => `call:${CALL}:${owner}`;

// `freeNotice: true` is a first start that has not shown the one-time notice yet; by default it was already shown, so
// scenarios about something else don't meet a dialog on top. `openUrl: false` is a Phoenix without `ui.openUrl`.
// `code` is a bundle built in the test itself, used instead of `file`.
export function makeWorld({ file = process.env.PLUGIN || "stream-idler.js", code = null, settings = {}, events = ALL_EVENTS, user = ME, meFails = 0, start = T0, seed = [], freeNotice = false, openUrl = true } = {}) {
    let now = start;
    let seq = 0;
    const timers = [];
    const logs = [];
    const requests = [];
    const toasts = [];
    const notices = [];
    const sheets = [];
    const dialogs = [];
    const panels = [];
    const headerButtons = [];
    const unloads = [];
    const switches = [];
    const commands = [];
    const reqHooks = [];
    const resHooks = [];
    const storage = new Map(seed.map(([k, v]) => [k, clone(v)]));
    if (!freeNotice && !storage.has("notice.free")) storage.set("notice.free", true);
    const copied = [];
    const opened = [];
    const schema = {};
    const values = {};
    const sigs = {};
    const listeners = new Map();
    const sheetAnswers = [];
    const chooseAnswers = [];
    const sent = [];
    const ownScience = [];
    let currentUser = user;
    let failMe = meFails;
    let unloaded = false;

    const consents = { usage_statistics: { consented: true }, personalization: { consented: true } };
    const badges = { list: [{ badge_id: 19, info_label: "12 hours streamed to others" }], shape: "object", status: 200 };
    const behaviour = { science: () => ({ status: 204, body: null }), failGet: false };

    const reply = (status, body) => ({ status, ok: status >= 200 && status < 300, text: () => JSON.stringify(body), json: () => body });

    function server(method, path, body) {
        if (method === "GET" && path === "/users/@me/consent") return behaviour.failGet ? { status: 500, body: null } : { status: 200, body: clone(consents) };
        if (method === "POST" && path === "/users/@me/consent") {
            for (const k of body?.grant ?? []) consents[k] = { consented: true };
            for (const k of body?.revoke ?? []) consents[k] = { consented: false };
            return { status: 200, body: clone(consents) };
        }
        if (method === "GET" && path === `/users/${currentUser}/badges`) {
            if (badges.status !== 200) return { status: badges.status, body: null };
            return { status: 200, body: badges.shape === "array" ? clone(badges.list) : { badges: clone(badges.list) } };
        }
        if (method === "POST" && path === "/science") {
            ownScience.push({ at: now, body: clone(body) });
            return behaviour.science(body);
        }
        return { status: 404, body: { message: "unknown" } };
    }

    async function call(method, path, body) {
        requests.push({ at: now, method, path, body: clone(body), user: currentUser });
        const r = server(method, path, body);
        return reply(r.status, r.body);
    }

    const matches = (filter, method, path) =>
        (!filter.method || filter.method.toUpperCase() === method.toUpperCase())
        && (!filter.pathPrefix || path.startsWith(filter.pathPrefix))
        && (!filter.pathSuffix || path.endsWith(filter.pathSuffix))
        && (!filter.pathIncludes || path.includes(filter.pathIncludes));

    for (const name of events) sigs[name] = { sig: name };

    const phoenix = {
        log: Object.fromEntries(["debug", "info", "warn", "error"].map(level => [level, (...args) => logs.push({ level, text: args.map(String).join(" ") })])),
        storage: {
            get: key => storage.has(key) ? clone(storage.get(key)) : undefined,
            set: (key, value) => void storage.set(key, clone(value)),
            delete: key => void storage.delete(key),
            keys: () => [...storage.keys()]
        },
        settings: {
            define(spec) {
                Object.assign(schema, spec);
                const out = {};
                for (const [key, s] of Object.entries(spec)) {
                    if (s.type === "button" || s.type === "notice") continue;
                    const fallback = s.type === "select" ? s.options[0].value : s.type === "switch" ? false : s.type === "number" ? 0 : s.type === "multiselect" ? [] : "";
                    values[key] = key in settings ? settings[key] : s.default ?? fallback;
                    Object.defineProperty(out, key, { enumerable: true, get: () => values[key], set: v => void (values[key] = v) });
                }
                return out;
            },
            requestRestart() { },
            cancelRestart() { }
        },
        sleep: ms => new Promise(resolve => timers.push({ at: now + Math.max(0, ms), id: ++seq, resolve })),
        onUnload: fn => void unloads.push(fn),
        onAccountSwitch: fn => void switches.push(fn),
        gateway: { ...sigs, onSend: () => () => { } },
        on(sig, fn) {
            if (!listeners.has(sig)) listeners.set(sig, []);
            listeners.get(sig).push(fn);
        },
        discord: {
            me: async () => {
                if (failMe-- > 0) throw new Error("no request made yet");
                return { id: currentUser, username: "me" };
            },
            get: path => call("GET", path),
            post: (path, body) => call("POST", path, body),
            put: (path, body) => call("PUT", path, body),
            patch: (path, body) => call("PATCH", path, body),
            delete: path => call("DELETE", path),
            request: (path, init) => call(init?.method ?? "GET", path, init?.body),
            onRequest(filter, handler) {
                const hook = { filter, handler, live: true };
                reqHooks.push(hook);
                return () => void (hook.live = false);
            },
            onResponse(filter, handler) {
                const hook = { filter, handler, live: true };
                resHooks.push(hook);
                return () => void (hook.live = false);
            },
            command: async () => { throw new Error("not available"); },
            authorize: async () => { throw new Error("not available"); }
        },
        ui: {
            toast: text => void toasts.push(text),
            copy: text => void copied.push(text),
            notify: options => {
                notices.push(options);
                return () => { };
            },
            showSheet: async options => {
                sheets.push(options);
                return sheetAnswers.length ? sheetAnswers.shift() : -1;
            },
            choose: async options => {
                dialogs.push(options);
                return chooseAnswers.length ? chooseAnswers.shift() : 1;
            },
            addUserPanel: panel => {
                const handle = () => void (handle.removed = true);
                handle.last = panel;
                handle.updates = 0;
                handle.update = next => {
                    handle.last = next;
                    handle.updates++;
                };
                panels.push(handle);
                return handle;
            },
            addHeaderButton: options => {
                headerButtons.push(options);
                const remove = () => void (options.removed = true);
                remove.update = () => { };
                return remove;
            }
        },
        commands: {
            register(spec) {
                commands.push(spec);
                return () => void (spec.removed = true);
            },
            list: () => []
        },
        fetch: async () => { throw new Error("http permission missing"); }
    };

    if (openUrl) phoenix.ui.openUrl = url => void opened.push(url);

    class FakeDate extends Date {
        constructor(...args) {
            if (args.length === 0) super(now);
            else super(...args);
        }

        static now() {
            return now;
        }
    }

    const sandbox = { phoenix, Date: FakeDate };
    vm.createContext(sandbox);
    vm.runInContext(code ?? fs.readFileSync(file, "utf8"), sandbox, { filename: file });

    const flush = async () => {
        for (let i = 0; i < 4; i++) await flushOnce();
    };

    async function advance(ms) {
        const end = now + ms;
        for (;;) {
            timers.sort((a, b) => a.at - b.at || a.id - b.id);
            const next = timers[0];
            if (!next || next.at > end) break;
            timers.shift();
            now = Math.max(now, next.at);
            next.resolve();
            await flush();
        }
        now = end;
        await flush();
    }

    /** Moves the clock to a time of day without running timers in between, then lets due ones run. */
    async function jumpTo(iso) {
        const to = Date.parse(iso);
        if (to < now) throw new Error("the clock only moves forward");
        await advance(to - now);
    }

    /**
     * The app sends an analytics request with this exact body: request hooks (which may rewrite it), the "network", then
     * response hooks. `drop` means the request never leaves; `answer: false` means Discord never answers it.
     */
    async function rawScience(raw, { status = 204, drop = false, answer = true } = {}) {
        let body = raw;
        const original = raw;
        for (const hook of reqHooks) {
            if (!hook.live || !matches(hook.filter, "POST", "/science")) continue;
            const req = { method: "POST", path: "/science", body, json: () => { try { return JSON.parse(body); } catch { return null; } } };
            const out = await hook.handler(req);
            if (out === false) return { dropped: true, original, body };
            if (out && out.body !== undefined) body = typeof out.body === "string" ? out.body : JSON.stringify(out.body);
        }
        if (drop) return { dropped: true, original, body };
        sent.push({ at: now, body });
        if (answer) {
            for (const hook of resHooks) {
                if (!hook.live || !matches(hook.filter, "POST", "/science")) continue;
                await hook.handler({ method: "POST", path: "/science", status, body: "", json: () => null });
            }
        }
        await flush();
        let events = null;
        try {
            events = JSON.parse(body).events;
        } catch {
            // Not JSON: nothing to show.
        }
        return { dropped: false, original, body, status, events };
    }

    /** A batch of events in the usual envelope (`token` and whatever `extra` adds beside `events`). */
    const science = (events, { token = TOKEN, extra = {}, ...rest } = {}) => rawScience(JSON.stringify({ token, ...extra, events }), rest);

    return {
        phoenix, logs, requests, toasts, notices, sheets, dialogs, panels, headerButtons, commands, storage, schema, sent, ownScience, copied, opened,
        consents, badges, behaviour,
        now: () => now,
        advance,
        jumpTo,
        flush,
        science,
        rawScience,
        set(key, value) {
            values[key] = value;
            schema[key]?.onChange?.(value);
        },
        get: key => values[key],
        press: key => schema[key].onPress(),
        emit(name, payload) {
            for (const fn of listeners.get(sigs[name]) ?? []) fn(clone(payload));
        },
        answerSheets: (...a) => void sheetAnswers.push(...a),
        answerChoose: (...a) => void chooseAnswers.push(...a),
        async command(args = "", { subcommand, options } = {}) {
            const spec = commands[0];
            const replies = [];
            const ctx = { channelId: null, currentUserId: currentUser, reply: text => { replies.push(text); return "local"; }, subcommand, options };
            await spec.execute(args, ctx);
            await flush();
            return replies;
        },
        switchAccount(id) {
            currentUser = id;
            for (const fn of switches) fn(id);
        },
        async unload() {
            if (unloaded) return;
            unloaded = true;
            for (const fn of unloads) fn();
            await flush();
        },
        /** Everything the plugin showed or kept, for leak checks. */
        everything() {
            return JSON.stringify({ logs, toasts, notices, sheets, dialogs, panels: panels.map(p => p.last), storage: [...storage.entries()] });
        },
        requestsTo: prefix => requests.filter(r => r.path.startsWith(prefix)),
        notified: () => [...toasts, ...notices.map(n => `${n.title}: ${n.body ?? ""}`)],
        statusSettings: () => ({ ...values }),
        setUser: id => void (currentUser = id)
    };
}

// ----- Scenario helpers -----

/** Calls with your partner in them and your Go Live up, watched by the partner. */
export function goLive(world, { watching = true, mute = true, extraUser = null } = {}) {
    world.emit("voiceStateUpdate", { user_id: PARTNER, channel_id: CALL, self_mute: false });
    if (extraUser) world.emit("voiceStateUpdate", { user_id: extraUser, channel_id: CALL });
    world.emit("voiceStateUpdate", { user_id: ME, channel_id: CALL, self_mute: mute, self_stream: true });
    world.emit("streamCreate", { stream_key: streamKey(), viewer_ids: [] });
    if (watching) world.emit("streamUpdate", { stream_key: streamKey(), viewer_ids: [PARTNER] });
}

export function stopLive(world) {
    world.emit("voiceStateUpdate", { user_id: ME, channel_id: CALL, self_mute: true });
    world.emit("streamDelete", { stream_key: streamKey(), reason: "user_requested" });
}

export const streamEnded = (over = {}) => ({
    type: "video_stream_ended",
    properties: {
        participant_type: "streamer",
        duration: 600,
        duration_aggregation: 600,
        max_viewers: 1,
        media_session_id: "session-1",
        client_uuid: "AbCd12+xYz0=",
        client_track_timestamp: 1000,
        client_send_timestamp: 2000,
        os: "windows",
        ...over
    }
});

export const otherEvent = (type = "app_opened") => ({ type, properties: { client_uuid: "ZzZz99", client_track_timestamp: 5 } });

/** Settings for a world where the risk and Add Streaming Time are both accepted, with a partner. */
export const unlockedSettings = (extra = {}) => ({ unlocked: true, addTimeUnlocked: true, partner: PARTNER, ...extra });

/** Starts a job of `hours` through the command, answering the confirmation with "Start". */
export async function startJob(world, hours = 12) {
    world.answerChoose(0);
    return world.command("", { subcommand: ["addtime", "start"], options: { hours } });
}

export function jobOf(world) {
    return world.phoenix.storage.get("addtime.job");
}
