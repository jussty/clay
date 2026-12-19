// Idle reaper policy: decides whether a session's vendor process may be ended
// because nobody is using it. Kept free of timers and I/O so it can be tested
// directly; sdk-bridge.js owns the interval and the actual close().

var backgroundTaskTiming = require("./background-task-timing");

var IDLE_TIMEOUT_MS = 30 * 60 * 1000; // 30 minutes without activity
// A user background task (a long build, a CI wait, a Monitor loop) keeps its
// session's process alive: the vendor delivers the task's completion to that
// process, and ending it silently drops the result the agent was waiting for.
// The hold is bounded so a task whose end was never reported cannot pin a
// process forever.
var BACKGROUND_HOLD_MAX_MS = 24 * 60 * 60 * 1000;

function oldestStart(tasks) {
  var oldest = null;
  for (var i = 0; i < tasks.length; i++) {
    var startedAt = tasks[i] && tasks[i].started_at;
    if (typeof startedAt !== "number" || !isFinite(startedAt) || startedAt <= 0) continue;
    if (oldest === null || startedAt < oldest) oldest = startedAt;
  }
  return oldest;
}

/**
 * @returns {{ reap: boolean, idleMs: number, reason: string }}
 *   reason: "processing" | "no-query" | "single-turn" | "destroying" |
 *           "background-tasks" | "active" | "idle"
 */
function decide(session, now, options) {
  var opts = options || {};
  var idleTimeoutMs = opts.idleTimeoutMs || IDLE_TIMEOUT_MS;
  var holdMaxMs = opts.backgroundHoldMaxMs || BACKGROUND_HOLD_MAX_MS;
  var idleMs = now - ((session && session.lastActivityAt) || 0);
  function keep(reason) { return { reap: false, idleMs: idleMs, reason: reason }; }

  // Sessions that are actively processing, have no query, are single-turn
  // (Ralph Loop — managed by onQueryComplete) or are already going away.
  if (session.isProcessing) return keep("processing");
  if (!session.queryInstance) return keep("no-query");
  if (session.singleTurn) return keep("single-turn");
  if (session.destroying) return keep("destroying");

  var userTasks = backgroundTaskTiming.userTasks(session.activeBackgroundTasks);
  if (userTasks.length > 0) {
    var startedAt = oldestStart(userTasks);
    if (startedAt === null || now - startedAt < holdMaxMs) return keep("background-tasks");
  }

  if (idleMs > idleTimeoutMs) return { reap: true, idleMs: idleMs, reason: "idle" };
  return keep("active");
}

module.exports = {
  IDLE_TIMEOUT_MS: IDLE_TIMEOUT_MS,
  BACKGROUND_HOLD_MAX_MS: BACKGROUND_HOLD_MAX_MS,
  decide: decide,
};
