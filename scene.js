"use strict";
// Draws the living town of Terminus on a canvas. It knows nothing about the rules:
// game.js tells it the state of the world and which moments to show.
const Scene = (() => {
const cv = document.getElementById("scene"), ctx = cv.getContext("2d");
let c = ctx;  // the canvas being drawn on: the scene, or a portrait
const CALM = matchMedia("(prefers-reduced-motion: reduce)").matches;
const PLACES = {"city hall": 520, plaza: 1600, spaceport: 2700}, PLANT = 1060, VAULT = 2130, MID = 1600, FEET = 92;
const TAU = Math.PI * 2;
const clamp = (v, a = 0, b = 1) => Math.max(a, Math.min(b, v)), lerp = (a, b, t) => a + (b - a) * t;
const rgb = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16));
const mix = (a, b, t) => { const p = rgb(a), q = rgb(b); return "#" + p.map((v, i) => Math.round(lerp(v, q[i], t)).toString(16).padStart(2, "0")).join(""); };
let seed = 7;
const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;

let W = 0, H = 0, dpr = 1, now = 0;
let st = {turn: 0, places: {Hardin: "city hall", Rodric: "spaceport", Pirenne: "city hall", Mallow: "spaceport"}, power: true, distance: 8, order: "advance"};
let day = 0, far = 8, cutAt = -99, landing = 0, quake = 0, ended = "", vault = "", vaultAt = 0, beam = null, wisp = null, speaker = "", thinker = "";
const cam = {x: MID, z: .5, y: 0}, aim = {x: MID, z: .5, y: 0, on: null};

function resize() { dpr = Math.min(devicePixelRatio || 1, 2); W = innerWidth; H = innerHeight; cv.width = W * dpr; cv.height = H * dpr; }
addEventListener("resize", resize); resize();

// ---------- small drawing helpers ----------
const unit = () => H / 820;
const horizon = () => H * (.63 + cam.y);
function layer(par) {
  const s = unit() * (1 + (cam.z - 1) * (.25 + .75 * par));
  c.setTransform(dpr * s, 0, 0, dpr * s, dpr * (W / 2 - (MID + (cam.x - MID) * par) * s), dpr * horizon());
  return s;
}
const flat = () => c.setTransform(dpr, 0, 0, dpr, 0, 0);
const toScreen = (x, y) => { const s = unit() * cam.z; return [W / 2 + (x - cam.x) * s, horizon() + y * s]; };
function box(x, y, w, h, fill) { c.fillStyle = fill; c.fillRect(x, y, w, h); }
function shape(d, fill) { c.fillStyle = fill; c.fill(new Path2D(d)); }
function oval(x, y, rx, ry, fill) { c.fillStyle = fill; c.beginPath(); c.ellipse(x, y, rx, ry, 0, 0, TAU); c.fill(); }
function line(points, width, stroke) { c.strokeStyle = stroke; c.lineWidth = width; c.lineCap = "round"; c.beginPath(); points.forEach(([x, y], i) => i ? c.lineTo(x, y) : c.moveTo(x, y)); c.stroke(); }
function fade(x0, y0, x1, y1, ...stops) { const g = c.createLinearGradient(x0, y0, x1, y1); stops.forEach((s, i) => g.addColorStop(i / (stops.length - 1), s)); return g; }
const glows = {};
function glow(x, y, r, color, alpha = 1) {
  if (alpha <= 0) return;
  if (!glows[color]) {
    const g = document.createElement("canvas"); g.width = g.height = 128; const k = g.getContext("2d"), [a, b, d] = rgb(color), q = k.createRadialGradient(64, 64, 0, 64, 64, 64);
    q.addColorStop(0, `rgba(${a},${b},${d},1)`); q.addColorStop(.35, `rgba(${a},${b},${d},.35)`); q.addColorStop(1, `rgba(${a},${b},${d},0)`); k.fillStyle = q; k.fillRect(0, 0, 128, 128); glows[color] = g;
  }
  c.save(); c.globalCompositeOperation = "lighter"; c.globalAlpha = clamp(alpha); c.drawImage(glows[color], x - r, y - r, r * 2, r * 2); c.restore();
}

// ---------- the light of the day: morning at turn 0, night at turn 8 ----------
const SKY = [[0, "#2c5c86", "#d99a78", "#ffe0a8", .06], [2.5, "#2f7fae", "#8fcbd6", "#f1ecd0", 0], [5, "#33508a", "#cf8463", "#ffc47c", .2],
  [7, "#171d49", "#7a3a57", "#e2653f", .45], [9, "#060a1c", "#162347", "#44325a", .62]];
function light() {
  const t = clamp(day, 0, 9); let i = 0; while (i < SKY.length - 2 && t > SKY[i + 1][0]) i++;
  const a = SKY[i], b = SKY[i + 1], k = (t - a[0]) / (b[0] - a[0]);
  return {top: mix(a[1], b[1], k), mid: mix(a[2], b[2], k), low: mix(a[3], b[3], k), dark: lerp(a[4], b[4], k)};
}
// The blackout spreads out from the power plant, light by light.
const powered = x => Math.abs(x - PLANT) < (now - cutAt) * 1300 ? st.power : !st.power;

// ---------- particles ----------
let bits = [];
function spark(o) { if (bits.length < 900) bits.push({vx: 0, vy: 0, g: 0, age: 0, life: 1, size: 4, grow: 0, color: "#ffffff", add: false, alpha: 1, ...o}); }
function drawBits(dt) {
  bits = bits.filter(b => (b.age += dt) < b.life);
  for (const b of bits) {
    b.vy += b.g * dt; b.x += b.vx * dt; b.y += b.vy * dt; const k = 1 - b.age / b.life, r = b.size + b.grow * b.age;
    if (b.add) glow(b.x, b.y, r * 2.4, b.color, k * b.alpha);
    else { c.globalAlpha = k * b.alpha; oval(b.x, b.y, r, r, b.color); c.globalAlpha = 1; }
  }
}
const chance = (perSecond, dt) => Math.random() < perSecond * dt;

