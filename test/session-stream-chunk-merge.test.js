var test = require("node:test");
var assert = require("node:assert");
var fs = require("node:fs");
var os = require("node:os");
var path = require("node:path");

var createSessionManager = require("../lib/sessions").createSessionManager;

function setup() {
  var root = fs.mkdtempSync(path.join(os.tmpdir(), "clay-chunks-"));
  var live = [];
  var opts = {
    cwd: path.join(root, "project"),
    sessionsBase: path.join(root, "sessions"),
    cliSessionsDir: path.join(root, "cli"),
    send: function (m) { live.push(m); },
  };
  fs.mkdirSync(opts.cwd, { recursive: true });
  createSessionManager(opts); // creates the encoded sessions dir
  var dir = path.join(opts.sessionsBase, fs.readdirSync(opts.sessionsBase)[0]);
  return { root: root, opts: opts, dir: dir, live: live };
}

function writeRecord(dir, name, meta, entries) {
  fs.writeFileSync(path.join(dir, name + ".jsonl"), [JSON.stringify(meta)].concat(entries.map(function (e) { return JSON.stringify(e); })).join("\n") + "\n");
}

function text(history, type) {
  var out = "";
  for (var i = 0; i < history.length; i++) if (history[i].type === type) out += history[i].text;
  return out;
}

var META = { type: "meta", localId: 1, cliSessionId: "cli-1", sessionOriginId: "origin-1", title: "t", createdAt: 1 };

test("loading merges consecutive stream chunks, keeps text and message indexes, rewrites once", function () {
  var env = setup();
  try {
    var entries = [
      { type: "user_message", text: "hi", _ts: 1 },
      { type: "message_uuid", uuid: "u1", messageType: "user", _ts: 2 },
      { type: "thinking_delta", text: "th", _ts: 3 }, { type: "thinking_delta", text: "ink", _ts: 4 },
      { type: "delta", text: "Hel", _ts: 5 }, { type: "delta", text: "lo ", _ts: 6 }, { type: "delta", text: "world", _ts: 7 },
      { type: "message_uuid", uuid: "a1", messageType: "assistant", _ts: 8 },
      { type: "tool_start", id: "t1", name: "Bash", _ts: 9 },
      { type: "delta", text: "after", _ts: 10 },
      { type: "delta", text: "x", extra: 1, _ts: 11 }, // not a plain chunk: kept separate
    ];
    writeRecord(env.dir, "cli-1", META, entries);
    var sm = createSessionManager(env.opts);
    var s = sm.sessions.get(1) || [...sm.sessions.values()][0];
    var types = Array.from(s.history, function (e) { return e.type; });
    assert.deepStrictEqual(types, ["user_message", "message_uuid", "thinking_delta", "delta", "message_uuid", "tool_start", "delta", "delta"]);
    assert.strictEqual(text(s.history, "delta"), "Hello worldafterx");
    assert.strictEqual(text(s.history, "thinking_delta"), "think");
    assert.strictEqual(s.history[2]._ts, 3, "merged chunk keeps the first timestamp");
    assert.deepStrictEqual(s.messageUUIDs.map(function (m) { return [m.uuid, m.historyIndex]; }), [["u1", 1], ["a1", 4]]);
    assert.strictEqual(s.history[s.messageUUIDs[1].historyIndex].uuid, "a1", "index points at the uuid entry");
    var rawLines = fs.readFileSync(path.join(env.dir, "cli-1.jsonl"), "utf8").trim().split("\n").length;
    assert.strictEqual(rawLines, 1 + entries.length, "no synchronous rewrite during load");
    return new Promise(function (resolve) { setTimeout(resolve, 3300); }).then(function () {
      var onDisk = fs.readFileSync(path.join(env.dir, "cli-1.jsonl"), "utf8").trim().split("\n");
      assert.strictEqual(onDisk.length, 1 + s.history.length, "record rewritten in merged form after startup");
    });
  } finally { setTimeout(function () { fs.rmSync(env.root, { recursive: true, force: true }); }, 3600); }
});

