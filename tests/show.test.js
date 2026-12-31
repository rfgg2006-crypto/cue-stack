const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const CS = require("../show.js");

const sample = JSON.parse(fs.readFileSync(path.join(__dirname, "../examples/lantern-garden.json"), "utf8"));
const clone = (o) => JSON.parse(JSON.stringify(o));
const tiny = () => ({
  name: "tiny", fps: 30, duration: "00:00:10:00",
  fixtures: [
    { id: "a", type: "dimmer", address: 1 },
    { id: "c", type: "rgb", address: 10 },
    { id: "fog", type: "fog", address: 20 },
  ],
  cues: [],
});

test("timecode round trips for every frame of a minute and at odd fps", () => {
  for (const fps of [24, 25, 30, 60]) {
    for (let f = 0; f < fps * 61; f += 7) assert.equal(CS.parseTimecode(CS.formatTimecode(f, fps), fps), f);
  }
  assert.equal(CS.parseTimecode("01:02:03:04", 30), ((1 * 60 + 2) * 60 + 3) * 30 + 4);
  assert.equal(CS.formatTimecode(30 * 3600, 30), "01:00:00:00");
});

test("bad timecode is refused with a clear reason", () => {
  assert.throws(() => CS.parseTimecode("00:00:01:30", 30), /only 30 frames/);
  assert.throws(() => CS.parseTimecode("00:61:00:00", 30), /over 59/);
  assert.throws(() => CS.parseTimecode("1:00", 30), /HH:MM:SS:FF/);
  assert.throws(() => CS.parseTimecode(5, 30), /text/);
  assert.throws(() => CS.formatTimecode(-1, 30));
  assert.throws(() => CS.formatTimecode(1.5, 30));
});

test("the sample show is valid and compiles", () => {
  assert.deepEqual(CS.validateShow(sample), []);
  const c = CS.compile(sample);
  assert.equal(c.duration, 40 * 30);
});