// ---------- far away: sky, moons, mountains, skyline ----------
const stars = Array.from({length: 240}, () => [rnd(), rnd() * .7, .4 + rnd() * 1.3, rnd() * 6]);
const clouds = Array.from({length: 7}, () => [rnd() * 3400, -640 + rnd() * 260, .7 + rnd() * 1.1, 5 + rnd() * 9]);
const ridge = (step, low, high) => { let d = "M-1400 40"; for (let x = -1400; x <= 4600; x += step) d += `L${x} ${-low - rnd() * high}L${x + step * .5} ${-low * .55 - rnd() * high * .4}`; return new Path2D(d + "L4700 40Z"); };
const ridges = [ridge(330, 190, 150), ridge(250, 110, 100)];
const towers = Array.from({length: 74}, (_, i) => [-700 + i * 62 + rnd() * 30, 26 + rnd() * 34, 70 + rnd() * rnd() * 230, rnd()]);

function sky(L) {
  flat(); const h = horizon();
  c.fillStyle = fade(0, -H * .1 + H * cam.y * .4, 0, h, L.top, L.mid, L.low); c.fillRect(0, 0, W, H);
  const night = clamp((day - 5) / 3 + (st.power ? 0 : .35));
  if (night > 0) for (const [x, y, r, p] of stars) { c.globalAlpha = night * (.55 + .45 * Math.sin(now * 1.4 + p)); oval(x * W, y * h, r, r, "#fff"); } c.globalAlpha = 1;
  const sun = [W * (.14 + day * .085), h * (.62 - Math.sin(clamp(day / 7.5) * Math.PI) * .42 + Math.max(0, day - 5) * .13)];
  if (day < 8.4) { glow(sun[0], sun[1], H * .42, "#ff9a4a", .34); glow(sun[0], sun[1], H * .1, "#ffd890", .6); oval(sun[0], sun[1], H * .036, H * .036, "#fffbea"); }
  // the ringed neighbour and its moon
  c.save(); c.translate(W * .73 - (cam.x - MID) * .03, h * .3); c.rotate(-.35); const r = H * .1;
  const ring = (a, b) => { for (const [k, w, o] of [[2, .1, .75], [1.72, .13, .5], [1.5, .05, .35]]) { c.globalAlpha = o; c.strokeStyle = "#f6dfb4"; c.lineWidth = r * w; c.beginPath(); c.ellipse(0, 0, r * k, r * k * .22, 0, a, b); c.stroke(); } c.globalAlpha = 1; };
  ring(Math.PI, TAU); c.fillStyle = fade(-r, -r, r, r, "#fff0d2", "#d79f70", "#4d3340"); c.beginPath(); c.arc(0, 0, r, 0, TAU); c.fill();
  c.save(); c.clip(); c.globalAlpha = .2; for (let i = -4; i < 5; i++) box(-r, i * r * .24, r * 2, r * (.05 + .05 * (i & 1)), "#6b3a2a"); c.restore(); ring(0, Math.PI); c.restore();
  oval(W * .6 - (cam.x - MID) * .02, h * .13, H * .015, H * .015, "#f2e6d2");
  layer(.12); for (const [x, y, s, v] of clouds) { const px = -300 + (x + now * v) % 3800; c.globalAlpha = .32; for (const [dx, dy, a, b] of [[0, 0, 150, 17], [-70, -13, 80, 19], [50, -20, 95, 23], [120, -5, 70, 13]]) oval(px + dx * s, y + dy * s, a * s, b * s, mix(L.low, "#ffffff", .25)); c.globalAlpha = 1; }
}
function distance(L) {
  layer(.2); c.fillStyle = fade(0, -340, 0, 40, mix(L.mid, "#22384f", .5), mix(L.low, L.mid, .35)); c.fill(ridges[0]);
  layer(.32); c.fillStyle = fade(0, -210, 0, 40, mix(L.mid, "#152c40", .7), mix(L.low, "#5a6a70", .45)); c.fill(ridges[1]);
  layer(.5); const wall = mix(L.mid, "#142534", .74);
  for (const [x, w, h, k] of towers) {
    box(x, -h, w, h + 30, wall); if (k > .7) shape(`M${x} ${-h}h${w}l${-w / 2} -34z`, wall); else if (k > .4) oval(x + w / 2, -h, w / 2, w / 2.4, wall);
    if (powered(x)) { c.fillStyle = "#ffd27a"; c.globalAlpha = .3 + clamp(day / 8) * .6; for (let y = -h + 12; y < -14; y += 15) for (let i = 5; i < w - 6; i += 10) if ((i * 7 + y * 3 + x * 5 | 0) % 5 < 2) c.fillRect(x + i, y, 3.4, 5); c.globalAlpha = 1; }
  }
}

// ---------- the fleet of Anacreon ----------
function ship(size, burn, t) {
  c.save(); c.scale(size, size);
  const f = 1 + Math.sin(t * 31) * .12;
  glow(112, 0, 52 * burn, "#ff8a3c", .95); glow(104, 0, 22 * burn, "#fff0c0", 1);
  shape(`M96 -11L${96 + 62 * burn * f} 0L96 13Z`, "#ffbd66");
  shape("M10 -20L74 -66L96 -62L70 -20Z", "#5d1a14"); shape("M-10 16L64 62L92 58L62 16Z", "#44110f");
  shape("M-134 2L-52 -19L58 -29L96 -15V16L62 27L-46 17Z", fade(0, -30, 0, 28, "#e9694a", "#96281b", "#3b0d10"));
  shape("M-134 2L-52 -19L-30 -21L-60 0Z", "#ff9a72"); shape("M-22 -23L6 -46L40 -46L58 -29Z", fade(0, -46, 0, -22, "#c34b34", "#6f1f18"));
  shape("M-8 -30L8 -41H26L22 -30Z", "#ffe39a"); for (let i = 0; i < 7; i++) box(-44 + i * 17, -5, 8, 4, "#ffd98a");
  oval(38, 4, 9, 9, "#f7c14e"); oval(38, 4, 5, 5, "#7c2017"); c.restore();
}
const ESCORT = [[150, -78, .46], [150, 82, .46], [270, -28, .4], [285, 118, .34], [265, -146, .34], [390, 40, .3], [400, -88, .28]];
function fleet() {
  if (far > 11.8 || landing) return;
  const s = layer(.35), near = clamp((12 - far) / 11.5), size = .1 + near ** 2.1 * 1.5, x = 1640 + (far - 3) * 95, y = lerp(-640, -400, near) + Math.sin(now * .7) * 6, away = st.order === "withdraw" || ended === "peace" ? -1 : 1;
  c.save(); c.translate(x, y); c.scale(away, 1); const burn = st.order === "hold" ? .35 : 1;
  ESCORT.slice(0, Math.round(2 + near * 6)).forEach(([dx, dy, k], i) => { c.save(); c.translate(dx * size * 1.25, dy * size * 1.25 + Math.sin(now + i) * 5); ship(size * k * 1.5, burn, now + i); c.restore(); });
  ship(size, burn, now); c.restore();
  if (far < 3.4 && away > 0) for (let i = 0; i < 3; i++) { const a = Math.sin(now * .5 + i * 2) * 260; c.save(); c.globalCompositeOperation = "lighter"; c.globalAlpha = .13; c.fillStyle = fade(0, y, 0, 60, "#ffe0c0", "#ff704010"); c.beginPath(); c.moveTo(x + i * 60 - 60, y + 20); c.lineTo(x + a - 90 + i * 130, 60); c.lineTo(x + a + 60 + i * 130, 60); c.fill(); c.restore(); }
}

