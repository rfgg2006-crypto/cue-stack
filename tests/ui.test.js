// Loads the real page in jsdom and drives it the way an operator would.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { JSDOM } = require("jsdom");

const dir = path.join(__dirname, "..");
const html = fs.readFileSync(path.join(dir, "index.html"), "utf8").replace(/<script src="[^"]+"><\/script>/g, "");
const scripts = ["show.js", "examples/sample.js", "app.js"].map((f) => fs.readFileSync(path.join(dir, f), "utf8"));

function open() {
  const dom = new JSDOM(html, { url: "http://localhost/", runScripts: "outside-only", pretendToBeVisual: true });
  const w = dom.window;
  const downloads = [];
  w.Blob = class { constructor(parts, opts) { this.text = parts.join(""); this.type = opts && opts.type; } };
  w.URL.createObjectURL = (b) => { downloads.push(b); return "blob:test"; };
  w.URL.revokeObjectURL = () => {};
  w.HTMLAnchorElement.prototype.click = function () { downloads[downloads.length - 1].name = this.download; };
  for (const s of scripts) w.eval(s);
  const d = w.document;
  const $ = (id) => d.getElementById(id);
  const click = (el) => el.dispatchEvent(new w.MouseEvent("click", { bubbles: true }));
  return { w, d, $, click, app: w.__cueStack, downloads };
}
const tc = (s) => require("../show.js").parseTimecode(s, 30);

test("loads the sample show and lists all 16 cues", () => {
  const p = open();
  assert.match(p.$("showName").textContent, /Lantern Garden/);
  assert.equal(p.d.querySelectorAll("#cueRows tr").length, 16);
  assert.equal(p.$("scrub").max, "1200");
  assert.equal(p.d.querySelectorAll("#dmx div").length, 9);
  assert.equal(p.$("timecode").textContent, "00:00:00:00");
});

test("scrubbing updates the stage, the timecode, the DMX cells and the active cue", () => {
  const p = open();
  p.$("scrub").value = String(tc("00:00:20:00"));
  p.$("scrub").dispatchEvent(new p.w.Event("input"));
  assert.equal(p.$("timecode").textContent, "00:00:20:00");
  assert.equal(p.$("lanternLeft").getAttribute("fill"), "rgb(127, 240, 207)");
  assert.equal(p.$("moon").getAttribute("opacity"), "1.000");
  assert.equal(p.d.querySelector('#dmx [data-channel="9"] b').textContent, "255");
  assert.match(p.$("jet2").getAttribute("d"), /M300 230 Q 300 26/);
  p.app.seek(tc("00:00:18:00"));
  const active = [...p.d.querySelectorAll("#cueRows tr.active")].map((tr) => tr.dataset.cue);
  assert.deepEqual(active.sort(), ["Q8", "Q9"]);
});

test("unchecking guest zone clear holds the fountain and fog and says so", () => {
  const p = open();
  p.app.seek(tc("00:00:20:00"));
  p.$("zoneClear").checked = false;
  p.$("zoneClear").dispatchEvent(new p.w.Event("change"));
  assert.equal(p.d.querySelector('#dmx [data-channel="9"] b').textContent, "0");
  assert.equal(p.$("fog").getAttribute("opacity"), "0.000");
  assert.match(p.$("status").textContent, /fog and fountain stay off/);
  assert.match(p.$("stageNote").textContent, /Interlock holding/);
  assert.equal(p.$("lanternLeft").getAttribute("fill"), "rgb(127, 240, 207)", "lights keep running");
  p.$("zoneClear").checked = true;
  p.$("zoneClear").dispatchEvent(new p.w.Event("change"));
  assert.equal(p.d.querySelector('#dmx [data-channel="9"] b').textContent, "255");
});

test("E-STOP stops playback, brings up work lights and blocks Play until reset", () => {
  const p = open();
  p.click(p.$("play"));
  assert.equal(p.app.state.playing, true);
  assert.equal(p.$("play").textContent, "Pause");
  p.app.seek(tc("00:00:20:00"));
  p.click(p.$("estop"));
  assert.equal(p.app.state.playing, false);
  assert.equal(p.$("play").disabled, true);
  assert.equal(p.$("reset").disabled, false);
  for (let ch = 1; ch <= 7; ch++) assert.equal(p.d.querySelector(`#dmx [data-channel="${ch}"] b`).textContent, "180");
  assert.equal(p.d.querySelector('#dmx [data-channel="9"] b').textContent, "0");
  assert.match(p.$("stageNote").textContent, /SHOW STOP/);
  p.click(p.$("play"));
  assert.equal(p.app.state.playing, false, "a disabled Play does nothing");
  p.app.play();
  assert.equal(p.app.state.playing, false, "play() itself refuses during a show stop");
  p.click(p.$("reset"));
  assert.equal(p.app.state.estop, false);
  assert.equal(p.app.state.playing, false, "reset never restarts the show by itself");
  assert.match(p.$("status").textContent, /Press Play when the area is safe/);
  assert.equal(p.d.querySelector('#dmx [data-channel="9"] b').textContent, "255");
});

test("playback advances with real time and stops at the end", async () => {
  const p = open();
  p.app.seek(tc("00:00:39:20"));
  p.click(p.$("play"));
  await new Promise((r) => setTimeout(r, 600));
  assert.equal(p.app.state.playing, false);
  assert.equal(p.$("timecode").textContent, "00:00:40:00");
  assert.match(p.$("status").textContent, /Show complete/);
  assert.equal(p.$("play").textContent, "Play");
});

test("Back to start returns to frame 0", () => {
  const p = open();
  p.app.seek(500);
  p.click(p.$("toStart"));
  assert.equal(p.app.state.frame, 0);
});

test("a broken show file is refused and its problems listed, keeping the old show", () => {
  const p = open();
  const ok = p.app.load({ name: "bad", fps: 30, duration: "00:00:05:00", fixtures: [{ id: "x", type: "rgb", address: 600 }], cues: [] });
  assert.equal(ok, false);
  assert.ok(p.d.querySelectorAll("#problems li").length >= 1);
  assert.match(p.$("status").textContent, /wasn't loaded/);
  assert.equal(p.d.querySelectorAll("#cueRows tr").length, 16, "old show still there");
});

test("Export frames downloads JSON the Art-Net player can read", () => {
  const p = open();
  p.click(p.$("export"));
  assert.equal(p.downloads.length, 1);
  assert.equal(p.downloads[0].name, "show-frames.json");
  const data = JSON.parse(p.downloads[0].text);
  assert.equal(data.fps, 30);
  assert.equal(data.frames, 1201);
  assert.equal(data.changes[0].frame, 0);
});
