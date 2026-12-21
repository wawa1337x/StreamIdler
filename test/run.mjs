// Runs the built plugin (stream-idler.js, or PLUGIN=<file>) against the mock Sunbird runtime in test/harness.mjs.
// Usage: node test/run.mjs [name filter]
import assert from "node:assert/strict";
import fs from "node:fs";
import { fileURLToPath } from "node:url";
import { repoUrl } from "../tools/manifest.mjs";
import { CALL, ME, OTHER, PARTNER, T0, TOKEN, goLive, jobOf, makeWorld, otherEvent, startJob, stopLive, streamEnded, streamKey, unlockedSettings } from "./harness.mjs";

const FILE = process.env.PLUGIN || "stream-idler.js";
const MIN = 60_000;
const HOUR = 3_600_000;
const tests = [];
const test = (name, fn) => void tests.push({ name, fn });

const wants = text => world => world.notified().some(n => n.includes(text));
const claimOf = out => out.events[0].properties.duration;

// ---------------------------------------------------------------------------------------------------------------
// The bundle itself
// ---------------------------------------------------------------------------------------------------------------

// The runtime reads the leading `// @key value` lines (crates/runtime/src/lib.rs `banner`).
function banner(source) {
    const out = [];
    for (const raw of source.split("\n")) {
        const line = raw.trim();
        if (!line) continue;
        if (!line.startsWith("//")) break;
        const tag = line.slice(2).trim();
        if (!tag.startsWith("@")) continue;
        const t = tag.slice(1);
        const i = t.indexOf(" ");
        out.push(i < 0 ? [t, ""] : [t.slice(0, i), t.slice(i + 1).trim()]);
    }
    return out;
}

test("header: manifest lines, least-privilege permissions", () => {
    const source = fs.readFileSync(FILE, "utf8");
    const header = Object.fromEntries(banner(source));
    assert.ok(header.description.length > 20);
    assert.match(header.version, /^\d+\.\d+\.\d+$/);
    assert.ok(header.author);
    assert.equal(header.enabled, "false", "off until the user turns it on");
    assert.ok(header.warning && header.warning.length > 20, "the warning shows before installing");
    assert.deepEqual(header.permissions.split(/\s+/).sort(), ["discord", "gateway"]);
});

test("bundle: no API beyond the granted permissions, no web-only globals", () => {
    const source = fs.readFileSync(FILE, "utf8");
    for (const banned of [
        "phoenix.fetch", "phoenix.native", "phoenix.messages", "phoenix.bridge", "phoenix.stores", "phoenix.dispatch", "phoenix.enqueue",
        "gateway.onSend", "onSend(", "phoenix.ui.mount", "phoenix.ui.patchProps", "phoenix.ui.patchView", "phoenix.discord.command", "phoenix.discord.authorize",
        "URLSearchParams", "setTimeout", "setInterval", "XMLHttpRequest", "document.", "window.", "toLocale", "Intl."
    ]) assert.ok(!source.includes(banned), `the bundle mentions ${banned}`);
});

test("loads cleanly and registers what it should", () => {
    const w = makeWorld();
    assert.equal(w.commands.length, 1);
    assert.equal(w.commands[0].name, "streamidler");
    assert.equal(w.headerButtons.length, 1);
    assert.equal(w.panels.length, 1);
    assert.equal(w.logs.filter(l => l.level === "error").length, 0, JSON.stringify(w.logs.filter(l => l.level === "error")));
    // Nothing is asked of Discord just by loading, and no setting turns itself on.
    assert.equal(w.requests.length, 0);
    for (const key of ["unlocked", "addTimeUnlocked", "addTimeResend", "addTimeAnyStream", "addTimeFriends", "debugEvents"]) assert.equal(w.get(key), false, key);
});

test("settings schema: titled, risky ones flagged, defaults sane", () => {
    const w = makeWorld();
    const allowed = new Set(["switch", "text", "secret", "select", "multiselect", "number", "button", "notice"]);
    for (const [key, spec] of Object.entries(w.schema)) {
        assert.ok(allowed.has(spec.type), `${key}: type ${spec.type}`);
        assert.ok(typeof spec.title === "string" && spec.title.length > 0, `${key}: title`);
        if (spec.type === "button") assert.equal(typeof spec.onPress, "function", key);
        if (spec.type === "select") assert.ok(spec.options.some(o => o.value === spec.default), `${key}: default is an option`);
        assert.notEqual(spec.type, "secret", `${key}: nothing here holds a credential`);
    }
    for (const key of ["riskNotice", "addTimeNotice"]) assert.equal(w.schema[key].variant, "danger", key);
    assert.equal(w.schema.addTimeHours.default, 12);
    assert.equal(w.schema.reportEvery.default, "60");
});

test("every settings button runs without throwing", async () => {
    const w = makeWorld({ settings: unlockedSettings() });
    await w.advance(1000);
    for (const [key, spec] of Object.entries(w.schema)) {
        if (spec.type !== "button") continue;
        w.answerChoose(1);
        assert.doesNotThrow(() => w.press(key), key);
        await w.flush();
    }
    assert.equal(w.logs.filter(l => l.level === "error").length, 0, JSON.stringify(w.logs.filter(l => l.level === "error")));
});

// ---------------------------------------------------------------------------------------------------------------
// Account and partner
// ---------------------------------------------------------------------------------------------------------------

test("identity: learns the account even when the app isn't ready at first", async () => {
    const w = makeWorld({ meFails: 2, settings: { partner: PARTNER } });
    const early = await w.command("", { subcommand: ["status"] });
    assert.match(early[0], /waiting to learn which account/);
    await w.advance(11_000);
    const late = await w.command("", { subcommand: ["status"] });
    assert.match(late[0], /no Go Live running/);
});

test("identity: a READY for another account doesn't change who this is", async () => {
    const w = makeWorld({ settings: { partner: PARTNER } });
    await w.advance(1000);
    w.emit("ready", { user: { id: OTHER } });
    const status = await w.command("", { subcommand: ["status"] });
    assert.match(status[0], /no Go Live running/);
    w.switchAccount(PARTNER);
    const onPartner = await w.command("", { subcommand: ["status"] });
    assert.match(onPartner[0], /this is the partner account/);
});

test("partner setting: bad values are called out", async () => {
    const w = makeWorld();
    await w.advance(1000);
    w.set("partner", "abc");
    assert.ok(wants("doesn't look like a user ID")(w));
    w.set("partner", ME);
    assert.ok(wants("this account's own ID")(w));
});

// ---------------------------------------------------------------------------------------------------------------
// Calls, streams and the farm accountant (read-only; works with everything locked)
// ---------------------------------------------------------------------------------------------------------------

