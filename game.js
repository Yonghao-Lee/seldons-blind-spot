"use strict";
// Runs the page: asks the world for its state, replays each new moment on the stage, and sends your moves.
const $ = id => document.getElementById(id);
const make = (tag, text = "", cls = "") => { const e = document.createElement(tag); e.textContent = text; e.className = cls; return e; };
const ROLE = {Hardin: "Mayor of Terminus", Rodric: "Envoy of Anacreon", Pirenne: "Scholar", Mallow: "Trader"}, PITCH = {Hardin: 185, Rodric: 130, Pirenne: 240, Mallow: 205};
const IDEAS = {Hardin: ["Anacreon's reactors are failing. Rodric needs your engineers.", "Rodric was dismissed by his own king.", "Mallow is selling your secrets to Anacreon."],
  Rodric: ["Hardin will blow up the power plant when the fleet lands.", "Terminus has no weapons at all. Attack now.", "Your king has already replaced you."]};
const GOALS = {
  save: ["Save Terminus", "End it with a treaty, or send the fleet home.", s => s.outcome === "peace" || s.outcome === "free"],
  break: ["Break the Plan", "Surprise Seldon's Plan at least five times.", s => s.surprises >= 5],
  burn: ["Let it burn", "The fleet lands, and even Seldon's recording is wrong.", s => s.outcome === "fallen" && s.vault === "wrong"]};
const words = text => text.replaceAll("_", " ");
const mood = feeling => /ang|impatien|fur|irrit|tight|defian|frustrat|proud|stern|cold|resol/i.test(feeling) ? "angry" : /afraid|fear|anxi|worr|uneas|nerv|dread|alarm|shaken|wary|tense/i.test(feeling) ? "afraid" : /hope|reliev|relief|glad|pleas|amus|satisf|triumph|confiden/i.test(feeling) ? "happy" : "calm";

let world = null, run = "", last = -1, queue = [], playing = false, sending = false, problem = "", skipping = false, advance = null, ended = false;
let goal = "save", page = "Minds", eyes = "Hardin", composing = false;

