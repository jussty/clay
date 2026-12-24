var test = require("node:test");
var assert = require("node:assert");
var fs = require("node:fs");
var path = require("node:path");

var history = require("../lib/session-history");

function legacy(session) {
  var out = [];
  for (var i = 0; i < session.history.length; i++) out.push(JSON.stringify(session.history[i]));
  return out;
}

function fresh(entries) {
  var session = { localId: 1, history: entries || [] };
  history.attachSessionHistory(session);
  return session;
}

test("cached entry lines equal per-entry JSON.stringify of the history views", function () {
  var s = fresh([{ type: "user_message", text: "hallo äöü 🙂", nested: { a: [1, 2, { b: null }] } }, "plain", 42, null]);
  assert.deepStrictEqual(history.serializedEntries(s), legacy(s));
  assert.deepStrictEqual(history.serializedEntries(s), legacy(s), "second call (cache hit) identical");
});

test("the cache follows append, update, truncate, replace and push/pop", function () {
  var s = fresh([{ type: "a", n: 1 }, { type: "b", n: 2 }]);
  history.serializedEntries(s); // warm the cache
  history.append(s, { type: "c", n: 3 });
  assert.deepStrictEqual(history.serializedEntries(s), legacy(s), "append");
  history.update(s, 1, function (draft) { draft.n = 20; draft.extra = "x"; });
  assert.deepStrictEqual(history.serializedEntries(s), legacy(s), "update replaces the cached line");
  assert.match(history.serializedEntries(s)[1], /"n":20/);
  var ref = s.history[0];
  history.editRecord(ref, function (draft) { draft.n = 10; });
  assert.deepStrictEqual(history.serializedEntries(s), legacy(s), "editRecord");
  history.truncate(s, 2);
  assert.deepStrictEqual(history.serializedEntries(s), legacy(s), "truncate");
  s.history.push({ type: "d" });
  assert.deepStrictEqual(history.serializedEntries(s), legacy(s), "push via the view");
  s.history.pop();
  assert.deepStrictEqual(history.serializedEntries(s), legacy(s), "pop via the view");
  s.history = [{ type: "replaced", n: 99 }];
  assert.deepStrictEqual(history.serializedEntries(s), legacy(s), "replace");
});

test("frozen records shared between sessions serialize identically in both", function () {
  var a = fresh([{ type: "x", v: [1, 2] }]);
  var b = fresh([a.history[0]]); // own() reuses the frozen record
  assert.deepStrictEqual(history.serializedEntries(b), legacy(b));
  history.update(b, 0, function (d) { d.v.push(3); });
  assert.deepStrictEqual(history.serializedEntries(a), legacy(a), "a unaffected by b's edit");
  assert.deepStrictEqual(history.serializedEntries(b), legacy(b));
  assert.notStrictEqual(history.serializedEntries(a)[0], history.serializedEntries(b)[0]);
});

test("saveSessionFile writes the cached lines", function () {
  var src = fs.readFileSync(path.join(__dirname, "../lib/sessions.js"), "utf8");
  var fn = src.slice(src.indexOf("function saveSessionFile"), src.indexOf("function appendToSessionFile"));
  assert.match(fn, /sessionHistory\.serializedEntries\(session\)/);
  assert.doesNotMatch(fn, /lines\.push\(JSON\.stringify\(session\.history\[i\]\)\)/);
});
