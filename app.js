// Cue Stack page: draws the stage, runs the transport and wires the safety controls.
(function () {
  "use strict";
  const CS = window.CueStack;
  const $ = (id) => document.getElementById(id);

  const state = {
    compiled: null,
    frame: 0,
    playing: false,
    estop: false,
    zoneClear: true,
    startedAt: 0,
    startFrame: 0,
    raf: null,
  };

  function load(show) {
    const problems = CS.validateShow(show);
    const list = $("problems");
    list.textContent = "";
    if (problems.length) {
      for (const p of problems) {
        const li = document.createElement("li");
        li.textContent = p;
        list.appendChild(li);
      }
      setStatus(`This show has ${problems.length} problem(s), so it wasn't loaded.`, true);
      return false;
    }
    stop();
    state.compiled = CS.compile(show);
    state.frame = 0;
    $("showName").textContent = `${show.name}: ${show.fixtures.length} fixtures, ${show.cues.length} cues, ${show.duration} at ${show.fps} fps.`;
    $("scrub").max = String(state.compiled.duration);
    buildCueRows();
    buildDmx();
    setStatus("Show loaded and checked.", false);
    render();
    return true;
  }

  function buildCueRows() {
    const body = $("cueRows");
    body.textContent = "";
    const all = [];
    for (const list of state.compiled.tracks.values()) all.push(...list);
    all.sort((a, b) => a.frame - b.frame || a.id.localeCompare(b.id, "en", { numeric: true }));
    for (const cue of all) {
      const tr = document.createElement("tr");
      tr.dataset.cue = cue.id;
      for (const text of [cue.id, cue.at, cue.label || "", cue.fixture, `${cue.fade} s`]) {
        const td = document.createElement("td");
        td.textContent = text;
        tr.appendChild(td);
      }
      body.appendChild(tr);
    }
  }

  function buildDmx() {
    const box = $("dmx");
    box.textContent = "";
    for (const fx of state.compiled.fixtures) {
      fx.kind.channels.forEach((name, i) => {
        const cell = document.createElement("div");
        cell.dataset.channel = String(fx.address + i);
        cell.title = `${fx.name || fx.id}: ${name}`;
        cell.innerHTML = `<span class="muted"></span><b>0</b>`;
        cell.querySelector("span").textContent = `${fx.address + i} ${name}`;
        box.appendChild(cell);
      });
    }
  }

  function setStatus(text, warn) {
    const el = $("status");
    el.textContent = text;
    el.classList.toggle("warn", Boolean(warn));
  }

  const rgb = (r, g, b) => `rgb(${r}, ${g}, ${b})`;

  function render() {
    const c = state.compiled;
    if (!c) return;
    const { dmx, blocked } = CS.stateAt(c, state.frame, { zoneClear: state.zoneClear, estop: state.estop });
    $("timecode").textContent = CS.formatTimecode(state.frame, c.fps);
    $("scrub").value = String(state.frame);

    const ch = (id, offset) => {
      const fx = c.fixtures.find((f) => f.id === id);
      return fx ? dmx[fx.address - 1 + (offset || 0)] : 0;
    };
    $("moon").setAttribute("opacity", (ch("moon") / 255).toFixed(3));
    $("lanternLeft").setAttribute("fill", rgb(ch("lantern-left", 0), ch("lantern-left", 1), ch("lantern-left", 2)));
    $("lanternRight").setAttribute("fill", rgb(ch("lantern-right", 0), ch("lantern-right", 1), ch("lantern-right", 2)));
    $("fog").setAttribute("opacity", (ch("fog") / 255 * 0.7).toFixed(3));
    const h = Math.round(ch("fountain") / 255 * 170);
    $("jet1").setAttribute("d", `M270 230 Q 270 ${230 - h} 290 ${230 - h / 2}`);
    $("jet2").setAttribute("d", `M300 230 Q 300 ${230 - h * 1.2} 300 ${230 - h * 1.1}`);
    $("jet3").setAttribute("d", `M330 230 Q 330 ${230 - h} 310 ${230 - h / 2}`);

    for (const cell of $("dmx").children) cell.querySelector("b").textContent = String(dmx[Number(cell.dataset.channel) - 1]);
    const active = new Set(CS.activeCues(c, state.frame));
    for (const tr of $("cueRows").children) tr.classList.toggle("active", active.has(tr.dataset.cue));

    let note = "";
    if (state.estop) note = "SHOW STOP: effects off, work lights on";
    else if (blocked.length) note = `Interlock holding: ${blocked.join(", ")}`;
    $("stageNote").textContent = note;
    if (state.estop) setStatus("Show stopped. Effects are off and the work lights are on.", true);
    else if (blocked.length) setStatus(`Guest zone not clear, so ${blocked.join(" and ")} stay off.`, true);
  }

  function seek(frame) {
    if (!state.compiled) return;
    state.frame = Math.max(0, Math.min(state.compiled.duration, Math.round(frame)));
    if (state.playing) { state.startFrame = state.frame; state.startedAt = performance.now(); }
    render();
  }

  function tick(now) {
    if (!state.playing) return;
    const elapsed = (now - state.startedAt) / 1000;
    const frame = state.startFrame + Math.floor(elapsed * state.compiled.fps);
    if (frame >= state.compiled.duration) {
      state.frame = state.compiled.duration;
      stop();
      render();
      setStatus("Show complete.", false);
      return;
    }
    if (frame !== state.frame) { state.frame = frame; render(); }
    state.raf = requestAnimationFrame(tick);
  }

  function play() {
    if (!state.compiled || state.estop) return;
    if (state.frame >= state.compiled.duration) state.frame = 0;
    state.playing = true;
    state.startFrame = state.frame;
    state.startedAt = performance.now();
    $("play").textContent = "Pause";
    setStatus("Running.", false);
    state.raf = requestAnimationFrame(tick);
  }

  function stop() {
    state.playing = false;
    if (state.raf) cancelAnimationFrame(state.raf);
    state.raf = null;
    $("play").textContent = "Play";
  }

  function estop() {
    stop();
    state.estop = true;
    $("play").disabled = true;
    $("reset").disabled = false;
    render();
  }

  // Coming back from a show stop never restarts the show by itself: an operator presses Play.
  function reset() {
    state.estop = false;
    $("play").disabled = false;
    $("reset").disabled = true;
    setStatus("Show stop cleared. Press Play when the area is safe.", false);
    render();
  }

  function exportFrames() {
    if (!state.compiled) return null;
    const data = CS.exportFrames(state.compiled, { zoneClear: true, estop: false });
    const blob = new Blob([JSON.stringify(data)], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = "show-frames.json";
    a.click();
    URL.revokeObjectURL(a.href);
    return data;
  }

  $("play").addEventListener("click", () => (state.playing ? stop() : play()));
  $("toStart").addEventListener("click", () => seek(0));
  $("scrub").addEventListener("input", (e) => seek(Number(e.target.value)));
  $("zoneClear").addEventListener("change", (e) => {
    state.zoneClear = e.target.checked;
    if (state.zoneClear && !state.estop) setStatus("Guest zone clear. Effects allowed.", false);
    render();
  });
  $("estop").addEventListener("click", estop);
  $("reset").addEventListener("click", reset);
  $("export").addEventListener("click", exportFrames);
  $("file").addEventListener("change", async (e) => {
    const file = e.target.files && e.target.files[0];
    if (!file) return;
    try { load(JSON.parse(await file.text())); }
    catch (err) { setStatus(`Couldn't read that file: ${err.message}`, true); }
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === " " && e.target === document.body) { e.preventDefault(); $("play").click(); }
  });

  window.__cueStack = { state, load, seek, play, stop, estop, reset, exportFrames, render };
  if (window.CueStackSample) load(window.CueStackSample);
})();