// ---------- the town ----------
const lights = [];  // every window and lamp: x, y, w, h, colour, glow
const lit = (x, y, w, h, color = "#ffd27a", g = 22) => lights.push([x, y, w, h, color, g]);
const houses = []; for (let x = -260; x < 3560; x += 78 + rnd() * 44) if (![520, 1060, 1600, 2130, 2700].some(p => Math.abs(p - x) < (p === 1600 ? 90 : 190))) houses.push([x, 74 + rnd() * 40, 66 + rnd() * 96, rnd(), rnd()]);
for (const [x, w, h] of houses) for (let y = -h + 16; y < -28; y += 30) for (let i = 14; i < w - 18; i += 26) if (rnd() > .3) lit(x + i, y, 11, 15, "#ffcb70", 17);
for (const o of [-150, -108, 96, 138]) lit(520 + o, -118, 15, 38); for (const o of [-272, -240, 232, 264]) lit(520 + o, -78, 14, 24);
for (const o of [-300, -262, -224, -186, -148]) lit(2700 + o, -76, 22, 20, "#ffe2a0"); for (let i = 0; i < 5; i++) lit(2664 + i * 15, -290, 10, 17, "#ffe9b8", 26);
for (let x = -60; x < 3400; x += 270) lit(x + 32, -86, 14, 9, "#ffe0a0", 78);

