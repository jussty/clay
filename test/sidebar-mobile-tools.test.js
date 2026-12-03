var test = require("node:test");
var assert = require("node:assert/strict");
var path = require("node:path");
var pathToFileURL = require("node:url").pathToFileURL;

function Element(tag) {
  this.tagName = tag.toUpperCase();
  this.children = [];
  this.innerHTML = "";
  this.listeners = {};
  var self = this;
  this.className = "";
  this.classList = {
    contains: function (name) { return (" " + self.className + " ").indexOf(" " + name + " ") !== -1; },
    add: function (name) { self.className += (self.className ? " " : "") + name; },
    remove: function () {},
  };
}
Element.prototype.appendChild = function (child) { this.children.push(child); return child; };
Element.prototype.addEventListener = function (name, fn) { this.listeners[name] = fn; };

test("mobile tools mirror the desktop palette, render Debates only for Mate workspaces and preserve Mate composition", async function () {
  var body = new Element("body");
  var priorDocument = global.document;
  var priorWindow = global.window;
  var priorMarked = global.marked;
  var priorPurify = global.DOMPurify;
  var priorMermaid = global.mermaid;
  var priorMutationObserver = global.MutationObserver;
  var priorRaf = global.requestAnimationFrame;
  var desktopTools = {};
  global.document = {
    body: body,
    createElement: function (tag) { return new Element(tag); },
    getElementById: function (id) { return desktopTools[id] || null; },
    querySelector: function () { return null; },
    querySelectorAll: function () { return []; },
    addEventListener: function () {},
    removeEventListener: function () {},
    dispatchEvent: function () { return true; },
  };
  global.window = { addEventListener: function () {}, matchMedia: function () { return { matches: false }; } };
  global.marked = { use: function () {}, parse: function (value) { return value; } };
  global.DOMPurify = { sanitize: function (value) { return value; } };
  global.mermaid = { initialize: function () {} };
  // Imported preview modules observe the DOM at load time.
  global.MutationObserver = function () { this.observe = function () {}; this.disconnect = function () {}; };
  global.requestAnimationFrame = function () { return 0; };
  try {
    var root = path.join(__dirname, "..");
    var storeModule = await import(pathToFileURL(path.join(root, "lib/public/modules/store.js")).href);
    var mobile = await import(pathToFileURL(path.join(root, "lib/public/modules/sidebar-mobile.js")).href);
    var list = new Element("div");
    storeModule.createStore({ currentSlug: "ordinary", activeProjectSlug: "ordinary", activeProjectMateId: null, projectsHubList: [], cachedMatesList: [], dmMode: false });
    mobile.renderSheetTools(list);
    var labels = function (el) { return el.children.map(function (item) { return /mobile-more-item-label">([^<]+)</.exec(item.innerHTML)[1]; }); };
    assert.deepEqual(labels(list), ["Files", "Terminal", "Sticky Notes", "Logs", "MCP / Skills", "Scheduled", "Issues"]);

    // A tool the desktop palette hides for this account is hidden on mobile too.
    desktopTools["scheduler-btn"] = { hidden: false, style: { display: "none" } };
    list = new Element("div");
    mobile.renderSheetTools(list);
    assert.equal(labels(list).indexOf("Scheduled"), -1);
    assert.equal(list.children.length, 6);
    desktopTools = {};

    list = new Element("div");
    storeModule.store.set({ currentSlug: "mate-a", activeProjectSlug: "mate-a", activeProjectMateId: "mate-a" });
    mobile.renderSheetTools(list);
    assert.deepEqual(labels(list), ["Knowledge", "Sticky Notes", "MCP / Skills", "Scheduled", "Debates"]);
    assert.equal(list.children.some(function (item) { return /Memory|Files|Terminal|Issues|Logs/.test(item.innerHTML); }), false);

    list = new Element("div");
    body.className = "mate-dm-active";
    storeModule.store.set({ currentSlug: "mate-a", activeProjectSlug: "mate-a", activeProjectMateId: "mate-a", dmMode: true });
    mobile.renderSheetTools(list);
    assert.equal(list.children.length, 5);
    assert.equal(list.children.filter(function (item) { return /Knowledge/.test(item.innerHTML); }).length, 1);
    assert.equal(list.children.filter(function (item) { return /Debates/.test(item.innerHTML); }).length, 1);

    list = new Element("div");
    storeModule.store.set({ currentSlug: "ordinary", activeProjectSlug: "ordinary", activeProjectMateId: null, dmMode: true });
    mobile.renderSheetTools(list);
    assert.equal(list.children.length, 5);
    assert.equal(list.children.filter(function (item) { return /Knowledge/.test(item.innerHTML); }).length, 1);
    assert.equal(list.children.filter(function (item) { return /Debates/.test(item.innerHTML); }).length, 1);
  } finally {
    global.document = priorDocument;
    global.window = priorWindow;
    global.marked = priorMarked;
    global.DOMPurify = priorPurify;
    global.mermaid = priorMermaid;
    global.MutationObserver = priorMutationObserver;
    global.requestAnimationFrame = priorRaf;
  }
});
