var test = require("node:test");
var assert = require("node:assert");
var fs = require("node:fs");
var path = require("node:path");

var reaper = require("../lib/sdk-idle-reaper");

var T0 = 1767225600000; // 2026-01-01T00:00:00Z
var MIN = 60 * 1000;

function session(extra) {
  return Object.assign({
    localId: 1,
    queryInstance: { close: function () {} },
    isProcessing: false,
    lastActivityAt: T0,
    activeBackgroundTasks: [],
  }, extra || {});
}

function task(id, extra) {
  return Object.assign({ task_id: id, task_type: "shell", description: id, ambient: false, started_at: T0 }, extra || {});
}

test("an idle session without background work is reaped after the timeout", function () {
  assert.deepStrictEqual(reaper.decide(session(), T0 + 29 * MIN).reap, false);
  var decision = reaper.decide(session(), T0 + 31 * MIN);
  assert.strictEqual(decision.reap, true);
  assert.strictEqual(decision.reason, "idle");
  assert.strictEqual(decision.idleMs, 31 * MIN);
});

test("a running user background task keeps an idle session alive", function () {
  var s = session({ activeBackgroundTasks: [task("build")] });
  var decision = reaper.decide(s, T0 + 90 * MIN);
  assert.strictEqual(decision.reap, false);
  assert.strictEqual(decision.reason, "background-tasks");
});

test("ambient CLI housekeeping does not keep a session alive", function () {
  var s = session({ activeBackgroundTasks: [task("watcher", { ambient: true })] });
  assert.strictEqual(reaper.decide(s, T0 + 31 * MIN).reap, true);
});

test("a task without a start time still holds the session", function () {
  var s = session({ activeBackgroundTasks: [task("legacy", { started_at: undefined })] });
  assert.strictEqual(reaper.decide(s, T0 + 31 * MIN).reason, "background-tasks");
});

test("the hold is bounded so a never-finished task cannot pin a process forever", function () {
  var s = session({ activeBackgroundTasks: [task("stuck")] });
  var justUnder = T0 + reaper.BACKGROUND_HOLD_MAX_MS - MIN;
  assert.strictEqual(reaper.decide(s, justUnder).reap, false);
  var decision = reaper.decide(s, T0 + reaper.BACKGROUND_HOLD_MAX_MS + MIN);
  assert.strictEqual(decision.reap, true);
  assert.strictEqual(decision.reason, "idle");
});

test("the existing skip rules still apply", function () {
  var late = T0 + 120 * MIN;
  assert.strictEqual(reaper.decide(session({ isProcessing: true }), late).reason, "processing");
  assert.strictEqual(reaper.decide(session({ queryInstance: null }), late).reason, "no-query");
  assert.strictEqual(reaper.decide(session({ singleTurn: true }), late).reason, "single-turn");
  assert.strictEqual(reaper.decide(session({ destroying: true }), late).reason, "destroying");
});

test("options override the timeouts", function () {
  var s = session({ activeBackgroundTasks: [task("build")] });
  var decision = reaper.decide(s, T0 + 11 * MIN, { idleTimeoutMs: 5 * MIN, backgroundHoldMaxMs: 10 * MIN });
  assert.strictEqual(decision.reap, true);
});

test("sdk-bridge delegates the reap decision and a task change counts as activity", function () {
  var bridge = fs.readFileSync(path.join(__dirname, "../lib/sdk-bridge.js"), "utf8");
  assert.match(bridge, /idleReaper\.decide\(session, now\)/);
  assert.doesNotMatch(bridge, /now - lastActivity > IDLE_TIMEOUT_MS/);
  var processor = fs.readFileSync(path.join(__dirname, "../lib/sdk-message-processor.js"), "utf8");
  var branch = processor.slice(processor.indexOf('yokeType === "background_tasks_changed"'));
  branch = branch.slice(0, branch.indexOf("} else if"));
  assert.match(branch, /session\.lastActivityAt = Date\.now\(\)/);
});