function dome(x, y, r, a, b) { c.fillStyle = fade(x - r, 0, x + r, 0, a, b); c.beginPath(); c.arc(x, y, r, Math.PI, 0); c.fill(); c.globalAlpha = .25; for (const k of [.33, .7]) { c.strokeStyle = "#fff"; c.lineWidth = 2; c.beginPath(); c.ellipse(x, y, r * k, r, 0, Math.PI, TAU); c.stroke(); } c.globalAlpha = 1; }
const stone = (x, w) => fade(x, 0, x + w, 0, "#fbf3df", "#dccfb2", "#a79b86");
function cityHall() {
  c.save(); c.translate(520, 0);
  for (const x of [-300, 196]) { box(x, -112, 104, 112, stone(x, 104)); box(x - 6, -120, 116, 10, "#cbbd9d"); }
  box(-196, -172, 392, 172, stone(-196, 392)); box(-206, -184, 412, 14, "#cfc2a4"); shape("M-120 -184L0 -236L120 -184Z", "#eadfc6"); oval(0, -204, 13, 13, "#c99327");
  box(-88, -262, 176, 40, stone(-88, 176)); dome(0, -262, 88, "#47b0ab", "#0e4148"); box(-13, -384, 26, 36, "#e8dcc0"); dome(0, -384, 15, "#e8b64c", "#8a5b12"); box(-2, -452, 4, 56, "#6d5a3a");
  c.fillStyle = "#e8a92c"; c.beginPath(); c.moveTo(2, -452); for (let i = 0; i <= 10; i++) c.lineTo(2 + i * 6.4, -452 + Math.sin(now * 4 - i * .7) * i * .5); for (let i = 10; i >= 0; i--) c.lineTo(2 + i * 6.4, -420 + Math.sin(now * 4 - i * .7) * i * .5); c.fill();
  shape("M-30 0V-84A30 30 0 0 1 30 -84V0Z", "#27343a"); box(-1, -110, 2, 110, "#51626a");
  for (const o of [-176, -130, -84, -44, 30, 70, 116, 162]) { box(o, -168, 16, 160, fade(o, 0, o + 16, 0, "#fffaf0", "#b9ac92")); box(o - 3, -172, 22, 7, "#efe5cd"); box(o - 3, -12, 22, 8, "#cdbf9f"); }
  for (let i = 0; i < 4; i++) box(-216 - i * 9, -8 + i * 7, 432 + i * 18, 8, i & 1 ? "#cbbd9d" : "#e6dabf"); c.restore();
}
function plant() {
  c.save(); c.translate(PLANT, 0);
  c.fillStyle = fade(-90, 0, 90, 0, "#e6e8e2", "#aab4b2", "#5d6d72"); c.fill(new Path2D("M-94 0Q-46 -130 -62 -262H62Q46 -130 94 0Z")); oval(0, -262, 62, 9, "#43535a"); box(-60, -226, 120, 9, "#c8543a");
  dome(150, 0, 74, "#b9c9c6", "#3f565e"); box(70, -14, 160, 14, "#6f7f80"); oval(150, -36, 22, 22, "#1c2b33");
  c.save(); c.translate(150, -36); c.strokeStyle = powered(PLANT + 150) ? "#bff6ff" : "#40545c"; c.lineWidth = 2; for (let i = 0; i < 3; i++) { c.beginPath(); c.ellipse(0, 0, 17, 6, i * 1.05 + now * (powered(PLANT) ? .8 : 0), 0, TAU); c.stroke(); } c.restore(); c.restore();
}
function plaza() {
  c.save(); c.translate(1600, 0);
  for (const [x, a] of [[-270, "#c8543a"], [-196, "#2b8a86"], [156, "#d79a2b"], [232, "#6a5594"]]) { box(x + 4, -44, 4, 46, "#5a4632"); box(x + 54, -44, 4, 46, "#5a4632"); box(x, -20, 62, 22, "#8c6a47"); for (let i = 0; i < 6; i++) oval(x + 8 + i * 9, -23, 5, 5, ["#d9643a", "#e0b040", "#7aa050"][i % 3]); for (let i = 0; i < 5; i++) shape(`M${x - 4 + i * 14} -46h14l-3 -20h-8z`, i & 1 ? "#f5ead2" : a); }
  box(-44, -30, 88, 30, "#c5b797"); box(-33, -330, 66, 304, stone(-33, 66)); for (const y of [-90, -170, -232]) { box(-37, y, 74, 6, "#cdbf9f"); shape(`M-7 ${y + 48}v-26a7 7 0 0 1 14 0v26z`, "#39484e"); }
  box(-42, -340, 84, 14, "#cdbf9f"); shape("M-42 -340L0 -432L42 -340Z", fade(-42, 0, 42, 0, "#3fa39f", "#0f444a")); box(-2, -458, 4, 30, "#c99327"); oval(0, -290, 25, 25, "#4a3a26"); oval(0, -290, 21, 21, "#f8eed5");
  const h = (day / 9) * TAU; line([[0, -290], [Math.sin(h) * 10, -290 - Math.cos(h) * 10]], 3, "#27343a"); line([[0, -290], [Math.sin(h * 12) * 16, -290 - Math.cos(h * 12) * 16]], 2, "#27343a"); c.restore();
}
function vaultHouse() {
  c.save(); c.translate(VAULT, 0); const open = vault ? clamp((now - vaultAt) / 1.6) : 0;
  box(-112, -96, 224, 96, fade(-112, 0, 112, 0, "#8f9aa2", "#6b757f", "#3b444e")); box(-122, -106, 244, 12, "#aeb7bb"); dome(0, -106, 96, "#93a0a8", "#333d48");
  c.fillStyle = "#0a141c"; c.beginPath(); c.arc(0, -40, 36, Math.PI, 0); c.lineTo(36, 0); c.lineTo(-36, 0); c.fill();
  if (open) glow(0, -30, 120 * open, vault === "wrong" ? "#ff5a4a" : "#5fdcff", .9);
  c.save(); c.beginPath(); c.arc(0, -40, 36, Math.PI, 0); c.lineTo(36, 0); c.lineTo(-36, 0); c.clip(); for (const s of [-1, 1]) box(s < 0 ? -36 - open * 34 : open * 34, -80, 36, 80, s < 0 ? "#56636d" : "#4b5761"); c.restore();
  for (const x of [-94, -66, 54, 82]) box(x, -92, 12, 90, "#a4aeb4"); box(-130, -8, 260, 10, "#aeb7bb"); c.restore();
}
function spaceport() {
  c.save(); c.translate(2700, 0);
  c.fillStyle = fade(-350, 0, -90, 0, "#d9dfdb", "#87979b"); c.beginPath(); c.ellipse(-218, -84, 134, 66, 0, Math.PI, 0); c.lineTo(-84, 0); c.lineTo(-352, 0); c.fill(); for (let i = 0; i < 6; i++) box(-352 + i * 53, -86, 3, 86, "#6b7c81"); box(-256, -48, 76, 48, "#27343a"); for (let i = 0; i < 5; i++) box(-256, -48 + i * 10, 76, 2, "#465860");
  shape("M-14 0L-7 -270H7L14 0Z", fade(-14, 0, 14, 0, "#eef2ef", "#6e8186")); shape("M-52 -304H52L38 -258H-38Z", "#174a52"); box(-56, -312, 112, 9, "#d5dcd8"); box(-2, -372, 4, 62, "#56666b");
  c.save(); c.translate(0, -330); c.scale(Math.cos(now * 1.2), 1); c.strokeStyle = "#dfe6e2"; c.lineWidth = 5; c.beginPath(); c.arc(0, 0, 24, .3, Math.PI - .3); c.stroke(); c.restore();
  // a trade ship on its pad, with a gantry beside it
  for (let y = 0; y > -290; y -= 36) { line([[232, y], [262, y - 36]], 3, "#7a5a44"); line([[262, y], [232, y - 36]], 3, "#7a5a44"); } box(229, -300, 5, 300, "#93664a"); box(260, -300, 5, 300, "#7a5a44"); box(180, -214, 52, 7, "#93664a");
  shape("M114 -40L78 0H122Z", "#a83019"); shape("M182 -40L218 0H174Z", "#7c2212"); c.fillStyle = fade(108, 0, 188, 0, "#ffffff", "#c3ced0", "#5f7278"); c.fill(new Path2D("M112 -14V-190Q112 -270 148 -322Q184 -270 184 -190V-14Z")); shape("M124 -262Q134 -298 148 -322Q162 -298 172 -262Z", "#c8422b"); oval(148, -206, 15, 15, "#a9b6b8"); oval(148, -206, 11, 11, "#1f4c5c"); box(112, -110, 72, 7, "#c8422b"); box(74, -4, 148, 8, "#4d5a5e"); c.restore();
}
function town() {
  layer(1);
  for (const [x, w, h, k, r] of houses) {
    const a = mix("#e2cfa9", "#b99a78", k); box(x, -h, w, h, fade(x, 0, x + w, 0, a, mix(a, "#4e4034", .5))); box(x - 4, -h - 5, w + 8, 8, mix(a, "#6b563f", .4));
    if (r > .55) dome(x + w / 2, -h - 4, w * .42, mix("#3f9d9b", "#c97a4a", k), "#24434a"); else if (r > .25) shape(`M${x - 5} ${-h - 4}L${x + w / 2} ${-h - 38}L${x + w + 5} ${-h - 4}Z`, mix("#a5583d", "#4b6a74", k));
    for (let y = -h + 16; y < -28; y += 30) for (let i = 14; i < w - 18; i += 26) box(x + i, y, 11, 15, "#33424a");
  }
  plant(); vaultHouse(); cityHall(); plaza(); spaceport();
  for (let x = -60; x < 3400; x += 270) { line([[x, 34], [x, -78], [x + 12, -90], [x + 38, -90]], 5, "#35454b"); box(x + 28, -90, 22, 6, "#35454b"); }
}
function ground(L) {
  layer(1);
  c.fillStyle = fade(0, -6, 0, 420, "#d8bf8c", "#a88859", "#4c3d2e"); c.fillRect(-1800, -2, 7000, 900);
  c.fillStyle = fade(0, 48, 0, 132, "#e9d8b2", "#c4ab7e"); c.fillRect(-1800, 48, 7000, 84); box(-1800, 46, 7000, 3, "#fbf0d2"); box(-1800, 132, 7000, 5, "#8a6f49");
  c.strokeStyle = "#a88d62"; c.lineWidth = 1.5; c.globalAlpha = .55; c.beginPath(); for (let x = -1800; x < 5200; x += 76) { c.moveTo(x, 49); c.lineTo(x - 30, 132); } for (const y of [70, 97]) { c.moveTo(-1800, y); c.lineTo(5200, y); } c.stroke(); c.globalAlpha = 1;
  // the fountain in the plaza
  oval(1730, 26, 82, 17, "#8d8269"); oval(1730, 21, 74, 13, "#dfd3b6"); oval(1730, 21, 64, 10, mix("#6ec6cf", L.mid, .3)); box(1724, -22, 12, 42, "#cfc2a4"); oval(1730, -22, 24, 6, "#e6dabf");
}
function shining() {
  layer(1); const need = clamp(.14 + Math.abs(day - 2) / 5.5);
  for (const [x, y, w, h, color, g] of lights) if (powered(x)) { c.globalAlpha = .5 + need / 2; box(x, y, w, h, color); c.globalAlpha = 1; glow(x + w / 2, y + h / 2, g * (1 + need * .7), color, (g > 50 ? .8 : .5) * need); }
  if (powered(1600)) { glow(1600, -290, 74, "#ffd98a", .75 * need); }
  if (powered(PLANT)) glow(PLANT + 150, -36, 80 + Math.sin(now * 3) * 9, "#7fe9ff", .8);
  if (powered(2700)) { glow(2700, -374, 18 + 16 * Math.max(0, Math.sin(now * 3)), "#ff5a3c", 1); for (let i = 0; i < 9; i++) glow(2470 + i * 60, 38, 13, "#7fe9ff", (now * 2 + i * .3) % 1); }
}