test("validation catches overlapping addresses, out-of-range channels and bad cues", () => {
  const s = tiny();
  s.fixtures.push({ id: "b", type: "rgb", address: 11 });        // overlaps c (10-12)
  s.fixtures.push({ id: "edge", type: "rgb", address: 511 });     // needs 511-513
  s.fixtures.push({ id: "a", type: "dimmer", address: 100 });     // duplicate id
  s.fixtures.push({ id: "laser", type: "laser", address: 200 });  // unknown type
  s.cues.push({ id: "Q1", at: "00:00:01:00", fade: 1, fixture: "a", values: { level: 300 } });
  s.cues.push({ id: "Q1", at: "00:00:11:00", fade: 1, fixture: "a", values: { level: 10 } });
  s.cues.push({ id: "Q3", at: "00:00:02:00", fade: 1, fixture: "ghost", values: { level: 10 } });
  s.cues.push({ id: "Q4", at: "00:00:02:00", fade: -1, fixture: "c", values: { r: 1, g: 2 } });
  s.cues.push({ id: "Q5", at: "00:00:02:00", fade: 1, fixture: "c", values: { r: 1, g: 2, b: 3, w: 4 } });
  const errors = CS.validateShow(s).join("\n");
  assert.match(errors, /Channel 11 is shared by "c" and "b"/);
  assert.match(errors, /"edge" needs channels 1 to 512, but asks for 511 to 513/);
  assert.match(errors, /Fixture id "a" is used twice/);
  assert.match(errors, /unknown type "laser"/);
  assert.match(errors, /Cue "Q1" needs level as a whole number from 0 to 255/);
  assert.match(errors, /Cue id "Q1" is used twice/);
  assert.match(errors, /starts after the show ends/);
  assert.match(errors, /unknown fixture "ghost"/);
  assert.match(errors, /Cue "Q4" needs a fade from 0 to 60/);
  assert.match(errors, /Cue "Q4" needs b as a whole number/);
  assert.match(errors, /sets "w", which a rgb fixture doesn't have/);
  assert.match(errors, /same frame as another cue on "c"/);
  assert.throws(() => CS.compile(s), (e) => e.problems.length > 5);
});

test("validation survives junk input", () => {
  assert.ok(CS.validateShow(null).length > 0);
  assert.ok(CS.validateShow({}).length > 0);
  assert.ok(CS.validateShow({ fps: 30, duration: "x", fixtures: "no", cues: 3 }).length >= 3);
});

test("a fade moves in a straight line and holds at the end", () => {
  const s = tiny();
  s.cues.push({ id: "Q1", at: "00:00:01:00", fade: 2, fixture: "a", values: { level: 200 } });
  const c = CS.compile(s);
  const level = (f) => CS.stateAt(c, f).dmx[0];
  assert.equal(level(0), 0);
  assert.equal(level(29), 0);
  assert.equal(level(30), 0);   // fade starts
  assert.equal(level(60), 100); // halfway (1 s of 2 s)
  assert.equal(level(90), 200); // done
  assert.equal(level(300), 200);
  for (let f = 31; f <= 90; f++) assert.ok(level(f) >= level(f - 1), "never goes backwards during a fade up");
});

test("a zero fade is a snap", () => {
  const s = tiny();
  s.cues.push({ id: "Q1", at: "00:00:00:10", fade: 0, fixture: "c", values: { r: 10, g: 20, b: 30 } });
  const c = CS.compile(s);
  assert.deepEqual([...CS.stateAt(c, 9).dmx.slice(9, 12)], [0, 0, 0]);
  assert.deepEqual([...CS.stateAt(c, 10).dmx.slice(9, 12)], [10, 20, 30]);
});

test("a new cue starts from wherever an interrupted fade had got to", () => {
  const s = tiny();
  s.cues.push({ id: "Q1", at: "00:00:00:00", fade: 4, fixture: "a", values: { level: 240 } });
  s.cues.push({ id: "Q2", at: "00:00:02:00", fade: 1, fixture: "a", values: { level: 0 } });
  const c = CS.compile(s);
  const level = (f) => CS.stateAt(c, f).dmx[0];
  const before = level(59);
  assert.ok(before > 110 && before < 125, `about halfway up, got ${before}`);
  assert.equal(level(60), before, "no jump when the second cue takes over");
  assert.equal(level(75), Math.round(before / 2));
  assert.equal(level(90), 0);
});

test("cues added in any order play in time order", () => {
  const s = tiny();
  s.cues.push({ id: "late", at: "00:00:05:00", fade: 0, fixture: "a", values: { level: 50 } });
  s.cues.push({ id: "early", at: "00:00:01:00", fade: 0, fixture: "a", values: { level: 250 } });
  const c = CS.compile(s);
  assert.equal(CS.stateAt(c, 60).dmx[0], 250);
  assert.equal(CS.stateAt(c, 160).dmx[0], 50);
});

test("interlock: with the guest zone not clear, effects stay at zero and lights keep running", () => {
  const c = CS.compile(sample);
  const at = CS.parseTimecode("00:00:20:00", 30); // fountain is on, fog is at 40
  const normal = CS.stateAt(c, at);
  assert.equal(normal.dmx[8], 255, "fountain on");
  assert.ok(normal.dmx[7] > 0, "fog on");
  const held = CS.stateAt(c, at, { zoneClear: false });
  assert.equal(held.dmx[8], 0);
  assert.equal(held.dmx[7], 0);
  assert.deepEqual(held.blocked.sort(), ["fog", "fountain"]);
  assert.equal(held.dmx[6], normal.dmx[6], "moon unchanged");
  assert.deepEqual([...held.dmx.slice(0, 6)], [...normal.dmx.slice(0, 6)], "lanterns unchanged");
});

test("E-stop: every effect off and every light at the work light level, at every frame", () => {
  const c = CS.compile(sample);
  for (let f = 0; f <= c.duration; f += 3) {
    const { dmx } = CS.stateAt(c, f, { estop: true });
    assert.equal(dmx[7], 0);
    assert.equal(dmx[8], 0);
    for (let i = 0; i < 7; i++) assert.equal(dmx[i], 180);
    for (let i = 9; i < 512; i++) assert.equal(dmx[i], 0, "unused channels stay at 0");
  }
});

test("E-stop wins even if the guest zone is clear", () => {
  const c = CS.compile(sample);
  const { dmx } = CS.stateAt(c, CS.parseTimecode("00:00:20:00", 30), { estop: true, zoneClear: true });
  assert.equal(dmx[8], 0);
});

test("every value in the sample stays a valid DMX byte for the whole show", () => {
  const c = CS.compile(sample);
  for (let f = 0; f <= c.duration; f++) {
    const { dmx } = CS.stateAt(c, f);
    assert.equal(dmx.length, 512);
    for (const v of dmx) assert.ok(Number.isInteger(v) && v >= 0 && v <= 255);
  }
});

test("activeCues lists cues still fading, and a snap counts for one frame", () => {
  const c = CS.compile(sample);
  assert.deepEqual(CS.activeCues(c, CS.parseTimecode("00:00:05:10", 30)), ["Q3"]);
  assert.deepEqual(CS.activeCues(c, CS.parseTimecode("00:00:18:00", 30)), ["Q8", "Q9"]);
  assert.deepEqual(CS.activeCues(c, CS.parseTimecode("00:00:18:01", 30)), ["Q9"]);
});

test("exported frames replay to exactly the same universe as stateAt", () => {
  const c = CS.compile(sample);
  const out = CS.exportFrames(c);
  assert.equal(out.fps, 30);
  assert.equal(out.frames, 1201);
  const universe = new Array(512).fill(0);
  let k = 0;
  for (let f = 0; f <= c.duration; f++) {
    if (k < out.changes.length && out.changes[k].frame === f) {
      for (const [ch, v] of Object.entries(out.changes[k].changes)) universe[Number(ch) - 1] = v;
      k++;
    }
    assert.deepEqual(universe, [...CS.stateAt(c, f).dmx], `frame ${f}`);
  }
  assert.equal(k, out.changes.length);
  assert.ok(out.changes.length < out.frames, "frames with no change are skipped");
});

test("random shows: output stays valid and the export always replays correctly", () => {
  let seed = 7;
  const rand = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
  for (let run = 0; run < 40; run++) {
    const s = tiny();
    const used = new Set();
    for (let i = 0; i < 25; i++) {
      const fx = s.fixtures[Math.floor(rand() * 3)];
      const frame = Math.floor(rand() * 300);
      if (used.has(fx.id + frame)) continue;
      used.add(fx.id + frame);
      const names = CS.FIXTURE_TYPES[fx.type].channels;
      s.cues.push({ id: `Q${i}`, at: CS.formatTimecode(frame, 30), fade: Math.round(rand() * 30) / 10, fixture: fx.id,
        values: Object.fromEntries(names.map((n) => [n, Math.floor(rand() * 256)])) });
    }
    const c = CS.compile(s);
    const out = CS.exportFrames(c);
    const universe = new Array(512).fill(0);
    let k = 0;
    for (let f = 0; f <= c.duration; f++) {
      if (k < out.changes.length && out.changes[k].frame === f) {
        for (const [ch, v] of Object.entries(out.changes[k].changes)) universe[Number(ch) - 1] = v;
        k++;
      }
      const dmx = [...CS.stateAt(c, f).dmx];
      assert.deepEqual(universe, dmx);
      assert.ok(dmx.every((v) => v >= 0 && v <= 255));
    }
  }
});

test("sample.js holds the same show as lantern-garden.json", () => {
  const code = fs.readFileSync(path.join(__dirname, "../examples/sample.js"), "utf8");
  const win = {};
  new Function("window", code)(win);
  assert.deepEqual(win.CueStackSample, sample);
});