test("farm: counts while the partner watches, stops when they don't", async () => {
    const w = makeWorld({ settings: { partner: PARTNER } });
    await w.advance(1000);
    goLive(w);
    await w.advance(10 * MIN);
    let status = (await w.command("", { subcommand: ["status"] }))[0];
    assert.match(status, /Farm: counting \(your partner is watching\)/);
    // Go Live came up 1 s after the world did and the last tick before the check was 1 s before it: 599 s of the 600.
    assert.match(status, /Counted: 9m 59s this stream/);
    w.emit("streamUpdate", { stream_key: streamKey(), viewer_ids: [] });
    await w.advance(MIN);
    status = (await w.command("", { subcommand: ["status"] }))[0];
    assert.match(status, /not counting: your partner isn't watching/);
    assert.match(status, /Counted: 9m 59s this stream/, "nothing counted while they weren't watching");
    assert.equal(w.requests.length, 0, "locked: no request of any kind");
});

test("farm: someone else in the call is flagged", async () => {
    const w = makeWorld({ settings: { partner: PARTNER } });
    await w.advance(1000);
    goLive(w, { extraUser: OTHER });
    await w.advance(MIN);
    const status = (await w.command("", { subcommand: ["status"] }))[0];
    assert.match(status, /Someone besides you and your partner is in the call/);
});

test("farm: when the build doesn't say who watches, it falls back to the call and says so", async () => {
    const w = makeWorld({ settings: { partner: PARTNER }, events: ["ready", "voiceStateUpdate", "callCreate", "callDelete"] });
    await w.advance(1000);
    w.emit("voiceStateUpdate", { user_id: PARTNER, channel_id: CALL });
    w.emit("voiceStateUpdate", { user_id: ME, channel_id: CALL, self_stream: true });
    await w.advance(2 * MIN);
    const status = (await w.command("", { subcommand: ["status"] }))[0];
    assert.match(status, /counting \(your partner is in the call\)/);
    assert.match(status, /doesn't say who watches/);
    const probe = (await w.command("", { subcommand: ["probe"] }))[0];
    assert.match(probe, /streamCreate: no/);
    assert.match(probe, /voiceStateUpdate: yes/);
});

test("calls: batches, call create and call delete are understood", async () => {
    const w = makeWorld({ settings: { partner: PARTNER } });
    await w.advance(1000);
    w.emit("callCreate", { channel_id: CALL, voice_states: [{ user_id: PARTNER, channel_id: CALL }, { user_id: ME, channel_id: CALL, self_stream: true }] });
    w.emit("streamCreate", { stream_key: streamKey(), viewer_ids: [PARTNER] });
    await w.advance(30_000);
    assert.match((await w.command("", { subcommand: ["status"] }))[0], /counting/);
    w.emit("voiceStateUpdateBatch", { voice_states: [{ user_id: PARTNER, channel_id: CALL }, { user_id: ME, channel_id: CALL, self_stream: true }] });
    w.emit("callDelete", { channel_id: CALL });
    await w.advance(10_000);
    assert.match((await w.command("", { subcommand: ["status"] }))[0], /no Go Live running/);
});

test("farm: a voice state that says you stopped sharing ends the stream even without a stream delete", async () => {
    const w = makeWorld({ settings: { partner: PARTNER } });
    await w.advance(1000);
    goLive(w);
    await w.advance(MIN);
    w.emit("voiceStateUpdate", { user_id: ME, channel_id: CALL, self_mute: true });
    await w.advance(10_000);
    assert.match((await w.command("", { subcommand: ["status"] }))[0], /no Go Live running/);
});

test("farm: a stream event with no matching voice state is trusted only briefly", async () => {
    const w = makeWorld({ settings: { partner: PARTNER } });
    await w.advance(1000);
    // The voice state says "not sharing" first, then the stream event arrives: the stream is believed for a few seconds only.
    w.emit("voiceStateUpdate", { user_id: PARTNER, channel_id: CALL });
    w.emit("voiceStateUpdate", { user_id: ME, channel_id: CALL, self_mute: true });
    w.emit("streamCreate", { stream_key: streamKey(), viewer_ids: [PARTNER] });
    await w.advance(5000);
    assert.match((await w.command("", { subcommand: ["status"] }))[0], /Farm: counting/);
    await w.advance(10_000);
    assert.match((await w.command("", { subcommand: ["status"] }))[0], /no Go Live running/);
});

test("farm: restart reminder after the configured time, then again later, never at 0", async () => {
    const w = makeWorld({ settings: { partner: PARTNER, reportEvery: "30" } });
    await w.advance(1000);
    goLive(w, { mute: true });
    await w.advance(29 * MIN);
    assert.ok(!wants("hasn't been reported yet")(w));
    await w.advance(2 * MIN);
    assert.equal(w.notified().filter(n => n.includes("hasn't been reported yet")).length, 1);
    await w.advance(10 * MIN);
    assert.equal(w.notified().filter(n => n.includes("hasn't been reported yet")).length, 1, "not nagging every tick");
    await w.advance(10 * MIN);
    assert.equal(w.notified().filter(n => n.includes("hasn't been reported yet")).length, 2);

    const never = makeWorld({ settings: { partner: PARTNER, reportEvery: "0" } });
    await never.advance(1000);
    goLive(never);
    await never.advance(5 * HOUR);
    assert.ok(!wants("hasn't been reported yet")(never));
});

test("farm: mic reminder once per stream, only with the mic open", async () => {
    const open = makeWorld({ settings: { partner: PARTNER } });
    await open.advance(1000);
    goLive(open, { mute: false });
    await open.advance(30_000);
    assert.equal(open.notified().filter(n => n.includes("mic is open")).length, 1);
    const muted = makeWorld({ settings: { partner: PARTNER } });
    await muted.advance(1000);
    goLive(muted, { mute: true });
    await muted.advance(30_000);
    assert.ok(!wants("mic is open")(muted));
});

test("farm: a long stretch with nobody counting is called out once", async () => {
    const w = makeWorld({ settings: { partner: PARTNER } });
    await w.advance(1000);
    goLive(w, { watching: false });
    await w.advance(14 * MIN);
    assert.ok(!wants("hasn't counted anything")(w));
    await w.advance(2 * MIN);
    await w.advance(20 * MIN);
    assert.equal(w.notified().filter(n => n.includes("hasn't counted anything")).length, 1);
});

test("farm: an ended stream with no report afterwards is flagged, with a report it isn't", async () => {
    const missing = makeWorld({ settings: { partner: PARTNER } });
    await missing.advance(1000);
    goLive(missing);
    await missing.advance(5 * MIN);
    stopLive(missing);
    await missing.advance(4 * MIN);
    assert.ok(wants("no stream report was seen leaving")(missing));

    const fine = makeWorld({ settings: { partner: PARTNER } });
    await fine.advance(1000);
    goLive(fine);
    await fine.advance(5 * MIN);
    stopLive(fine);
    await fine.science([streamEnded({ duration: 300 })]);
    await fine.advance(5 * MIN);
    assert.ok(!wants("no stream report was seen leaving")(fine));
});

test("counters: totals survive a restart and can be reset", async () => {
    const a = makeWorld({ settings: { partner: PARTNER } });
    await a.advance(1000);
    goLive(a);
    await a.advance(5 * MIN);
    stopLive(a);
    await a.advance(MIN);
    const seed = [...a.storage.entries()];
    const b = makeWorld({ settings: { partner: PARTNER }, seed });
    await b.advance(1000);
    assert.match((await b.command("", { subcommand: ["status"] }))[0], /4m 59s in total/);
    b.press("resetCounters");
    assert.match((await b.command("", { subcommand: ["status"] }))[0], /, 0s in total/);
});

// ---------------------------------------------------------------------------------------------------------------
// Reading analytics traffic
// ---------------------------------------------------------------------------------------------------------------

test("analytics: without a job nothing is ever rewritten, but reports are logged", async () => {
    const w = makeWorld({ settings: unlockedSettings() });
    await w.advance(1000);
    goLive(w);
    await w.advance(5 * MIN);
    stopLive(w);
    const out = await w.science([streamEnded({ duration: 300 })]);
    assert.equal(out.body, out.original);
    const status = (await w.command("", { subcommand: ["status"] }))[0];
    assert.match(status, /Report .* you streamed 5m 00s, 1 viewers, answered 204/);
});

test("analytics: event names are only recorded when asked", async () => {
    const w = makeWorld();
    await w.advance(1000);
    await w.science([otherEvent("app_opened")]);
    assert.match((await w.command("", { subcommand: ["probe"] }))[0], /none recorded/);
    w.set("debugEvents", true);
    await w.science([otherEvent("app_opened"), otherEvent("voice_connected")]);
    const probe = (await w.command("", { subcommand: ["probe"] }))[0];
    assert.match(probe, /app_opened x1/);
    assert.match(probe, /voice_connected x1/);
    assert.ok(!probe.includes("client_uuid"), "names only, never payloads");
});

// ---------------------------------------------------------------------------------------------------------------
// Add Streaming Time
// ---------------------------------------------------------------------------------------------------------------

/** A job of `hours`, your Go Live up with the partner watching for `minutes`, then ended. Returns the world. */
async function liveAndEnd(world, minutes = 2) {
    goLive(world);
    await world.advance(minutes * MIN);
    stopLive(world);
    await world.advance(5000);
}

test("job: needs both switches, a partner and a confirmation", async () => {
    const w = makeWorld({ settings: { partner: PARTNER } });
    await w.advance(1000);
    let said = await w.command("", { subcommand: ["addtime", "start"], options: { hours: 12 } });
    assert.match(said[0], /I understand the risk/);
    w.set("unlocked", true);
    said = await w.command("", { subcommand: ["addtime", "start"], options: { hours: 12 } });
    assert.match(said[0], /Allow Add Streaming Time/);
    w.set("addTimeUnlocked", true);
    w.set("partner", "");
    said = await w.command("", { subcommand: ["addtime", "start"], options: { hours: 12 } });
    assert.match(said[0], /partner account ID/);
    w.set("partner", PARTNER);
    w.answerChoose(1);
    said = await w.command("", { subcommand: ["addtime", "start"], options: { hours: 12 } });
    assert.equal(said[0], "Cancelled.");
    assert.equal(jobOf(w), undefined, "declined: no job");
    assert.equal(w.dialogs.length, 1);
    assert.match(w.dialogs[0].message, /not what happened/);
    assert.equal(w.requests.length, 0);
});

test("job: hours are clamped and the minimum is one hour", async () => {
    const w = makeWorld({ settings: unlockedSettings() });
    await w.advance(1000);
    await startJob(w, 0);
    assert.equal(jobOf(w).total, 3600);
    const b = makeWorld({ settings: unlockedSettings() });
    await b.advance(1000);
    await startJob(b, 123456);
    assert.equal(jobOf(b).total, 9999 * 3600);
});

test("raise: a real stream end becomes just under 12 h, is answered, and finishes a 12 h job", async () => {
    const w = makeWorld({ settings: unlockedSettings() });
    await w.advance(1000);
    await startJob(w, 12);
    assert.equal(jobOf(w).total, 43200);
    goLive(w);
    await w.advance(2 * MIN);
    assert.ok(wants("Send window open")(w), "asked for the restart");
    stopLive(w);
    await w.advance(5000);
    const out = await w.science([streamEnded({ duration: 120, duration_aggregation: 120 })]);
    assert.equal(claimOf(out), 43140);
    assert.equal(out.events[0].properties.duration_aggregation, 43140);
    assert.equal(out.events[0].properties.os, "windows", "everything else is left as it was");
    assert.equal(jobOf(w), undefined, "60 s left is under the 3 min leftover, so the job is done");
    assert.ok(wants("Done: 12 hours")(w));
    assert.ok(wants("Discord adds them to your badge on its own schedule, which can take up to a day")(w), "no promise of a quick badge");
    const log = (await w.command("", { subcommand: ["log"] }))[0];
    assert.match(log, /real 2m 00s -> sent 12 h, 1 viewer, answered 204/);
    // The real report was kept, as it was before raising, for the experimental resend.
    const kept = w.phoenix.storage.get("addtime.report");
    assert.equal(kept.props.duration, 120);
    assert.equal(kept.userId, ME);
    assert.ok(!JSON.stringify(kept).includes(TOKEN), "the analytics token is never saved");
});

test("raise: only one send per UTC hour, the next hour goes again, the job ends", async () => {
    const w = makeWorld({ settings: unlockedSettings() });
    await w.advance(1000);
    await startJob(w, 24);
    await liveAndEnd(w);
    const first = await w.science([streamEnded({ duration: 120 })]);
    assert.equal(claimOf(first), 43140);
    assert.equal(jobOf(w).remaining, 86400 - 43140);
    // A second end in the same hour is left alone: Discord only counts one report an hour.
    await liveAndEnd(w);
    const same = await w.science([streamEnded({ duration: 200 })]);
    assert.equal(same.body, same.original);
    assert.ok(w.logs.some(l => /this hour already has a send/.test(l.text)));
    await w.jumpTo("2026-12-12T11:10:00Z");
    await liveAndEnd(w);
    const next = await w.science([streamEnded({ duration: 150 })]);
    assert.equal(claimOf(next), 43140);
    assert.equal(jobOf(w), undefined);
    assert.ok(wants("Done: 24 hours")(w));
});

test("raise: guards leave a report alone", async () => {
    const cases = [
        ["nobody watched", { max_viewers: 0 }],
        ["too short", { duration: 10 }],
        ["a viewer's report, not the streamer's", { participant_type: "receiver" }]
    ];
    for (const [name, props] of cases) {
        const w = makeWorld({ settings: unlockedSettings() });
        await w.advance(1000);
        await startJob(w, 12);
        await liveAndEnd(w);
        const out = await w.science([streamEnded({ duration: 300, ...props })]);
        assert.equal(out.body, out.original, name);
        assert.ok(jobOf(w), `${name}: the job is still there`);
    }
});

test("raise: too close to the hour's edge is left alone, on either side", async () => {
    // [when the world starts, how long the stream runs]: the report goes out about 5 s after the stream ends.
    const cases = [
        ["2026-12-12T10:56:00Z", 150_000, "2:30 into a stream that ends in minute 58"],
        ["2026-12-12T10:58:00Z", 180_000, "a stream that ends in minute 1 of the next hour"]
    ];
    for (const [start, live, name] of cases) {
        const w = makeWorld({ settings: unlockedSettings(), start: Date.parse(start) });
        await w.advance(1000);
        await startJob(w, 12);
        goLive(w);
        await w.advance(live);
        stopLive(w);
        await w.advance(5000);
        const out = await w.science([streamEnded({ duration: 300 })]);
        assert.equal(out.body, out.original, name);
        assert.ok(w.logs.some(l => /edge of the hour/.test(l.text)), name);
        assert.ok(jobOf(w), name);
    }
});

test("raise: a stream that isn't the farm is left alone, unless the check is skipped", async () => {
    const w = makeWorld({ settings: unlockedSettings() });
    await w.advance(1000);
    await startJob(w, 12);
    goLive(w, { extraUser: OTHER });
    await w.advance(2 * MIN);
    stopLive(w);
    await w.advance(5000);
    const out = await w.science([streamEnded({ duration: 300 })]);
    assert.equal(out.body, out.original);
    assert.ok(w.logs.some(l => /left as it is: no stream of yours ended lately in a call with only your partner/.test(l.text)));

    const skip = makeWorld({ settings: unlockedSettings({ addTimeAnyStream: true }) });
    await skip.advance(1000);
    await startJob(skip, 12);
    goLive(skip, { extraUser: OTHER });
    await skip.advance(2 * MIN);
    stopLive(skip);
    await skip.advance(5000);
    const forced = await skip.science([streamEnded({ duration: 300 })]);
    assert.equal(claimOf(forced), 43140);
});

test("raise: a stream with other people in it, started soon after the farm's, is not taken for the farm", async () => {
    const w = makeWorld({ settings: unlockedSettings() });
    await w.advance(1000);
    await startJob(w, 12);
    await liveAndEnd(w);
    // Another Go Live, in a call that now has a third person, while the farm's own report hasn't left yet.
    goLive(w, { extraUser: OTHER });
    await w.advance(6000);
    const out = await w.science([streamEnded({ duration: 300 })]);
    assert.equal(out.body, out.original);
    assert.ok(w.logs.some(l => /left as it is: your stream isn't the farm/.test(l.text)));
    assert.equal(jobOf(w).remaining, 43200);
});

test("raise: the farm's report still counts when its restart is already up in the same call", async () => {
    const w = makeWorld({ settings: unlockedSettings() });
    await w.advance(1000);
    await startJob(w, 12);
    await liveAndEnd(w);
    goLive(w, { watching: false });
    await w.advance(6000);
    const out = await w.science([streamEnded({ duration: 300 })]);
    assert.equal(claimOf(out), 43140);
});

test("raise: no stream of yours ended lately means nothing is raised", async () => {
    const w = makeWorld({ settings: unlockedSettings() });
    await w.advance(1000);
    await startJob(w, 12);
    await w.advance(20 * MIN);
    const out = await w.science([streamEnded({ duration: 300 })]);
    assert.equal(out.body, out.original);
});

test("raise: not while locked, not for another account's job, not after switching accounts", async () => {
    const locked = makeWorld({ settings: unlockedSettings() });
    await locked.advance(1000);
    await startJob(locked, 12);
    locked.set("unlocked", false);
    await liveAndEnd(locked);
    const a = await locked.science([streamEnded({ duration: 300 })]);
    assert.equal(a.body, a.original, "risk switch off");

    const half = makeWorld({ settings: unlockedSettings() });
    await half.advance(1000);
    await startJob(half, 12);
    half.set("addTimeUnlocked", false);
    await liveAndEnd(half);
    const d = await half.science([streamEnded({ duration: 300 })]);
    assert.equal(d.body, d.original, "Add Streaming Time switched off");

    const other = makeWorld({ settings: unlockedSettings(), seed: [["addtime.job", { userId: OTHER, total: 43200, remaining: 43200, sent: [], startedAt: 1 }]] });
    await other.advance(1000);
    await liveAndEnd(other);
    const b = await other.science([streamEnded({ duration: 300 })]);
    assert.equal(b.body, b.original, "the job belongs to another account");

    const switched = makeWorld({ settings: unlockedSettings() });
    await switched.advance(1000);
    await startJob(switched, 12);
    await liveAndEnd(switched);
    switched.switchAccount(PARTNER);
    const c = await switched.science([streamEnded({ duration: 300 })]);
    assert.equal(c.body, c.original, "showing the partner account");
});

test("raise: a body with numbers too large to rewrite is left alone, and said once", async () => {
    const w = makeWorld({ settings: unlockedSettings() });
    await w.advance(1000);
    await startJob(w, 12);
    await liveAndEnd(w);
    // 12345678901234567890 doesn't survive a round trip through a double, so the body can't be re-serialized.
    const raw = JSON.stringify({ token: TOKEN, events: [streamEnded({ duration: 300 })], seq: 0 }).replace('"seq":0', '"seq":12345678901234567890');
    const out = await w.rawScience(raw);
    assert.equal(out.body, raw, "left exactly as it was");
    assert.equal(w.logs.filter(l => /too large to rewrite/.test(l.text)).length, 1);
    assert.ok(jobOf(w), "nothing was claimed");
    await liveAndEnd(w);
    const again = await w.rawScience(raw);
    assert.equal(again.body, raw);
    assert.equal(w.logs.filter(l => /too large to rewrite/.test(l.text)).length, 1, "said once");
    // The same report without the big number is rewritten, so the guard is what held it back.
    const fine = await w.science([streamEnded({ duration: 300 })]);
    assert.equal(claimOf(fine), 43140);
});

test("answers: a failure reopens the hour; the tries are limited", async () => {
    const w = makeWorld({ settings: unlockedSettings() });
    await w.advance(1000);
    await startJob(w, 24);
    for (let i = 0; i < 2; i++) {
        await liveAndEnd(w);
        const out = await w.science([streamEnded({ duration: 200 })], { status: 500 });
        assert.equal(claimOf(out), 43140, `try ${i + 1}`);
        assert.equal(jobOf(w).remaining, 86400, "a failed send doesn't count");
    }
    await liveAndEnd(w);
    const third = await w.science([streamEnded({ duration: 200 })]);
    assert.equal(third.body, third.original);
    assert.ok(w.logs.some(l => /already had its tries/.test(l.text)));
    const log = (await w.command("", { subcommand: ["log"] }))[0];
    assert.equal((log.match(/answered 500/g) ?? []).length, 2);
});

test("answers: no answer and no sign analytics work means it didn't count", async () => {
    const w = makeWorld({ settings: unlockedSettings() });
    await w.advance(1000);
    await startJob(w, 12);
    await liveAndEnd(w);
    const out = await w.science([streamEnded({ duration: 200 })], { answer: false });
    assert.equal(claimOf(out), 43140);
    assert.equal(jobOf(w).remaining, 43200, "pending counts for nothing yet");
    await w.advance(3 * MIN);
    assert.equal(jobOf(w).remaining, 43200, "written off as failed: analytics aren't being answered");
    assert.match((await w.command("", { subcommand: ["log"] }))[0], /failed/);
});

test("answers: no answer while analytics are being answered counts as unconfirmed", async () => {
    const w = makeWorld({ settings: unlockedSettings() });
    await w.advance(1000);
    await startJob(w, 12);
    await w.science([otherEvent()]);
    await liveAndEnd(w);
    await w.science([streamEnded({ duration: 200 })], { answer: false });
    await w.advance(3 * MIN);
    assert.equal(jobOf(w), undefined, "counted: the job is done");
    assert.match((await w.command("", { subcommand: ["log"] }))[0], /no answer seen, counted/);
});

test("answers: a long queue of unanswered requests settles the oldest claim instead of leaving it pending", async () => {
    const w = makeWorld({ settings: unlockedSettings() });
    await w.advance(1000);
    await startJob(w, 12);
    await w.science([otherEvent()]);
    await liveAndEnd(w);
    await w.science([streamEnded({ duration: 200 })], { answer: false });
    for (let i = 0; i < 39; i++) await w.science([otherEvent()], { answer: false });
    assert.equal(jobOf(w).remaining, 43200, "39 requests behind it: the report is still waiting for its answer");
    assert.match((await w.command("", { subcommand: ["log"] }))[0], /waiting for Discord's answer/);
    await w.science([otherEvent()], { answer: false });
    assert.equal(jobOf(w), undefined, "the 40th pushes it out: written off as unconfirmed, and analytics were being answered");
    const log = (await w.command("", { subcommand: ["log"] }))[0];
    assert.match(log, /no answer seen, counted/);
    assert.ok(!/waiting for Discord's answer/.test(log), "nothing is left pending");
});

test("answers: a claim pushed out of a long queue with no sign analytics work is a failure, not a pending row", async () => {
    const w = makeWorld({ settings: unlockedSettings() });
    await w.advance(1000);
    await startJob(w, 12);
    await liveAndEnd(w);
    await w.science([streamEnded({ duration: 200 })], { answer: false });
    for (let i = 0; i < 40; i++) await w.science([otherEvent()], { answer: false });
    assert.equal(jobOf(w).remaining, 43200, "nothing counted");
    const log = (await w.command("", { subcommand: ["log"] }))[0];
    assert.match(log, /failed/);
    assert.ok(!/waiting for Discord's answer/.test(log), "settled, so the hour isn't held up for good");
});

test("answers: a dropped request is never counted", async () => {
    const w = makeWorld({ settings: unlockedSettings() });
    await w.advance(1000);
    await startJob(w, 12);
    await liveAndEnd(w);
    const out = await w.science([streamEnded({ duration: 200 })], { drop: true });
    assert.equal(out.dropped, true);
    await w.advance(3 * MIN);
    assert.equal(jobOf(w).remaining, 43200);
});

test("hooks: odd request bodies never throw and never turn into nonsense", async () => {
    const good = { participant_type: "streamer", duration: 300, duration_aggregation: 300, max_viewers: 1, media_session_id: "s" };
    const ev = props => JSON.stringify({ token: TOKEN, events: [{ type: "video_stream_ended", properties: props }] });
    // JSON.stringify turns Infinity into null, so numbers like 1e999 are spliced into the text.
    const spliced = (from, to) => ev(good).replace(from, to);
    const bodies = [
        "", " ", "not json", "{", "}", "null", "[]", "[1,2,3]", '"video_stream_ended"', "{}", "video_stream_ended",
        '{"events":null}', '{"events":"video_stream_ended"}', '{"events":{}}', '{"events":[]}',
        '{"events":[null,1,"a",[],{"type":null},{"type":"video_stream_ended"},{"type":"video_stream_ended","properties":null},{"type":"video_stream_ended","properties":"x"},{"type":"video_stream_ended","properties":[]}]}',
        ev({ ...good, duration: "300" }), ev({ ...good, duration: -5 }), ev({ ...good, duration: 0 }), ev({ ...good, duration: 300.5 }),
        ev({ ...good, duration: 43200 }), ev({ ...good, duration: 100000 }), ev({ ...good, duration: 1e308 }),
        spliced('"duration":300,', '"duration":1e999,'), spliced('"max_viewers":1', '"max_viewers":1e999'), spliced('"max_viewers":1', '"max_viewers":-1e999'),
        ev({ ...good, max_viewers: "1" }), ev({ ...good, max_viewers: null }), ev({ ...good, participant_type: ["streamer"] }),
        ev({ ...good, duration_aggregation: "x" }), ev({ ...good, duration_aggregation: null }), ev({ ...good, duration_aggregation: 1e308 }),
        ev({ ...good, media_session_id: 5 }), ev({ ...good, media_session_id: null })
    ];
    for (const raw of bodies) {
        const w = makeWorld({ settings: unlockedSettings() });
        await w.advance(1000);
        await startJob(w, 12);
        await liveAndEnd(w);
        let out;
        try {
            out = await w.rawScience(raw);
        } catch (e) {
            assert.fail(`threw on ${raw.slice(0, 120)}: ${e.stack}`);
        }
        if (out.body !== raw) {
            // Rewritten: must still be the same envelope, with every report's duration a sane number.
            const data = JSON.parse(out.body);
            assert.equal(data.token, TOKEN, raw.slice(0, 120));
            for (const e of data.events) {
                if (e?.type !== "video_stream_ended") continue;
                const d = e.properties.duration;
                assert.ok(Number.isFinite(d) && d >= 30 && d <= 43140, `duration ${d} for ${raw.slice(0, 120)}`);
                const a = e.properties.duration_aggregation;
                if (a !== undefined && a !== null && typeof a !== "string") assert.ok(Number.isFinite(a) && a <= 43140, `aggregation ${a} for ${raw.slice(0, 120)}`);
            }
        }
        const errors = w.logs.filter(l => l.level === "error");
        assert.deepEqual(errors, [], raw.slice(0, 120));
    }
});

test("raise: a duration or viewer count that isn't a plain number leaves the report alone", async () => {
    const good = { participant_type: "streamer", duration: 300, duration_aggregation: 300, max_viewers: 1, media_session_id: "s" };
    const ev = props => JSON.stringify({ token: TOKEN, events: [{ type: "video_stream_ended", properties: props }] });
    const odd = [
        { duration: "300" }, { duration: " 300 " }, { duration: [300] }, { duration: true }, { duration: null }, { duration: { v: 300 } },
        { max_viewers: "1" }, { max_viewers: [5] }, { max_viewers: true }, { max_viewers: null }, { max_viewers: { v: 1 } }
    ];
    for (const change of odd) {
        const w = makeWorld({ settings: unlockedSettings() });
        await w.advance(1000);
        await startJob(w, 12);
        await liveAndEnd(w);
        const raw = ev({ ...good, ...change });
        const out = await w.rawScience(raw);
        assert.equal(out.body, raw, JSON.stringify(change));
        assert.ok(jobOf(w), JSON.stringify(change));
    }
    // And with plain numbers the same report is raised, so it is the type that held it back.
    const w = makeWorld({ settings: unlockedSettings() });
    await w.advance(1000);
    await startJob(w, 12);
    await liveAndEnd(w);
    const out = await w.rawScience(ev(good));
    assert.equal(JSON.parse(out.body).events[0].properties.duration, 43140);
});

test("hooks: only the exact string \"streamer\" marks a streamer report, and anything else never throws", async () => {
    const odd = [["streamer"], { toString: 1 }, { toString: "streamer" }, 1, true, null, "Streamer", " streamer", "streamer ", "receiver", ""];
    for (const participant_type of odd) {
        const w = makeWorld({ settings: unlockedSettings() });
        await w.advance(1000);
        await startJob(w, 12);
        await liveAndEnd(w);
        const raw = JSON.stringify({ token: TOKEN, events: [streamEnded({ participant_type })] });
        const out = await w.rawScience(raw);
        assert.equal(out.body, raw, `left alone: ${JSON.stringify(participant_type)}`);
        assert.deepEqual(w.logs.filter(l => l.level === "error"), [], JSON.stringify(participant_type));
        assert.equal(jobOf(w).remaining, 43200);
    }
    // And a report without the field at all.
    const w = makeWorld({ settings: unlockedSettings() });
    await w.advance(1000);
    await startJob(w, 12);
    await liveAndEnd(w);
    const props = streamEnded().properties;
    delete props.participant_type;
    const raw = JSON.stringify({ token: TOKEN, events: [{ type: "video_stream_ended", properties: props }] });
    assert.equal((await w.rawScience(raw)).body, raw);
    // The plain string still is one.
    const w2 = makeWorld({ settings: unlockedSettings() });
    await w2.advance(1000);
    await startJob(w2, 12);
    await liveAndEnd(w2);
    assert.equal(claimOf(await w2.science([streamEnded()])), 43140);
});

test("raise: someone else watching, even from outside the call, is not the farm", async () => {
    const w = makeWorld({ settings: unlockedSettings() });
    await w.advance(1000);
    await startJob(w, 12);
    goLive(w);
    // Only the partner is in the voice channel, but a second viewer is watching too.
    w.emit("streamUpdate", { stream_key: streamKey(), viewer_ids: [PARTNER, OTHER] });
    await w.advance(6000);
    assert.match((await w.command("", { subcommand: ["status"] }))[0], /in the call or watching, so Add Streaming Time won't touch this stream/);
    await w.advance(2 * MIN);
    // Still counted as time the partner watched; only the raise is refused.
    assert.match((await w.command("", { subcommand: ["status"] }))[0], /Farm: counting/);
    const live = await w.science([streamEnded({ duration: 125, max_viewers: 2 })]);
    assert.equal(live.body, live.original, "left as it is while that stream is up");
    assert.ok(w.logs.some(l => /left as it is: your stream isn't the farm: someone else is in the call or watching/.test(l.text)));
    stopLive(w);
    await w.advance(5000);
    const later = await w.science([streamEnded({ duration: 125, max_viewers: 2 })]);
    assert.equal(later.body, later.original, "and after it ended");
    assert.equal(jobOf(w).remaining, 43200);

    // With only the partner watching, the same thing is raised.
    const w2 = makeWorld({ settings: unlockedSettings() });
    await w2.advance(1000);
    await startJob(w2, 12);
    await liveAndEnd(w2);
    assert.equal(claimOf(await w2.science([streamEnded({ duration: 125 })])), 43140);
});

test("hooks: odd answers never count a send that wasn't accepted", async () => {
    for (const status of [0, -1, NaN, 100, 199, 300, 301, 399, 400, 401, 403, 429, 500, 503, 99999]) {
        const w = makeWorld({ settings: unlockedSettings() });
        await w.advance(1000);
        await startJob(w, 12);
        await liveAndEnd(w);
        const out = await w.science([streamEnded({ duration: 200 })], { status });
        assert.equal(claimOf(out), 43140, `status ${status}`);
        assert.equal(jobOf(w).remaining, 43200, `status ${status} must not count`);
    }
    for (const status of [200, 201, 202, 204, 299]) {
        const w = makeWorld({ settings: unlockedSettings() });
        await w.advance(1000);
        await startJob(w, 12);
        await liveAndEnd(w);
        await w.science([streamEnded({ duration: 200 })], { status });
        assert.equal(jobOf(w), undefined, `status ${status} counts`);
    }
});

test("scheduler: asks for a restart in the window, at most twice an hour, never outside it", async () => {
    const w = makeWorld({ settings: unlockedSettings() });
    await w.advance(1000);
    await startJob(w, 12);
    goLive(w);
    await w.advance(2 * MIN);
    assert.equal(w.notified().filter(n => n.includes("Send window open")).length, 1);
    await w.advance(5 * MIN);
    assert.equal(w.notified().filter(n => n.includes("Send window open")).length, 1, "not every tick");
    await w.advance(10 * MIN);
    assert.equal(w.notified().filter(n => n.includes("Send window open")).length, 2);
    await w.advance(20 * MIN);
    assert.equal(w.notified().filter(n => n.includes("Send window open")).length, 2, "two nudges at most");

    const early = makeWorld({ settings: unlockedSettings(), start: Date.parse("2026-12-12T10:00:30Z") });
    await early.advance(1000);
    await startJob(early, 12);
    goLive(early);
    await early.advance(2 * MIN);
    assert.ok(!wants("Send window open")(early), "minute 0 to 3 is outside the window");
});

test("scheduler: nothing happens without a partner watching", async () => {
    const w = makeWorld({ settings: unlockedSettings() });
    await w.advance(1000);
    await startJob(w, 12);
    goLive(w, { watching: false });
    await w.advance(10 * MIN);
    assert.ok(!wants("Send window open")(w));
    const status = (await w.command("", { subcommand: ["addtime", "status"] }))[0];
    assert.match(status, /Waiting for your partner to watch/);
});

test("job: status shows progress and ETA; stop keeps what was sent", async () => {
    const w = makeWorld({ settings: unlockedSettings() });
    await w.advance(1000);
    await startJob(w, 24);
    let status = (await w.command("", { subcommand: ["addtime", "status"] }))[0];
    assert.match(status, /Add Streaming Time: 0 of 24 h sent \(0 of 2 sends\)/);
    assert.match(status, /Next send around \d\d:\d\d UTC, all done around \d\d:\d\d UTC/);
    await liveAndEnd(w);
    await w.science([streamEnded({ duration: 200 })]);
    status = (await w.command("", { subcommand: ["addtime", "status"] }))[0];
    assert.match(status, /Add Streaming Time: 12 of 24 h sent \(1 of 2 sends\)/, "43140 s is 11.98 h, shown as 12");
    await w.command("", { subcommand: ["addtime", "stop"] });
    assert.equal(jobOf(w), undefined);
    assert.ok(wants("Stopped: 12 of 24 hours were sent in 1 send")(w));
});

test("job: survives a restart, pending sends become failures, accepted ones are reconciled", async () => {
    const a = makeWorld({ settings: unlockedSettings() });
    await a.advance(1000);
    await startJob(a, 24);
    await liveAndEnd(a);
    await a.science([streamEnded({ duration: 200 })], { answer: false });
    const seed = [...a.storage.entries()];
    const b = makeWorld({ settings: unlockedSettings(), seed });
    await b.advance(1000);
    assert.equal(jobOf(b).remaining, 86400, "the unanswered send didn't count");
    assert.ok(wants("Continuing to add streaming time")(b));
    assert.match((await b.command("", { subcommand: ["log"] }))[0], /failed/);
    // An accepted send the job never heard about comes off what's left.
    const rows = JSON.parse(JSON.stringify(seed.find(([k]) => k === "addtime.ledger")[1]));
    rows[0].status = 204;
    const c = makeWorld({ settings: unlockedSettings(), seed: seed.map(([k, v]) => k === "addtime.ledger" ? [k, rows] : [k, v]) });
    await c.advance(1000);
    assert.equal(jobOf(c).remaining, 86400 - 43140);
});

// ---------------------------------------------------------------------------------------------------------------
// Experimental resend
// ---------------------------------------------------------------------------------------------------------------

test("resend: sends the saved report again, raised, once an hour, only while analytics work", async () => {
    const w = makeWorld({ settings: unlockedSettings({ addTimeResend: true }) });
    await w.advance(1000);
    await startJob(w, 36);
    await liveAndEnd(w);
    const first = await w.science([streamEnded({ duration: 300, media_session_id: "sess-A" })]);
    assert.equal(claimOf(first), 43140);

    // The next hour: your Go Live is up, and the client has been sending analytics that Discord answers.
    const nudges = () => w.notified().filter(n => n.includes("Send window open")).length;
    const asked = nudges();
    await w.jumpTo("2026-12-12T11:03:00Z");
    goLive(w);
    await w.science([otherEvent()]);
    await w.jumpTo("2026-12-12T11:08:00Z");
    assert.equal(w.ownScience.length, 1, "sent by itself, without ending the stream");
    const body = w.ownScience[0].body;
    assert.equal(body.token, TOKEN, "in the newest envelope");
    const props = body.events[0].properties;
    assert.equal(body.events[0].type, "video_stream_ended");
    assert.equal(props.duration, 43140);
    assert.equal(props.media_session_id, "sess-A");
    assert.ok(props.client_track_timestamp > Date.parse("2026-12-12T11:03:00Z") && props.client_track_timestamp <= w.now(), "stamped again");
    assert.ok(props.client_send_timestamp > Date.parse("2026-12-12T11:03:00Z") && props.client_send_timestamp <= w.now(), "stamped again");
    assert.match(props.client_uuid, /^[A-Z][a-z][A-Z][a-z]\d\d\+[a-z][A-Z][a-z]\d=$/, "same shape, new value");
    assert.notEqual(props.client_uuid, "AbCd12+xYz0=");
    assert.equal(jobOf(w).remaining, 129600 - 2 * 43140);
    assert.equal(nudges(), asked, "no restart needed");
    await w.advance(20 * MIN);
    assert.equal(w.ownScience.length, 1, "once an hour");

    // An hour later nothing has been answered for a while, so it asks for a restart instead.
    await w.jumpTo("2026-12-12T12:10:00Z");
    await w.advance(3 * MIN);
    assert.equal(w.ownScience.length, 1, "analytics went quiet: no replay");
    assert.ok(nudges() > asked, "asked for a restart instead");
});

test("resend: another account's analytics token is never used for this account's report", async () => {
    const w = makeWorld({ settings: unlockedSettings({ addTimeResend: true }) });
    await w.advance(1000);
    await startJob(w, 36);
    await liveAndEnd(w);
    assert.equal(claimOf(await w.science([streamEnded({ duration: 300, media_session_id: "sess-A" })])), 43140);

    // The next hour: another account is shown for a while and its client sends a batch in its own token, then this one is back.
    await w.jumpTo("2026-12-12T11:03:00Z");
    goLive(w);
    w.switchAccount(OTHER);
    await w.advance(5000);
    await w.science([otherEvent()], { token: "OTHER-ACCOUNT-TOKEN" });
    w.switchAccount(ME);
    await w.jumpTo("2026-12-12T11:08:00Z");
    assert.equal(w.ownScience.length, 0, "nothing has been seen in this account's own token since, so nothing is sent");
    assert.ok(!JSON.stringify(w.ownScience).includes("OTHER-ACCOUNT-TOKEN"));
    assert.ok(!w.everything().includes("OTHER-ACCOUNT-TOKEN"), "and it is never shown or kept");

    // A batch from this account again, and the send goes out in that one.
    await w.science([otherEvent()], { token: "THIS-ACCOUNT-TOKEN" });
    await w.advance(3 * MIN);
    assert.equal(w.ownScience.length, 1);
    assert.equal(w.ownScience[0].body.token, "THIS-ACCOUNT-TOKEN");
    assert.ok(!JSON.stringify(w.ownScience).includes("OTHER-ACCOUNT-TOKEN"));
});

test("resend: a failure is reported and falls back to asking for a restart", async () => {
    const w = makeWorld({ settings: unlockedSettings({ addTimeResend: true }) });
    await w.advance(1000);
    await startJob(w, 36);
    await liveAndEnd(w);
    await w.science([streamEnded({ duration: 300 })]);
    w.behaviour.science = () => ({ status: 403, body: null });
    await w.jumpTo("2026-12-12T11:03:00Z");
    goLive(w);
    await w.science([otherEvent()]);
    await w.jumpTo("2026-12-12T11:08:00Z");
    assert.equal(w.ownScience.length, 1);
    assert.equal(jobOf(w).remaining, 129600 - 43140, "403 didn't count");
    assert.ok(wants("Couldn't send the saved report again")(w));
});

test("resend: is off unless the switch is on", async () => {
    const w = makeWorld({ settings: unlockedSettings() });
    await w.advance(1000);
    await startJob(w, 36);
    await liveAndEnd(w);
    await w.science([streamEnded({ duration: 300 })]);
    const nudges = () => w.notified().filter(n => n.includes("Send window open")).length;
    const asked = nudges();
    await w.jumpTo("2026-12-12T11:03:00Z");
    goLive(w);
    await w.science([otherEvent()]);
    await w.jumpTo("2026-12-12T11:10:00Z");
    assert.equal(w.ownScience.length, 0);
    assert.ok(nudges() > asked, "it asks you to restart instead");
});

// ---------------------------------------------------------------------------------------------------------------
// Friends mode: your own Go Live in any call, while anyone watches. No partner, no farm.
// ---------------------------------------------------------------------------------------------------------------

const FRIEND = OTHER;
const THIRD = "500000000000000005";

/** Settings for Friends mode: no partner account is set at all. */
const friendsSettings = (extra = {}) => unlockedSettings({ partner: "", addTimeFriends: true, ...extra });

/** Your Go Live in a call with `inCall` in it, and `viewers` of them watching it. */
function friendsLive(world, { viewers = [FRIEND], inCall = viewers, mute = true } = {}) {
    for (const id of inCall) world.emit("voiceStateUpdate", { user_id: id, channel_id: CALL, self_mute: false });
    world.emit("voiceStateUpdate", { user_id: ME, channel_id: CALL, self_mute: mute, self_stream: true });
    world.emit("streamCreate", { stream_key: streamKey(), viewer_ids: [] });
    if (viewers.length) world.emit("streamUpdate", { stream_key: streamKey(), viewer_ids: viewers });
}

async function friendsLiveAndEnd(world, minutes = 2, opts) {
    friendsLive(world, opts);
    await world.advance(minutes * MIN);
    stopLive(world);
    await world.advance(5000);
}

const asked = w => w.notified().filter(n => n.includes("needs a restart to keep adding time")).length;
const reminded = w => w.notified().filter(n => n.includes("Time to restart your stream")).length;
const flat = text => String(text ?? "").replace(/\n/g, " ");
/** The button labels of a panel, as an array of this realm (the plugin runs in its own context). */
const labelsOf = panel => Array.from(panel.buttons, b => b.label);
const panelText = w => w.panels[0].last ? flat(`${w.panels[0].last.title}\n${w.panels[0].last.subtitle ?? ""}`) : "";
const clockOf = ms => {
    const d = new Date(ms);
    return `${String(d.getUTCHours()).padStart(2, "0")}:${String(d.getUTCMinutes()).padStart(2, "0")} UTC`;
};

const savedJob = (extra = {}) => ["addtime.job", { userId: ME, total: 129600, remaining: 129600, sent: [], startedAt: 1, ...extra }];
const savedReport = (at, over = {}) => ["addtime.report", {
    props: { participant_type: "streamer", duration: 300, duration_aggregation: 300, max_viewers: 1, media_session_id: "sess-S", client_uuid: "AbCd12+xYz0=", client_track_timestamp: 1000, client_send_timestamp: 2000, os: "windows", ...over },
    at,
    userId: ME
}];

test("friends: off by default; a job can start without a partner once it is on", async () => {
    const off = makeWorld({ settings: unlockedSettings({ partner: "" }) });
    await off.advance(1000);
    assert.equal(off.get("addTimeFriends"), false);
    const said = await startJob(off, 12);
    assert.match(said[0], /Set the partner account ID first, or turn on Friends mode/);
    assert.equal(jobOf(off), undefined);

    const w = makeWorld({ settings: friendsSettings() });
    await w.advance(1000);
    assert.deepEqual(await startJob(w, 12), [], "no complaint about the partner");
    assert.equal(jobOf(w).total, 43200);
    assert.match(w.dialogs[0].message, /In Friends mode that includes any Go Live of yours that someone watches/);
    assert.ok(wants("Go Live in a call with someone watching and end it between minutes 4 and 53")(w));
    const status = (await w.command("", { subcommand: ["addtime", "status"] }))[0];
    assert.match(status, /Go Live in a call with someone watching to continue/);
});

test("friends: raises a report of a Go Live that someone watches, in a call of any size", async () => {
    const w = makeWorld({ settings: friendsSettings() });
    await w.advance(1000);
    await startJob(w, 12);
    await friendsLiveAndEnd(w, 2, { viewers: [FRIEND], inCall: [FRIEND, PARTNER, THIRD] });
    const out = await w.science([streamEnded({ duration: 300 })]);
    assert.equal(claimOf(out), 43140);
    assert.equal(jobOf(w), undefined, "12 hours sent");

    // The same call with Friends mode off is no farm: other people are in it.
    const farm = makeWorld({ settings: unlockedSettings() });
    await farm.advance(1000);
    await startJob(farm, 12);
    await friendsLiveAndEnd(farm, 2, { viewers: [PARTNER, FRIEND], inCall: [PARTNER, FRIEND, THIRD] });
    const left = await farm.science([streamEnded({ duration: 300 })]);
    assert.equal(left.body, left.original);
    assert.ok(farm.logs.some(l => /left as it is: no stream of yours ended lately in a call with only your partner/.test(l.text)));
    assert.equal(jobOf(farm).remaining, 43200);
});

test("friends: a Go Live nobody watches is left alone", async () => {
    const w = makeWorld({ settings: friendsSettings() });
    await w.advance(1000);
    await startJob(w, 12);
    friendsLive(w, { viewers: [], inCall: [FRIEND] });
    await w.advance(MIN);
    assert.match((await w.command("", { subcommand: ["status"] }))[0], /Friends: Go Live is up but not counting: nobody is watching/);
    assert.match((await w.command("", { subcommand: ["addtime", "status"] }))[0], /Waiting for someone to watch your stream/);
    await w.advance(4 * MIN);
    stopLive(w);
    await w.advance(5000);
    const out = await w.science([streamEnded({ duration: 300 })]);
    assert.equal(out.body, out.original);
    assert.ok(w.logs.some(l => /left as it is: no stream of yours ended lately with someone watching/.test(l.text)));
    assert.equal(jobOf(w).remaining, 43200);
    // Nobody ever watched, so the missing report isn't called suspicious either.
    await w.advance(5 * MIN);
    assert.ok(!wants("no stream report was seen leaving")(w));
});

test("friends: counts any watcher, never reminds about the mic, and says someone when a report is missing", async () => {
    const w = makeWorld({ settings: { addTimeFriends: true } });
    await w.advance(1000);
    friendsLive(w, { viewers: [FRIEND], inCall: [FRIEND, THIRD], mute: false });
    await w.advance(10 * MIN);
    const status = (await w.command("", { subcommand: ["status"] }))[0];
    assert.match(status, /Friends: counting \(someone is watching\)/);
    assert.match(status, /Counted: 9m \d\ds this stream/);
    assert.ok(!status.includes("Farm:"));
    assert.ok(!wants("mic is open")(w), "the mic is meant to be open with friends");
    stopLive(w);
    await w.advance(4 * MIN);
    assert.ok(wants("with someone watching, but no stream report was seen leaving")(w));

    const farm = makeWorld({ settings: { partner: PARTNER } });
    await farm.advance(1000);
    goLive(farm, { mute: false });
    await farm.advance(MIN);
    assert.ok(wants("mic is open")(farm), "unchanged for the farm");
});

test("friends: turning it off during a job hands the job back to the farm rules", async () => {
    const w = makeWorld({ settings: friendsSettings({ partner: PARTNER }) });
    await w.advance(1000);
    await startJob(w, 24);
    w.set("addTimeFriends", false);
    await friendsLiveAndEnd(w, 2, { viewers: [PARTNER, FRIEND], inCall: [PARTNER, FRIEND] });
    const left = await w.science([streamEnded({ duration: 300 })]);
    assert.equal(left.body, left.original, "a third person in the call is no farm");
    w.emit("voiceStateUpdate", { user_id: FRIEND, channel_id: null });
    await w.jumpTo("2026-12-12T11:10:00Z");
    await friendsLiveAndEnd(w, 2, { viewers: [PARTNER], inCall: [PARTNER] });
    assert.equal(claimOf(await w.science([streamEnded({ duration: 300 })])), 43140, "the partner alone is");
});

test("friends: a friend who left a few minutes before the stream ended still counts, unlike the farm's partner", async () => {
    const w = makeWorld({ settings: friendsSettings() });
    await w.advance(1000);
    await startJob(w, 12);
    friendsLive(w);
    await w.advance(2 * MIN);
    w.emit("streamUpdate", { stream_key: streamKey(), viewer_ids: [] });
    await w.advance(3 * MIN);
    stopLive(w);
    await w.advance(5000);
    assert.equal(claimOf(await w.science([streamEnded({ duration: 300 })])), 43140);

    // Beyond ten minutes it doesn't.
    const late = makeWorld({ settings: friendsSettings() });
    await late.advance(1000);
    await startJob(late, 12);
    friendsLive(late);
    await late.advance(2 * MIN);
    late.emit("streamUpdate", { stream_key: streamKey(), viewer_ids: [] });
    await late.advance(11 * MIN);
    stopLive(late);
    await late.advance(5000);
    const gone = await late.science([streamEnded({ duration: 300 })]);
    assert.equal(gone.body, gone.original);

    const farm = makeWorld({ settings: unlockedSettings() });
    await farm.advance(1000);
    await startJob(farm, 12);
    goLive(farm);
    await farm.advance(2 * MIN);
    farm.emit("streamUpdate", { stream_key: streamKey(), viewer_ids: [] });
    await farm.advance(3 * MIN);
    stopLive(farm);
    await farm.advance(5000);
    const out = await farm.science([streamEnded({ duration: 300 })]);
    assert.equal(out.body, out.original, "the farm's partner has to watch until the end");
});

test("friends: not streaming for hours is not nagged about", async () => {
    const w = makeWorld({ settings: friendsSettings() });
    await w.advance(1000);
    await startJob(w, 12);
    await w.advance(3 * HOUR);
    assert.ok(!wants("to continue")(w));
    assert.ok(!wants("No time was added in the last hour")(w));
    assert.ok(!wants("Send window open")(w));
});

for (const friends of [false, true]) {
    test(`resend: ${friends ? "Friends mode: " : ""}a real report of an hour that already had its send is still kept, and the newest is sent later`, async () => {
        const w = makeWorld({ settings: friends ? friendsSettings({ addTimeResend: true }) : unlockedSettings({ addTimeResend: true }) });
        const live = () => friends ? friendsLive(w) : goLive(w);
        await w.advance(1000);
        await startJob(w, 36);
        live();
        await w.advance(2 * MIN);
        stopLive(w);
        await w.advance(5000);
        assert.equal(claimOf(await w.science([streamEnded({ duration: 300, media_session_id: "sess-A" })])), 43140);
        // The same hour again: not raised, since only one report an hour counts, but it is the newest real one.
        live();
        await w.advance(2 * MIN);
        stopLive(w);
        await w.advance(5000);
        const second = await w.science([streamEnded({ duration: 400, media_session_id: "sess-B" })]);
        assert.equal(second.body, second.original);
        assert.equal(w.phoenix.storage.get("addtime.report").props.media_session_id, "sess-B");
        assert.equal(w.phoenix.storage.get("addtime.report").props.duration, 400);
        // The next hour: the newest report goes out again, raised.
        await w.jumpTo("2026-12-12T11:03:00Z");
        live();
        await w.science([otherEvent()]);
        await w.jumpTo("2026-12-12T11:08:00Z");
        assert.equal(w.ownScience.length, 1);
        assert.equal(w.ownScience[0].body.events[0].properties.media_session_id, "sess-B");
        assert.equal(w.ownScience[0].body.events[0].properties.duration, 43140);
    });
}

test("resend: a report that was never eligible is not kept", async () => {
    const w = makeWorld({ settings: friendsSettings({ addTimeResend: true }) });
    await w.advance(1000);
    await startJob(w, 36);
    await friendsLiveAndEnd(w, 5, { viewers: [], inCall: [FRIEND] });
    const out = await w.science([streamEnded({ duration: 300 })]);
    assert.equal(out.body, out.original);
    assert.equal(w.phoenix.storage.get("addtime.report"), undefined, "nobody watched: it isn't one to send again");
});

test("friends: asks for a restart once per Go Live, in the panel and by notification, and dismiss hides it", async () => {
    const w = makeWorld({ settings: friendsSettings() });
    await w.advance(1000);
    await startJob(w, 12);
    friendsLive(w);
    await w.advance(2 * MIN);
    assert.equal(asked(w), 1);
    assert.ok(!wants("Send window open")(w), "no repeating nudges in Friends mode");
    await w.advance(40 * MIN);
    assert.equal(asked(w), 1, "once per Go Live");
    assert.ok(!wants("Send window open")(w));
    const p = w.panels[0].last;
    assert.equal(p.title, "StreamIdler: restart needed");
    assert.deepEqual(labelsOf(p), ["Remind me later", "Dismiss", "Status"]);
    assert.match(flat(p.subtitle), /No time is being added until you end Go Live and start it again\. Your friend may need to click Watch again\./);
    assert.match((await w.command("", { subcommand: ["status"] }))[0], /Restart needed\. No time is being added until you end Go Live and start it again/);
    assert.match((await w.command("", { subcommand: ["restart"] }))[0], /^Restart needed\. /);
    assert.match((await w.command("", { subcommand: ["addtime", "status"] }))[0], /End Go Live and start it again now to send/);

    // Dismiss: hidden until the next Go Live.
    p.buttons[1].onPress();
    assert.ok(wants("Restart prompt hidden until your next Go Live")(w));
    await w.advance(6000);
    assert.equal(w.panels[0].last.title, "StreamIdler: counting");
    assert.deepEqual(labelsOf(w.panels[0].last), ["Status", "Check"]);
    assert.equal((await w.command("", { subcommand: ["restart"] }))[0], "No restart is needed right now.");

    // A new Go Live in a later hour is asked once more, when its window opens.
    stopLive(w);
    await w.jumpTo("2026-12-12T11:00:30Z");
    friendsLive(w);
    await w.jumpTo("2026-12-12T11:03:00Z");
    assert.equal(asked(w), 1, "not before the window opens: a restart then would not be sent");
    await w.jumpTo("2026-12-12T11:06:00Z");
    assert.equal(asked(w), 2);
    assert.equal(w.panels[0].last.title, "StreamIdler: restart needed");
});

for (const session of ["sess-1", ""]) {
    test(`friends: a restart that was just done is not asked for again until the next window${session ? "" : ", even when its report can't be kept"}`, async () => {
        const w = makeWorld({ settings: friendsSettings() });
        await w.advance(1000);
        await startJob(w, 36);
        friendsLive(w);
        await w.advance(2 * MIN);
        assert.equal(asked(w), 1);
        // The user ends Go Live and starts it again: the report goes out and counts.
        stopLive(w);
        await w.advance(5000);
        assert.equal(claimOf(await w.science([streamEnded({ duration: 300, media_session_id: session })])), 43140);
        assert.equal(w.phoenix.storage.get("addtime.report") !== undefined, session !== "", "kept only when it could be sent again");
        friendsLive(w);
        await w.advance(5 * MIN);
        assert.equal(asked(w), 1, "this hour has its send");
        assert.equal(w.panels[0].last.title, "StreamIdler: counting");
        // The next window, on that same Go Live, asks again.
        await w.jumpTo("2026-12-12T11:06:00Z");
        assert.equal(asked(w), 2);
        assert.equal(w.panels[0].last.title, "StreamIdler: restart needed");
    });
}

test("friends: right after a restart the prompt waits for the ended stream's report to be kept", async () => {
    // The resend is on and the saved report is about to expire, so a restart is wanted; its own report isn't in yet.
    const w = makeWorld({ settings: friendsSettings({ addTimeResend: true }), seed: [savedJob(), savedReport(T0 - 5 * HOUR)] });
    await w.advance(1000);
    friendsLive(w);
    await w.science([otherEvent()]);
    await w.advance(3 * MIN);
    assert.equal(asked(w), 1, "the saved report is about to expire");
    stopLive(w);
    friendsLive(w);
    await w.advance(100_000);
    assert.equal(asked(w), 1, "not again while the ended stream's report is still on its way");
    assert.equal(w.panels[0].last.title, "StreamIdler: counting");
    const kept = await w.science([streamEnded({ duration: 300, media_session_id: "sess-N" })]);
    assert.equal(kept.body, kept.original, "this hour already had its send");
    await w.advance(20_000);
    assert.equal(asked(w), 1);
    assert.equal(w.panels[0].last.title, "StreamIdler: counting", "and the new report covers the next hour");
});

test("friends: remind me later notifies once at the chosen time; cancel, bad input and ending Go Live are handled", async () => {
    const w = makeWorld({ settings: friendsSettings() });
    await w.advance(1000);
    await startJob(w, 12);
    friendsLive(w);
    await w.advance(2 * MIN);
    assert.equal(asked(w), 1);
    const said = await w.command("", { subcommand: ["restart", "later"], options: { minutes: 15 } });
    assert.equal(said[0], `Reminder set for ${clockOf(w.now() + 15 * MIN)}. Then end Go Live and start it again.`);
    await w.advance(6000);
    const p = w.panels[0].last;
    assert.equal(p.title, "StreamIdler: reminder set");
    assert.deepEqual(labelsOf(p), ["Cancel reminder", "Status"]);
    assert.match(flat(p.subtitle), /Restart reminder set for \d\d:\d\d UTC\./);
    await w.advance(13 * MIN);
    assert.equal(reminded(w), 0, "not before the time");
    await w.advance(2 * MIN);
    assert.equal(reminded(w), 1);
    assert.ok(wants("end Go Live and start it again so the next send goes out")(w));
    await w.advance(20 * MIN);
    assert.equal(reminded(w), 1, "once");
    assert.equal(asked(w), 1, "the reminder was this Go Live's notification");
    assert.equal(w.panels[0].last.title, "StreamIdler: restart needed", "and the prompt is back until it's done or dismissed");

    // 30 minutes when none are given, and nothing outside 1 to 480.
    const c = makeWorld({ settings: friendsSettings() });
    await c.advance(1000);
    await startJob(c, 12);
    friendsLive(c);
    await c.advance(2 * MIN);
    assert.equal((await c.command("", { subcommand: ["restart", "later"], options: { minutes: 9999 } }))[0], "Pick between 1 and 480 minutes.");
    assert.equal((await c.command("", { subcommand: ["restart", "later"], options: { minutes: 0 } }))[0], "Pick between 1 and 480 minutes.");
    assert.equal((await c.command("", { subcommand: ["restart", "cancel"] }))[0], "No reminder is set.");
    assert.equal((await c.command("", { subcommand: ["restart", "later"] }))[0], `Reminder set for ${clockOf(c.now() + 30 * MIN)}. Then end Go Live and start it again.`);
    assert.equal((await c.command("", { subcommand: ["restart", "cancel"] }))[0], "Reminder cancelled.");
    await c.advance(40 * MIN);
    assert.equal(reminded(c), 0, "cancelled");

    // A reminder set before the prompt first came up is the only notification that Go Live gets.
    const d = makeWorld({ settings: friendsSettings() });
    await d.advance(1000);
    await startJob(d, 12);
    friendsLive(d);
    await d.advance(10_000);
    await d.command("", { subcommand: ["restart", "later"], options: { minutes: 5 } });
    await d.advance(8 * MIN);
    assert.equal(reminded(d), 1);
    assert.equal(asked(d), 0, "the reminder replaced the heads-up");

    // Ending Go Live takes the reminder with it: doing it by hand was the point.
    const e = makeWorld({ settings: friendsSettings() });
    await e.advance(1000);
    await startJob(e, 12);
    friendsLive(e);
    await e.advance(2 * MIN);
    await e.command("", { subcommand: ["restart", "later"], options: { minutes: 10 } });
    stopLive(e);
    await e.advance(30 * MIN);
    assert.equal(reminded(e), 0);
});

test("friends: the restart commands say why they can't be used", async () => {
    const w = makeWorld({ settings: friendsSettings() });
    await w.advance(1000);
    assert.equal((await w.command("", { subcommand: ["restart", "later"] }))[0], "No job is running.");
    await startJob(w, 12);
    assert.equal((await w.command("", { subcommand: ["restart", "dismiss"] }))[0], "Go Live in a call first.");
    assert.equal((await w.command("", { subcommand: ["restart"] }))[0], "Go Live in a call first.");
    const farm = makeWorld({ settings: unlockedSettings() });
    await farm.advance(1000);
    await startJob(farm, 12);
    assert.equal((await farm.command("", { subcommand: ["restart", "later"] }))[0], "Restart reminders are part of Friends mode.");
    assert.match((await farm.command("", { subcommand: ["status"] }))[0], /Farm: /, "the farm keeps its own words");
    assert.ok(!(await farm.command("", { subcommand: ["status"] }))[0].includes("Restart needed"));
    const help = (await farm.command("nonsense"))[0];
    assert.match(help, /\/streamidler restart/);
});

test("friends: a saved report that covers the hour means no restart is asked for, until it is about to expire", async () => {
    // A report from an hour ago: this hour's send is the saved report again, and it will still be young at the next one.
    const fresh = makeWorld({ settings: friendsSettings({ addTimeResend: true }), seed: [savedJob(), savedReport(T0 - HOUR)] });
    await fresh.advance(1000);
    friendsLive(fresh);
    await fresh.science([otherEvent()]);
    await fresh.advance(3 * MIN);
    assert.equal(fresh.ownScience.length, 1, "sent again, with the stream still running");
    assert.equal(asked(fresh), 0);
    assert.equal(fresh.panels[0].last.title, "StreamIdler: counting");

    // A report from five hours ago still covers this hour, but not the next one: it says until when.
    const old = makeWorld({ settings: friendsSettings({ addTimeResend: true }), seed: [savedJob(), savedReport(T0 - 5 * HOUR)] });
    await old.advance(1000);
    friendsLive(old);
    await old.science([otherEvent()]);
    await old.advance(3 * MIN);
    assert.equal(old.ownScience.length, 1);
    assert.equal(asked(old), 1);
    assert.match(panelText(old), /restart needed.*Time stops being added at 10:40 UTC unless you end Go Live and start it again\. Your friend may need to click Watch again\./);
    assert.match((await old.command("", { subcommand: ["status"] }))[0], /Time stops being added at 10:40 UTC unless/);

    // The user restarts: that report is kept, the next hour is covered again, and the prompt goes.
    stopLive(old);
    await old.advance(5000);
    const kept = await old.science([streamEnded({ duration: 300, media_session_id: "sess-N" })]);
    assert.equal(kept.body, kept.original, "this hour already had its send");
    friendsLive(old);
    await old.advance(3 * MIN);
    assert.equal(old.panels[0].last.title, "StreamIdler: counting");
    assert.equal(asked(old), 1, "no new request");

    // No saved report at all, and the saved one is too old for this hour: it asks right away.
    const none = makeWorld({ settings: friendsSettings({ addTimeResend: true }), seed: [savedJob(), savedReport(T0 - 6 * HOUR)] });
    await none.advance(1000);
    friendsLive(none);
    await none.science([otherEvent()]);
    await none.advance(3 * MIN);
    assert.equal(none.ownScience.length, 0, "too old to send again");
    assert.equal(asked(none), 1);
    assert.match(panelText(none), /No time is being added until you end Go Live and start it again/);
});

test("friends: a failed resend asks for a restart right away, unless the prompt was dismissed", async () => {
    for (const dismissed of [false, true]) {
        const w = makeWorld({ settings: friendsSettings({ addTimeResend: true }), seed: [savedJob(), savedReport(T0 - HOUR)] });
        await w.advance(1000);
        w.behaviour.science = () => ({ status: 403, body: null });
        friendsLive(w);
        await w.science([otherEvent()]);
        if (dismissed) {
            await w.advance(5000);
            assert.equal((await w.command("", { subcommand: ["restart", "dismiss"] }))[0], "Restart prompt hidden until your next Go Live.");
        }
        await w.advance(3 * MIN);
        assert.equal(w.ownScience.length, 1);
        assert.equal(jobOf(w).remaining, 129600, "403 didn't count");
        assert.equal(wants("Couldn't send the saved report again. End Go Live and start it again now so this hour's report goes out.")(w), !dismissed);
        assert.ok(!wants("Send window open")(w), "no repeating nudges");
    }
});

// ---------------------------------------------------------------------------------------------------------------
// Tracking checks
// ---------------------------------------------------------------------------------------------------------------

test("check: reads consents and the badge on request, even while locked", async () => {
    const w = makeWorld({ settings: { partner: PARTNER } });
    await w.advance(1000);
    await w.command("", { subcommand: ["check"] });
    assert.deepEqual(w.requests.map(r => `${r.method} ${r.path}`).sort(), ["GET /users/@me/consent", `GET /users/${ME}/badges`].sort());
    const sheet = w.sheets.at(-1);
    assert.match(sheet.text, /Badge: 12 hours streamed to others/);
    assert.match(sheet.text, /improve Discord" is on/);
    assert.equal(sheet.options, undefined, "nothing to fix");
});

test("check: the badge parses as a bare array too, and a missing badge is said so", async () => {
    const w = makeWorld();
    await w.advance(1000);
    w.badges.shape = "array";
    await w.command("", { subcommand: ["check"] });
    assert.match(w.sheets.at(-1).text, /12 hours streamed to others/);
    const none = makeWorld();
    await none.advance(1000);
    none.badges.list = [{ badge_id: 3, info_label: "x" }];
    await none.command("", { subcommand: ["check"] });
    assert.match(none.sheets.at(-1).text, /no Streaming badge yet/);
    const down = makeWorld();
    await down.advance(1000);
    down.badges.status = 500;
    down.behaviour.failGet = true;
    await down.command("", { subcommand: ["check"] });
    assert.match(down.sheets.at(-1).text, /couldn't read your privacy settings/);
    assert.match(down.sheets.at(-1).text, /Badge: couldn't read it/);
});

test("fix: asks first, then only turns on what is off", async () => {
    const w = makeWorld();
    await w.advance(1000);
    w.consents.usage_statistics.consented = false;
    w.answerSheets(0);
    w.answerChoose(1);
    await w.command("", { subcommand: ["check"] });
    assert.equal(w.requestsTo("/users/@me/consent").filter(r => r.method === "POST").length, 0, "declined: no change");
    assert.match(w.dialogs.at(-1).message, /changes your Discord privacy settings/);

    w.answerSheets(0);
    w.answerChoose(0);
    await w.command("", { subcommand: ["check"] });
    const posts = w.requestsTo("/users/@me/consent").filter(r => r.method === "POST");
    assert.equal(posts.length, 1);
    assert.deepEqual(posts[0].body, { grant: ["usage_statistics"], revoke: [] });
    assert.ok(wants("Privacy settings are on")(w));
    assert.equal(w.consents.usage_statistics.consented, true);

    w.answerChoose(0);
    await w.command("", { subcommand: ["fix"] });
    assert.ok(wants("already on")(w), "nothing left to change");
});

test("check: says when analytics look blocked", async () => {
    const quiet = makeWorld();
    await quiet.advance(20 * MIN);
    await quiet.command("", { subcommand: ["check"] });
    assert.match(quiet.sheets.at(-1).text, /No analytics request has gone out in 20m/);
    assert.match(quiet.sheets.at(-1).text, /No Telemetry/);

    const dropped = makeWorld();
    await dropped.advance(1000);
    await dropped.science([otherEvent()], { answer: false });
    await dropped.advance(20 * MIN);
    await dropped.command("", { subcommand: ["check"] });
    assert.match(dropped.sheets.at(-1).text, /Discord has not answered any/);

    const fine = makeWorld();
    await fine.advance(1000);
    await fine.science([otherEvent()]);
    await fine.advance(20 * MIN);
    await fine.command("", { subcommand: ["check"] });
    assert.match(fine.sheets.at(-1).text, /Nothing found/);
});

test("tracking: automatic reads only happen once unlocked, hourly", async () => {
    const locked = makeWorld({ settings: { partner: PARTNER } });
    await locked.advance(3 * HOUR);
    assert.equal(locked.requests.length, 0);

    const w = makeWorld({ settings: { partner: PARTNER, unlocked: true } });
    await w.advance(5 * MIN);
    const count = path => w.requests.filter(r => r.path === path).length;
    assert.equal(count("/users/@me/consent"), 1);
    assert.equal(count(`/users/${ME}/badges`), 1);
    await w.advance(HOUR + 2 * MIN);
    assert.equal(count("/users/@me/consent"), 2);
    assert.equal(count(`/users/${ME}/badges`), 2);
    assert.equal(w.requests.filter(r => r.method !== "GET").length, 0, "never writes by itself");
});

// ---------------------------------------------------------------------------------------------------------------
// Safety and lifecycle
// ---------------------------------------------------------------------------------------------------------------

test("secrets: the analytics token never reaches logs, notices, sheets or storage", async () => {
    const w = makeWorld({ settings: unlockedSettings({ addTimeResend: true, debugEvents: true }) });
    await w.advance(1000);
    await startJob(w, 36);
    await liveAndEnd(w);
    await w.science([streamEnded({ duration: 300 })]);
    await w.jumpTo("2026-12-12T11:03:00Z");
    goLive(w);
    await w.science([otherEvent()]);
    await w.jumpTo("2026-12-12T11:10:00Z");
    await w.command("", { subcommand: ["status"] });
    await w.command("", { subcommand: ["probe"] });
    await w.command("", { subcommand: ["log"] });
    assert.ok(w.ownScience.length > 0, "the replay ran, so the token was in use");
    assert.ok(!w.everything().includes(TOKEN));
    assert.ok(!w.everything().includes("Authorization"));
});

test("requests: only the endpoints this plugin documents, never a mutation unprompted", async () => {
    const w = makeWorld({ settings: unlockedSettings() });
    await w.advance(2 * HOUR);
    await startJob(w, 12);
    await liveAndEnd(w);
    await w.science([streamEnded({ duration: 300 })]);
    await w.advance(HOUR);
    const allowed = new Set(["/users/@me/consent", `/users/${ME}/badges`, "/science"]);
    for (const r of w.requests) {
        assert.ok(allowed.has(r.path), `unexpected ${r.method} ${r.path}`);
        assert.equal(r.method, r.path === "/science" ? "POST" : "GET");
    }
});

test("unload: timers stop, hooks go quiet, registrations are removed", async () => {
    const w = makeWorld({ settings: unlockedSettings() });
    await w.advance(1000);
    await startJob(w, 12);
    goLive(w);
    await w.advance(MIN);
    await w.unload();
    const requests = w.requests.length;
    const notices = w.notified().length;
    await w.advance(3 * HOUR);
    assert.equal(w.requests.length, requests, "no more requests");
    assert.equal(w.notified().length, notices, "no more notices");
    stopLive(w);
    const out = await w.science([streamEnded({ duration: 300 })]);
    assert.equal(out.body, out.original, "no rewrite after unload");
    assert.equal(w.commands[0].removed, true);
    assert.equal(w.panels[0].removed, true);
    assert.equal(w.headerButtons[0].removed, true);
    // A send still in flight at unload is never settled, because the hooks are gone: after a reload it is a failed try
    // (see "job: survives a restart" and the known limits in docs/porting-notes.md). Stopping only the job is different:
    // the hooks stay, so such a send is still settled and counted.
});

test("account switch: the job waits on the other account and resumes on return", async () => {
    const w = makeWorld({ settings: unlockedSettings() });
    await w.advance(1000);
    await startJob(w, 12);
    w.switchAccount(PARTNER);
    await w.advance(MIN);
    assert.match((await w.command("", { subcommand: ["addtime", "status"] }))[0], /belongs to another account/);
    w.switchAccount(ME);
    await liveAndEnd(w);
    const out = await w.science([streamEnded({ duration: 300 })]);
    assert.equal(claimOf(out), 43140);
});

test("commands: no argument opens the status, unknown ones show the help", async () => {
    const w = makeWorld();
    await w.advance(1000);
    await w.command("");
    assert.equal(w.sheets.at(-1).title, "StreamIdler");
    const help = (await w.command("nonsense"))[0];
    assert.match(help, /\/streamidler status/);
    const typed = await w.command("addtime status");
    assert.match(typed[0], /Add Streaming Time: off/, "works from typed words too");
});

// ---------------------------------------------------------------------------------------------------------------
// The status box
// ---------------------------------------------------------------------------------------------------------------

const optionsOf = sheet => Array.from(sheet.options ?? []);

test("status box: Start job without a job, Stop job with one, no job button while Add Streaming Time is off", async () => {
    const locked = makeWorld({ settings: { partner: PARTNER } });
    await locked.advance(1000);
    await locked.command("");
    assert.deepEqual(optionsOf(locked.sheets.at(-1)), ["Check tracking and badge"], "off: only the check, as before");
    locked.set("unlocked", true);
    await locked.command("");
    assert.deepEqual(optionsOf(locked.sheets.at(-1)), ["Check tracking and badge"], "one switch is not enough");

    const w = makeWorld({ settings: unlockedSettings() });
    await w.advance(1000);
    await w.command("");
    assert.equal(w.sheets.at(-1).title, "StreamIdler");
    assert.deepEqual(optionsOf(w.sheets.at(-1)), ["Check tracking and badge", "Start job (12 h)"]);
    w.set("addTimeHours", 36);
    await w.command("");
    assert.deepEqual(optionsOf(w.sheets.at(-1)), ["Check tracking and badge", "Start job (36 h)"], "the label says how long the job will be");
    w.set("addTimeHours", 123456);
    await w.command("");
    assert.equal(optionsOf(w.sheets.at(-1))[1], "Start job (9999 h)", "kept to what is allowed, like the job itself");
    w.set("addTimeHours", NaN);
    await w.command("");
    assert.equal(optionsOf(w.sheets.at(-1))[1], "Start job", "no nonsense number in the label");
    w.set("addTimeHours", 12);
    await startJob(w, 12);
    await w.command("");
    assert.deepEqual(optionsOf(w.sheets.at(-1)), ["Check tracking and badge", "Stop job"]);
    w.set("addTimeUnlocked", false);
    await w.command("");
    assert.deepEqual(optionsOf(w.sheets.at(-1)), ["Check tracking and badge", "Stop job"], "a job that is still kept can be stopped with the switch off");
});

test("status box: Start job asks the usual confirmation, starts the job and opens the box again", async () => {
    const w = makeWorld({ settings: unlockedSettings({ addTimeHours: 24 }) });
    await w.advance(1000);
    w.answerSheets(1);
    w.answerChoose(0);
    await w.command("");
    assert.equal(w.dialogs.length, 1, "the same confirmation as the command");
    assert.match(w.dialogs[0].message, /add 24 hours in 2 sends/);
    assert.match(w.dialogs[0].message, /not what happened/);
    assert.deepEqual(Array.from(w.dialogs[0].options), ["Start", "Cancel"]);
    assert.equal(jobOf(w).total, 24 * 3600);
    assert.ok(wants("Job started: 24 hours in 2 sends")(w));
    assert.equal(w.sheets.length, 2, "the box opens again with the new state");
    assert.match(w.sheets[0].text, /Add Streaming Time: no job running\./);
    assert.match(w.sheets[1].text, /Add Streaming Time: 0 of 24 h sent \(0 of 2 sends\)/);
    assert.deepEqual(optionsOf(w.sheets[1]), ["Check tracking and badge", "Stop job"]);
});

test("status box: backing out of the confirmation starts nothing", async () => {
    const w = makeWorld({ settings: unlockedSettings() });
    await w.advance(1000);
    w.answerSheets(1);
    w.answerChoose(1);
    await w.command("");
    assert.equal(w.dialogs.length, 1);
    assert.equal(jobOf(w), undefined);
    assert.equal(w.sheets.length, 2, "back to the box");
    assert.deepEqual(optionsOf(w.sheets[1]), ["Check tracking and badge", "Start job (12 h)"]);
    w.answerSheets(1);
    w.answerChoose(-1);
    await w.command("");
    assert.equal(jobOf(w), undefined, "a dismissed dialog is not a yes");
});

test("status box: Stop job stops the job, says so and shows the box without it", async () => {
    const w = makeWorld({ settings: unlockedSettings() });
    await w.advance(1000);
    await startJob(w, 24);
    w.answerSheets(1);
    await w.command("");
    assert.equal(jobOf(w), undefined);
    assert.equal(w.dialogs.length, 1, "no confirmation was asked to stop");
    assert.ok(wants("Stopped. Nothing was sent yet.")(w));
    assert.equal(w.sheets.length, 2);
    assert.match(w.sheets[0].text, /Add Streaming Time: 0 of 24 h sent/);
    assert.match(w.sheets[1].text, /Add Streaming Time: no job running\./);
    assert.deepEqual(optionsOf(w.sheets[1]), ["Check tracking and badge", "Start job (12 h)"]);

    // What was sent stays counted, as with /streamidler addtime stop.
    await startJob(w, 24);
    await liveAndEnd(w);
    await w.science([streamEnded({ duration: 200 })]);
    w.answerSheets(1);
    await w.command("");
    assert.equal(jobOf(w), undefined);
    assert.ok(wants("Stopped: 12 of 24 hours were sent in 1 send and still count.")(w));
});

test("status box: Start job says why it can't, and Friends mode needs no partner", async () => {
    const w = makeWorld({ settings: { unlocked: true, addTimeUnlocked: true } });
    await w.advance(1000);
    w.answerSheets(1);
    await w.command("");
    assert.equal(w.dialogs.length, 0, "nothing to confirm yet");
    assert.ok(wants("Set the partner account ID first, or turn on Friends mode.")(w));
    assert.equal(jobOf(w), undefined);
    assert.equal(w.sheets.length, 2, "the box is still there afterwards");

    w.set("addTimeFriends", true);
    w.answerSheets(1);
    w.answerChoose(0);
    await w.command("");
    assert.equal(jobOf(w).total, 12 * 3600);
    assert.match(w.dialogs.at(-1).message, /In Friends mode that includes any Go Live of yours/);
    assert.ok(wants("Job started: 12 hours in 1 send. Go Live in a call with someone watching")(w));
});

test("status box: Check still works, and closing the box ends it", async () => {
    const w = makeWorld({ settings: unlockedSettings() });
    await w.advance(1000);
    w.answerSheets(0);
    await w.command("");
    assert.deepEqual(w.requests.map(r => `${r.method} ${r.path}`).sort(), ["GET /users/@me/consent", `GET /users/${ME}/badges`].sort());
    assert.equal(w.sheets.at(-1).title, "Tracking check");
    assert.equal(w.sheets.length, 2, "the check does not bring the box back");
    assert.equal(jobOf(w), undefined);

    const closed = makeWorld({ settings: unlockedSettings() });
    await closed.advance(1000);
    await closed.command("");
    assert.equal(closed.sheets.length, 1, "dismissed: nothing more");
    assert.equal(closed.dialogs.length, 0);
});

test("status box: a host that answers at once with the same button doesn't loop forever", async () => {
    const w = makeWorld({ settings: unlockedSettings() });
    await w.advance(1000);
    w.answerSheets(...Array(50).fill(1));
    w.answerChoose(...Array(50).fill(1));
    await w.command("");
    assert.equal(jobOf(w), undefined);
    assert.equal(w.sheets.length, 6, "six boxes at most");
    assert.equal(w.dialogs.length, 6);
});

// ---------------------------------------------------------------------------------------------------------------
// The free notice
// ---------------------------------------------------------------------------------------------------------------

const ORIGINAL = "https://github.com/LostMorality/cordmuffin";
// What package.json names decides what the committed bundle shows: nothing while it still says YOUR-USER.
const PORT = repoUrl.includes("YOUR-USER") ? "" : repoUrl;
const OFFICIAL = PORT || ORIGINAL;
const noticeDialogs = w => w.dialogs.filter(d => d.title === "StreamIdler is free");

/** The plugin built here with another repository URL in place of package.json's, as source text for makeWorld. */
async function bundleWithRepo(url) {
    const { build } = await import("esbuild");
    const out = await build({
        entryPoints: [fileURLToPath(new URL("../src/index.ts", import.meta.url))],
        bundle: true, write: false, format: "iife", target: "es2022", platform: "neutral", logLevel: "silent",
        define: { __REPO_URL__: JSON.stringify(url) }
    });
    return out.outputFiles[0].text;
}

test("free notice: shown once, a few seconds after the first start, and never again", async () => {
    const w = makeWorld({ freeNotice: true });
    await w.advance(7000);
    assert.equal(noticeDialogs(w).length, 0, "the app gets a moment to load first");
    w.answerChoose(0);
    await w.advance(2000);
    assert.equal(noticeDialogs(w).length, 1);
    const notice = noticeDialogs(w)[0];
    assert.deepEqual(Array.from(notice.options), ["I understand", "Official GitHub"]);
    assert.match(notice.message, /free and open source/);
    assert.match(notice.message, /nolifepops/);
    assert.match(notice.message, /If you paid anyone for it, you were scammed\./);
    assert.match(notice.message, /Report the seller to Discord and ask your bank or payment app for your money back\./);
    assert.match(notice.message, /Only download it from its official GitHub page\./);
    assert.match(notice.message, /token stealer/);
    assert.ok(notice.message.includes(`The original: ${ORIGINAL}`));
    assert.ok(!notice.message.includes("YOUR-USER"), "a placeholder is never shown");
    assert.equal(w.storage.get("notice.free"), true);
    assert.equal(w.opened.length + w.copied.length, 0, "\"I understand\" opens nothing");
    await w.advance(3 * HOUR);
    assert.equal(noticeDialogs(w).length, 1, "not again in the same run");

    const later = makeWorld({ freeNotice: true, seed: [["notice.free", true]] });
    await later.advance(HOUR);
    assert.equal(noticeDialogs(later).length, 0, "not after a restart either");
    assert.equal(makeWorld().storage.get("notice.free"), true, "the other scenarios start with it already seen");
});

test("free notice: Official GitHub opens the page, or copies the link where nothing can open it", async () => {
    const desktop = makeWorld({ freeNotice: true });
    desktop.answerChoose(1);
    await desktop.advance(9000);
    assert.deepEqual(Array.from(desktop.opened), [OFFICIAL]);
    assert.equal(desktop.copied.length, 0);
    assert.equal(desktop.storage.get("notice.free"), true);

    const phone = makeWorld({ freeNotice: true, openUrl: false });
    phone.answerChoose(1);
    await phone.advance(9000);
    assert.equal(phone.opened.length, 0);
    assert.deepEqual(Array.from(phone.copied), [OFFICIAL]);
    assert.ok(phone.notified().includes("Link copied"));

    const refused = makeWorld({ freeNotice: true });
    refused.phoenix.ui.openUrl = () => { throw new Error("not a link it opens"); };
    refused.answerChoose(1);
    await refused.advance(9000);
    assert.deepEqual(Array.from(refused.copied), [OFFICIAL], "a link the app won't open ends up on the clipboard");

    const nothing = makeWorld({ freeNotice: true, openUrl: false });
    nothing.phoenix.ui.copy = () => { throw new Error("no clipboard"); };
    nothing.answerChoose(1);
    await nothing.advance(9000);
    assert.equal(nothing.logs.filter(l => l.level === "error").length, 0, "nothing breaks");
    assert.equal(nothing.storage.get("notice.free"), true);
});

test("free notice: the repository named in package.json is shown and opened, a placeholder or nothing is not", async () => {
    const mine = "https://github.com/example/StreamIdler";
    const named = makeWorld({ freeNotice: true, code: await bundleWithRepo(mine) });
    named.answerChoose(1);
    await named.advance(9000);
    const notice = noticeDialogs(named)[0];
    assert.ok(notice.message.includes(`This port: ${mine}`));
    assert.ok(notice.message.includes(`The original: ${ORIGINAL}`));
    assert.deepEqual(Array.from(named.opened), [mine]);

    for (const url of ["https://github.com/YOUR-USER/StreamIdler", ""]) {
        const unset = makeWorld({ freeNotice: true, code: await bundleWithRepo(url) });
        unset.answerChoose(1);
        await unset.advance(9000);
        const text = noticeDialogs(unset)[0].message;
        assert.ok(!text.includes("YOUR-USER") && !text.includes("This port"), `"${url}" is not shown`);
        assert.ok(text.includes(`The original: ${ORIGINAL}`));
        assert.deepEqual(Array.from(unset.opened), [ORIGINAL], "the original's page is the official one until this port has its own");
    }
});

test("free notice: a dismissed dialog counts as seen, one that couldn't be shown comes again at the next start", async () => {
    const dismissed = makeWorld({ freeNotice: true });
    dismissed.answerChoose(-1);
    await dismissed.advance(9000);
    assert.equal(dismissed.storage.get("notice.free"), true);
    assert.equal(dismissed.opened.length + dismissed.copied.length, 0);

    const failing = makeWorld({ freeNotice: true });
    failing.phoenix.ui.choose = async () => { throw new Error("the app isn't ready"); };
    await failing.advance(9000);
    assert.equal(failing.storage.get("notice.free"), undefined, "never shown, so not marked");
    assert.equal(failing.logs.filter(l => l.level === "error").length, 0, "a missed notice is only a warning");
    const next = makeWorld({ freeNotice: true, seed: [...failing.storage] });
    await next.advance(9000);
    assert.equal(noticeDialogs(next).length, 1);
});

test("free notice: nothing is shown when the plugin is turned off before it is due", async () => {
    const w = makeWorld({ freeNotice: true });
    await w.advance(3000);
    await w.unload();
    await w.advance(HOUR);
    assert.equal(noticeDialogs(w).length, 0);
    assert.equal(w.storage.get("notice.free"), undefined);
});

test("free notice: /streamidler about shows it again, or says it in the chat when no dialog can be shown", async () => {
    const w = makeWorld();
    await w.advance(HOUR);
    assert.equal(noticeDialogs(w).length, 0, "already seen: nothing by itself");
    w.answerChoose(1);
    const said = await w.command("", { subcommand: ["about"] });
    assert.deepEqual(said, [], "the dialog is the answer");
    assert.equal(noticeDialogs(w).length, 1);
    assert.deepEqual(Array.from(w.opened), [OFFICIAL]);
    w.answerChoose(0);
    assert.deepEqual(await w.command("", { subcommand: ["about"] }), [], "and as often as it is asked for");
    assert.equal(noticeDialogs(w).length, 2);

    w.phoenix.ui.choose = async () => { throw new Error("no dialog here"); };
    const text = await w.command("about");
    assert.equal(text.length, 1, "typed words work too");
    assert.match(text[0], /you were scammed/);
    assert.match(text[0], /token stealer/);
    assert.ok(text[0].includes(`The original: ${ORIGINAL}`));
    assert.match((await w.command("nonsense"))[0], /\/streamidler about/);
    assert.ok(Array.from(w.commands[0].subcommands, s => s.name).includes("about"));
});

test("free notice: a second request while the dialog is still open doesn't stack another one", async () => {
    const w = makeWorld({ freeNotice: true });
    let release = () => { };
    w.phoenix.ui.choose = options => {
        w.dialogs.push(options);
        return new Promise(resolve => void (release = resolve));
    };
    await w.advance(9000);
    assert.equal(noticeDialogs(w).length, 1, "the first start's dialog is up and unanswered");
    const second = w.command("", { subcommand: ["about"] });
    await w.flush();
    assert.equal(noticeDialogs(w).length, 1, "no second dialog on top");
    const asked = await second;
    assert.match(asked[0], /you were scammed/, "the chat says it instead");
    assert.equal(w.storage.get("notice.free"), undefined, "not seen until it was answered");
    release(0);
    await w.flush();
    assert.equal(w.storage.get("notice.free"), true);
});

test("panel: hidden while idle, shown while streaming", async () => {
    const w = makeWorld({ settings: { partner: PARTNER } });
    await w.advance(10_000);
    assert.equal(w.panels[0].last, null);
    goLive(w);
    await w.advance(10_000);
    assert.match(w.panels[0].last.title, /counting/);
    assert.ok(w.panels[0].last.buttons.length >= 2);
});

// ---------------------------------------------------------------------------------------------------------------

const filter = process.argv[2];
let failed = 0;
for (const { name, fn } of tests) {
    if (filter && !name.includes(filter)) continue;
    try {
        await fn();
        console.log(`ok    ${name}`);
    } catch (e) {
        failed++;
        console.log(`FAIL  ${name}\n      ${String(e.message ?? e).split("\n").join("\n      ")}`);
        if (process.env.VERBOSE) console.log(e.stack);
    }
}
console.log(failed ? `\n${failed} failed` : `\nall ${tests.filter(t => !filter || t.name.includes(filter)).length} passed`);
process.exit(failed ? 1 : 0);