// ---------- the people ----------
const CAST = {
  Hardin: {coat: "#1f7c80", dark: "#0f474d", legs: "#26343c", skin: "#e8bd97", hair: "#8d9296"}, Rodric: {coat: "#b5361f", dark: "#661710", legs: "#2a2028", skin: "#d9a47b", hair: "#1f1715"},
  Pirenne: {coat: "#b8862a", dark: "#6f4d12", legs: "#5a4016", skin: "#f0cba8", hair: "#f1ede4"}, Mallow: {coat: "#66539a", dark: "#372b5b", legs: "#30263f", skin: "#a9734c", hair: "#1c1412"}};
const folk = {}; let slot = 0;
for (const name in CAST) folk[name] = {x: PLACES[st.places[name]], tx: 0, phase: slot++, face: 1, mood: "calm", walk: false};
function limb(x, y, angle, length, width, color, tip) { c.save(); c.translate(x, y); c.rotate(angle); line([[0, 0], [0, length]], width, color); if (tip) oval(0, length + 1, width * .5, width * .5, tip); c.restore(); }
function person(name, o) {
  const k = CAST[name], swing = o.walk ? Math.sin(o.phase) * .55 : 0, bob = o.walk ? -Math.abs(Math.cos(o.phase)) * 4 : Math.sin(now * 1.8 + k.coat.charCodeAt(1)) * 1.1, robe = name === "Pirenne";
  c.save(); c.scale(o.face, 1); c.globalAlpha = .3; oval(0, 2, 30, 7, "#000"); c.globalAlpha = 1;
  if (name === "Rodric") { const w = Math.sin(now * 2.2) * 4 + (o.walk ? 14 : 0); shape(`M-15 ${-92 + bob}Q-32 -50 ${-34 - w} -14L${2 - w * .3} -16L14 ${-92 + bob}Z`, "#3d0c0c"); shape(`M-15 ${-92 + bob}Q-27 -50 ${-27 - w} -15L-10 -18L0 ${-92 + bob}Z`, "#8c2114"); }
  if (!robe) for (const s of [-1, 1]) { limb(s * 6, -46 + bob, s * swing, 43, 11, k.legs); const a = s * swing; c.save(); c.translate(s * 6 - Math.sin(a) * 43, -46 + bob + Math.cos(a) * 43); shape("M-6 -5H5Q14 -3 14 3H-6Z", "#17130f"); c.restore(); }
  limb(-13, -86 + bob, -swing * .8 + .12, 38, 10, k.dark, k.skin);
  const hem = robe ? -2 : -30, wide = robe ? 24 : 21; c.fillStyle = fade(-22, 0, 22, 0, k.dark, k.coat, mix(k.coat, "#ffffff", .22));
  c.fill(new Path2D(`M-16 ${-91 + bob}Q0 ${-99 + bob} 16 ${-91 + bob}L${wide + swing * 5} ${hem}Q0 ${hem + 6} ${-wide + swing * 5} ${hem}Z`)); line([[4, -92 + bob], [6 + swing * 3, hem + 2]], 1.6, k.dark); box(-18, -58 + bob, 36, 5, k.dark);
  if (name === "Hardin") { c.strokeStyle = "#f2c14e"; c.lineWidth = 3; c.beginPath(); c.arc(1, -90 + bob, 13, .3, Math.PI - .3); c.stroke(); oval(2, -75 + bob, 4.5, 4.5, "#ffd76a"); }
  if (name === "Rodric") { for (const s of [-15, 15]) oval(s, -90 + bob, 8, 4.5, "#f0bd48"); line([[-12, -84 + bob], [14, -60 + bob]], 3, "#f0bd48"); line([[-12, -56 + bob], [-24, -14 + bob]], 4, "#c9ccd0"); }
  if (name === "Mallow") { line([[-14, -88 + bob], [15, -52 + bob]], 3, "#7b5230"); box(8, -56 + bob, 18, 16, "#8c6038"); box(8, -56 + bob, 18, 6, "#6b4627"); }
  const talk = o.talk ? Math.sin(now * 6) * .22 : 0; limb(14, -86 + bob, o.talk ? -1.15 + talk : swing * .8 - .12, 37, 10, mix(k.coat, "#ffffff", .1), k.skin);
  if (robe) { c.save(); c.translate(-14, -56 + bob); c.rotate(-.15); box(-7, -10, 15, 21, "#7c2f22"); box(-5, -8, 11, 17, "#a8452f"); c.restore(); }
  head(name, o, k, -112 + bob); c.restore();
}
function head(name, o, k, y) {
  c.save(); c.translate(1, y); if (o.talk) c.rotate(Math.sin(now * 5) * .03);
  box(-5, 10, 10, 12, mix(k.skin, "#000000", .2)); if (name === "Hardin" || name === "Mallow") oval(-3, -3, 16.5, 16.5, k.hair);
  oval(0, 0, 14.5, 16, k.skin); c.save(); c.globalAlpha = .16; shape("M-14 -2A14.5 16 0 0 0 4 15.5Q-10 8 -14 -2Z", "#000"); c.restore(); oval(-11, 1, 3, 4.5, mix(k.skin, "#000000", .12));
  const blink = (now + k.coat.charCodeAt(2)) % 4 < .12 ? .4 : 2.5; for (const x of [2.5, 9.5]) { oval(x, -1.5, 2.9, blink + .5, "#fff"); oval(x + .8, -1.5, 1.5, blink * .75, "#1b1512"); }
  const [i, u] = {angry: [3.2, -5.2], afraid: [-3, -9], happy: [-.8, -8.4], calm: [0, -7]}[o.mood] || [0, -7]; const brow = name === "Pirenne" ? "#ded8cb" : name === "Hardin" ? "#6f7478" : "#1c1412"; line([[0, u - i * .5], [5, u + i * .5]], 2, brow); line([[8, u + i * .5], [12, u - i * .3]], 2, brow);
  line([[7, 0], [8.5, 4]], 1.4, mix(k.skin, "#5a2a10", .4));
  if (o.talk && Math.sin(now * 17) > -.2) oval(5.5, 9, 3.6, 1.5 + Math.abs(Math.sin(now * 13)) * 2, "#5a1d18"); else { const m = {happy: 2, calm: .4, angry: -1.6, afraid: -1.4}[o.mood] || 0; c.strokeStyle = "#7a352a"; c.lineWidth = 1.8; c.beginPath(); c.moveTo(1.5, 9); c.quadraticCurveTo(5.5, 9 + m * 1.6, 9.5, 9); c.stroke(); }
  if (name === "Hardin") shape("M-15 -1Q-18 -18 -2 -18Q14 -20 14 -6Q6 -12 -3 -10Q-11 -8 -11 0Z", k.hair);
  if (name === "Rodric") { shape("M-15 -4Q-15 -20 0 -20Q15 -20 15 -5L18 -3H-15Z", fade(-15, 0, 15, 0, "#6d7177", "#d5d9dc")); shape("M-13 -17Q-26 -38 6 -34Q-2 -28 6 -19Z", "#d8432a"); box(-15, -7, 31, 3.5, "#f0bd48"); shape("M1 6.4Q6 3.6 11 6.6Q6 7.6 1 6.4Z", k.hair); }
  if (name === "Pirenne") { shape("M-12 5Q-10 34 6 30Q13 22 12 7Q6 13 -2 11Q-9 9 -12 5Z", k.hair); oval(-12, -3, 4, 7, k.hair); c.strokeStyle = "#8a6a2a"; c.lineWidth = 1.4; for (const x of [2.5, 10]) { c.beginPath(); c.arc(x, -1.5, 4.2, 0, TAU); c.stroke(); } line([[-2, -2], [-11, -3]], 1.4, "#8a6a2a"); if (o.talk && Math.sin(now * 17) > -.2) oval(5.5, 11, 3, 2.2, "#5a1d18"); }
  if (name === "Mallow") { oval(0, -10, 25, 5.5, "#2c2140"); shape("M-13 -11Q-12 -27 0 -26Q13 -27 13 -11Z", "#46356b"); box(-13, -15, 26, 4, "#e0a93c"); shape("M-1 6Q6 2.6 13 7Q6 7.8 -1 6Z", k.hair); }
  c.restore();
}
function everyone(dt) {
  layer(1);
  for (const place in PLACES) { const here = Object.keys(folk).filter(n => st.places[n] === place); here.forEach((n, i) => folk[n].tx = PLACES[place] + (i - (here.length - 1) / 2) * 116); }
  for (const name in folk) {
    const p = folk[name], d = p.tx - p.x; p.walk = Math.abs(d) > 3;
    if (p.walk) { const step = Math.min(Math.abs(d), 350 * dt); p.x += Math.sign(d) * step; p.phase += dt * 10; p.face = Math.sign(d); if (chance(7, dt)) spark({x: p.x, y: FEET, vx: -p.face * 20, vy: -14, size: 3, grow: 9, life: .6, color: "#d8c090", alpha: .5}); }
    else { const other = speaker && speaker !== name && st.places[speaker] === st.places[name] ? folk[speaker] : Object.entries(folk).find(([n]) => n !== name && st.places[n] === st.places[name])?.[1]; if (other) p.face = Math.sign(other.x - p.x) || 1; }
    if (thinker === name || speaker === name) { glow(p.x, FEET - 60, 105, speaker === name ? "#ffcf70" : "#7fdcff", .4 + .15 * Math.sin(now * 4)); }
    c.save(); c.translate(p.x, FEET); person(name, {...p, talk: speaker === name});
    if (thinker === name) for (let i = 0; i < 3; i++) { c.globalAlpha = .35 + .65 * Math.max(0, Math.sin(now * 4 - i * .8)); oval(-14 + i * 14, -158, 5, 5, "#fff"); } c.restore();
  }
}
const crowd = Array.from({length: 58}, (_, i) => ({x: 200 + rnd() * 2800, y: 38 + rnd() * 26, v: (rnd() - .5) * 60, k: rnd(), sign: i % 4 === 0, color: ["#4d6670", "#7a5a4a", "#58608a", "#8a7048", "#6d4a5e"][i % 5]})).sort((a, b) => a.y - b.y);
function citizens(dt) {
  layer(1); const many = st.turn >= 7 ? 58 : 17, joy = ended === "peace" || ended === "free";
  crowd.slice().sort((a, b) => a.k - b.k).slice(0, many).sort((a, b) => a.y - b.y).forEach(p => {
    p.x += p.v * dt * (ended === "fallen" ? 5 : 1); if (p.x < 60 || p.x > 3180) p.v *= -1; p.x = clamp(p.x, 59, 3181);
    const hop = (many > 20 ? Math.abs(Math.sin(now * 5 + p.k * 20)) * (joy ? 13 : 5) : 0), s = Math.sin(now * 7 + p.k * 30) * .4; c.save(); c.translate(p.x, p.y - hop); c.scale(.6 * Math.sign(p.v), .6);
    limb(-4, -36, s, 34, 8, "#2a2a30"); limb(4, -36, -s, 34, 8, "#2a2a30"); shape("M-13 -78Q0 -86 13 -78L17 -26H-17Z", p.color); oval(0, -96, 11.5, 12.5, mix("#f0cba8", "#8a5a3a", p.k)); oval(-2, -101, 11, 8, "#2b211c");
    if (many > 20) { limb(11, -74, joy ? 2.9 : 2.5 + s * .4, 32, 7, p.color); if (p.sign) { line([[26, -40], [30, -140]], 4, "#6b4a2c"); box(6, -170, 50, 32, p.k > .5 ? "#f3ead4" : "#d8492e"); if (p.k > .5) oval(31, -154, 7, 7, "#2b8a86"); else shape("M30 -166l5 10h10l-8 7 3 11-10-7-10 7 3-11-8-7h10z", "#ffe0a0"); } } c.restore();
  });
}