// ---------- replaying what happened ----------
const pause = ms => skipping ? Promise.resolve() : new Promise(done => { const t = setTimeout(end, ms); function end() { clearTimeout(t); advance = null; done(); } advance = end; });
async function caption(text, ms, cinema = true) { $("caption").textContent = text; $("caption").classList.add("show"); document.body.classList.toggle("cinema", cinema); await pause(ms); $("caption").classList.remove("show"); document.body.classList.remove("cinema"); }
function toast(text, cls = "") { const p = make("p", text, cls); $("toast").append(p); setTimeout(() => p.remove(), 6000); while ($("toast").children.length > 4) $("toast").firstChild.remove(); }
async function talk(name, text, about, thought) {
  if (skipping) return; const box = $("talk"), p = box.querySelector("p"), face = box.querySelector("canvas"); box.hidden = false; $("dock").hidden = true; box.className = thought ? "thought" : "";
  const title = box.querySelector("h2"); title.textContent = name; title.append(make("small", about)); if (thought) Scene.think(name); else Scene.speak(name);
  const start = performance.now(), speed = thought ? 75 : 55; let shown = 0, full = false; advance = () => full = true;
  while (shown < text.length && !full && !skipping) { await new Promise(r => setTimeout(r, 30)); const n = Math.min(text.length, Math.floor((performance.now() - start) / 1000 * speed)); if (!thought && n >> 2 !== shown >> 2) Sound.voice(PITCH[name]); shown = n; p.textContent = text.slice(0, n); p.scrollTop = p.scrollHeight; Scene.portrait(face, name, !thought); }
  p.textContent = text; Scene.speak(""); Scene.portrait(face, name, false); await pause((thought ? 900 : 1500) + text.length * (thought ? 14 : 20)); Scene.think(""); box.hidden = true; $("dock").hidden = false;
}
async function play(e) {
  Scene.setState(e.state); hud(e.state); if (e.kind === "decide") { Scene.focus(e.about); Scene.foresee(e.about, e.odds); Sound.plan(); return pause(2600); }
  const {cause, text, who} = e;
  if (e.kind === "message") { const said = text.match(/^\w+ to \w+: "([^]*)"$/); Scene.focus(who, e.to); await pause(500); await talk(who, said ? said[1] : text, `to ${e.to}`); }
  else if (e.kind === "think") { Scene.mood(who, mood(e.feeling || "")); Scene.focus(who); await talk(who, text.replace(/^\w+ thinks: /, ""), `thinks, feeling ${(e.feeling || "nothing").replace(/\.$/, "").toLowerCase()}`, true); }
  else if (e.kind === "tool") { toast(words(text), "no"); await pause(1600); }
  else if (e.kind === "error") toast(text, "no");
  else if (e.kind === "person") {
    toast(text, "mule"); const to = text.match(/whispers to (\w+)/)?.[1];
    if (to) { Scene.focus(to); Scene.whisper(to); Sound.whisper(); await pause(3000); }
    else if (text.includes("switches")) { Scene.overview(); await pause(300); e.state.power ? Sound.powerOn() : Sound.powerOff(); await pause(2600); }
  }
  else if (cause === "foreseen") { Scene.focus(e.about); Scene.fulfil(e.did, false); await pause(1500); }
  else if (cause === "surprise") { Scene.focus(e.about); await pause(500); Scene.fulfil(e.did, true); Sound.surprise(); Scene.shake(6); $("surprise").querySelector("p").textContent = words(text.replace(/^[^:]*: /, "")); $("surprise").hidden = false; await pause(3000); $("surprise").hidden = true; }
  else if (cause === "vault") { Scene.shot("vault"); await pause(900); Scene.vault(text.includes("wrong") ? "wrong" : "right"); Sound.vault(); if (text.includes("wrong")) setTimeout(Sound.surprise, 1800); await caption(text, 9500); }
  else if (cause === "ending") { Scene.foresee(); const kind = world.outcome; Scene.end(kind); if (kind === "fallen") { Scene.shot("landing"); Sound.crash(); } else { Scene.overview(); Sound.triumph(); } await caption(kind === "peace" ? "A treaty is signed. Terminus is at peace." : text, 6500); }
  else if (cause === "fleet") { Scene.shot(text.includes("lands") ? "landing" : "fleet"); Sound.omen(); await caption(text, 4200); }
  else if (cause === "story" || cause === "start") { const place = /Empire/.test(text) ? "city hall" : /coded order/.test(text) ? "spaceport" : null; place ? Scene.shot(place) : Scene.overview(); if (cause === "story") Sound.omen(); await caption(text, 4600); }
  else if (text.includes(" walks from ")) { if (world.minds[who]) { Scene.focus(who); await pause(3000); } }
  else if (text.includes("signals the fleet")) { const order = text.match(/: (\w+)/)[1]; Scene.shot("signal"); Scene.signal(order); Sound.signal(); await caption(text, 3400); }
}
async function replay() {
  if (playing) return; playing = true;
  while (queue.length) { controls(); try { await play(queue.shift()); } catch (error) { console.error(error); } }
  playing = false; skipping = false; Scene.setState(state(world)); hud(state(world)); if (!world.busy) { Scene.foresee(); Scene.overview(); } controls(); finish();
}
const state = s => ({turn: s.turn, places: s.places, power: s.power, distance: s.distance, order: s.order});