test("recording merges chunks in history but still sends every chunk live; save + reload round-trips", function () {
  var env = setup();
  try {
    writeRecord(env.dir, "cli-1", META, [{ type: "user_message", text: "q", _ts: 1 }]);
    var sm = createSessionManager(env.opts);
    var s = [...sm.sessions.values()][0];
    env.live.length = 0;
    ["a", "b", "c"].forEach(function (t) { sm.sendAndRecord(s, { type: "delta", text: t }); });
    sm.sendAndRecord(s, { type: "thinking_delta", text: "x" });
    sm.sendAndRecord(s, { type: "thinking_delta", text: "y" });
    sm.sendAndRecord(s, { type: "done" });
    assert.deepStrictEqual(Array.from(s.history, function (e) { return e.type; }), ["user_message", "delta", "thinking_delta", "done"]);
    assert.strictEqual(s.history[1].text, "abc");
    assert.strictEqual(s.history[2].text, "xy");
    var liveChunks = env.live.filter(function (m) { return m.type === "delta" || m.type === "thinking_delta"; }).map(function (m) { return m.text; });
    assert.deepStrictEqual(liveChunks, ["a", "b", "c", "x", "y"], "clients still get every chunk");
    assert.strictEqual(sm.saveSessionFile(s), true);
    var before = Array.from(s.history, function (e) { return JSON.stringify(e); });
    var sm2 = createSessionManager(env.opts);
    var s2 = [...sm2.sessions.values()][0];
    assert.deepStrictEqual(Array.from(s2.history, function (e) { return JSON.stringify(e); }), before, "reload equals memory");
  } finally { fs.rmSync(env.root, { recursive: true, force: true }); }
});

test("a crash before the next full save still reloads to the same merged history", function () {
  var env = setup();
  try {
    writeRecord(env.dir, "cli-1", META, [{ type: "user_message", text: "q", _ts: 1 }]);
    var sm = createSessionManager(env.opts);
    var s = [...sm.sessions.values()][0];
    ["a", "b", "c"].forEach(function (t) { sm.sendAndRecord(s, { type: "delta", text: t, _ts: 5 }); });
    var memory = Array.from(s.history, function (e) { return JSON.stringify(e); });
    // no saveSessionFile: the file holds the raw appended chunks
    var sm2 = createSessionManager(env.opts);
    var s2 = [...sm2.sessions.values()][0];
    assert.deepStrictEqual(Array.from(s2.history, function (e) { return JSON.stringify(e); }), memory);
  } finally { fs.rmSync(env.root, { recursive: true, force: true }); }
});

test("chunks merge only up to the limit", function () {
  var env = setup();
  try {
    writeRecord(env.dir, "cli-1", META, [{ type: "user_message", text: "q", _ts: 1 }]);
    var sm = createSessionManager(env.opts);
    var s = [...sm.sessions.values()][0];
    var chunk = "x".repeat(1000);
    for (var i = 0; i < 10; i++) sm.sendAndRecord(s, { type: "delta", text: chunk });
    var deltas = Array.from(s.history).filter(function (e) { return e.type === "delta"; });
    assert.ok(deltas.length >= 2, "split once the limit is reached");
    assert.ok(deltas.every(function (d) { return d.text.length <= 4096 + 1000; }));
    assert.strictEqual(deltas.map(function (d) { return d.text; }).join(""), chunk.repeat(10));
  } finally { fs.rmSync(env.root, { recursive: true, force: true }); }
});

test("sessions with digest checkpoints are never reindexed", function () {
  var env = setup();
  try {
    var entries = [
      { type: "delta", text: "a", _ts: 1 }, { type: "delta", text: "b", _ts: 2 },
      { type: "digest_checkpoint", cursor: { historyIndex: 1, textOffset: 0 }, _ts: 3 },
      { type: "delta", text: "c", _ts: 4 },
    ];
    writeRecord(env.dir, "cli-1", META, entries);
    var sm = createSessionManager(env.opts);
    var s = [...sm.sessions.values()][0];
    assert.strictEqual(s.history.length, 4, "unchanged on load");
    sm.sendAndRecord(s, { type: "delta", text: "d" });
    assert.strictEqual(s.history.length, 5, "no merge at record time either");
  } finally { fs.rmSync(env.root, { recursive: true, force: true }); }
});