// ---------- great moments ----------
const holo = document.createElement("canvas"); holo.width = 440; holo.height = 640;
function seldon() {
  if (!vault) return; const age = now - vaultAt, a = clamp((age - 1) / 1.5) * clamp((26 - age) / 2); if (a <= 0) return; const wrong = vault === "wrong", tint = wrong ? "#ff7a66" : "#7fe6ff";
  const k = holo.getContext("2d"), keep = c; k.setTransform(1, 0, 0, 1, 0, 0); k.clearRect(0, 0, 440, 640); k.setTransform(3.5, 0, 0, 3.5, 220 - 700 * 3.5, -76 * 3.5); c = k;
  shape("M662 132q0-18 16-18h44q16 0 16 18v88h-76z", mix(tint, "#103040", .45)); shape("M668 226q-6-92 32-102 38 10 32 102z", mix(tint, "#ffffff", .35)); shape("M700 124q38 10 32 102h-20z", mix(tint, "#103040", .15)); line([[700, 130], [700, 224]], 1.6, "#ffffff");
  oval(700, 105, 15, 17, "#ffffff"); shape("M683 104q-3-24 17-24t17 24q-6-13-17-13t-17 13z", mix(tint, "#ffffff", .7)); line([[691, 101], [697, 101]], 1.6, "#24505e"); line([[704, 101], [710, 101]], 1.6, "#24505e"); oval(700, 114, 4, 1 + Math.abs(Math.sin(now * 8)) * 2, "#24505e");
  box(652, 170, 28, 8, "#ffffff"); box(720, 170, 28, 8, "#ffffff"); shape("M676 224h48l4 16h-56z", mix(tint, "#103040", .4)); k.strokeStyle = "#ffffff"; k.lineWidth = 3.4; for (const x of [656, 744]) { k.beginPath(); k.ellipse(x, 214, 9, 32, 0, 0, TAU); k.stroke(); }
  k.setTransform(1, 0, 0, 1, 0, 0); k.globalCompositeOperation = "destination-out"; k.fillStyle = "#0008"; for (let y = (now * 40) % 8 - 8; y < 640; y += 8) k.fillRect(0, y, 440, 3); k.globalCompositeOperation = "source-over"; c = keep;
  layer(1); c.save(); c.globalCompositeOperation = "lighter"; c.globalAlpha = a * .45; c.fillStyle = fade(0, -110, 0, -640, tint, tint + "00"); c.beginPath(); c.moveTo(VAULT - 26, -196); c.lineTo(VAULT - 200, -650); c.lineTo(VAULT + 200, -650); c.lineTo(VAULT + 26, -196); c.fill(); c.restore(); glow(VAULT, -390, 340, tint, a * .4);
  c.save(); c.globalAlpha = a * (wrong && !CALM ? .55 + Math.random() * .4 : .86 + Math.sin(now * 9) * .05); for (let i = 0; i < 16; i++) { const j = wrong && !CALM && Math.random() < .22 ? (Math.random() - .5) * 60 : 0; c.drawImage(holo, 0, i * 40, 440, 40, VAULT - 155 + j, -620 + i * 28, 310, 28.4); } c.restore();
  if (chance(16, 1 / 60)) spark({x: VAULT + (Math.random() - .5) * 180, y: -190, vy: -90 - Math.random() * 90, size: 3, life: 2.4, color: tint, add: true});
}
function radio() {
  if (!beam) return; const age = now - beam.at, a = clamp(age * 3) * clamp((3.4 - age) / 1.2); if (a <= 0) { beam = null; return; } const color = {advance: "#ff6a3c", hold: "#ffd35c", withdraw: "#6effc4"}[beam.order];
  layer(1); c.save(); c.globalCompositeOperation = "lighter"; c.globalAlpha = a * .8; c.strokeStyle = color; c.lineWidth = 9 + Math.sin(now * 20) * 3; c.beginPath(); c.moveTo(2700, -372); c.lineTo(2300, -1200); c.stroke(); c.lineWidth = 4; for (let i = 0; i < 5; i++) { const r = ((age * 260 + i * 90) % 450); c.globalAlpha = a * (1 - r / 450); c.beginPath(); c.arc(2700, -372, r, 0, TAU); c.stroke(); } c.restore(); glow(2700, -372, 150, color, a);
}
function whisperTrail(dt) {
  if (!wisp) return; const p = folk[wisp.to], t = (now - wisp.at) / 2; if (t > 1.5) { wisp = null; return; } layer(1);
  if (t < 1) { const e = t * t * (3 - 2 * t), x = lerp(wisp.x, p.x, e) + Math.sin(t * 12) * 60 * (1 - t), y = lerp(330, FEET - 112, e) - Math.sin(t * Math.PI) * 120; glow(x, y, 66, "#b98bff", 1); glow(x, y, 20, "#ffffff", 1); if (chance(90, dt)) spark({x, y, vx: (Math.random() - .5) * 40, vy: (Math.random() - .5) * 40, size: 5, life: 1, color: "#b98bff", add: true}); }
  else glow(p.x, FEET - 110, 160 * (1.5 - t) * 2, "#b98bff", (1.5 - t) * 2);
}
function landingShip(dt) {
  if (!landing) return; const t = clamp((now - landing) / 6), e = 1 - (1 - t) ** 3, y = lerp(-1100, -118, e); layer(1);
  for (const [x, dy, k] of [[1190, -260, .9], [2260, -330, .8], [3150, -190, .8]]) { c.save(); c.translate(x, y + dy + Math.sin(now + x) * 8); ship(k, .5, now); c.restore(); }
  c.save(); c.translate(1700, y); ship(2.3, 1.1 - t * .8, now); c.restore(); if (t > .55 && t < 1) { quake = Math.max(quake, 5); for (let i = 0; i < 4; i++) spark({x: 1700 + (Math.random() - .5) * 420, y: 60, vx: (Math.random() - .5) * 420, vy: -30 - Math.random() * 60, size: 15, grow: 45, life: 2, color: "#a88a62", alpha: .5}); }
  if (t > .9) for (const x of [420, 1010, 1420, 2060, 2560]) { if (chance(16, dt)) spark({x: x + Math.random() * 60, y: -70, vy: -70 - Math.random() * 60, vx: 14, size: 9, grow: 5, life: 1.1, color: "#ff7a30", add: true}); if (chance(5, dt)) spark({x: x + 30, y: -120, vy: -60, vx: 20, size: 15, grow: 24, life: 3.4, color: "#241c1e", alpha: .6}); }
}
function celebrate(dt) {
  if (ended !== "peace" && ended !== "free") return; layer(1);
  if (chance(1.5, dt)) { const x = 400 + Math.random() * 2500, y = -480 - Math.random() * 260, color = ["#ffd35c", "#7fe9ff", "#ff7a9a", "#8effb0", "#c79bff"][Math.random() * 5 | 0]; for (let i = 0; i < 46; i++) { const a = Math.random() * TAU, v = 80 + Math.random() * 190; spark({x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, g: 90, size: 7, life: 1.3 + Math.random(), color, add: true}); } }
}
function weather(dt) {
  layer(1);
  if (powered(PLANT) && chance(9, dt)) spark({x: PLANT + (Math.random() - .5) * 60, y: -268, vx: 14, vy: -34, size: 20, grow: 17, life: 5, color: "#f4f1ea", alpha: .32});
  if (powered(1730)) for (let i = 0; i < 2; i++) spark({x: 1730, y: -26, vx: (Math.random() - .5) * 84, vy: -86 - Math.random() * 30, g: 210, size: 2.4, life: .95, color: "#d5f5fa", alpha: .85});
  if (chance(5, dt)) spark({x: 2848 + (Math.random() < .5 ? -34 : 34), y: -4, vx: (Math.random() - .5) * 50, vy: -8, size: 9, grow: 18, life: 2, color: "#ffffff", alpha: .3});
  if (chance(5, dt)) spark({x: cam.x + (Math.random() - .5) * 2200, y: -Math.random() * 300, vx: 24, vy: -6, size: 1.6, life: 4, color: "#ffe6b0", add: true, alpha: .7});
}

