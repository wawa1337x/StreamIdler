// @description Streaming badge helper: watches your Go Live to your own second account (or, in Friends mode, to anyone), counts what is reported and checks tracking. Optional Add Streaming Time (made-up report lengths).
// @version 0.3.0
// @author port of cordmuffin's StreamIdler (LostMorality and contributors), adapted for Sunbird
// @permissions discord gateway
// @enabled false
// @warning Unofficial. Streaming-badge tools can get your Discord account warned or banned. The optional Add Streaming Time sends made-up report lengths.
//
// StreamIdler for Sunbird. GPL-3.0-or-later. Not affiliated with Discord, Sunbird or Equicord.

"use strict";
(() => {
  // src/config.ts
  var actions = {
    partnerChanged: (_id) => {
    },
    check: () => {
    },
    allowTracking: () => {
    },
    status: () => {
    },
    probe: () => {
    },
    startJob: () => {
    },
    stopJob: () => {
    },
    jobLog: () => {
    },
    clearJobLog: () => {
    },
    resetCounters: () => {
    }
  };
  var cfg = phoenix.settings.define({
    riskNotice: {
      type: "notice",
      variant: "danger",
      title: "Unofficial, and it can get an account banned",
      description: "Streaming-badge tools can get an account warned or banned. Use an account you can afford to lose."
    },
    unlocked: {
      type: "switch",
      title: "I understand the risk",
      description: "Turns on everything that talks to Discord on its own (privacy and badge checks every hour, Add Streaming Time). While it's off StreamIdler only watches your calls and streams.",
      default: false
    },
    partner: {
      type: "text",
      title: "Partner account ID",
      description: "The user ID of your second account, the one that watches your Go Live. Not needed in Friends mode. Turn on Developer Mode in Discord, right-click the account and Copy User ID. Press the keyboard's go key to save.",
      default: "",
      onChange: (value) => actions.partnerChanged(value)
    },
    reportEvery: {
      type: "select",
      title: "Report every",
      description: 'Discord adds streaming time to your badge when a stream ends, so StreamIdler reminds you to end Go Live and start it again this often. "Only when I end it" turns the reminders off.',
      options: [
        { value: "30", label: "Every 30 minutes" },
        { value: "60", label: "Every hour" },
        { value: "120", label: "Every 2 hours" },
        { value: "240", label: "Every 4 hours" },
        { value: "0", label: "Only when I end it" }
      ],
      default: "60"
    },
    reminders: {
      type: "switch",
      title: "Restart reminders",
      description: "Tell me when it's time to end Go Live and start it again so Discord records what was streamed.",
      default: true
    },
    warnings: {
      type: "switch",
      title: "Problem notices",
      description: "Tell me when nothing has counted for 15 minutes, when a report went missing, or when analytics look blocked.",
      default: true
    },
    micReminder: {
      type: "switch",
      title: "Mic reminder",
      description: "Remind me to mute myself when my Go Live starts with the mic open. StreamIdler can't mute you itself.",
      default: true
    },
    checkNow: {
      type: "button",
      title: "Check tracking and badge",
      description: "Reads your privacy settings and your Streaming badge, and says if something is holding the hours back.",
      onPress: () => actions.check()
    },
    allowTracking: {
      type: "button",
      title: "Allow tracking for the badge",
      description: `Asks first, then turns on "Use data to improve Discord" and "Use data to personalize my Discord experience" for this account, which Discord's badge article asks for.`,
      onPress: () => actions.allowTracking()
    },
    showStatus: {
      type: "button",
      title: "Show status",
      description: "What StreamIdler sees right now: call, stream, viewers, counted time and reports.",
      onPress: () => actions.status()
    },
    resetCounters: {
      type: "button",
      title: "Reset counters",
      description: "Sets the counted time of this account back to zero. Reports and Add Streaming Time are not touched.",
      onPress: () => actions.resetCounters()
    },
    addTimeNotice: {
      type: "notice",
      variant: "danger",
      title: "Add Streaming Time sends made-up numbers",
      description: "It raises the length of your own stream report before Discord receives it, up to about 12 hours per UTC hour. That is not what happened, and it is the kind of thing Discord bans for. It also needs a real Go Live that your partner account watches (or, in Friends mode, that anyone watches) and analytics that aren't blocked (Sunbird's bundled No Telemetry plugin blocks them and is on by default). Leave it off unless you accept losing the account."
    },
    addTimeUnlocked: {
      type: "switch",
      title: "Allow Add Streaming Time",
      description: 'Needs "I understand the risk" too. Nothing is ever changed without a job running and your own stream, watched by your partner or, in Friends mode, by anyone.',
      default: false
    },
    addTimeHours: {
      type: "number",
      title: "Hours to add",
      description: "How many hours a new job adds in total, from 1 to 9999. One report adds up to 11.9 hours and only one report per UTC hour counts. Press the keyboard's go key to save.",
      default: 12
    },
    addTimeFriends: {
      type: "switch",
      title: "Friends mode",
      description: "Add Streaming Time runs on your own Go Live in any call while someone else watches it, with no second account. Be aware that every Go Live of yours with a viewer can then have its report raised while a job runs. Your stream still has to be ended and started again by you (every hour, or about every 5 hours with the experimental resend below), since a plugin can't do that for you.",
      default: false
    },
    addTimeResend: {
      type: "switch",
      title: "Experimental: send the saved report again",
      description: "Instead of asking you to restart Go Live every hour, send your last real report again by itself while your stream runs. Only works while Discord answers analytics requests. Replays are unverified against real Discord.",
      default: false
    },
    addTimeAnyStream: {
      type: "switch",
      title: "Skip the farm check",
      description: "Also raise a stream report when StreamIdler can't tell that it came from a stream that fits the mode (a call with only you and your partner, or in Friends mode a stream someone watches). Only for builds of Phoenix that don't report calls and viewers properly.",
      default: false
    },
    addTimeStart: {
      type: "button",
      title: "Start job",
      description: "Starts a job with the hours above.",
      onPress: () => actions.startJob()
    },
    addTimeStop: {
      type: "button",
      title: "Stop job",
      description: "Stops the running job. Sends that already went out still count.",
      onPress: () => actions.stopJob()
    },
    addTimeLog: {
      type: "button",
      title: "Show send log",
      description: "The last sends: hour, real and claimed length, and what Discord answered.",
      onPress: () => actions.jobLog()
    },
    addTimeClearLog: {
      type: "button",
      title: "Clear send log",
      description: "Forgets old sends. This and the previous UTC hour stay, since they stop a second send in an hour that already has one.",
      onPress: () => actions.clearJobLog()
    },
    debugEvents: {
      type: "switch",
      title: "Log analytics event names",
      description: "Keeps a count of the analytics event types Discord sends (names only), for /streamidler probe.",
      default: false
    },
    probe: {
      type: "button",
      title: "Probe",
      description: "Lists which call, stream and analytics hooks this build of Phoenix offers.",
      onPress: () => actions.probe()
    }
  });
  var reportEveryMs = () => Number(cfg.reportEvery) * 6e4;

  // src/log.ts
  var make = (module) => ({
    debug: (...args) => phoenix.log.debug(`[${module}]`, ...args),
    info: (...args) => phoenix.log.info(`[${module}]`, ...args),
    warn: (...args) => phoenix.log.warn(`[${module}]`, ...args),
    error: (...args) => phoenix.log.error(`[${module}]`, ...args)
  });
  var logger = make;

  // src/util.ts
  var SECOND = 1e3;
  var MINUTE = 6e4;
  var HOUR_MS = 36e5;
  var utcHour = (t = Date.now()) => Math.floor(t / HOUR_MS);
  var snowflake = (text) => {
    if (typeof text !== "string") return "";
    const trimmed = text.trim();
    return /^\d{17,20}$/.test(trimmed) ? trimmed : "";
  };
  var isRecord = (v) => typeof v === "object" && v !== null && !Array.isArray(v);
  var num = (v, fallback) => typeof v === "number" && Number.isFinite(v) ? v : fallback;
  var clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
  var pad = (n) => String(n).padStart(2, "0");
  function formatDuration(ms) {
    const total = Math.max(0, Math.round(ms / SECOND));
    const s = total % 60;
    const m = Math.floor(total / 60) % 60;
    const h = Math.floor(total / 3600) % 24;
    const d = Math.floor(total / 86400);
    if (d > 0) return `${d}d ${h}h`;
    if (h > 0) return `${h}h ${pad(m)}m`;
    if (m > 0) return `${m}m ${pad(s)}s`;
    return `${s}s`;
  }
  function formatClock(ms) {
    const d = new Date(ms);
    return `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())} UTC`;
  }
  function ago(ms, now = Date.now()) {
    const diff = Math.max(0, now - ms);
    if (diff < 45 * SECOND) return "just now";
    return `${formatDuration(diff)} ago`;
  }
  var hoursText = (seconds) => (Math.round(seconds / 360) / 10).toString();
  var hoursWord = (seconds) => `${hoursText(seconds)} ${Math.round(seconds / 360) === 10 ? "hour" : "hours"}`;
  function jsonCopy(value) {
    try {
      return JSON.parse(JSON.stringify(value));
    } catch {
      return null;
    }
  }
  var Emitter = class {
    listeners = /* @__PURE__ */ new Set();
    on(listener) {
      this.listeners.add(listener);
      return () => void this.listeners.delete(listener);
    }
    emit(value) {
      for (const listener of [...this.listeners]) {
        try {
          listener(value);
        } catch (e) {
          phoenix.log.error("listener failed:", String(e?.message ?? e));
        }
      }
    }
    clear() {
      this.listeners.clear();
    }
  };
  var errorText = (e) => String(e?.message ?? e);

  // src/runtime.ts
  var log = logger("runtime");
  var MAX_SLEEP_MS = 36e5;
  var alive = true;
  var cleanups = [];
  var isAlive = () => alive;
  function onCleanup(fn) {
    let done = false;
    const once = () => {
      if (done) return;
      done = true;
      try {
        fn();
      } catch (e) {
        log.error("cleanup failed:", errorText(e));
      }
    };
    cleanups.push(once);
    return once;
  }
  function shutdown() {
    alive = false;
    for (const run2 of cleanups.splice(0).reverse()) run2();
  }
  var nap = (ms) => phoenix.sleep(Math.min(MAX_SLEEP_MS, Math.max(1, Math.round(ms))));
  function every(ms, fn, label) {
    let live = true;
    const stop = () => {
      live = false;
    };
    onCleanup(stop);
    void (async () => {
      while (live && alive) {
        try {
          await nap(ms);
        } catch (e) {
          log.error(`${label}: sleep failed, loop stopped:`, errorText(e));
          return;
        }
        if (!live || !alive) return;
        try {
          await fn();
        } catch (e) {
          log.error(`${label} failed:`, errorText(e));
        }
      }
    })();
    return stop;
  }
  function after(ms, fn, label) {
    let live = true;
    const stop = () => {
      live = false;
    };
    onCleanup(stop);
    void (async () => {
      try {
        await nap(ms);
      } catch (e) {
        log.error(`${label}: sleep failed:`, errorText(e));
        return;
      }
      if (!live || !alive) return;
      try {
        await fn();
      } catch (e) {
        log.error(`${label} failed:`, errorText(e));
      }
    })();
    return stop;
  }
  function load(key, fallback, valid) {
    try {
      const value = phoenix.storage.get(key);
      return value !== void 0 && valid(value) ? value : fallback;
    } catch (e) {
      log.error(`couldn't read ${key}:`, errorText(e));
      return fallback;
    }
  }
  function save(key, value) {
    try {
      phoenix.storage.set(key, value);
    } catch (e) {
      log.error(`couldn't save ${key}:`, errorText(e));
    }
  }
  function forget(key) {
    try {
      phoenix.storage.delete(key);
    } catch (e) {
      log.error(`couldn't delete ${key}:`, errorText(e));
    }
  }

  // src/identity.ts
  var log2 = logger("identity");
  var userId = "";
  var me = () => userId;
  var partnerId = () => snowflake(cfg.partner);
  var meChanged = new Emitter();
  function setMe(id) {
    const next = snowflake(id);
    if (!next || next === userId) return;
    userId = next;
    log2.info("account is now", next);
    meChanged.emit(next);
  }
  async function lookup() {
    try {
      const user = await phoenix.discord.me();
      if (user?.id) {
        setMe(user.id);
        return true;
      }
    } catch {
    }
    return false;
  }
  function startIdentity() {
    try {
      phoenix.on(phoenix.gateway.ready, (p) => {
        if (!userId) setMe(p?.user?.id);
      });
    } catch (e) {
      log2.warn("couldn't watch READY:", errorText(e));
    }
    try {
      if (typeof phoenix.onAccountSwitch === "function") phoenix.onAccountSwitch((id) => setMe(id));
    } catch (e) {
      log2.warn("couldn't watch account switches:", errorText(e));
    }
    void lookup();
    let tries = 0;
    every(5e3, async () => {
      tries++;
      if (!userId || tries % 24 === 0) await lookup();
    }, "identity");
  }

  // src/calls.ts
  var log3 = logger("calls");
  var voice = /* @__PURE__ */ new Map();
  var streams = /* @__PURE__ */ new Map();
  var started = new Emitter();
  var ended = new Emitter();
  var changed = new Emitter();
  var hooked = {};
  var START_GRACE_MS = 5e3;
  var voiceOf = (userId2) => voice.get(userId2) ?? null;
  var streamsOf = (userId2) => [...streams.values()].filter((s) => s.ownerId === userId2);
  var myStream = () => {
    const id = me();
    return id ? streamsOf(id)[0] ?? null : null;
  };
  function participants(channelId, guildId) {
    const out = [];
    for (const v of voice.values()) if (v.channelId === channelId && v.guildId === guildId) out.push(v.userId);
    return out;
  }
  var streamKey = (guildId, channelId, ownerId) => guildId ? `guild:${guildId}:${channelId}:${ownerId}` : `call:${channelId}:${ownerId}`;
  function parseStreamKey(key) {
    if (typeof key !== "string") return null;
    const parts = key.split(":");
    if (parts[0] === "call" && parts.length === 3) {
      const channelId = snowflake(parts[1]);
      const ownerId = snowflake(parts[2]);
      return channelId && ownerId ? { guildId: null, channelId, ownerId } : null;
    }
    if (parts[0] === "guild" && parts.length === 4) {
      const guildId = snowflake(parts[1]);
      const channelId = snowflake(parts[2]);
      const ownerId = snowflake(parts[3]);
      return guildId && channelId && ownerId ? { guildId, channelId, ownerId } : null;
    }
    return null;
  }
  function endStream(key, reason, now = Date.now()) {
    const stream = streams.get(key);
    if (!stream) return;
    streams.delete(key);
    log3.info("stream ended:", reason);
    ended.emit({ stream, reason, at: now });
    changed.emit();
  }
  function endOwned(ownerId, keepChannel, reason, now, minAge = 0) {
    for (const s of streamsOf(ownerId)) {
      if (keepChannel && s.channelId === keepChannel) continue;
      if (now - s.startedAt < minAge) continue;
      endStream(s.key, reason, now);
    }
  }
  function ensureStream(ownerId, guildId, channelId, now) {
    const key = streamKey(guildId, channelId, ownerId);
    let stream = streams.get(key);
    if (!stream) {
      stream = { key, ownerId, guildId, channelId, startedAt: now, viewers: null, paused: false };
      streams.set(key, stream);
      log3.info("stream started");
      started.emit(stream);
      changed.emit();
    }
    return stream;
  }
  function applyVoice(raw, now = Date.now()) {
    if (!isRecord(raw)) return;
    const userId2 = snowflake(raw.user_id);
    if (!userId2) return;
    const channelId = snowflake(raw.channel_id);
    const guildId = snowflake(raw.guild_id) || null;
    if (!channelId) {
      const had = voice.delete(userId2);
      endOwned(userId2, null, "left the call", now);
      if (had) changed.emit();
      return;
    }
    const selfStream = raw.self_stream === true;
    voice.set(userId2, {
      userId: userId2,
      guildId,
      channelId,
      selfMute: raw.self_mute === true,
      selfDeaf: raw.self_deaf === true,
      selfStream,
      at: now
    });
    endOwned(userId2, channelId, "moved to another channel", now);
    if (selfStream) ensureStream(userId2, guildId, channelId, now);
    else endOwned(userId2, null, "stopped sharing", now, START_GRACE_MS);
    changed.emit();
  }
  function applyVoiceList(list) {
    if (!Array.isArray(list)) return;
    for (const state3 of list) applyVoice(state3);
  }
  function applyBatch(raw) {
    if (Array.isArray(raw)) return applyVoiceList(raw);
    if (!isRecord(raw)) return;
    applyVoiceList(raw.voice_states ?? raw.states ?? raw.updates);
  }
  function applyCallCreate(raw) {
    if (isRecord(raw)) applyVoiceList(raw.voice_states);
  }
  function applyCallDelete(raw, now = Date.now()) {
    if (!isRecord(raw)) return;
    const channelId = snowflake(raw.channel_id);
    if (!channelId) return;
    for (const v of [...voice.values()]) {
      if (v.channelId === channelId && v.guildId === null) {
        voice.delete(v.userId);
        endOwned(v.userId, null, "the call ended", now);
      }
    }
    changed.emit();
  }
  function applyStream(kind, raw, now = Date.now()) {
    if (!isRecord(raw)) return;
    const parsed = parseStreamKey(raw.stream_key);
    if (!parsed) return;
    const key = String(raw.stream_key);
    if (kind === "delete") {
      endStream(key, typeof raw.reason === "string" && raw.reason ? raw.reason : "deleted", now);
      return;
    }
    let stream = streams.get(key);
    if (!stream) {
      stream = { key, ownerId: parsed.ownerId, guildId: parsed.guildId, channelId: parsed.channelId, startedAt: now, viewers: null, paused: false };
      streams.set(key, stream);
      log3.info("stream started");
      started.emit(stream);
    }
    if (Array.isArray(raw.viewer_ids)) stream.viewers = raw.viewer_ids.map(snowflake).filter(Boolean);
    else if (kind === "create" && stream.viewers === null) stream.viewers = [];
    if (typeof raw.paused === "boolean") stream.paused = raw.paused;
    changed.emit();
  }
  function listen(name, handler) {
    try {
      const sig = phoenix.gateway[name];
      if (!sig) return false;
      phoenix.on(sig, (payload) => {
        if (!isAlive()) return;
        try {
          handler(payload);
        } catch (e) {
          log3.error(`${name} handler failed:`, errorText(e));
        }
      });
      return true;
    } catch (e) {
      log3.warn(`couldn't listen to ${name}:`, errorText(e));
      return false;
    }
  }
  var EVENTS = [
    "voiceStateUpdate",
    "voiceStateUpdateBatch",
    "callCreate",
    "callDelete",
    "streamCreate",
    "streamUpdate",
    "streamDelete"
  ];
  function start() {
    hooked.voiceStateUpdate = listen("voiceStateUpdate", (p) => applyVoice(p));
    hooked.voiceStateUpdateBatch = listen("voiceStateUpdateBatch", applyBatch);
    hooked.callCreate = listen("callCreate", applyCallCreate);
    hooked.callDelete = listen("callDelete", (p) => applyCallDelete(p));
    hooked.streamCreate = listen("streamCreate", (p) => applyStream("create", p));
    hooked.streamUpdate = listen("streamUpdate", (p) => applyStream("update", p));
    hooked.streamDelete = listen("streamDelete", (p) => applyStream("delete", p));
  }
  var viewersKnown = () => !!hooked.streamCreate || !!hooked.streamUpdate;

  // src/notice.ts
  var log4 = logger("notice");
  var TOAST_FITS = 60;
  function notify(text, title = "StreamIdler") {
    log4.info(text);
    try {
      if (text.length <= TOAST_FITS) phoenix.ui.toast(text);
      else phoenix.ui.notify({ title, body: text, durationMs: 12e3 });
    } catch (e) {
      log4.warn("couldn't show a notice:", errorText(e));
    }
  }

  // src/science.ts
  var log5 = logger("science");
  var ANSWER_WAIT_MS = 2 * 6e4;
  var ALIVE_MS = 30 * 6e4;
  var MAX_TYPES = 60;
  var MAX_PENDING = 40;
  var raiser = null;
  var settler = null;
  function setRaiser(next, settle2) {
    raiser = next;
    settler = settle2;
  }
  var streamEnds = new Emitter();
  var reportAnswers = new Emitter();
  var pending = [];
  var lastSeenAt = 0;
  var lastAnswerAt = 0;
  var lastOkAt = 0;
  var lastStatus = 0;
  var requestCount = 0;
  var answerCount = 0;
  var startedAt = 0;
  var envelope = null;
  var envelopeAt = 0;
  var ownBody = "";
  var bigIntWarned = false;
  var types = /* @__PURE__ */ new Map();
  var ok = (status2) => status2 >= 200 && status2 < 300;
  var alive2 = (now = Date.now()) => lastOkAt > 0 && now - lastOkAt < ALIVE_MS;
  function stats() {
    return { requests: requestCount, answers: answerCount, lastSeenAt, lastAnswerAt, lastOkAt, lastStatus, startedAt, envelope: envelope !== null };
  }
  var envelopeReady = () => envelope !== null;
  function seenTypes() {
    return [...types.entries()].map(([type, v]) => ({ type, ...v })).sort((a, b) => b.count - a.count);
  }
  var BIG_INT = /[:[,]\s*-?\d{16,}(?![\d.eE])/;
  var hasBigInt = (body) => BIG_INT.test(body);
  function rememberType(type, now) {
    const known = types.get(type);
    if (known) {
      known.count++;
      known.last = now;
      return;
    }
    if (types.size >= MAX_TYPES) return;
    types.set(type, { count: 1, last: now });
  }
  function forgetEnvelope() {
    envelope = null;
    envelopeAt = 0;
  }
  function captureEnvelope(data, now) {
    const rest = {};
    for (const [key, value] of Object.entries(data)) if (key !== "events") rest[key] = value;
    const copy = jsonCopy(rest);
    if (copy) {
      envelope = copy;
      envelopeAt = now;
    }
  }
  function settle(claim, status2) {
    try {
      settler?.(claim, status2);
    } catch (e) {
      log5.error("couldn't settle a send:", errorText(e));
    }
  }
  function retire(entry) {
    if (entry.claim) settle(entry.claim, "unconfirmed");
    for (const report of entry.reports) reportAnswers.emit({ report, status: 0 });
  }
  function expire(now) {
    while (pending.length > 0 && now - pending[0].at > ANSWER_WAIT_MS) retire(pending.shift());
  }
  function onRequest(req) {
    if (!isAlive()) return;
    const body = req.body;
    if (ownBody && body === ownBody) return;
    const now = Date.now();
    lastSeenAt = now;
    requestCount++;
    const entry = { at: now, claim: null, reports: [] };
    pending.push(entry);
    while (pending.length > MAX_PENDING) retire(pending.shift());
    const hasEnd = body.includes("video_stream_ended");
    const wantTypes = cfg.debugEvents;
    const wantEnvelope = cfg.addTimeResend && cfg.unlocked && now - envelopeAt > 6e4;
    if (!hasEnd && !wantTypes && !wantEnvelope) return;
    let data;
    try {
      data = JSON.parse(body);
    } catch {
      return;
    }
    if (!isRecord(data) || !Array.isArray(data.events)) return;
    if (wantEnvelope || hasEnd) captureEnvelope(data, now);
    if (wantTypes) {
      for (const event of data.events) if (isRecord(event) && typeof event.type === "string") rememberType(event.type, now);
    }
    if (!hasEnd) return;
    const rewritable = !hasBigInt(body);
    let changed4 = false;
    for (const event of data.events) {
      if (!isRecord(event) || event.type !== "video_stream_ended" || !isRecord(event.properties)) continue;
      const props = event.properties;
      const participant = typeof props.participant_type === "string" ? props.participant_type : "";
      const real = jsonCopy(props) ?? {};
      let claim = null;
      if (participant === "streamer" && raiser && !entry.claim) {
        if (!rewritable) {
          if (!bigIntWarned) {
            bigIntWarned = true;
            log5.warn("a stream report holds numbers too large to rewrite safely, so it is left as it is");
          }
        } else {
          try {
            claim = raiser(props);
          } catch (e) {
            log5.error("raiser failed:", errorText(e));
          }
          if (claim) {
            entry.claim = claim;
            changed4 = true;
          }
        }
      }
      const claimed = claim && typeof props.duration === "number" ? props.duration : null;
      const report = { at: now, participant, props: real, claim, claimed };
      entry.reports.push(report);
      streamEnds.emit(report);
    }
    return changed4 ? { body: JSON.stringify(data) } : void 0;
  }
  function onResponse(res) {
    if (!isAlive()) return;
    const now = Date.now();
    lastAnswerAt = now;
    lastStatus = res.status;
    answerCount++;
    if (ok(res.status)) lastOkAt = now;
    expire(now);
    const entry = pending.shift();
    if (!entry) return;
    if (entry.claim) settle(entry.claim, res.status);
    for (const report of entry.reports) reportAnswers.emit({ report, status: res.status });
  }
  function start2() {
    startedAt = Date.now();
    const filter = { method: "POST", pathPrefix: "/science" };
    onCleanup(phoenix.discord.onRequest(filter, onRequest));
    onCleanup(phoenix.discord.onResponse(filter, onResponse));
    onCleanup(meChanged.on(forgetEnvelope));
    every(15e3, () => expire(Date.now()), "science expiry");
  }
  async function post(events) {
    if (!envelope) throw new Error("no analytics batch seen yet, so there is no token to send with");
    const body = { ...envelope, events };
    ownBody = JSON.stringify(body);
    const res = await phoenix.discord.post("/science", body);
    const now = Date.now();
    lastAnswerAt = now;
    lastStatus = res.status;
    if (ok(res.status)) lastOkAt = now;
    return res.status;
  }

  // src/farm.ts
  var log6 = logger("farm");
  var KEY = "farm.totals";
  var TICK_MS = 5e3;
  var SAVE_EVERY_MS = MINUTE;
  var DOWN_NOTICE_MS = 15 * MINUTE;
  var REMIND_AGAIN_MS = 15 * MINUTE;
  var FARM_GRACE_MS = 10 * MINUTE;
  var FARM_SEEN_MS = 4 * TICK_MS;
  var OTHER_MS = MINUTE;
  var REPORT_WAIT_MS = 3 * MINUTE;
  var MIN_REPORTED_MS = 3e4;
  var emptyView = (reason, configured = false) => ({
    configured,
    live: false,
    stream: null,
    callOk: false,
    crowded: false,
    partnerIn: false,
    watching: null,
    viewersKnown: viewersKnown(),
    farm: false,
    reason
  });
  var view = emptyView("starting");
  var phase = "off";
  var lastTick = 0;
  var sessionMs = 0;
  var watchedSinceReport = 0;
  var totals = {};
  var unsaved = 0;
  var lastSave = 0;
  var notCountingSince = 0;
  var downNoticeShown = false;
  var lastRemindAt = 0;
  var micToldFor = "";
  var lastFarmLiveAt = 0;
  var lastNotFarmAt = 0;
  var lastEnd = { at: 0, farm: false };
  var lastReportAt = 0;
  var expectReport = null;
  var farmEnded = new Emitter();
  var statusChanged = new Emitter();
  var friendsMode = () => cfg.addTimeFriends === true;
  function evaluate() {
    const meId = me();
    const partner = partnerId();
    const friends = friendsMode();
    if (!meId) return emptyView("waiting to learn which account this is");
    if (!friends) {
      if (!partner) return emptyView("set your partner account ID in the settings");
      if (partner === meId) return emptyView("this is the partner account, so there is nothing to count here", false);
    }
    const stream = myStream();
    const viewersKnown2 = viewersKnown();
    if (!stream) return { ...emptyView("no Go Live is running", true), viewersKnown: viewersKnown2 };
    const mine = voiceOf(meId);
    if (mine && !mine.selfStream && hooked.voiceStateUpdate && Date.now() - stream.startedAt > 1e4)
      return { ...emptyView("no Go Live is running", true), viewersKnown: viewersKnown2 };
    const people = participants(stream.channelId, stream.guildId);
    const inCall = people.includes(meId);
    const isWatcher = (id) => id !== meId && (friends || id === partner);
    const others = people.filter((id) => id !== meId && id !== partner);
    const partnerIn = people.some(isWatcher);
    const watching = stream.viewers ? stream.viewers.some(isWatcher) : null;
    const outsiders = (stream.viewers ?? []).filter((id) => id !== meId && id !== partner);
    const crowded = !friends && (others.length > 0 || outsiders.length > 0);
    const callOk = inCall && !crowded;
    let reason = "";
    if (!inCall) reason = "StreamIdler can't see who is in your call";
    else if (watching === false) reason = friends ? "nobody is watching" : "your partner isn't watching";
    else if (watching === null && !partnerIn) reason = friends ? "nobody else is in the call" : "your partner isn't in the call";
    else if (stream.paused) reason = "the stream is paused";
    const farm = reason === "" && callOk;
    return { configured: true, live: true, stream, callOk, crowded, partnerIn, watching, viewersKnown: viewersKnown2, farm, reason };
  }
  function totalMs() {
    return totals[me()] ?? 0;
  }
  function snapshot(now) {
    const every2 = reportEveryMs();
    return {
      ...view,
      phase,
      sessionMs,
      watchedSinceReport,
      totalMs: totalMs(),
      nextReportMs: every2 > 0 && view.live ? Math.max(0, every2 - watchedSinceReport) : null,
      notCountingFor: notCountingSince ? Math.max(0, now - notCountingSince) : null,
      lastReportAt
    };
  }
  var status = (now = Date.now()) => snapshot(now);
  var isCounting = () => phase === "counting";
  var farmView = () => view;
  function persist(now, force = false) {
    if (!force && (unsaved <= 0 || now - lastSave < SAVE_EVERY_MS)) return;
    lastSave = now;
    unsaved = 0;
    save(KEY, totals);
  }
  function tick(now = Date.now()) {
    const elapsed = lastTick ? Math.min(Math.max(0, now - lastTick), 3 * TICK_MS) : 0;
    lastTick = now;
    view = evaluate();
    const counting = view.live && view.reason === "";
    const before = phase;
    phase = !view.configured ? "off" : !view.live ? "idle" : counting ? "counting" : "waiting";
    if (view.live && !view.callOk) lastNotFarmAt = now;
    if (view.farm) lastFarmLiveAt = now;
    if (counting) {
      sessionMs += elapsed;
      watchedSinceReport += elapsed;
      const id = me();
      totals[id] = (totals[id] ?? 0) + elapsed;
      unsaved += elapsed;
    } else if (!view.live) {
      sessionMs = 0;
    }
    if (view.live && !counting) {
      notCountingSince ||= now;
      if (!downNoticeShown && now - notCountingSince >= DOWN_NOTICE_MS && cfg.warnings) {
        downNoticeShown = true;
        notify(`Your Go Live hasn't counted anything for ${formatDuration(now - notCountingSince)}: ${view.reason || "unknown reason"}.`);
      }
    } else {
      notCountingSince = 0;
      downNoticeShown = false;
    }
    const stream = view.stream;
    if (stream && view.partnerIn && !friendsMode() && micToldFor !== stream.key) {
      micToldFor = stream.key;
      const voice2 = voiceOf(me());
      if (cfg.micReminder && voice2 && !voice2.selfMute) notify("Your mic is open in the call with your partner. Mute yourself so they don't hear you.");
    }
    if (!stream) micToldFor = "";
    const every2 = reportEveryMs();
    if (cfg.reminders && every2 > 0 && counting && watchedSinceReport >= every2 && now - lastRemindAt >= REMIND_AGAIN_MS) {
      lastRemindAt = now;
      notify(`${formatDuration(watchedSinceReport)} of streaming hasn't been reported yet. End Go Live and start it again so Discord records it.`);
    }
    if (expectReport && now >= expectReport.by) {
      const counted = expectReport.counted;
      expectReport = null;
      if (cfg.warnings) {
        notify(`Your Go Live ended after ${formatDuration(counted)} with ${friendsMode() ? "someone" : "your partner"} watching, but no stream report was seen leaving. Run Check tracking and badge: analytics may be blocked.`);
      }
    }
    persist(now);
    if (before !== phase) log6.info(`farm is now ${phase}${view.reason ? `: ${view.reason}` : ""}`);
    statusChanged.emit(snapshot(now));
  }
  function onCallEnded({ stream, at }) {
    if (stream.ownerId !== me()) return;
    const seenWithin = friendsMode() ? FARM_GRACE_MS : FARM_SEEN_MS;
    const farm = lastFarmLiveAt >= at - seenWithin && at - lastNotFarmAt >= OTHER_MS;
    lastEnd = { at, farm };
    const counted = watchedSinceReport;
    watchedSinceReport = 0;
    sessionMs = 0;
    lastRemindAt = 0;
    persist(at, true);
    if (counted >= MIN_REPORTED_MS && farm && (friendsMode() || partnerId())) expectReport = { by: at + REPORT_WAIT_MS, counted };
    log6.info(`own stream ended (${farm ? "farm" : "not the farm"}, ${formatDuration(counted)} counted)`);
    if (farm) farmEnded.emit({ at });
  }
  function farmWhy(now = Date.now()) {
    if (cfg.addTimeAnyStream) return "";
    if (view.live && view.farm) return "";
    if (lastEnd.farm && now - lastEnd.at < FARM_GRACE_MS && (!view.live || view.callOk)) return "";
    if (friendsMode()) {
      return view.live ? `your stream doesn't qualify: ${view.reason || "nobody is watching"}` : "no stream of yours ended lately with someone watching";
    }
    return view.live ? `your stream isn't the farm: ${view.reason || "someone else is in the call or watching"}` : "no stream of yours ended lately in a call with only your partner";
  }
  var lastFarmEnd = () => lastEnd;
  function resetCounters() {
    const id = me();
    if (id) totals[id] = 0;
    sessionMs = 0;
    watchedSinceReport = 0;
    persist(Date.now(), true);
  }
  function start3() {
    totals = load(KEY, {}, isRecord);
    ended.on(onCallEnded);
    streamEnds.on((report) => {
      if (report.participant !== "streamer") return;
      lastReportAt = report.at;
      expectReport = null;
      watchedSinceReport = 0;
      lastRemindAt = 0;
    });
    meChanged.on(() => {
      sessionMs = 0;
      watchedSinceReport = 0;
      lastEnd = { at: 0, farm: false };
      expectReport = null;
      tick();
    });
    every(TICK_MS, () => tick(), "farm");
    tick();
  }

  // src/addTime/constants.ts
  var MAX_CLAIM_S = 43140;
  var MIN_REAL_S = 30;
  var EDGE_MS = 3 * 6e4;
  var FIRST_MINUTE = 4;
  var LAST_MINUTE = 53;
  var MAX_TRIES = 2;
  var MIN_HOURS = 1;
  var MAX_HOURS = 9999;
  var LEFTOVER_S = 180;

  // src/addTime/ledger.ts
  var log7 = logger("ledger");
  var KEY2 = "addtime.ledger";
  var MAX_ROWS = 200;
  var rows = [];
  var seq = 0;
  var changed2 = new Emitter();
  var ledgerRows = () => rows;
  var statusOk = (s) => s === "unconfirmed" || typeof s === "number" && s >= 200 && s < 300;
  var hourDone = (hour) => rows.some((r) => r.hour === hour && statusOk(r.status));
  var hourTaken = (hour) => hourDone(hour) || rows.some((r) => r.hour === hour && r.status === "pending");
  var rowsInHour = (hour) => rows.filter((r) => r.hour === hour).length;
  var pendingFor = (job2) => rows.some((r) => r.job === job2 && r.status === "pending");
  var isRow = (r) => isRecord(r) && typeof r.id === "string" && typeof r.hour === "number" && typeof r.sentAt === "number" && typeof r.real === "number" && typeof r.claimed === "number" && typeof r.viewers === "number";
  function persist2() {
    save(KEY2, rows);
  }
  function loadLedger() {
    const stored = load(KEY2, [], Array.isArray);
    rows = stored.filter(isRow).map((r) => ({
      ...r,
      job: typeof r.job === "number" ? r.job : 0,
      status: r.status === "pending" ? "failed" : r.status
    })).slice(-MAX_ROWS);
    changed2.emit();
  }
  function addRow(row) {
    const id = `${row.sentAt}-${++seq}`;
    rows = [...rows, { ...row, id }].slice(-MAX_ROWS);
    persist2();
    changed2.emit();
    return id;
  }
  function settleRow(id, status2) {
    const row = rows.find((r) => r.id === id && r.status === "pending");
    if (!row) return null;
    const settled = { ...row, status: status2 };
    rows = rows.map((r) => r.id === id ? settled : r);
    persist2();
    changed2.emit();
    return settled;
  }
  function clearLedger(now = Date.now()) {
    const recent = utcHour(now) - 1;
    const before = rows.length;
    rows = rows.filter((r) => r.status === "pending" || r.hour >= recent);
    persist2();
    changed2.emit();
    log7.info(`log cleared (${before - rows.length} rows removed)`);
  }

  // src/addTime/job.ts
  var log8 = logger("job");
  var KEY3 = "addtime.job";
  var TITLE = "Add Streaming Time";
  var job = null;
  var lastStartedAt = 0;
  var running = false;
  var changed3 = new Emitter();
  var notify2 = (text) => notify(text, TITLE);
  var currentJob = () => job;
  var setPluginRunning = (on) => void (running = on);
  var sentSeconds = (j) => j.total - j.remaining;
  function splitSends(totalS) {
    const full = Math.floor(totalS / MAX_CLAIM_S);
    const left = totalS - full * MAX_CLAIM_S;
    const rest = full > 0 && left < LEFTOVER_S ? 0 : left;
    return { count: full + (rest > 0 ? 1 : 0), full, rest };
  }
  var sendsLeft = (j) => splitSends(j.remaining).count;
  var sendsTotal = (j) => j.sent.length + sendsLeft(j);
  var isJob = (j) => isRecord(j) && typeof j.userId === "string" && typeof j.total === "number" && typeof j.remaining === "number" && Array.isArray(j.sent) && typeof j.startedAt === "number";
  function setJob(next) {
    job = next;
    if (next) save(KEY3, next);
    else forget(KEY3);
    changed3.emit();
  }
  function loadJob() {
    const saved2 = load(KEY3, null, isJob);
    if (saved2 && saved2.remaining > 0) {
      job = { ...saved2, sent: saved2.sent.filter((r) => isRecord(r) && typeof r.claimed === "number") };
      lastStartedAt = Math.max(lastStartedAt, saved2.startedAt);
    } else {
      job = null;
    }
    changed3.emit();
    return job;
  }
  function whyNotStart(totalS) {
    if (job) return "A job is already running.";
    if (!running) return "Add Streaming Time isn't running.";
    if (!cfg.unlocked) return 'Turn on "I understand the risk" first.';
    if (!cfg.addTimeUnlocked) return 'Turn on "Allow Add Streaming Time" first.';
    if (!me()) return "StreamIdler doesn't know which account this is yet.";
    if (!cfg.addTimeFriends) {
      if (!partnerId()) return "Set the partner account ID first, or turn on Friends mode.";
      if (partnerId() === me()) return "This is the partner account. Switch to the account that streams.";
    }
    if (!(Math.round(totalS) >= MIN_HOURS * 3600)) return `Add at least ${MIN_HOURS} hour.`;
    return "";
  }
  function startJob(totalS) {
    const total = Math.round(totalS);
    if (whyNotStart(total)) return false;
    const startedAt2 = lastStartedAt = Math.max(Date.now(), lastStartedAt + 1);
    setJob({ userId: me(), total, remaining: total, sent: [], startedAt: startedAt2 });
    log8.info(`adding ${total}s of streaming time`);
    return true;
  }
  function end() {
    const j = job;
    if (!j) return null;
    setJob(null);
    return j;
  }
  function stopJob() {
    const j = end();
    if (!j) return;
    const sent = sentSeconds(j);
    log8.info(`stopped with ${sent}s of ${j.total}s sent`);
    const waiting = pendingFor(j.startedAt) ? " One more send is still waiting for Discord's answer; it counts if it goes through." : "";
    notify2((sent ? `Stopped: ${hoursText(sent)} of ${hoursWord(j.total)} were sent in ${j.sent.length} send${j.sent.length === 1 ? "" : "s"} and still count.` : "Stopped. Nothing was sent yet.") + waiting);
  }
  function noteResult(row, ok3) {
    if (!ok3 || !job || row.job !== job.startedAt) return;
    const claimed = Math.min(row.claimed, job.remaining);
    const next = { ...job, remaining: job.remaining - claimed, sent: [...job.sent, { hour: row.hour, at: row.sentAt, claimed: row.claimed }] };
    if (next.remaining >= LEFTOVER_S) return setJob(next);
    job = next;
    end();
    log8.info(`done: ${next.total}s in ${next.sent.length} sends`);
    notify2(`Done: ${hoursWord(next.total)} sent in ${next.sent.length} send${next.sent.length === 1 ? "" : "s"}. Discord adds them to your badge on its own schedule, which can take up to a day.`);
  }
  function reconcileJob(rows2) {
    for (const row of rows2) {
      const j = job;
      if (!j) return;
      if (row.job === j.startedAt && statusOk(row.status) && !j.sent.some((s) => s.hour === row.hour && s.at === row.sentAt)) noteResult(row, true);
    }
  }
  var claimSeconds = () => job ? Math.min(MAX_CLAIM_S, job.remaining) : 0;
  var jobId = () => job?.startedAt ?? 0;

  // src/addTime/raiser.ts
  var log9 = logger("raiser");
  var idleRaiserHooks = {
    whyNot: () => "no job is running",
    onRaised: () => {
    },
    claimSeconds: () => 0,
    jobId: () => 0,
    onStreamerReport: () => {
    },
    onResult: () => {
    }
  };
  var hooks = idleRaiserHooks;
  var configureRaiser = (h) => void (hooks = h);
  var skip = (why) => {
    log9.info(`stream report left as it is: ${why}`);
    return null;
  };
  function tryRaise(p, whyNot) {
    if (whyNot) return skip(whyNot);
    const real = p.duration;
    const viewers = p.max_viewers;
    if (typeof real !== "number" || !Number.isFinite(real)) return skip("the report's duration isn't a number");
    if (real < MIN_REAL_S) return skip(`the stream ran for less than ${MIN_REAL_S}s`);
    if (typeof viewers !== "number" || !Number.isFinite(viewers)) return skip("the report's viewer count isn't a number");
    if (viewers < 1) return skip("nobody watched the stream");
    const goal = Math.min(MAX_CLAIM_S, Math.floor(hooks.claimSeconds()));
    if (!(goal > 0)) return skip("no job is running");
    const now = Date.now();
    const into = now % HOUR_MS;
    if (into < EDGE_MS || into > HOUR_MS - EDGE_MS) return skip("too close to the edge of the hour");
    const hour = utcHour(now);
    if (hourTaken(hour)) return skip("this hour already has a send");
    if (rowsInHour(hour) >= MAX_TRIES) return skip("this hour already had its tries");
    const job2 = hooks.jobId();
    if (real > MAX_CLAIM_S) {
      p.duration = MAX_CLAIM_S;
      if (typeof p.duration_aggregation === "number") p.duration_aggregation = Math.min(MAX_CLAIM_S, p.duration_aggregation);
      log9.info(`trimming stream report from ${real}s to ${MAX_CLAIM_S}s`);
      return addRow({ hour, sentAt: now, real, claimed: MAX_CLAIM_S, viewers, status: "pending", job: job2 });
    }
    if (real >= goal) {
      log9.info(`stream report of ${real}s already covers the ${goal}s left, sending it as it is`);
      return addRow({ hour, sentAt: now, real, claimed: real, viewers, status: "pending", job: job2 });
    }
    const delta = goal - real;
    p.duration = goal;
    if (typeof p.duration_aggregation === "number") p.duration_aggregation = Math.min(MAX_CLAIM_S, p.duration_aggregation + delta);
    log9.info(`raising stream report from ${real}s to ${goal}s`);
    return addRow({ hour, sentAt: now, real, claimed: goal, viewers, status: "pending", job: job2 });
  }
  function raiseReport(props) {
    try {
      hooks.onStreamerReport();
    } catch (e) {
      log9.error("stream report listener failed:", String(e?.message ?? e));
    }
    if (hooks === idleRaiserHooks) return null;
    let whyNot = "";
    try {
      whyNot = hooks.whyNot();
    } catch (e) {
      whyNot = "the stream check failed";
      log9.error("stream report check failed:", String(e?.message ?? e));
    }
    const real = whyNot ? null : jsonCopy(props);
    const claim = tryRaise(props, whyNot);
    if (real) {
      try {
        hooks.onRaised(real);
      } catch (e) {
        log9.error("couldn't keep the stream report:", String(e?.message ?? e));
      }
    }
    return claim;
  }
  function settleClaim(claim, status2) {
    let final;
    if (typeof status2 === "number") final = status2 > 0 ? status2 : "failed";
    else final = alive2() ? "unconfirmed" : "failed";
    const ok3 = statusOk(final);
    if (ok3) log9.info("stream report accepted:", final);
    else log9.warn("stream report failed:", final, "- this hour stays open");
    const row = settleRow(claim, final);
    if (!row) return;
    try {
      hooks.onResult(row, ok3);
    } catch (e) {
      log9.error("couldn't count the send:", String(e?.message ?? e));
    }
  }

  // src/addTime/resend.ts
  var log10 = logger("resend");
  var KEY4 = "addtime.report";
  var MAX_AGE_MS = 5 * HOUR_MS + 30 * 6e4;
  var STAMPED = ["client_track_timestamp", "client_send_timestamp"];
  var saved = null;
  var usable = (p) => typeof p.media_session_id === "string" && p.media_session_id !== "" && typeof p.duration === "number" && p.duration >= MIN_REAL_S && typeof p.max_viewers === "number" && p.max_viewers >= 1;
  var isSaved = (v) => isRecord(v) && isRecord(v.props) && typeof v.at === "number" && typeof v.userId === "string" && usable(v.props);
  function loadReport() {
    saved = load(KEY4, null, isSaved);
  }
  function saveReport(props, userId2) {
    if (!userId2 || !usable(props)) return;
    const copy = jsonCopy(props);
    if (!copy) return;
    saved = { props: copy, at: Date.now(), userId: userId2 };
    save(KEY4, saved);
  }
  function reportAge(userId2, now = Date.now()) {
    if (!saved || saved.userId !== userId2) return null;
    const age = now - saved.at;
    return age >= 0 ? age : null;
  }
  function reportUsableAt(userId2, at) {
    const age = reportAge(userId2, at);
    return age !== null && age < MAX_AGE_MS;
  }
  function canResend(userId2, now = Date.now()) {
    const age = reportAge(userId2, now);
    return age !== null && age < MAX_AGE_MS && envelopeReady() && alive2(now);
  }
  function freshUuid(old) {
    const pick = (chars) => chars[Math.floor(Math.random() * chars.length)];
    let out = "";
    for (const ch of old) {
      if (/[0-9]/.test(ch)) out += pick("0123456789");
      else if (/[A-Z]/.test(ch)) out += pick("ABCDEFGHIJKLMNOPQRSTUVWXYZ");
      else if (/[a-z]/.test(ch)) out += pick("abcdefghijklmnopqrstuvwxyz");
      else out += ch;
    }
    return out;
  }
  async function resendReport(userId2, now = Date.now()) {
    if (!saved || !canResend(userId2, now)) return false;
    const props = jsonCopy(saved.props);
    if (!props) return false;
    for (const key of STAMPED) if (key in saved.props) props[key] = now;
    if (typeof props.client_uuid === "string") props.client_uuid = freshUuid(props.client_uuid);
    const claim = tryRaise(props, "");
    if (!claim) return false;
    try {
      const status2 = await post([{ type: "video_stream_ended", properties: props }]);
      settleClaim(claim, status2);
      log10.info(`sent the saved stream report again (${Math.round((now - saved.at) / 6e4)} min old), answered ${status2}`);
      return status2 >= 200 && status2 < 300;
    } catch (e) {
      log10.error("couldn't send the saved stream report again:", errorText(e));
      settleClaim(claim, 0);
      return false;
    }
  }
  var MAX_REPORT_AGE_MS = MAX_AGE_MS;

  // src/addTime/scheduler.ts
  var log11 = logger("scheduler");
  var TICK_MS2 = 3e4;
  var MIN_LIVE_MS = 6e4;
  var REPORT_WAIT_MS2 = 5 * MINUTE;
  var NUDGE_AGAIN_MS = 12 * MINUTE;
  var MAX_NUDGES = 2;
  var STATE_KEY = "addtime.scheduler";
  var MISS_NOTE = "No time was added in the last hour because the send didn't go through.";
  var stopTimer;
  var enabled = () => false;
  var liveSeenAt = 0;
  var reportSeenAt = 0;
  var stallHour = -1;
  var stallNote = "";
  var stallWhy = "";
  var stallTold = false;
  var RESTART_SETTLE_MS = 2 * MINUTE;
  var PROMPT_TICK_MS = 5e3;
  var WATCH_AGAIN = "Your friend may need to click Watch again.";
  var dismissedFor = "";
  var remindAt = 0;
  var headsUpFor = "";
  var stopPromptTimer;
  var fresh = () => ({ endedHour: -1, tries: 0, pendingCheck: null, resentHour: -1, nudgedHour: -1, nudges: 0, nudgedAt: 0 });
  var state = fresh();
  function setState(patch) {
    state = { ...state, ...patch };
    save(STATE_KEY, state);
  }
  function loadState() {
    state = fresh();
    const stored = load(STATE_KEY, null, isRecord);
    if (!stored) return;
    const pc = stored.pendingCheck;
    state = {
      endedHour: num(stored.endedHour, -1),
      tries: num(stored.tries, 0),
      pendingCheck: isRecord(pc) && typeof pc.at === "number" && typeof pc.hour === "number" ? { at: pc.at, hour: pc.hour } : null,
      resentHour: num(stored.resentHour, -1),
      nudgedHour: num(stored.nudgedHour, -1),
      nudges: num(stored.nudges, 0),
      nudgedAt: num(stored.nudgedAt, 0)
    };
  }
  var minuteOf = (now) => new Date(now).getUTCMinutes();
  var inWindow = (now) => minuteOf(now) >= FIRST_MINUTE && minuteOf(now) <= LAST_MINUTE;
  var hourStart = (hour) => hour * HOUR_MS;
  var windowOpen = (hour) => hourStart(hour) + FIRST_MINUTE * MINUTE;
  function noteStreamerReport() {
    liveSeenAt = 0;
    reportSeenAt = Date.now();
  }
  function noteSendResult(ok3) {
    if (ok3) stallTold = false;
  }
  var canRetry = (hour) => state.endedHour === hour && state.tries < MAX_TRIES && !state.pendingCheck && !hourTaken(hour);
  function resolvePending(now) {
    const check = state.pendingCheck;
    if (!check) return;
    if (hourDone(check.hour)) {
      setState({ pendingCheck: null });
      return;
    }
    const dead = reportSeenAt >= check.at && !hourTaken(check.hour);
    if (!dead && now - check.at < REPORT_WAIT_MS2) return;
    const waiting = hourTaken(check.hour);
    setState({ pendingCheck: null });
    if (waiting) log11.info("the farm's stream ended and its report is still waiting for Discord's answer");
    else log11.warn(`the farm's stream ended but its report didn't count; ${canRetry(check.hour) ? "trying once more this hour" : "the next try is next hour"}`);
  }
  function onFarmEnd(at) {
    if (!enabled() || !inWindow(at)) return;
    const hour = utcHour(at);
    setState({ endedHour: hour, tries: state.endedHour === hour ? state.tries + 1 : 1, pendingCheck: { at, hour } });
    liveSeenAt = 0;
  }
  function blocker(now) {
    if (!enabled()) return "off";
    const v = farmView();
    if (!v.live || !v.callOk) return friendsMode() ? "call" : "farm";
    const hour = utcHour(now);
    if (hourTaken(hour)) return "done";
    if (state.endedHour === hour && !canRetry(hour)) return "ended";
    if (!inWindow(now)) return "minute";
    if (!isCounting()) return friendsMode() ? "viewer" : "watch";
    if (!liveSeenAt || now - liveSeenAt < MIN_LIVE_MS) return "live";
    return "";
  }
  function watchStall(now, why) {
    if (why === "off") {
      stallHour = -1;
      stallNote = "";
      stallWhy = "";
      return;
    }
    const hour = utcHour(now);
    if (stallHour !== -1 && hour > stallHour) {
      const still = why === "farm";
      const note = stallWhy ? still ? stallNote : "" : state.endedHour === stallHour ? MISS_NOTE : "";
      if (note && !stallTold && !hourTaken(stallHour)) {
        stallTold = true;
        notify2(note);
      }
      stallNote = "";
      stallWhy = "";
    }
    stallHour = hour;
    if (!inWindow(now)) return;
    stallWhy = why === "farm" ? why : "";
    stallNote = stallWhy ? plan(now).note : "";
  }
  var progress = () => {
    const job2 = currentJob();
    return job2 ? `${hoursText(sentSeconds(job2))} of ${hoursText(job2.total)} h sent so far.` : "";
  };
  function nudge(now, hour, prefix = "") {
    const same = state.nudgedHour === hour;
    const due = !same || state.nudges < MAX_NUDGES && now - state.nudgedAt >= NUDGE_AGAIN_MS;
    if (!due) return;
    setState({ nudgedHour: hour, nudges: same ? state.nudges + 1 : 1, nudgedAt: now });
    notify2(`${prefix}Send window open: end your Go Live and start it again now so this hour's report goes out. ${progress()}`.trim());
  }
  var sessionId = () => {
    const s = farmView().stream;
    return s ? `${s.key}@${s.startedAt}` : "";
  };
  var promptDismissed = () => dismissedFor !== "" && dismissedFor === sessionId();
  function nextSendAt(now) {
    const hour = utcHour(now);
    const open2 = !hourTaken(hour) && (state.endedHour !== hour || canRetry(hour)) && minuteOf(now) <= LAST_MINUTE;
    return open2 ? Math.max(now, windowOpen(hour)) : windowOpen(hour + 1);
  }
  function needsRestart(id, now) {
    const hour = utcHour(now);
    const at = nextSendAt(now);
    if (utcHour(at) === hour) {
      if (!cfg.addTimeResend) return at <= now;
      const covered = state.resentHour !== hour && (at > now ? reportUsableAt(id, at) : canResend(id, now));
      return !covered;
    }
    return cfg.addTimeResend && !reportUsableAt(id, at);
  }
  function restartPrompt(now = Date.now()) {
    const off = { show: false, remindAt: 0, expiresAt: null, text: "" };
    if (!enabled() || !friendsMode()) return off;
    const v = farmView();
    if (!v.live || !v.callOk) return off;
    const id = me();
    const age = reportAge(id, now);
    const expiresAt = age === null ? null : now - age + MAX_REPORT_AGE_MS;
    if (remindAt > 0) return { show: true, remindAt, expiresAt, text: `Restart reminder set for ${formatClock(remindAt)}. ${WATCH_AGAIN}` };
    const end2 = lastFarmEnd();
    const settled = !end2.at || reportSeenAt >= end2.at || now - end2.at >= RESTART_SETTLE_MS;
    const ready = liveSeenAt > 0 && now - liveSeenAt >= MIN_LIVE_MS;
    if (!ready || !settled || promptDismissed() || !needsRestart(id, now)) return { ...off, expiresAt };
    const text = cfg.addTimeResend && expiresAt !== null && expiresAt > now ? `Time stops being added at ${formatClock(expiresAt)} unless you end Go Live and start it again. ${WATCH_AGAIN}` : `No time is being added until you end Go Live and start it again. ${WATCH_AGAIN}`;
    return { show: true, remindAt: 0, expiresAt, text };
  }
  function whyNoPrompt() {
    if (!enabled()) return "No job is running.";
    if (!friendsMode()) return "Restart reminders are part of Friends mode.";
    const v = farmView();
    return v.live && v.callOk ? "" : "Go Live in a call first.";
  }
  var MAX_REMIND_MIN = 8 * 60;
  function remindLater(minutes, now = Date.now()) {
    const why = whyNoPrompt();
    if (why) return why;
    const m = Math.round(minutes);
    if (!(m >= 1 && m <= MAX_REMIND_MIN)) return `Pick between 1 and ${MAX_REMIND_MIN} minutes.`;
    remindAt = now + m * MINUTE;
    dismissedFor = "";
    headsUpFor = sessionId();
    return "";
  }
  function dismissPrompt() {
    const why = whyNoPrompt();
    if (why) return why;
    dismissedFor = sessionId();
    remindAt = 0;
    return "";
  }
  function cancelReminder() {
    if (!remindAt) return "No reminder is set.";
    remindAt = 0;
    return "";
  }
  function claimHeadsUp() {
    const id = sessionId();
    if (!id || headsUpFor === id) return false;
    headsUpFor = id;
    return true;
  }
  function resendFailed() {
    if (promptDismissed()) return;
    notify2(`Couldn't send the saved report again. End Go Live and start it again now so this hour's report goes out. ${WATCH_AGAIN} ${progress()}`.trim());
  }
  function promptTick() {
    try {
      const now = Date.now();
      const friends = enabled() && friendsMode();
      if (!friends || !farmView().live) remindAt = 0;
      if (!friends) return;
      if (remindAt > 0 && now >= remindAt) {
        remindAt = 0;
        notify2(`Time to restart your stream: end Go Live and start it again so the next send goes out. ${WATCH_AGAIN} ${progress()}`.trim());
        return;
      }
      const p = restartPrompt(now);
      if (p.show && !p.remindAt && claimHeadsUp())
        notify2(`Your stream needs a restart to keep adding time: end Go Live and start it again. ${WATCH_AGAIN} The StreamIdler panel can remind you later.`);
    } catch (e) {
      log11.error("restart prompt check failed:", errorText(e));
    }
  }
  function tick2() {
    try {
      const now = Date.now();
      const v = farmView();
      if (enabled() && v.live && isCounting()) liveSeenAt ||= now;
      else liveSeenAt = 0;
      resolvePending(now);
      const why = blocker(now);
      watchStall(now, why);
      if (why !== "") return;
      const hour = utcHour(now);
      const id = me();
      if (cfg.addTimeResend && state.resentHour !== hour && canResend(id, now)) {
        setState({ resentHour: hour });
        void resendReport(id, now).then((ok3) => {
          if (ok3) log11.info("sent this hour's time with the saved report, leaving the stream running");
          else if (friendsMode()) resendFailed();
          else nudge(Date.now(), hour, "Couldn't send the saved report again. ");
        });
        return;
      }
      if (!friendsMode()) nudge(now, hour);
    } catch (e) {
      log11.error("scheduler tick failed:", String(e?.message ?? e));
    }
  }
  function startScheduler(isEnabled2) {
    stopScheduler();
    enabled = isEnabled2;
    loadState();
    farmEnded.on(({ at }) => onFarmEnd(at));
    stopTimer = every(TICK_MS2, tick2, "scheduler");
    stopPromptTimer = every(PROMPT_TICK_MS, promptTick, "restart prompt");
    tick2();
  }
  function stopScheduler() {
    stopTimer?.();
    stopTimer = void 0;
    stopPromptTimer?.();
    stopPromptTimer = void 0;
    dismissedFor = "";
    remindAt = 0;
    headsUpFor = "";
    liveSeenAt = 0;
    stallHour = -1;
    stallNote = "";
    stallWhy = "";
    stallTold = false;
  }
  function plan(now = Date.now()) {
    const hour = utcHour(now);
    const done = hourDone(hour);
    const pending2 = !done && hourTaken(hour);
    const next = (at, note) => ({ hourDone: done, hourPending: pending2, nextEndAt: at, note });
    const none = (note) => ({ hourDone: done, hourPending: pending2, nextEndAt: null, note });
    const nextWindow = windowOpen(hour + 1);
    switch (blocker(now)) {
      case "off":
        return none("No job running.");
      case "farm":
        return none("Start Go Live to your partner account, in a call with only you two, to continue.");
      case "call":
        return none("Go Live in a call with someone watching to continue.");
      case "done":
        return next(nextWindow, pending2 ? "Waiting for Discord's answer on this hour's send." : "This hour's send is done.");
      case "ended":
        return next(nextWindow, state.pendingCheck ? "Stream ended, waiting for its report." : "The last send didn't go through. Trying again next hour.");
      case "minute":
        return next(minuteOf(now) < FIRST_MINUTE ? windowOpen(hour) : nextWindow, "Waiting a few minutes before sending.");
      case "watch":
        return none("Waiting for your partner to watch.");
      case "viewer":
        return none("Waiting for someone to watch your stream.");
      case "live":
        return next(Math.max(now, (liveSeenAt || now) + MIN_LIVE_MS), "Letting the stream run a bit first.");
      default:
        return next(now, cfg.addTimeResend && state.resentHour !== hour && canResend(me(), now) ? "Sending the saved report now, without stopping the stream." : "End Go Live and start it again now to send.");
    }
  }
  function firstSlot(now = Date.now()) {
    const hour = utcHour(now);
    const at = Math.max(now + MIN_LIVE_MS, windowOpen(hour));
    const late = utcHour(at) !== hour || minuteOf(at) > LAST_MINUTE;
    if (late || hourTaken(hour) || state.endedHour === hour && !canRetry(hour)) return windowOpen(hour + 1);
    return at;
  }
  var finishAt = (nextAt, sends) => sends > 1 ? windowOpen(utcHour(nextAt) + sends - 1) : nextAt;

  // src/addTime/index.ts
  var log12 = logger("addtime");
  var running2 = false;
  var announced = false;
  var isEnabled = () => {
    const job2 = currentJob();
    return running2 && job2 !== null && me() === job2.userId && cfg.unlocked && cfg.addTimeUnlocked;
  };
  function onRaised(props) {
    saveReport(props, me());
  }
  function onResult(row, ok3) {
    noteSendResult(ok3);
    noteResult(row, ok3);
  }
  function announce() {
    const job2 = currentJob();
    if (announced || !job2 || me() !== job2.userId) return;
    announced = true;
    notify2(`Continuing to add streaming time: ${hoursText(sentSeconds(job2))} of ${hoursText(job2.total)} h sent (${job2.sent.length} of ${sendsTotal(job2)}).`);
  }
  function startAddTime() {
    if (running2) return;
    running2 = true;
    announced = false;
    setPluginRunning(true);
    configureRaiser({
      whyNot: () => isEnabled() ? farmWhy() : "no job is running on this account",
      onRaised,
      claimSeconds,
      jobId,
      onStreamerReport: noteStreamerReport,
      onResult
    });
    setRaiser(raiseReport, settleClaim);
    loadLedger();
    loadReport();
    if (loadJob()) reconcileJob(ledgerRows());
    startScheduler(isEnabled);
    if (me()) announce();
    meChanged.on(announce);
    onCleanup(stopAddTime);
    log12.info("ready");
  }
  function stopAddTime() {
    if (!running2) return;
    running2 = false;
    setPluginRunning(false);
    stopScheduler();
    configureRaiser({ ...idleRaiserHooks, onResult: noteResult });
    setRaiser(null, settleClaim);
  }

  // src/freeNotice.ts
  var log13 = logger("free-notice");
  var SEEN_KEY = "notice.free";
  var AUTHOR = "nolifepops";
  var ORIGINAL_REPO = "https://github.com/LostMorality/cordmuffin";
  var SHOW_AFTER_MS = 8e3;
  var PORT_REPO = "https://github.com/YOUR-USER/StreamIdler".includes("YOUR-USER") ? "" : "https://github.com/YOUR-USER/StreamIdler";
  var OFFICIAL_REPO = PORT_REPO || ORIGINAL_REPO;
  function freeNoticeText() {
    return [
      `StreamIdler is free and open source (GPL-3.0). This is a Sunbird port of cordmuffin's StreamIdler, which ${AUTHOR} makes on Discord. It has never been sold.`,
      "If you paid anyone for it, you were scammed. Report the seller to Discord and ask your bank or payment app for your money back.",
      "Only download it from its official GitHub page. Copies from anywhere else can hide a token stealer.",
      PORT_REPO ? `This port: ${PORT_REPO}
The original: ${ORIGINAL_REPO}` : `The original: ${ORIGINAL_REPO}`
    ].join("\n\n");
  }
  function openOfficial() {
    try {
      if (typeof phoenix.ui.openUrl === "function") {
        phoenix.ui.openUrl(OFFICIAL_REPO);
        return;
      }
    } catch (e) {
      log13.warn("couldn't open the link:", errorText(e));
    }
    try {
      phoenix.ui.copy(OFFICIAL_REPO);
      phoenix.ui.toast("Link copied");
    } catch (e) {
      log13.warn("couldn't copy the link:", errorText(e));
    }
  }
  var open = false;
  async function showFreeNotice() {
    if (open) return false;
    open = true;
    try {
      const picked = await phoenix.ui.choose({ title: "StreamIdler is free", message: freeNoticeText(), options: ["I understand", "Official GitHub"] });
      save(SEEN_KEY, true);
      if (picked === 1) openOfficial();
      return true;
    } catch (e) {
      log13.warn("couldn't show the free notice:", errorText(e));
      return false;
    } finally {
      open = false;
    }
  }
  function startFreeNotice() {
    if (load(SEEN_KEY, false, (v) => v === true)) return;
    after(SHOW_AFTER_MS, showFreeNotice, "free notice");
  }

  // src/tracking.ts
  var log14 = logger("tracking");
  var USAGE = "usage_statistics";
  var PERSONALIZE = "personalization";
  var CONSENT_URL = "/users/@me/consent";
  var STREAMING_BADGE = 19;
  var RETRY_MS = MINUTE;
  var BADGE_EVERY_MS = HOUR_MS;
  var CONSENTS_EVERY_MS = HOUR_MS;
  var SILENT_AFTER_MS = 15 * MINUTE;
  var MAX_REPORTS = 15;
  var usageData = null;
  var personalized = null;
  var consentsFor = "";
  var consentsAt = 0;
  var consentsTriedAt = 0;
  var consentsBusy = null;
  var badgeLabel = "";
  var badgeFor = "";
  var badgeAt = 0;
  var badgeMissing = false;
  var badgeFails = 0;
  var badgeBusy = null;
  var reports = [];
  var ok2 = (status2) => status2 >= 200 && status2 < 300;
  function consentFlag(body, key) {
    const entry = body[key];
    return isRecord(entry) && typeof entry.consented === "boolean" ? entry.consented : null;
  }
  function readConsents(body) {
    if (!isRecord(body)) return false;
    const usage = consentFlag(body, USAGE);
    const personal = consentFlag(body, PERSONALIZE);
    if (usage === null && personal === null) return false;
    usageData = usage;
    personalized = personal;
    consentsFor = me();
    consentsAt = Date.now();
    return true;
  }
  function loadConsents(force = false) {
    const id = me();
    const now = Date.now();
    if (!id) return Promise.resolve(false);
    if (!force && consentsFor === id && now - consentsAt < CONSENTS_EVERY_MS) return Promise.resolve(true);
    if (consentsBusy) return consentsBusy;
    if (!force && now - consentsTriedAt < RETRY_MS) return Promise.resolve(false);
    consentsTriedAt = now;
    consentsBusy = (async () => {
      try {
        const res = await phoenix.discord.get(CONSENT_URL);
        if (!res.ok) return false;
        return readConsents(res.json());
      } catch (e) {
        log14.warn("couldn't read the privacy settings:", errorText(e));
        return false;
      } finally {
        consentsBusy = null;
      }
    })();
    return consentsBusy;
  }
  async function allowTracking() {
    const known = await loadConsents(true);
    if (!known) return { changed: [], ok: false, error: "couldn't read your current privacy settings" };
    const grant = [...usageData === true ? [] : [USAGE], ...personalized === true ? [] : [PERSONALIZE]];
    if (grant.length === 0) return { changed: [], ok: true };
    try {
      const res = await phoenix.discord.post(CONSENT_URL, { grant, revoke: [] });
      if (!res.ok) return { changed: [], ok: false, error: `Discord answered ${res.status}` };
      try {
        if (!readConsents(res.json())) await loadConsents(true);
      } catch {
        await loadConsents(true);
      }
      return { changed: grant, ok: true };
    } catch (e) {
      return { changed: [], ok: false, error: errorText(e) };
    }
  }
  function refreshBadge(force = false) {
    const id = me();
    if (!id) return Promise.resolve(false);
    if (!force && id === badgeFor && Date.now() - badgeAt < BADGE_EVERY_MS) return Promise.resolve(true);
    if (badgeBusy) return badgeBusy;
    if (id !== badgeFor) {
      badgeLabel = "";
      badgeMissing = false;
      badgeFails = 0;
    }
    badgeAt = Date.now();
    badgeFor = id;
    badgeBusy = (async () => {
      try {
        const res = await phoenix.discord.get(`/users/${id}/badges`);
        if (!res.ok) throw new Error(`status ${res.status}`);
        const body = res.json();
        const list = isRecord(body) && Array.isArray(body.badges) ? body.badges : Array.isArray(body) ? body : null;
        if (badgeFor !== id) return false;
        const badge = list ? list.find((b) => isRecord(b) && b.badge_id === STREAMING_BADGE) : void 0;
        badgeLabel = isRecord(badge) && typeof badge.info_label === "string" ? badge.info_label : "";
        badgeMissing = list !== null && !badge;
        badgeFails = 0;
        return true;
      } catch (e) {
        if (badgeFor === id) badgeAt = Date.now() - BADGE_EVERY_MS + Math.min(60, 5 * 2 ** badgeFails++) * MINUTE;
        log14.warn("couldn't read the Streaming badge:", errorText(e));
        return false;
      } finally {
        badgeBusy = null;
      }
    })();
    return badgeBusy;
  }
  var streamingBadgeLabel = () => me() && me() === badgeFor ? badgeLabel : "";
  function state2() {
    const mine = me() !== "" && me() === consentsFor;
    return {
      usageData: mine ? usageData : null,
      personalized: mine ? personalized : null,
      consentsAt: mine ? consentsAt : 0,
      badgeLabel: streamingBadgeLabel(),
      badgeMissing: badgeMissing && badgeFor === me(),
      badgeUnreadable: badgeFails >= 3 && badgeFor === me(),
      badgeAt,
      reports
    };
  }
  function record(row) {
    reports = [...reports, row].slice(-MAX_REPORTS);
  }
  function problems(now = Date.now()) {
    const out = [];
    const t = state2();
    if (t.usageData === false) out.push('"Use data to improve Discord" is off in your privacy settings.');
    if (t.personalized === false) out.push(`"Use data to personalize my Discord experience" is off. Discord's badge article asks for it.`);
    const s = stats();
    const watched = s.startedAt > 0 ? now - s.startedAt : 0;
    if (watched >= SILENT_AFTER_MS) {
      if (s.requests === 0) {
        out.push(`No analytics request has gone out in ${ago(s.startedAt, now).replace(" ago", "")}. Sunbird's bundled No Telemetry plugin drops them and is on by default; turn it off in Sunbird's settings to let reports out.`);
      } else if (s.answers === 0) {
        out.push("Analytics requests go out but Discord has not answered any. Something may be dropping them (the bundled No Telemetry plugin, or another blocker).");
      } else if (!alive2(now)) {
        out.push(`The last analytics answer was ${ago(s.lastOkAt || s.lastAnswerAt, now)}, so reports may not be getting through.`);
      }
    }
    const last = [...reports].reverse().find((r) => r.participant === "streamer");
    if (last && last.status !== "pending" && last.status !== "unconfirmed" && !ok2(last.status)) {
      out.push(`The last stream report you sent was answered with ${last.status}.`);
    }
    if (last && last.status === "unconfirmed") out.push("The last stream report went out but no answer was seen, so it may have been dropped.");
    return out;
  }
  function start4() {
    streamEnds.on((report) => {
      const duration = num(report.props.duration, NaN);
      const viewers = num(report.props.max_viewers, NaN);
      record({
        at: report.at,
        participant: report.participant,
        duration: Number.isFinite(duration) ? duration : null,
        viewers: Number.isFinite(viewers) ? viewers : null,
        claimed: report.claimed,
        status: "pending"
      });
    });
    reportAnswers.on(({ report, status: status2 }) => {
      const result = status2 === 0 ? "unconfirmed" : status2;
      reports = reports.map((r) => r.at === report.at && r.participant === report.participant && r.status === "pending" ? { ...r, status: result } : r);
    });
    every(MINUTE, () => {
      if (!cfg.unlocked || !me()) return;
      void loadConsents();
      void refreshBadge();
    }, "tracking");
  }

  // src/ui.ts
  var log15 = logger("ui");
  function statusOf(s) {
    if (s === "pending") return "waiting for Discord's answer";
    if (s === "unconfirmed") return "no answer seen, counted";
    if (s === "failed") return "failed";
    return `answered ${s}`;
  }
  function jobLines(now = Date.now()) {
    const job2 = currentJob();
    if (!job2) {
      return [cfg.addTimeUnlocked && cfg.unlocked ? "Add Streaming Time: no job running." : "Add Streaming Time: off."];
    }
    const lines = [`Add Streaming Time: ${hoursText(sentSeconds(job2))} of ${hoursText(job2.total)} h sent (${job2.sent.length} of ${sendsTotal(job2)} sends)`];
    const p = plan(now);
    lines.push(`  ${p.note}`);
    const left = sendsLeft(job2);
    if (left > 0) {
      const next = p.nextEndAt ?? firstSlot(now);
      lines.push(`  Next send around ${formatClock(next)}${left > 1 ? `, all done around ${formatClock(finishAt(next, left))}` : ""}.`);
    }
    if (me() !== job2.userId) lines.push("  The job belongs to another account, so nothing happens on this one.");
    return lines;
  }
  function restartLines(now) {
    const p = restartPrompt(now);
    return p.show ? [`  ${p.remindAt ? "" : "Restart needed. "}${p.text}`] : [];
  }
  function farmLines(now) {
    const f = status(now);
    const friends = friendsMode();
    const label = friends ? "Friends" : "Farm";
    const lines = [];
    switch (f.phase) {
      case "off":
        lines.push(`${label}: off. ${f.reason}.`);
        break;
      case "idle":
        lines.push(`${label}: no Go Live running.`);
        break;
      case "waiting":
        lines.push(`${label}: Go Live is up but not counting: ${f.reason}.`);
        break;
      default:
        lines.push(friends ? `Friends: counting (${f.watching === true ? "someone is watching" : "someone is in the call"}).` : `Farm: counting (your partner ${f.watching === true ? "is watching" : "is in the call"}).`);
    }
    if (f.stream) {
      lines.push(`  Go Live since ${formatClock(f.stream.startedAt)} (${formatDuration(now - f.stream.startedAt)}).`);
      if (f.crowded) lines.push("  Someone besides you and your partner is in the call or watching, so Add Streaming Time won't touch this stream.");
      if (!f.viewersKnown) lines.push(`  This build doesn't say who watches, so "watching" is only guessed from who is in the call.`);
    }
    if (friends) lines.push(...restartLines(now));
    lines.push(`  Counted: ${formatDuration(f.sessionMs)} this stream, ${formatDuration(f.watchedSinceReport)} not reported yet, ${formatDuration(f.totalMs)} in total on this account.`);
    const every2 = reportEveryMs();
    if (!cfg.reminders || every2 === 0) lines.push("  Restart reminders are off.");
    else if (f.nextReportMs !== null) lines.push(`  Next restart reminder in ${formatDuration(f.nextReportMs)}.`);
    return lines;
  }
  function reportLines(now) {
    const t = state2();
    const lines = [];
    const recent = t.reports.slice(-3).reverse();
    if (recent.length === 0) lines.push("Reports: none seen since StreamIdler started.");
    for (const r of recent) {
      const len = r.duration === null ? "?" : formatDuration(r.duration * 1e3);
      const sent = r.claimed !== null ? `, sent as ${formatDuration(r.claimed * 1e3)}` : "";
      lines.push(`Report ${ago(r.at, now)}: ${r.participant === "streamer" ? "you streamed" : r.participant || "stream"} ${len}${sent}, ${r.viewers ?? "?"} viewers, ${r.status === "pending" ? "waiting for Discord's answer" : r.status === "unconfirmed" ? "no answer seen" : `answered ${r.status}`}.`);
    }
    return lines;
  }
  function statusLines(now = Date.now()) {
    const lines = [...farmLines(now), ...reportLines(now)];
    const t = state2();
    lines.push(t.badgeLabel ? `Badge: ${t.badgeLabel}` : t.badgeMissing ? "Badge: this account has no Streaming badge yet." : "Badge: not checked yet (press Check).");
    const s = stats();
    lines.push(`Analytics: ${s.requests} requests seen, ${s.answers} answered${alive2(now) ? "" : ", none answered lately"}.`);
    const problems2 = problems(now);
    for (const p of problems2) lines.push(`Problem: ${p}`);
    lines.push(...jobLines(now));
    return lines;
  }
  var statusText = (now = Date.now()) => statusLines(now).join("\n");
  function probeLines() {
    const lines = ["Hooks this Phoenix build offered:"];
    for (const name of EVENTS) lines.push(`  ${name}: ${hooked[name] ? "yes" : "no"}`);
    let handles = "";
    try {
      handles = Object.keys(phoenix.gateway).filter((k) => /stream|voice|call|rtc|science/i.test(k)).sort().join(", ");
    } catch {
    }
    lines.push(`Gateway handles that look relevant: ${handles || "none listed"}`);
    const s = stats();
    lines.push(`Analytics: ${s.requests} requests, ${s.answers} answers, last status ${s.lastStatus || "none"}, token seen: ${s.envelope ? "yes" : "no"}.`);
    const types2 = seenTypes();
    if (types2.length === 0) lines.push('Event types: none recorded. Turn on "Log analytics event names" and use Discord for a while.');
    else {
      lines.push("Event types seen (names only):");
      for (const t of types2.slice(0, 25)) lines.push(`  ${t.type} x${t.count}`);
    }
    return lines;
  }
  function logLines() {
    const rows2 = [...ledgerRows()].reverse().slice(0, 20);
    if (rows2.length === 0) return ["No sends yet."];
    return rows2.map((r) => `${formatClock(r.sentAt)}: real ${formatDuration(r.real * 1e3)} -> sent ${hoursText(r.claimed)} h, ${r.viewers} viewer${r.viewers === 1 ? "" : "s"}, ${statusOf(r.status)}`);
  }
  async function sheet(title, text, options) {
    try {
      return await phoenix.ui.showSheet({ title, text, options });
    } catch (e) {
      log15.warn("couldn't show a sheet:", errorText(e));
      notify(text, title);
      return -1;
    }
  }
  async function confirm(title, message, yes) {
    try {
      return await phoenix.ui.choose({ title, message, options: [yes, "Cancel"] }) === 0;
    } catch (e) {
      log15.warn("couldn't ask:", errorText(e));
      return false;
    }
  }
  function jobChoice() {
    if (currentJob()) return { label: "Stop job", run: stopJobFlow };
    if (!cfg.unlocked || !cfg.addTimeUnlocked) return null;
    const hours = jobHours();
    return { label: Number.isFinite(hours) ? `Start job (${hours} h)` : "Start job", run: () => startJobFlow() };
  }
  var STATUS_ROUNDS = 6;
  async function showStatus() {
    for (let round = 0; round < STATUS_ROUNDS; round++) {
      const job2 = jobChoice();
      const picked = await sheet("StreamIdler", statusText(), job2 ? ["Check tracking and badge", job2.label] : ["Check tracking and badge"]);
      if (picked === 0) return runCheck();
      if (picked !== 1 || !job2) return;
      await job2.run();
    }
  }
  async function runCheck() {
    const [consents, badge] = await Promise.all([loadConsents(true), refreshBadge(true)]);
    const t = state2();
    const lines = [];
    lines.push(consents ? `Privacy: "Use data to improve Discord" is ${t.usageData === null ? "unknown" : t.usageData ? "on" : "off"}, "Use data to personalize my Discord experience" is ${t.personalized === null ? "unknown" : t.personalized ? "on" : "off"}.` : "Privacy: couldn't read your privacy settings right now.");
    lines.push(badge ? t.badgeLabel ? `Badge: ${t.badgeLabel}` : t.badgeMissing ? "Badge: this account has no Streaming badge yet." : "Badge: Discord gave no label for it." : "Badge: couldn't read it right now.");
    const problems2 = problems();
    lines.push(problems2.length ? "" : "Nothing found that would hold the hours back. That doesn't prove they are being counted.");
    for (const p of problems2) lines.push(`Problem: ${p}`);
    const fixable = t.usageData === false || t.personalized === false;
    const picked = await sheet("Tracking check", lines.join("\n").trim(), fixable ? ["Allow tracking for the badge"] : void 0);
    if (picked === 0) await runAllow();
  }
  async function runAllow() {
    const yes = await confirm(
      "Turn on tracking for this account?",
      `This changes your Discord privacy settings: it turns on "Use data to improve Discord" and "Use data to personalize my Discord experience". Discord's badge article asks for them. You can turn them off again in User Settings, Data & Privacy.`,
      "Turn on"
    );
    if (!yes) return;
    const result = await allowTracking();
    if (!result.ok) notify(`Couldn't change your privacy settings: ${result.error ?? "unknown error"}.`);
    else if (result.changed.length === 0) notify("Both privacy settings were already on.");
    else notify("Privacy settings are on for this account.");
  }
  async function showLog() {
    await sheet("Add Streaming Time log", logLines().join("\n"));
  }
  async function showProbe() {
    await sheet("StreamIdler probe", probeLines().join("\n"));
  }
  function jobHours(hours) {
    const wanted = typeof hours === "number" && Number.isFinite(hours) ? hours : cfg.addTimeHours;
    return Math.round(clamp(wanted, MIN_HOURS, MAX_HOURS));
  }
  function startJobFlow(hours) {
    const h = jobHours(hours);
    return (async () => {
      const total = h * 3600;
      const why = whyNotStart(total);
      if (why) {
        notify(why, "Add Streaming Time");
        return why;
      }
      const sends = splitSends(total).count;
      const yes = await confirm(
        "Start Add Streaming Time?",
        `This raises your own stream reports to add ${h} hours in ${sends} send${sends === 1 ? "" : "s"}. That is not what happened, and Discord can warn or ban accounts for it.${cfg.addTimeFriends ? " In Friends mode that includes any Go Live of yours that someone watches while the job runs." : ""} Continue?`,
        "Start"
      );
      if (!yes) return "cancelled";
      if (!startJob(total)) {
        const again = whyNotStart(total) || "it couldn't start";
        notify(again, "Add Streaming Time");
        return again;
      }
      const slot = firstSlot();
      const where = cfg.addTimeFriends ? "Go Live in a call with someone watching" : "Go Live to your partner";
      notify(`Job started: ${h} hours in ${sends} send${sends === 1 ? "" : "s"}. ${where} and end it between minutes 4 and 53 of an hour. The first send can go out around ${formatClock(slot)}.`, "Add Streaming Time");
      return "";
    })();
  }
  function stopJobFlow() {
    if (!currentJob()) notify("No job is running.", "Add Streaming Time");
    else stopJob();
  }
  function clearLogFlow() {
    clearLedger();
    notify("Send log cleared. This and the previous hour stay.", "Add Streaming Time");
  }
  function resetCountersFlow() {
    resetCounters();
    notify("Counters reset for this account.");
  }
  var REMIND_CHOICES = [
    { label: "In 15 minutes", minutes: 15 },
    { label: "In 30 minutes", minutes: 30 },
    { label: "In 1 hour", minutes: 60 },
    { label: "In 2 hours", minutes: 120 }
  ];
  function remindResult(minutes) {
    return remindLater(minutes) || `Reminder set for ${formatClock(Date.now() + Math.round(minutes) * MINUTE)}. Then end Go Live and start it again.`;
  }
  var dismissResult = () => dismissPrompt() || "Restart prompt hidden until your next Go Live.";
  var cancelReminderResult = () => cancelReminder() || "Reminder cancelled.";
  function restartStatus(now = Date.now()) {
    const why = whyNoPrompt();
    if (why) return why;
    const p = restartPrompt(now);
    return p.show ? `${p.remindAt ? "" : "Restart needed. "}${p.text}` : "No restart is needed right now.";
  }
  async function remindMenu() {
    const picked = await sheet("Remind me to restart", "When should StreamIdler remind you to end Go Live and start it again?", REMIND_CHOICES.map((c) => c.label));
    const choice = REMIND_CHOICES[picked];
    if (choice) notify(remindResult(choice.minutes), "Add Streaming Time");
  }
  function wrap(text, width = 36) {
    const lines = [];
    let line = "";
    for (const word of text.split(/\s+/).filter(Boolean)) {
      if (line && line.length + 1 + word.length > width) {
        lines.push(line);
        line = word;
      } else {
        line = line ? `${line} ${word}` : word;
      }
    }
    if (line) lines.push(line);
    return lines;
  }
  function panelFor(now) {
    const f = status(now);
    const job2 = currentJob();
    if ((f.phase === "off" || f.phase === "idle") && !job2) return null;
    const every2 = reportEveryMs();
    const prompt = restartPrompt(now);
    const sub = [];
    if (f.phase === "counting") sub.push(`${formatDuration(f.watchedSinceReport)} not reported yet`);
    else if (f.phase === "waiting") sub.push(f.reason);
    if (job2) sub.push(`Job: ${hoursText(sentSeconds(job2))} of ${hoursText(job2.total)} h`);
    if (prompt.show) sub.push(...wrap(prompt.text));
    const status2 = { label: "Status", onPress: () => void showStatus() };
    const buttons = !prompt.show ? [status2, { label: "Check", onPress: () => void runCheck() }] : prompt.remindAt ? [{ label: "Cancel reminder", onPress: () => notify(cancelReminderResult(), "Add Streaming Time") }, status2] : [
      { label: "Remind me later", onPress: () => void remindMenu() },
      { label: "Dismiss", onPress: () => notify(dismissResult(), "Add Streaming Time") },
      status2
    ];
    return {
      title: prompt.show ? prompt.remindAt ? "StreamIdler: reminder set" : "StreamIdler: restart needed" : f.phase === "counting" ? "StreamIdler: counting" : f.phase === "waiting" ? "StreamIdler: waiting" : "StreamIdler",
      subtitle: sub.join("\n") || void 0,
      progress: every2 > 0 && f.live ? { value: clamp(f.watchedSinceReport / every2, 0, 1), start: formatDuration(f.watchedSinceReport), end: formatDuration(every2) } : void 0,
      buttons
    };
  }
  function startUi() {
    try {
      const handle = phoenix.ui.addUserPanel(panelFor(Date.now()) ?? { title: "StreamIdler" });
      if (!panelFor(Date.now())) handle.update(null);
      onCleanup(() => handle());
      every(5e3, () => handle.update(panelFor(Date.now())), "panel");
    } catch (e) {
      log15.info("no user panel here:", errorText(e));
    }
    try {
      const remove = phoenix.ui.addHeaderButton({
        icon: "res://ic_mana_video",
        label: "StreamIdler",
        onPress: () => void showStatus()
      });
      onCleanup(() => remove());
    } catch (e) {
      log15.info("no header button here:", errorText(e));
    }
  }

  // src/commands.ts
  var log16 = logger("commands");
  var words = (args) => args.trim().toLowerCase().split(/\s+/).filter(Boolean);
  function route(args, ctx) {
    return ctx.subcommand && ctx.subcommand.length > 0 ? ctx.subcommand.map((s) => s.toLowerCase()) : words(args);
  }
  function hoursFrom(args, ctx) {
    const opt = ctx.options?.hours;
    if (typeof opt === "number") return opt;
    const last = words(args).pop();
    const n = last === void 0 ? NaN : Number(last);
    return Number.isFinite(n) ? n : void 0;
  }
  function minutesFrom(args, ctx) {
    const opt = ctx.options?.minutes;
    if (typeof opt === "number") return opt;
    const last = words(args).pop();
    const n = last === void 0 ? NaN : Number(last);
    return Number.isFinite(n) ? n : 30;
  }
  var HELP = [
    "/streamidler status: what StreamIdler sees",
    "/streamidler check: read your privacy settings and Streaming badge",
    "/streamidler fix: turn on the privacy settings the badge needs (asks first)",
    "/streamidler probe: which hooks this Phoenix offers",
    "/streamidler log: the Add Streaming Time send log",
    "/streamidler addtime start [hours] | stop | status | clear",
    "/streamidler restart [later [minutes] | dismiss | cancel]: Friends mode, when your stream needs ending and starting again",
    "/streamidler about: that StreamIdler is free, who makes it and where its official page is"
  ];
  async function run(args, ctx) {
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
        ctx.reply(await badgeText() || "No badge label yet. Run /streamidler check.");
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
  async function badgeText() {
    await refreshBadge(true);
    const state3 = state2();
    return state3.badgeLabel ? `Badge: ${state3.badgeLabel}` : state3.badgeMissing ? "This account has no Streaming badge yet." : "";
  }
  function registerCommands() {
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
            log16.error("command failed:", errorText(e));
            ctx.reply(`That didn't work: ${errorText(e)}`);
          }
        }
      });
      onCleanup(() => remove());
    } catch (e) {
      log16.warn("couldn't register /streamidler:", errorText(e));
    }
  }

  // src/index.ts
  var log17 = logger("main");
  function safely(name, fn) {
    try {
      fn();
    } catch (e) {
      log17.error(`${name} failed to start:`, errorText(e));
    }
  }
  function main() {
    log17.info("starting");
    Object.assign(actions, {
      partnerChanged: (value) => {
        const id = snowflake(value);
        if (value.trim() && !id) notify("That doesn't look like a user ID. It is 17 to 20 digits.");
        else if (id && id === me()) notify("That is this account's own ID. Use your second account's ID instead.");
        tick();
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
    safely("calls", start);
    safely("analytics watch", start2);
    safely("tracking", start4);
    safely("farm", start3);
    safely("add streaming time", startAddTime);
    safely("commands", registerCommands);
    safely("ui", startUi);
    safely("free notice", startFreeNotice);
    phoenix.onUnload(() => {
      log17.info("unloading");
      shutdown();
    });
    log17.info(`ready. partner ${partnerId() ? "set" : "not set"}, risk ${cfg.unlocked ? "accepted" : "not accepted yet"}, hooks: ${Object.entries(hooked).filter(([, v]) => v).map(([k]) => k).join(", ") || "none"}`);
  }
  main();
})();