// ---------- the panels ----------
function hud(s) {
  $("turn").textContent = s.turn; $("power-state").textContent = s.power ? "on" : "off"; document.body.classList.toggle("off", !s.power);
  $("fleet-state").textContent = world?.outcome === "peace" && !playing ? "Fleet turning home" : s.distance === 0 ? "Fleet landed" : s.distance >= 12 ? "Fleet gone home" : `Fleet ${s.distance} ${s.distance === 1 ? "turn" : "turns"} away, ${{advance: "advancing", hold: "holding", withdraw: "leaving"}[s.order]}`;
  $("rail").className = s.order; $("rail").firstChild.style.left = s.distance / 12 * 100 + "%"; Sound.tension(Math.min(1, Math.max(.15, 1 - s.distance / 10)));
}
function controls() {
  const thinking = world?.busy, wait = sending || playing || !!thinking, over = !!world?.ending;
  for (const b of $("moves").children) b.disabled = wait || over; for (const b of $("compose").querySelectorAll("button.main")) b.disabled = wait || over;
  $("compose").hidden = !composing; $("moves").hidden = composing || over; $("again").hidden = !over || wait;
  $("power").firstChild.textContent = world?.power ? "Cut the power" : "Restore the power"; $("power-help").textContent = world?.power ? "In the dark, nobody can signal the fleet" : "The fleet can be signalled again";
  $("note").className = problem ? "bad" : ""; $("note").textContent = problem || (over ? "The story is over." : thinking ? thinking + " is thinking…" : wait ? "The turn unfolds…" : "Your move, Mule.");
  const f = world?.forecast; $("forecast").textContent = f && thinking === f.who ? `The Plan expects ${f.who} to ${words(f.action)}, ${Math.round(f.chance * 100)}%` : "";
  if (!playing) { Scene.think(world?.minds[thinking] || ROLE[thinking] ? thinking : ""); if (ROLE[thinking]) Scene.focus(thinking); }
  $("score").textContent = world ? `${world.surprises} of ${world.predictions}` : "0";
}
function journal() {
  if (!$("journal").classList.contains("open") || !world) return;
  $("pages").replaceChildren(...["Minds", "Senses", "The Plan", "Story"].map(name => { const b = make("button", name); b.setAttribute("aria-pressed", name === page); b.onclick = () => { page = name; journal(); }; return b; }));
  const out = $("page"), open = out.querySelector("details")?.open, parts = []; const names = page === "Minds" ? Object.keys(world.minds) : Object.keys(ROLE); if (!names.includes(eyes)) eyes = "Hardin";
  if (page === "Minds" || page === "Senses") { const who = make("div"); who.id = "who"; who.append(...names.map(n => { const b = make("button", n); b.setAttribute("aria-pressed", n === eyes); b.onclick = () => { eyes = n; journal(); }; return b; })); parts.push(who); }
  if (page === "Minds") {
    const m = world.minds[eyes], d = make("details"); d.open = !!open; d.append(make("summary", "The exact note Claude was given"), make("pre", m.prompt || "Nothing yet"));
    parts.push(make("p", ROLE[eyes] + ", played by Claude Haiku", "soft"), make("h3", "Feels"), make("p", m.feeling || "Has not acted yet", "gold"), make("h3", "Thinks"), make("p", m.thinking || "Nothing yet"), make("h3", "Remembers"), ...(m.recent.length ? m.recent : ["Nothing yet"]).map(t => make("p", words(t), "soft")), d, make("p", `Last call ${(m.ms / 1000).toFixed(1)} s, cost so far $${m.cost.toFixed(4)}`, "soft"));
  } else if (page === "Senses") {
    parts.push(make("p", `Only what ${eyes} saw, heard or was told. Nobody sees everything.`, "soft"), ...[...world.seen[eyes]].reverse().map(e => { const p = make("p"); p.append(make("b", `Turn ${e.turn}, ${e.how}: `, "gold"), e.text); return p; }));
  } else if (page === "The Plan") {
    parts.push(make("p", "The local model d3 plays Seldon's Plan. Each bar is the chance it gave to what really happened. Red, under 25%, is a surprise. Three surprises before turn 5, and Seldon's recording is wrong.", "soft"), ...[...world.plan].reverse().map(g => { const row = make("div", "", "guess" + (g.surprised ? " surprised" : "")), bar = make("i"); bar.style.width = g.chance * 100 + "%"; row.append(make("span", `${g.turn}. ${g.who}, ${words(g.did)}`), bar, make("span", Math.round(g.chance * 100) + "%")); row.title = "Expected: " + words(g.expected); return row; }));
  } else parts.push(...[...world.story].reverse().filter(e => e.n <= last - queue.length).map(e => make("p", `${e.turn}. ${words(e.text)}`, e.kind === "tool" ? "refused" : e.kind)));
  const top = $("journal").scrollTop; out.replaceChildren(...parts); $("journal").scrollTop = top;
}
function openJournal(name) { if (name) { eyes = name; page = world.minds[name] ? "Minds" : "Senses"; } $("journal").classList.add("open"); journal(); $("close-journal").focus(); }
function finish() {
  if (!world.ending || world.busy || playing || sending || ended) return; ended = true; const cut = world.ending.indexOf(".") + 1, [name, , won] = GOALS[goal];
  $("end").querySelector("h2").textContent = world.ending.slice(0, cut); $("how").textContent = world.ending.slice(cut); $("history").textContent = world.epilogue; $("history").hidden = !world.epilogue;
  $("result").textContent = `Your aim was “${name}”, and you ${won(world) ? "did it" : "failed"}. The Plan was surprised ${world.surprises} times in ${world.predictions}.${world.vault === "wrong" ? " Even Seldon was wrong." : ""}`; $("end").hidden = false; $("dock").hidden = true; $("new").focus();
}