// ---------- one frame ----------
function frame(ms) {
  const t = ms / 1000, dt = Math.min(.05, t - now || 0); now = t; const ease = r => CALM ? 1 : 1 - Math.exp(-dt * r);
  day = lerp(day, ended === "peace" || ended === "free" ? 6.4 : st.turn, ease(.5)); far = lerp(far, ended === "peace" ? 12 : st.distance, ease(ended === "peace" ? .25 : .8));
  const wide = clamp(W / (3150 * unit()), .3, .74);
  let tx = aim.x, tz = aim.z || wide; if (aim.on) { const f = folk[aim.on], o = aim.with && folk[aim.with]; tx = o && st.places[aim.on] === st.places[aim.with] ? (f.x + o.x) / 2 : f.x; } const half = W / (2 * unit() * tz); tx = half > 1700 ? MID : clamp(tx, half - 160, 3380 - half);
  cam.x = lerp(cam.x, tx + (aim.on ? 0 : Math.sin(now * .13) * 40), ease(1.9)); cam.z = lerp(cam.z, tz, ease(1.7)); cam.y = lerp(cam.y, aim.y, ease(1.7));
  c = ctx; flat(); const L = light(), dark = clamp(L.dark + (st.power ? 0 : .3), 0, .78);
  sky(L); distance(L); fleet(); town(); ground(L); citizens(dt);
  flat(); c.globalCompositeOperation = "multiply"; c.fillStyle = mix("#ffffff", ended === "fallen" ? "#6a2020" : "#1b2a5a", dark); c.fillRect(0, 0, W, H); c.globalCompositeOperation = "source-over";
  shining(); weather(dt); landingShip(dt); seldon(); radio(); everyone(dt); whisperTrail(dt); celebrate(dt); layer(1); drawBits(dt);
  if (ended === "fallen") { flat(); c.fillStyle = `rgba(150,20,10,${.16 + .05 * Math.sin(now * 2)})`; c.fillRect(0, 0, W, H); }
  flat(); const v = c.createRadialGradient(W / 2, H * .45, H * .35, W / 2, H * .5, Math.max(W, H) * .78); v.addColorStop(0, "#0000"); v.addColorStop(1, "#02060cc0"); c.fillStyle = v; c.fillRect(0, 0, W, H);
  quake = Math.max(0, quake - dt * 9); cv.style.transform = quake && !CALM ? `translate(${(Math.random() - .5) * quake * 2}px,${(Math.random() - .5) * quake * 2}px)` : "";
}
(function loop(ms) { requestAnimationFrame(loop); if (ms) frame(ms); })();

