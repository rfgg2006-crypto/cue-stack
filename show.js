// Cue Stack core: timecode, cues, DMX output and safety interlocks.
// Works in the browser (window.CueStack) and in Node (require).
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.CueStack = api;
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  const UNIVERSE_SIZE = 512;

  // What each kind of fixture uses, in channel order.
  // "effect" fixtures (fog, water) are the ones a safety interlock can shut off.
  const FIXTURE_TYPES = {
    rgb: { channels: ["r", "g", "b"], effect: false },
    dimmer: { channels: ["level"], effect: false },
    fog: { channels: ["output"], effect: true },
    water: { channels: ["valve"], effect: true },
  };

  // ---------- timecode ----------
  // HH:MM:SS:FF, where FF counts frames inside the second.
  function parseTimecode(text, fps) {
    if (typeof text !== "string") throw new Error("Timecode must be text like 00:00:05:00");
    const m = /^(\d{2}):(\d{2}):(\d{2}):(\d{2})$/.exec(text.trim());
    if (!m) throw new Error(`"${text}" is not HH:MM:SS:FF`);
    const [h, min, s, f] = m.slice(1).map(Number);
    if (min > 59 || s > 59) throw new Error(`"${text}" has minutes or seconds over 59`);
    if (f >= fps) throw new Error(`"${text}" has frame ${f}, but there are only ${fps} frames a second`);
    return ((h * 60 + min) * 60 + s) * fps + f;
  }

  function formatTimecode(frames, fps) {
    if (!Number.isInteger(frames) || frames < 0) throw new Error("Frames must be a whole number, 0 or more");
    const f = frames % fps;
    const totalSeconds = Math.floor(frames / fps);
    const s = totalSeconds % 60;
    const min = Math.floor(totalSeconds / 60) % 60;
    const h = Math.floor(totalSeconds / 3600);
    return [h, min, s, f].map((n) => String(n).padStart(2, "0")).join(":");
  }

  // ---------- validation ----------
  function validateShow(show) {
    const errors = [];
    const fps = show && show.fps;
    if (!show || typeof show !== "object") return ["The show file is empty or not an object"];
    if (![24, 25, 30, 60].includes(fps)) errors.push("fps must be 24, 25, 30 or 60");
    const fixtures = Array.isArray(show.fixtures) ? show.fixtures : [];
    const cues = Array.isArray(show.cues) ? show.cues : [];
    if (!Array.isArray(show.fixtures)) errors.push("The show needs a fixtures list");
    if (!Array.isArray(show.cues)) errors.push("The show needs a cues list");

    let duration = null;
    try { duration = parseTimecode(show.duration, fps || 30); } catch (e) { errors.push(`duration: ${e.message}`); }

    const byId = new Map();
    const used = new Map(); // DMX address -> fixture id
    for (const fx of fixtures) {
      const type = FIXTURE_TYPES[fx.type];
      if (!fx.id) { errors.push("Every fixture needs an id"); continue; }
      if (byId.has(fx.id)) errors.push(`Fixture id "${fx.id}" is used twice`);
      byId.set(fx.id, fx);
      if (!type) { errors.push(`Fixture "${fx.id}" has unknown type "${fx.type}"`); continue; }
      const start = fx.address;
      const end = start + type.channels.length - 1;
      if (!Number.isInteger(start) || start < 1 || end > UNIVERSE_SIZE) {
        errors.push(`Fixture "${fx.id}" needs channels 1 to 512, but asks for ${start} to ${end}`);
        continue;
      }
      for (let ch = start; ch <= end; ch++) {
        if (used.has(ch)) errors.push(`Channel ${ch} is shared by "${used.get(ch)}" and "${fx.id}"`);
        else used.set(ch, fx.id);
      }
    }

    const cueIds = new Set();
    const slot = new Set(); // fixture@frame
    for (const cue of cues) {
      const where = `Cue "${cue.id || cue.label || "?"}"`;
      if (!cue.id) errors.push("Every cue needs an id");
      else if (cueIds.has(cue.id)) errors.push(`Cue id "${cue.id}" is used twice`);
      cueIds.add(cue.id);
      const fx = byId.get(cue.fixture);
      if (!fx) { errors.push(`${where} points at unknown fixture "${cue.fixture}"`); continue; }
      let at = null;
      try { at = parseTimecode(cue.at, fps || 30); } catch (e) { errors.push(`${where}: ${e.message}`); }
      if (at !== null && duration !== null && at > duration) errors.push(`${where} starts after the show ends`);
      if (!(typeof cue.fade === "number" && cue.fade >= 0 && cue.fade <= 60)) errors.push(`${where} needs a fade from 0 to 60 seconds`);
      const type = FIXTURE_TYPES[fx.type];
      if (type) {
        for (const name of type.channels) {
          const v = cue.values && cue.values[name];
          if (!Number.isInteger(v) || v < 0 || v > 255) errors.push(`${where} needs ${name} as a whole number from 0 to 255`);
        }
        for (const name of Object.keys(cue.values || {})) {
          if (!type.channels.includes(name)) errors.push(`${where} sets "${name}", which a ${fx.type} fixture doesn't have`);
        }
      }
      if (at !== null) {
        const key = `${cue.fixture}@${at}`;
        if (slot.has(key)) errors.push(`${where} starts at the same frame as another cue on "${cue.fixture}"`);
        slot.add(key);
      }
    }
    return errors;
  }

  // ---------- playback ----------
  // Pre-sort cues per fixture so stateAt() is a quick lookup.
  function compile(show) {
    const errors = validateShow(show);
    if (errors.length) {
      const err = new Error(`The show has ${errors.length} problem(s)`);
      err.problems = errors;
      throw err;
    }
    const fps = show.fps;
    const tracks = new Map();
    for (const fx of show.fixtures) tracks.set(fx.id, []);
    for (const cue of show.cues) {
      tracks.get(cue.fixture).push({ ...cue, frame: parseTimecode(cue.at, fps), fadeFrames: Math.round(cue.fade * fps) });
    }
    for (const list of tracks.values()) list.sort((a, b) => a.frame - b.frame);
    const workLight = show.safety && Number.isInteger(show.safety.workLight) ? show.safety.workLight : 180;
    return {
      show,
      fps,
      duration: parseTimecode(show.duration, fps),
      fixtures: show.fixtures.map((fx) => ({ ...fx, kind: FIXTURE_TYPES[fx.type] })),
      tracks,
      workLight: Math.max(0, Math.min(255, workLight)),
    };
  }

  // Values of one fixture at a frame: fade from the previous cue's values to the current cue's.
  function fixtureValues(compiled, fx, frame) {
    const list = compiled.tracks.get(fx.id);
    const names = fx.kind.channels;
    const zero = Object.fromEntries(names.map((n) => [n, 0]));
    let idx = -1;
    // Cues are sorted, so walk back from the end. Lists are short (dozens), which keeps this simple.
    for (let i = list.length - 1; i >= 0; i--) if (list[i].frame <= frame) { idx = i; break; }
    if (idx === -1) return zero;
    const cue = list[idx];
    // Start from wherever the light really was the frame before (the previous fade may have been cut short).
    const from = idx === 0 ? zero : fixtureValues(compiled, fx, cue.frame - 1);
    const p = cue.fadeFrames === 0 ? 1 : Math.min(1, (frame - cue.frame) / cue.fadeFrames);
    const out = {};
    for (const n of names) out[n] = Math.round(from[n] + (cue.values[n] - from[n]) * p);
    return out;
  }

  // The whole DMX universe at a frame. options.zoneClear = false holds every effect at 0.
  // options.estop = true is the show stop: effects off, lights to a steady work light.
  function stateAt(compiled, frame, options) {
    const opts = Object.assign({ zoneClear: true, estop: false }, options);
    const dmx = new Uint8Array(UNIVERSE_SIZE);
    const blocked = [];
    for (const fx of compiled.fixtures) {
      let values = fixtureValues(compiled, fx, frame);
      if (fx.kind.effect && (opts.estop || !opts.zoneClear)) {
        if (Object.values(values).some((v) => v > 0)) blocked.push(fx.id);
        values = Object.fromEntries(fx.kind.channels.map((n) => [n, 0]));
      } else if (!fx.kind.effect && opts.estop) {
        values = Object.fromEntries(fx.kind.channels.map((n) => [n, compiled.workLight]));
      }
      fx.kind.channels.forEach((n, i) => { dmx[fx.address - 1 + i] = values[n]; });
    }
    return { dmx, blocked };
  }

  // Cues that have started but whose fade hasn't finished, for the cue list display.
  function activeCues(compiled, frame) {
    const out = [];
    for (const list of compiled.tracks.values()) {
      for (const cue of list) {
        if (cue.frame <= frame && frame < cue.frame + Math.max(1, cue.fadeFrames)) out.push(cue.id);
      }
    }
    return out.sort();
  }

  // Sparse export for the Art-Net player: only the channels that change on each frame.
  function exportFrames(compiled, options) {
    const frames = [];
    let prev = new Uint8Array(UNIVERSE_SIZE);
    for (let f = 0; f <= compiled.duration; f++) {
      const { dmx } = stateAt(compiled, f, options);
      const changes = {};
      for (let i = 0; i < UNIVERSE_SIZE; i++) if (dmx[i] !== prev[i]) changes[i + 1] = dmx[i];
      if (f === 0 || Object.keys(changes).length) frames.push({ frame: f, changes });
      prev = dmx;
    }
    return { name: compiled.show.name, fps: compiled.fps, frames: compiled.duration + 1, universe: compiled.show.universe || 0, changes: frames };
  }

  return { UNIVERSE_SIZE, FIXTURE_TYPES, parseTimecode, formatTimecode, validateShow, compile, stateAt, activeCues, exportFrames };
});
