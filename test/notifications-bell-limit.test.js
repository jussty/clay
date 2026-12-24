var test = require("node:test");
var assert = require("node:assert");
var fs = require("node:fs");
var os = require("node:os");
var path = require("node:path");

// Isolated CLAY_HOME so the module's notifications.json is a temp file.
var home = fs.mkdtempSync(path.join(os.tmpdir(), "clay-bell-"));
process.env.CLAY_HOME = home;
process.env.CLAY_NOTIFICATIONS_MAX = "5";
var config = require("../lib/config");
var NOTIF_FILE = path.join(config.CONFIG_DIR, "notifications.json");
var notificationsModule = require("../lib/project-notifications");

function socket(userId) {
  return { readyState: 1, _clayUser: userId ? { id: userId } : null, sent: [], send: function (m) { this.sent.push(JSON.parse(m)); } };
}

function attach(clients, extra) {
  return notificationsModule.attachNotifications(Object.assign({
    broadcastAll: function () {},
    pushModule: null,
    forEachClient: function (fn) { clients.forEach(fn); },
    canView: function () { return true; },
    getUsers: function () { return []; },
  }, extra || {}));
}

function reset(list) { fs.writeFileSync(NOTIF_FILE, JSON.stringify(list || [])); }

test.after(function () { fs.rmSync(home, { recursive: true, force: true }); });

test("the bell keeps at most MAX entries and evicts old response notices first", function () {
  reset();
  var ws = socket("u1");
  var nm = attach([ws]);
  nm.notify("permission_request", { slug: "p", sessionId: 1, title: "perm" });
  for (var i = 0; i < 8; i++) nm.notify("response_done", { slug: "p", sessionId: 2, title: "r" + i });
  nm.stopReminder();
  var stored = JSON.parse(fs.readFileSync(NOTIF_FILE, "utf8"));
  assert.strictEqual(stored.length, 5);
  assert.ok(stored.some(function (n) { return n.type === "permission_request"; }), "permission request survives");
  assert.deepStrictEqual(stored.filter(function (n) { return n.type === "response_done"; }).map(function (n) { return n.title; }), ["r7", "r6", "r5", "r4"]);
  var dismissed = ws.sent.filter(function (m) { return m.type === "notification_dismissed"; });
  assert.ok(dismissed.length >= 1, "clients are told about trimmed entries");
  assert.strictEqual(ws.sent[ws.sent.length - 1].unreadCount, 5);
});

test("an oversized bell on disk is trimmed at startup", function () {
  var old = [];
  for (var i = 0; i < 12; i++) old.push({ id: "n_" + i, type: "response_done", title: "t" + i, body: "", slug: "p", sessionId: 1, createdAt: i, meta: {} });
  reset(old);
  var nm = attach([]);
  nm.stopReminder();
  var stored = JSON.parse(fs.readFileSync(NOTIF_FILE, "utf8"));
  assert.deepStrictEqual(stored.map(function (n) { return n.id; }), ["n_0", "n_1", "n_2", "n_3", "n_4"], "newest-first order keeps the head");
});

test("opening a session clears only its response notices", function () {
  reset();
  var ws = socket("u1");
  var nm = attach([ws]);
  nm.notify("response_done", { slug: "p", sessionId: 7, title: "a" });
  nm.notify("response_done", { slug: "p", sessionId: 8, title: "b" });
  nm.notify("permission_request", { slug: "p", sessionId: 7, title: "c" });
  assert.strictEqual(nm.clearSessionResponses("p", 7, ws), 1);
  nm.stopReminder();
  var stored = JSON.parse(fs.readFileSync(NOTIF_FILE, "utf8"));
  assert.deepStrictEqual(stored.map(function (n) { return n.title; }).sort(), ["b", "c"]);
  assert.strictEqual(nm.clearSessionResponses("p", 7, ws), 0, "idempotent");
});

test("projections are stable and unreadCount is per account", function () {
  reset();
  var a1 = socket("a"), a2 = socket("a"), b = socket("b");
  var calls = 0;
  var nm = attach([a1, a2, b], { canView: function (ws, n) { calls++; return ws._clayUser.id === "a" || n.title !== "secret"; } });
  nm.notify("response_done", { slug: "p", sessionId: 1, title: "secret" });
  nm.notify("response_done", { slug: "p", sessionId: 1, title: "open" });
  nm.stopReminder();
  var lastA1 = a1.sent[a1.sent.length - 1], lastA2 = a2.sent[a2.sent.length - 1], lastB = b.sent[b.sent.length - 1];
  assert.strictEqual(lastA1.unreadCount, 2);
  assert.strictEqual(lastA2.unreadCount, 2);
  assert.strictEqual(lastB.unreadCount, 1);
  assert.ok(!b.sent.some(function (m) { return m.notification && m.notification.title === "secret"; }), "hidden entry never reaches b");
  var stateA = [];
  nm.sendConnectionState(a1, function (_, m) { stateA.push(m); });
  var again = [];
  nm.sendConnectionState(a1, function (_, m) { again.push(m); });
  assert.deepStrictEqual(stateA[0].notifications.map(function (n) { return n.controlRevision; }), again[0].notifications.map(function (n) { return n.controlRevision; }));
  var digest = require("../lib/clay-control-target-projection").digest;
  var n0 = Object.assign({}, stateA[0].notifications[0]); delete n0.controlRevision;
  assert.strictEqual(stateA[0].notifications[0].controlRevision, digest(n0), "cached revision equals a fresh digest");
});

test("switch_session clears the opened session's response notices", function () {
  var src = fs.readFileSync(path.join(__dirname, "../lib/project-sessions.js"), "utf8");
  var handler = src.slice(src.indexOf('if (msg.type === "switch_session")'));
  handler = handler.slice(0, handler.indexOf('if (msg.type === "resume_tui_session")'));
  assert.match(handler, /clearSessionResponses\(slug, msg\.id, ws\)/);
});