return {
  setState(next, jump) { if (next.power !== st.power) cutAt = jump ? -99 : now; if (next.distance === 0 && st.distance !== 0) { landing = jump ? now - 60 : now; } st = next; if (jump) { day = st.turn; far = st.distance; for (const n in folk) folk[n].x = PLACES[st.places[n]]; } },
  reset() { landing = 0; ended = vault = speaker = thinker = ""; beam = wisp = null; bits = []; },
  focus(name, other) { aim.on = name; aim.with = other; aim.z = other ? 1.36 : 1.46; aim.y = -.06; },
  look(x, z, y = 0) { aim.on = null; aim.x = typeof x === "string" ? PLACES[x] : x; aim.z = z; aim.y = y; },
  overview() { aim.on = null; aim.x = MID; aim.z = 0; aim.y = 0; },
  speak(name) { speaker = name; }, think(name) { thinker = name; }, mood(name, mood) { folk[name].mood = mood; },
  whisper(to) { wisp = {to, at: now, x: cam.x}; }, signal(order) { beam = {order, at: now}; }, vault(kind) { vault = kind; vaultAt = now; }, end(kind) { ended = kind; }, shake(n) { quake = n; },
  portrait(canvas, name, talk) { const k = canvas.getContext("2d"), s = canvas.width / 62; k.setTransform(1, 0, 0, 1, 0, 0); k.clearRect(0, 0, canvas.width, canvas.height); k.setTransform(s, 0, 0, s, canvas.width / 2 - s, s * 146); const keep = c; c = k; person(name, {face: 1, phase: 0, mood: folk[name].mood, talk}); c = keep; },
  at(x, y) { return Object.keys(folk).find(n => { const [px, py] = toScreen(folk[n].x, FEET - 65), s = unit() * cam.z; return Math.abs(x - px) < 42 * s && Math.abs(y - py) < 75 * s; }); },
  VAULT, MID,
};
})();