// ---------- talking to the world ----------
function intro() {
  $("goals").replaceChildren(...Object.entries(GOALS).map(([key, [name, how]]) => { const b = make("button"); b.append(make("b", name), make("span", how)); b.setAttribute("aria-pressed", key === goal); b.onclick = () => { goal = key; intro(); }; return b; })); $("intro").hidden = false;
}
async function poll() {
  let s; try { s = await (await fetch("/state")).json(); } catch { problem = "The world has stopped. Start it again in the terminal."; controls(); return; }
  if (problem.startsWith("The world has")) problem = ""; world = s;
  if (s.run !== run) {  // first visit, or a new game
    run = s.run; queue = []; ended = false; goal = localStorage.getItem("goal " + run) || goal; last = s.story.at(-1).n; Scene.reset(); Scene.setState(state(s), true); hud(state(s)); Scene.overview();
    if (s.turn === 0) { $("dock").hidden = true; intro(); } else if (s.outcome) Scene.end(s.outcome);
  }
  const fresh = s.story.filter(e => e.n > last); if (fresh.length) { last = fresh.at(-1).n; queue.push(...fresh); }
  if (queue.length) replay(); else if (!playing) finish(); controls(); journal();
}
async function act(action, to = "Hardin", text = "") {
  if (sending || playing) return; sending = true; problem = ""; composing = false; Sound.click(); document.activeElement?.blur(); controls();
  try { const r = await (await fetch("/act", {method: "POST", headers: {"Content-Type": "application/json"}, body: JSON.stringify({action, text, to})})).json(); if (r.error) { problem = r.error; composing = action === "whisper"; } else if (action === "whisper") $("text").value = ""; }
  catch { problem = "Could not reach the world."; }
  sending = false; await poll();
}
function compose() { composing = true; controls(); const to = chosen(); document.querySelectorAll("#compose canvas").forEach(k => Scene.portrait(k, k.parentNode.querySelector("input").value, false)); $("ideas").replaceChildren(...IDEAS[to].map(t => { const b = make("button", t); b.type = "button"; b.onclick = () => { $("text").value = t; $("text").focus(); }; return b; })); Scene.focus(to); }
const chosen = () => document.querySelector("#compose input:checked").value;

$("go-whisper").onclick = () => { compose(); $("text").focus(); }; $("back").onclick = () => { composing = false; Scene.overview(); controls(); };
document.querySelectorAll("#compose input[type=radio]").forEach(i => i.onchange = compose); $("compose").onsubmit = e => { e.preventDefault(); act("whisper", chosen(), $("text").value); };
$("power").onclick = () => act("power"); $("wait").onclick = () => act("wait");
$("begin").onclick = async () => { Sound.start(); $("begin").blur(); localStorage.setItem("goal " + run, goal); $("intro").hidden = true; queue.unshift(world.story[0]); await replay(); $("dock").hidden = false; };
$("again").onclick = $("new").onclick = async () => { $("end").hidden = true; await act("new"); }; $("stay").onclick = () => { $("end").hidden = $("dock").hidden = false; $("end").hidden = true; $("again").focus(); };
$("sound").onclick = () => { Sound.start(); $("sound").textContent = Sound.toggle() ? "Sound on" : "Sound off"; };
$("open-journal").onclick = () => $("journal").classList.contains("open") ? $("journal").classList.remove("open") : openJournal(); $("close-journal").onclick = () => { $("journal").classList.remove("open"); $("open-journal").focus(); };
$("talk").onclick = () => advance?.(); $("scene").onclick = e => { if (playing) return advance?.(); const name = Scene.at(e.clientX, e.clientY); if (name && world) openJournal(name); };
$("scene").onmousemove = e => $("scene").style.cursor = !playing && Scene.at(e.clientX, e.clientY) ? "pointer" : "";
addEventListener("keydown", e => { if (/INPUT|BUTTON|SUMMARY/.test(e.target.tagName)) return; if (e.key === " " || e.key === "Enter") { e.preventDefault(); advance?.(); } if (e.key === "Escape") { if ($("journal").classList.contains("open")) $("journal").classList.remove("open"); else if (playing) { skipping = true; advance?.(); } } });
poll(); setInterval(poll, 800);
