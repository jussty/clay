var test = require("node:test");
var assert = require("node:assert");
var fs = require("node:fs");
var os = require("node:os");
var path = require("node:path");

var createSessionManager = require("../lib/sessions").createSessionManager;

function manager(clients, root) {
  return createSessionManager({
    cwd: path.join(root, "project"),
    sessionsBase: path.join(root, "sessions"),
    cliSessionsDir: path.join(root, "cli-sessions"),
    send: function () {},
    sendEach: function (fn) { clients.forEach(function (c) { fn(c.ws, c.filter || null); }); },
  });
}

function client(activeId, unread, filter) {
  var ws = { readyState: 1, _clayActiveSession: activeId, _clayUnread: unread || {}, _clayUser: null, sent: [] };
  ws.send = function (m) { ws.sent.push(m); };
  return { ws: ws, filter: filter };
}

test("a shared broadcast projection is byte-identical to mapping per socket", function () {
  var root = fs.mkdtempSync(path.join(os.tmpdir(), "clay-sl-"));
  try {
    var clients = [
      client(1, {}),
      client(2, { 3: 4 }),
      client(undefined, { 1: 1, 2: 2 }),
      client(3, {}, function (s) { return s.localId !== 2; }),
      client(1, {}),
    ];
    var sm = manager(clients, root);
    for (var i = 0; i < 4; i++) sm.createSession({ vendor: "claude" });
    var ids = [...sm.sessions.keys()];
    // createSession moves every socket's active pointer; set the per-socket state afterwards
    var wanted = [ids[0], ids[1], undefined, ids[2], ids[0]];
    clients.forEach(function (c, idx) { c.ws._clayActiveSession = wanted[idx]; c.ws.sent.length = 0; });
    clients[1].ws._clayUnread = {}; clients[1].ws._clayUnread[ids[2]] = 4;
    clients[3].filter = function (s) { return s.localId !== ids[1]; };
    var closed = client(1, {}); closed.ws.readyState = 3; clients.push(closed);

    sm.broadcastSessionList();

    var all = [...sm.sessions.values()].filter(function (s) { return !s.hidden && !s.ownerId; });
    clients.forEach(function (c, idx) {
      if (c.ws.readyState !== 1) { assert.strictEqual(c.ws.sent.length, 0, "closed sockets get nothing"); return; }
      assert.strictEqual(c.ws.sent.length, 1, "socket " + idx + " got one list");
      var filtered = c.filter ? all.filter(c.filter) : all;
      var expected = JSON.stringify({ type: "session_list", sessions: sm.mapSessionsForClient(filtered, c.ws._clayActiveSession, c.ws._clayUnread, null) });
      assert.strictEqual(c.ws.sent[0], expected, "socket " + idx + " payload");
    });
    var active = JSON.parse(clients[1].ws.sent[0]).sessions.filter(function (s) { return s.active; }).map(function (s) { return s.id; });
    assert.deepStrictEqual(active, [ids[1]]);
    assert.strictEqual(JSON.parse(clients[1].ws.sent[0]).sessions.find(function (s) { return s.id === ids[2]; }).unread, 4);
    assert.ok(!JSON.parse(clients[3].ws.sent[0]).sessions.some(function (s) { return s.id === ids[1]; }), "per-socket filter applied");
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("skipUnchanged still dedupes per socket with encoded payloads", function () {
  var root = fs.mkdtempSync(path.join(os.tmpdir(), "clay-sl-"));
  try {
    var clients = [client(1, {})];
    var sm = manager(clients, root);
    sm.createSession({ vendor: "claude" });
    clients[0].ws.sent.length = 0;
    sm.broadcastSessionList();
    sm.broadcastSessionList(true);
    assert.strictEqual(clients[0].ws.sent.length, 1, "identical list skipped");
    sm.broadcastSessionList();
    assert.strictEqual(clients[0].ws.sent.length, 2, "ordinary refresh always sends");
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
