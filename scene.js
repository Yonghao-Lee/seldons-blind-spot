// Draws the town of Terminus in 3D with three.js. It knows nothing about the rules:
// game.js tells it the state of the world and which moments to show.
import * as T from "three";
import {GLTFLoader} from "/assets/three/addons/loaders/GLTFLoader.js";
import {clone as cloneRig} from "/assets/three/addons/utils/SkeletonUtils.js";
import {mergeGeometries} from "/assets/three/addons/utils/BufferGeometryUtils.js";
import {EffectComposer} from "/assets/three/addons/postprocessing/EffectComposer.js";
import {RenderPass} from "/assets/three/addons/postprocessing/RenderPass.js";
import {UnrealBloomPass} from "/assets/three/addons/postprocessing/UnrealBloomPass.js";
import {OutputPass} from "/assets/three/addons/postprocessing/OutputPass.js";
import {ShaderPass} from "/assets/three/addons/postprocessing/ShaderPass.js";

const CALM = matchMedia("(prefers-reduced-motion: reduce)").matches;
const PLACES = {"city hall": -44, plaza: 0, spaceport: 44}, STREET = 7, PLANT = -24, TAU = Math.PI * 2;
const V = (x, y, z) => new T.Vector3(x, y, z), clamp = T.MathUtils.clamp, lerp = T.MathUtils.lerp;
let seed = 11; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;

// ---------- the state, as game.js last told it ----------
let st = {turn: 0, places: {Hardin: "city hall", Rodric: "spaceport", Pirenne: "city hall", Mallow: "spaceport"}, power: true, distance: 8, order: "advance"};
let now = 0, day = 0, far = 8, cutAt = -99, landing = -1, quake = 0, ended = "", vault = "", vaultAt = -99, beam = null, wisp = null, speaker = "", thinker = "";
const powered = x => Math.abs(x - PLANT) < (now - cutAt) * 42 ? st.power : !st.power;  // a blackout spreads from the power plant

const canvas = document.getElementById("scene");
const renderer = new T.WebGLRenderer({canvas, antialias: false, powerPreference: "high-performance"});
renderer.shadowMap.enabled = true; renderer.shadowMap.type = T.PCFShadowMap; renderer.toneMapping = T.ACESFilmicToneMapping;
const scene = new T.Scene(); scene.fog = new T.Fog("#88a", 90, 420);
const camera = new T.PerspectiveCamera(42, 1, 1, 900);

// ---------- making things ----------
const mat = (color, more = {}) => new T.MeshStandardMaterial({color, roughness: .82, ...more});
const STONE = mat("#e9dfc8"), PALE = mat("#f7f0de"), DARK = mat("#3b464d"), TEAL = mat("#2d8f8d", {roughness: .45, metalness: .35}), GOLD = mat("#e0a83a", {roughness: .35, metalness: .7}), STEEL = mat("#b9c4c6", {roughness: .4, metalness: .6}), WOOD = mat("#7d5b3d");
function put(geometry, material, x, y, z, parent = scene) { const m = new T.Mesh(geometry, material); m.position.set(x, y, z); m.castShadow = m.receiveShadow = true; parent.add(m); return m; }
const box = (w, h, d, m, x, y, z, parent) => put(new T.BoxGeometry(w, h, d), m, x, y + h / 2, z, parent);
const tube = (a, b, h, m, x, y, z, parent, sides = 24) => put(new T.CylinderGeometry(a, b, h, sides), m, x, y + h / 2, z, parent);
const dome = (r, m, x, y, z, parent) => put(new T.SphereGeometry(r, 28, 14, 0, TAU, 0, Math.PI / 2), m, x, y, z, parent);
const group = (x = 0, y = 0, z = 0, parent = scene) => { const g = new T.Group(); g.position.set(x, y, z); parent.add(g); return g; };
function painted(w, h, draw) { const k = document.createElement("canvas"); k.width = w; k.height = h; draw(k.getContext("2d"), w, h); const t = new T.CanvasTexture(k); t.colorSpace = T.SRGBColorSpace; t.wrapS = t.wrapT = T.RepeatWrapping; t.anisotropy = 8; return t; }

// Anything that shines by electricity: grouped by where it stands, so the blackout can sweep over the town.
const electric = new Map();
function shining(kind, x, make, strength) { const key = kind + Math.round(x / 7); if (!electric.has(key)) electric.set(key, {m: make(), x, strength, level: 1}); return electric.get(key).m; }
const bulb = (x, color = "#ffd591", strength = 2.4) => shining("bulb" + color, x, () => mat("#fff3d8", {emissive: color}), strength);

// ---------- land, sea and sky ----------
const noise = (x, z) => Math.sin(x * .071 + 1.3) * Math.cos(z * .083) + .5 * Math.sin(x * .17 + z * .13) + .25 * Math.sin(x * .39 - z * .31);
function height(x, z) {
  const side = Math.max(0, Math.abs(x) - 66), back = Math.max(0, -z - 46), shore = Math.max(0, z - 17 + noise(x, 0) * 1.6);
  const hills = Math.min(1, (side + back) / 46); return hills * hills * (13 + noise(x, z) * 10 + back * .07) * clamp(1 - (z - 4) / 24, 0, 1) - shore * .42 - Math.max(0, Math.abs(x) - 118) * .3;
}
{
  const g = new T.PlaneGeometry(340, 220, 150, 100).rotateX(-Math.PI / 2).translate(0, 0, -48).toNonIndexed(), p = g.attributes.position, colors = [], c = new T.Color();
  for (let i = 0; i < p.count; i++) p.setY(i, height(p.getX(i), p.getZ(i)) - .06);
  for (let i = 0; i < p.count; i += 3) { const y = (p.getY(i) + p.getY(i + 1) + p.getY(i + 2)) / 3, k = rnd() * .06; c.set(y < 7 ? "#7fa65a" : y < 16 ? "#7b7f6c" : "#e8eef0").offsetHSL(0, 0, k - .03); for (let j = 0; j < 3; j++) colors.push(c.r, c.g, c.b); }
  g.setAttribute("color", new T.Float32BufferAttribute(colors, 3)); g.computeVertexNormals(); const ground = mat("#ffffff", {vertexColors: true, flatShading: true, roughness: 1}), land = new T.Mesh(g, ground);
  ground.onBeforeCompile = s => { s.vertexShader = "varying float high;\n" + s.vertexShader.replace("#include <begin_vertex>", "#include <begin_vertex>\n high = position.y;"); s.fragmentShader = "varying float high;\n" + s.fragmentShader.replace("#include <color_fragment>", "#include <color_fragment>\n diffuseColor.rgb = mix(vec3(.78, .62, .32), diffuseColor.rgb, smoothstep(-.75, -.7, high));"); };
  land.receiveShadow = true; scene.add(land);
}
const waves = {value: 0};
{
  const m = mat("#2a7f9c", {roughness: .22, metalness: .25, flatShading: true, transparent: true, opacity: .93});
  m.onBeforeCompile = s => { s.uniforms.t = waves; s.vertexShader = "uniform float t;\n" + s.vertexShader.replace("#include <begin_vertex>", "vec3 transformed = position; transformed.y += sin(position.x * .23 + t) * .32 + sin(position.z * .31 + t * 1.3 + position.x * .1) * .3;"); };
  const sea = new T.Mesh(new T.PlaneGeometry(760, 420, 190, 105).rotateX(-Math.PI / 2), m); sea.position.set(0, -2.1, 60); sea.receiveShadow = true; scene.add(sea);
}
const SKY = [[0, "#3a6f9e", "#e2a98a", "#ffdca6", 2.1], [2.5, "#2f86c4", "#8fcfeb", "#d3ecf0", 3], [5, "#3b5a9c", "#df9670", "#ffc67c", 2.3], [7, "#1a2158", "#8c4064", "#f0703e", 1.1], [9, "#070c24", "#182a58", "#3c3560", .42]];
const air = {top: {value: new T.Color()}, mid: {value: new T.Color()}, low: {value: new T.Color()}, sun: {value: V(0, 1, 0)}, night: {value: 0}, t: waves};
scene.add(Object.assign(new T.Mesh(new T.SphereGeometry(700, 32, 20), new T.ShaderMaterial({side: T.BackSide, depthWrite: false, fog: false, uniforms: air,
  vertexShader: "varying vec3 d; void main(){ d = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }",
  fragmentShader: `uniform vec3 top, mid, low, sun; uniform float night, t; varying vec3 d;
    float h(vec3 p){ return fract(sin(dot(p, vec3(12.98, 78.23, 37.71))) * 43758.5); }
    void main(){ vec3 n = normalize(d); float y = n.y; vec3 c = mix(low, mid, smoothstep(-.02, .2, y)); c = mix(c, top, smoothstep(.14, .7, y));
      float s = max(dot(n, normalize(sun)), 0.); c += vec3(1., .75, .45) * (pow(s, 900.) * 5. + pow(s, 40.) * .35) * (1. - night);
      vec3 su = normalize(sun), e1 = normalize(cross(su, vec3(0., 1., .01))), e2 = cross(e1, su); float ang = atan(dot(n, e2), dot(n, e1));  // printed sunbeams
      c *= 1. + (smoothstep(-.12, .12, sin(ang * 13. + t * .02)) - .5) * mix(.2, .12, night) * smoothstep(1., .93, dot(n, su));
      vec3 q = floor(n * 190.); float r = h(q); c += step(.9965, r) * smoothstep(.5, .12, length(fract(n * 190.) - .5)) * night * (.6 + .4 * sin(t * 2. + r * 900.)) * smoothstep(.02, .2, y) * 1.4;
      gl_FragColor = vec4(c, 1.); }`})), {renderOrder: -2}));
{
  const g = group(112, 88, -330); g.scale.setScalar(1.25); g.rotation.z = -.38; g.rotation.x = .22;
  put(new T.SphereGeometry(40, 48, 32), new T.MeshLambertMaterial({fog: false, emissive: "#6b4a3a", emissiveIntensity: .55, map: painted(8, 256, (k, w, h) => { for (let y = 0; y < h; y++) { k.fillStyle = `hsl(${26 + Math.sin(y * .21) * 9} 52% ${62 + Math.sin(y * .13) * 9 + Math.sin(y * .57) * 5}%)`; k.fillRect(0, y, w, 1); } })}), 0, 0, 0, g).castShadow = false;
  const ring = new T.RingGeometry(52, 86, 96), uv = ring.attributes.uv, p = ring.attributes.position; for (let i = 0; i < uv.count; i++) uv.setXY(i, (Math.hypot(p.getX(i), p.getY(i)) - 52) / 34, .5);
  const bands = painted(256, 4, (k, w) => { for (let x = 0; x < w; x++) { k.fillStyle = `rgba(250,226,184,${.25 + .5 * Math.abs(Math.sin(x * .09) * Math.cos(x * .031))})`; k.fillRect(x, 0, 1, 4); } });
  put(ring.rotateX(-Math.PI / 2 + .16), new T.MeshBasicMaterial({map: bands, transparent: true, side: T.DoubleSide, fog: false, depthWrite: false}), 0, 0, 0, g).castShadow = false;
}
const clouds = Array.from({length: 11}, () => { const g = group(-260 + rnd() * 520, 56 + rnd() * 40, -90 - rnd() * 170), m = new T.MeshLambertMaterial({color: "#ffffff", transparent: true, opacity: .82}); for (let i = 0; i < 5; i++) { const b = put(new T.IcosahedronGeometry(7 + rnd() * 6, 1), m, (i - 2) * 9, rnd() * 3, rnd() * 6, g); b.scale.y = .45; b.castShadow = b.receiveShadow = false; } return g; });

const sun = new T.DirectionalLight("#fff", 3); sun.castShadow = true; sun.shadow.mapSize.set(2048, 2048); Object.assign(sun.shadow.camera, {left: -78, right: 78, top: 52, bottom: -52, near: 10, far: 260}); sun.shadow.bias = -.0006; sun.shadow.normalBias = .05; scene.add(sun, sun.target);
const ambient = new T.HemisphereLight("#cfe6ff", "#8a6f4c", 1.4); scene.add(ambient);
const lamps = [-54, -36, -9, 9, 36, 54].map(x => { const l = new T.PointLight("#ffbf73", 0, 34, 1.6); l.position.set(x, 6.5, 6); scene.add(l); return l; });
const redLight = new T.PointLight("#ff4a20", 0, 90, 1.2); redLight.position.set(0, 14, -20); scene.add(redLight);

// ---------- streets ----------
const tiles = painted(256, 256, (k, w) => { k.fillStyle = "#c9b48c"; k.fillRect(0, 0, w, w); for (let y = 0; y < 4; y++) for (let x = 0; x < 4; x++) { k.fillStyle = `hsl(41 ${34 + rnd() * 8}% ${72 + rnd() * 9}%)`; k.fillRect((x + (y & 1) * .5) % 4 * 64 + 2, y * 64 + 2, 60, 60); if (((x + (y & 1) * .5) % 4) > 3) k.fillRect(-32 + 2, y * 64 + 2, 60, 60); } });
{
  const road = tiles.clone(); road.repeat.set(34, 3); put(new T.BoxGeometry(136, .3, 12), [PALE, PALE, mat("#fff", {map: road}), PALE, PALE, PALE], 0, -.1, STREET + .5);
  const round = tiles.clone(); round.repeat.set(9, 9); put(new T.CylinderGeometry(17, 17.4, .3, 64), [PALE, mat("#fff2dc", {map: round}), PALE], 0, -.04, 1); put(new T.TorusGeometry(17, .22, 8, 80).rotateX(Math.PI / 2), STONE, 0, .12, 1);
  for (const [x, w, d, z] of [[-44, 30, 14, -5], [44, 34, 20, -8], [24, 14, 14, -9]]) { const t = tiles.clone(); t.repeat.set(w / 4, d / 4); put(new T.BoxGeometry(w, .3, d), [PALE, PALE, mat("#f1e6cf", {map: t}), PALE, PALE, PALE], x, -.07, z); }
  for (let x = -66; x <= 66; x += 4) if (Math.abs(x) > 3) { box(.5, 1.1, .5, PALE, x, 0, 14); if (x < 66 && Math.abs(x + 2) > 4) box(4, .22, .34, STONE, x + 2, .8, 14); }
  for (let i = 0; i < 9; i++) box(5, .25, 1.3, WOOD, 0, -.25 - i * .02, 15 + i * 1.5); for (const z of [18, 23, 27]) for (const x of [-2.4, 2.4]) tube(.18, .18, 4, WOOD, x, -3, z);  // the pier
}

// ---------- the great buildings ----------
const moving = [];  // functions of time that keep the town alive
{ // city hall
  const g = group(-44, 0, -9); for (let i = 0; i < 4; i++) box(27 - i * 1.4, .4, 15 - i * 1.4, PALE, 0, i * .4, 0, g); box(22, 8.5, 9, STONE, 0, 1.6, -1, g);
  for (const s of [-1, 1]) { box(8, 6, 8, STONE, s * 13, 1, -1.5, g); box(8.6, .6, 8.6, PALE, s * 13, 7, -1.5, g); for (let i = 0; i < 3; i++) box(1, 2.4, .2, shining("window", -44 + s * 13, () => mat("#46545c", {emissive: "#ffb44f"}), 1), s * 13 - 2.2 + i * 2.2, 3, 2.6, g); }
  for (let i = 0; i < 8; i++) if (i !== 3 && i !== 4) { const x = -9.6 + i * 2.75; tube(.52, .62, 7.4, PALE, x, 2.2, 4.4, g, 16); box(1.6, .5, 1.6, PALE, x, 9.4, 4.4, g); box(1.6, .5, 1.6, PALE, x, 1.7, 4.4, g); box(1.1, 3.4, .2, shining("window", -44 + x, () => mat("#46545c", {emissive: "#ffb44f"}), 1), x + 1.3, 4, 3.6, g); }
  for (const x of [-1.9, 1.9]) tube(.6, .7, 7.4, PALE, x, 2.2, 4.4, g, 16); box(3, 5.6, .3, WOOD, 0, 1.6, 3.55, g); box(23, 1.1, 11, PALE, 0, 9.9, .2, g);
  const roof = new T.Shape([new T.Vector2(-11.6, 0), new T.Vector2(11.6, 0), new T.Vector2(0, 4)]); put(new T.ExtrudeGeometry(roof, {depth: 10.4, bevelEnabled: false}), STONE, 0, 11, -5, g); tube(1, 1, .3, GOLD, 0, 0, 0, g).position.set(0, 12.6, 5.45); g.children.at(-1).rotation.x = Math.PI / 2;
  tube(5, 5.4, 4, PALE, 0, 12.4, -1, g, 32); for (let i = 0; i < 16; i++) { const a = i / 16 * TAU; tube(.26, .26, 3.4, STONE, Math.cos(a) * 5.3, 12.6, -1 + Math.sin(a) * 5.3, g, 10); } tube(5.9, 5.9, .5, PALE, 0, 16.4, -1, g, 32); dome(5.3, TEAL, 0, 16.9, -1, g); tube(.8, 1, 1.8, PALE, 0, 21.9, -1, g); dome(1, GOLD, 0, 23.7, -1, g); tube(.09, .09, 5, DARK, 0, 24.4, -1, g);
  const flag = put(new T.PlaneGeometry(4, 2.1, 14, 1).translate(2, 0, 0), mat("#f0b02e", {side: T.DoubleSide}), 0, 28.2, -1, g), rest = flag.geometry.attributes.position.clone(); moving.push(t => { const p = flag.geometry.attributes.position; for (let i = 0; i < p.count; i++) p.setZ(i, Math.sin(t * 5 - rest.getX(i) * 1.9) * rest.getX(i) * .13); p.needsUpdate = true; });
}
{ // the clock tower and the fountain
  const g = group(0, 0, -12); box(8, 1.2, 8, PALE, 0, 0, 0, g); box(5, 20, 5, STONE, 0, 1.2, 0, g); for (const y of [7, 13, 18.6]) box(5.7, .5, 5.7, PALE, 0, y, 0, g); for (const y of [3.4, 9, 14.6]) box(1.3, 2.7, .2, shining("window", 0, () => mat("#46545c", {emissive: "#ffb44f"}), 1), 0, y, 2.5, g);
  box(6.4, 6, 6.4, PALE, 0, 21, 0, g); const face = new T.MeshStandardMaterial({color: "#fff", emissive: "#ffe2ab", map: painted(256, 256, k => { k.fillStyle = "#fff8e6"; k.fillRect(0, 0, 256, 256); k.translate(128, 128); for (let i = 0; i < 12; i++) { k.rotate(TAU / 12); k.fillStyle = "#2b3a42"; k.fillRect(-5, -118, 10, i % 3 === 2 ? 34 : 20); } })}); electric.set("clock", {m: face, x: 0, strength: .75, level: 1});
  const hands = []; for (const r of [0, Math.PI / 2, -Math.PI / 2]) { const f = group(0, 24, 0, g); f.rotation.y = r; put(new T.CircleGeometry(2.5, 40), face, 0, 0, 3.24, f); put(new T.TorusGeometry(2.55, .2, 8, 40), GOLD, 0, 0, 3.24, f); for (const [w, l] of [[.3, 1.4], [.18, 2.1]]) hands.push(put(new T.BoxGeometry(w, l, .08).translate(0, l / 2, 0), DARK, 0, 0, 3.36, f)); }
  moving.push(() => hands.forEach((h, i) => h.rotation.z = -(day / 9 + .2) * TAU * (i % 2 ? 12 : 1))); const spire = put(new T.ConeGeometry(5, 8.5, 4), TEAL, 0, 31.2, 0, g); spire.rotation.y = Math.PI / 4; tube(.1, .1, 3.4, GOLD, 0, 35, 0, g);
  const f = group(0, 0, .4); tube(4.2, 4.5, .9, PALE, 0, .1, 0, f, 40); tube(3.8, 3.8, .1, mat("#4fb4cf", {roughness: .1, metalness: .3}), 0, .95, 0, f, 40); tube(.4, .6, 2.3, STONE, 0, .9, 0, f); tube(1.7, .5, .5, PALE, 0, 3, 0, f);
  for (const [x, z, c] of [[-10.5, -3, "#d4553a"], [-13.6, 1, "#2f9c96"], [10.5, -3, "#e0a030"], [13.6, 1, "#7560ab"]]) { const s = group(x, .1, z); s.rotation.y = x < 0 ? .8 : -.8; box(3.4, 1, 1.4, WOOD, 0, 0, 0, s); for (const a of [-1.6, 1.6]) for (const b of [-.8, .8]) box(.14, 3, .14, WOOD, a, 0, b, s); for (let i = 0; i < 6; i++) { const w = box(.62, .1, 2.6, i & 1 ? PALE : mat(c), -1.55 + i * .62, 3, 0, s); w.rotation.x = .16; } for (let i = 0; i < 14; i++) put(new T.IcosahedronGeometry(.2, 1), mat(["#e2662e", "#e8bd42", "#7aa850"][i % 3]), -1.4 + i * .215, 1.15, (i % 3) * .3 - .3, s); }
}
{ // the atomic power plant
  const g = group(PLANT, 0, -20), profile = Array.from({length: 13}, (_, i) => new T.Vector2(5 + Math.pow((i - 8.6) / 8.6, 2) * 3.6, i * 1.55)); put(new T.LatheGeometry(profile, 40), mat("#dfe3de", {side: T.DoubleSide}), -3, 0, 0, g); put(new T.TorusGeometry(5.4, .28, 8, 40).rotateX(Math.PI / 2), mat("#d2502f"), -3, 17.6, 0, g); put(new T.TorusGeometry(5.1, .28, 8, 40).rotateX(Math.PI / 2), mat("#d2502f"), -3, 14.6, 0, g);
  tube(5, 5.2, 2.4, STEEL, 8, 0, 4, g, 32); const shell = put(new T.SphereGeometry(4.5, 32, 16, 0, TAU, 0, Math.PI / 2), mat("#bfeaf2", {transparent: true, opacity: .38, roughness: .1, metalness: .2}), 8, 2.4, 4, g); shell.castShadow = false;
  const core = shining("core", PLANT + 8, () => mat("#dffbff", {emissive: "#4fe0ff"}), 5); put(new T.IcosahedronGeometry(1.1, 2), core, 8, 4.4, 4, g); const orbits = [0, 1, 2].map(i => { const r = put(new T.TorusGeometry(2.8, .09, 8, 48), core, 8, 4.4, 4, g); r.rotation.set(1.1, i * 1.05, 0); return r; }); moving.push((t, dt) => { if (powered(PLANT)) orbits.forEach((r, i) => r.rotateZ(dt * 2).rotateX(dt * (.5 + i * .2))); });
  for (const z of [1, 7]) { const p = put(new T.CylinderGeometry(.5, .5, 9, 14).rotateZ(Math.PI / 2), STEEL, 2.6, 1.4, z, g); p.castShadow = true; }
}
const doors = [];
{ // Seldon's Vault
  const g = group(24, 0, -14); for (let i = 0; i < 3; i++) tube(9 - i * .7, 9.2 - i * .7, .4, mat("#c3c9cb"), 0, i * .4, 0, g, 40); tube(6, 6, 6, mat("#76838d", {roughness: .5, metalness: .4}), 0, 1.2, 0, g, 40); for (let i = 0; i < 14; i++) { const a = i / 14 * TAU + .224; if (Math.abs(Math.sin(a) - 1) > .06) tube(.4, .45, 6, mat("#d5dadb"), Math.cos(a) * 7, 1.2, Math.sin(a) * 7, g, 14); } tube(7.8, 7.8, .8, mat("#c3c9cb"), 0, 7.2, 0, g, 40);
  dome(6.4, mat("#4c5b68", {roughness: .3, metalness: .7}), 0, 8, 0, g); put(new T.TorusGeometry(6.42, .13, 8, 48).rotateX(Math.PI / 2), GOLD, 0, 8.1, 0, g); tube(1.3, 1.5, .8, GOLD, 0, 14, 0, g); for (const s of [-1, 1]) doors.push(box(1.7, 4.8, .4, mat("#35414b", {metalness: .6, roughness: .4}), s * .86, 1.2, 6, g));
}
const TOWER = V(35, 27.5, -14);
{ // the control tower of the spaceport
  const g = group(35, 0, -14); tube(1.6, 2.3, 19, PALE, 0, 0, 0, g); tube(4.4, 2.2, 2.4, TEAL, 0, 18.4, 0, g, 12); tube(4.6, 4.4, 2.6, shining("window", 35, () => mat("#46545c", {emissive: "#ffb44f"}), 1), 0, 20.8, 0, g, 12); tube(5, 5, .6, PALE, 0, 23.4, 0, g, 12); tube(.14, .2, 5, DARK, 0, 24, 0, g); const tip = shining("tip", 35, () => mat("#ffb0a0", {emissive: "#ff3a20"}), 6); put(new T.SphereGeometry(.32, 12, 8), tip, 0, 29, 0, g);
  const dish = group(2.4, 24.6, 0, g), bowl = put(new T.SphereGeometry(1.7, 20, 8, 0, TAU, 0, .95), mat("#f2f4f2", {side: T.DoubleSide}), 0, 1.6, 0, dish); bowl.rotation.x = -1.9; tube(.15, .15, 1.4, DARK, 0, 0, 0, dish); moving.push((t, dt) => dish.rotation.y += dt * 1.1);
}

// ---------- ready-made models ----------
const loader = new GLTFLoader(), files = {};
const load = async name => files[name] ??= await loader.loadAsync(`/assets/${name}`);
// In both texture atlases the window glass is the bottom left tile. At night, that tile glows.
const glass = painted(64, 64, k => { k.fillStyle = "#000"; k.fillRect(0, 0, 64, 64); k.fillStyle = "#ffc266"; k.fillRect(0, 48, 16, 16); }); glass.flipY = false;
async function model(name, x, y, z, size, turn = 0) {
  const g = (await load(name + ".gltf")).scene.clone(); g.position.set(x, y, z); g.scale.setScalar(size); g.rotation.y = turn;
  g.traverse(o => { if (!o.isMesh) return; o.castShadow = o.receiveShadow = true; const base = o.material; o.material = shining(name.split("/")[0], x, () => Object.assign(base.clone(), {emissive: new T.Color("#ffffff"), emissiveMap: glass}), 1.5); }); scene.add(g); return g;
}
async function furnish() {
  const jobs = [], houses = "ABCDEFGH", add = (...a) => jobs.push(model(...a));
  for (let row = 0; row < 3; row++) for (let x = -72; x <= 72; x += 8.4) { const z = -31 - row * 8.5; if (Math.abs(x) < 23 || Math.abs(x) > 72 - row * 9 || (row === 0 && x > 26 && x < 60)) continue; add(`city/building_${houses[rnd() * 8 | 0]}_withoutBase`, x + rnd(), height(x, z) - .5, z, 3.5 + rnd() * .5); }
  for (const [x, z, r] of [[-66, -14, .5], [-67, -4, .9], [-13, -23, .15], [13, -25, -.15], [67, -20, -.5], [-62, -23, .3]]) add(`city/building_${houses[rnd() * 8 | 0]}_withoutBase`, x, -.3, z, 3.6, r);
  for (let x = -62; x <= 62; x += 10.4) { if (Math.abs(x) < 6) continue; jobs.push(model("city/streetlight", x, .1, 1.9, 5.6, -Math.PI / 2).then(g => { const b = new T.Box3().setFromObject(g), end = b.max.z - 1.9 > 1.9 - b.min.z ? b.max.z - .3 : b.min.z + .3; put(new T.SphereGeometry(.24, 12, 8), bulb(x), x, b.max.y - .42, end).castShadow = false; })); }
  for (const [x, z, r] of [[-30, 2.6, 0], [-20, 2.6, 0], [20, 2.6, 0], [-9, 11.6, Math.PI], [9, 11.6, Math.PI], [30, 11.6, Math.PI]]) add("city/bench", x, .15, z, 5, r); for (let x = -58; x <= 58; x += 5.8) if (Math.abs(x) > 18 && !(x > 28 && x < 62)) add("city/bush", x, 0, 1, 4.5 + rnd() * 2);
  const S = "space/", pad = [55, -10]; add(S + "landingpad_large", pad[0], -.9, pad[1], 5.2); add(S + "lander_A", pad[0], 1.6, pad[1], 5, -.4); add(S + "landingpad_small", 70, -.6, -6, 4.6); add(S + "lander_B", 70, 1.5, -6, 3.8, .6);
  add(S + "basemodule_E", 44, 0, -22, 4.4); add(S + "basemodule_garage", 34, 0, -25, 4.4); add(S + "basemodule_B", 54, 0, -25, 4.4); add(S + "tunnel_straight_A", 39, 0, -23.5, 3.6); add(S + "tunnel_straight_A", 49, 0, -23.5, 3.6); add(S + "roofmodule_solarpanels", 54, 4.8, -25, 4.4); add(S + "cargodepot_A", 63, 0, -22, 4);
  for (const [n, x, z, s] of [["cargo_A_stacked", 40.5, -4.5, 2.4], ["cargo_B_stacked", 43.4, -5.4, 2.4], ["containers_A", 47, -4, 4], ["containers_C", 49.4, -3.6, 4], ["lights", 46.5, -15, 5], ["lights", 63, -14, 5]]) add(S + n, x, .1, z, s, rnd()); add(S + "spacetruck_large", 27.5, .3, 3.1, 3.6, Math.PI / 2); add(S + "spacetruck", -31, .3, -3, 3.6, .9);
  for (const [x, z] of [[-84, -44], [-96, -56], [-76, -62], [84, -52], [97, -46]]) jobs.push(model(S + "windturbine_tall", x, height(x, z) + 3.2, z, 7, .3).then(g => { const fan = g.getObjectByName("windturbine_tall_fan"); if (fan) moving.push((t, dt) => fan.rotateZ(dt * 1.4)); }));
  for (let i = 0; i < 16; i++) { const x = -110 + i * 14.6, z = 18 + rnd() * 5; if (Math.abs(x) > 7) add(S + ["rock_A", "rock_B", "rocks_A", "rocks_B"][i % 4], x, height(x, z) - .4, z, 1.1 + rnd() * 1.5, rnd() * 6); }
  await Promise.all(jobs);
}
{ // pine trees on the hills
  const tint = (g, color) => { const c = new T.Color(color), n = g.attributes.position.count, a = new Float32Array(n * 3); for (let i = 0; i < n; i++) c.toArray(a, i * 3); g.setAttribute("color", new T.BufferAttribute(a, 3)); return g; };
  const tree = mergeGeometries([tint(new T.CylinderGeometry(.25, .35, 1.6, 6).translate(0, .8, 0), "#6b4a30"), tint(new T.ConeGeometry(1.7, 3, 7).translate(0, 2.8, 0), "#2f7250"), tint(new T.ConeGeometry(1.35, 2.6, 7).translate(0, 4.3, 0), "#3a8459"), tint(new T.ConeGeometry(.95, 2.2, 7).translate(0, 5.7, 0), "#4b9a66")]);
  const wood = new T.InstancedMesh(tree, mat("#fff", {vertexColors: true, flatShading: true}), 460), m = new T.Matrix4(); let n = 0; for (let i = 0; i < 6000 && n < 460; i++) { const x = -150 + rnd() * 300, z = -120 + rnd() * 134, y = height(x, z); if ((Math.abs(x) < 78 && z > -56) || y < .1 || y > 17) continue; const s = .8 + rnd() * .9; wood.setMatrixAt(n++, m.makeRotationY(rnd() * 6).scale(V(s, s, s)).setPosition(x, y - .2, z)); } wood.count = n; wood.castShadow = wood.receiveShadow = true; scene.add(wood);
}

// ---------- the people ----------
// Recolours a model's texture: every colour with a hue between two values gets a new hue.
function dye(rig, from, to, hue, lift = 1) {
  const done = new Map(); rig.traverse(o => { if (!o.isMesh || !o.material.map) return; if (!done.has(o.material)) { const img = o.material.map.image, k = document.createElement("canvas"); k.width = img.width; k.height = img.height; const g = k.getContext("2d"); g.drawImage(img, 0, 0); const d = g.getImageData(0, 0, k.width, k.height), c = new T.Color(), h = {};
    for (let i = 0; i < d.data.length; i += 4) { c.setRGB(d.data[i] / 255, d.data[i + 1] / 255, d.data[i + 2] / 255, T.LinearSRGBColorSpace).getHSL(h, T.LinearSRGBColorSpace); if (h.s < .12 || h.h * 360 < from || h.h * 360 > to) continue; c.setHSL(hue / 360, Math.min(1, h.s * 1.1), Math.min(.9, h.l * lift), T.LinearSRGBColorSpace); d.data[i] = c.r * 255; d.data[i + 1] = c.g * 255; d.data[i + 2] = c.b * 255; }
    g.putImageData(d, 0, 0); const m = o.material.clone(); m.map = new T.CanvasTexture(k); m.map.flipY = false; m.map.colorSpace = T.SRGBColorSpace; done.set(o.material, m); } o.material = done.get(o.material); });
}
const HELD = /Shield|Sword|Axe|Mug|Knife|Crossbow|Throw|Wand|Staff|Spellbook|Offhand/;
const CAST = {Hardin: {file: "Mage", hide: /Hat/, wear: "chain", dye: [225, 300, 182, 1.15], color: "#4fd0c8"}, Rodric: {file: "Knight", hide: /Helmet/, wear: "bubble", color: "#ff6a4a"}, Pirenne: {file: "Barbarian", hide: /Hat/, wear: "scholar", dye: [185, 235, 40, 1.15], color: "#f0bb4a"}, Mallow: {file: "Rogue_Hooded", dye: [80, 180, 268, 1.05], color: "#b492ff"}};
const WEAR = {  // small things that make each one themselves
  bubble(rig) {  // a space traveller's glass helmet
    const head = rig.getObjectByName("head"), glass = new T.ShaderMaterial({transparent: true, depthWrite: false, vertexShader: "varying vec3 n, e; void main(){ vec4 p = modelViewMatrix * vec4(position, 1.); n = normalize(normalMatrix * normal); e = normalize(-p.xyz); gl_Position = projectionMatrix * p; }", fragmentShader: "varying vec3 n, e; void main(){ float f = pow(1. - abs(dot(n, e)), 2.2), s = smoothstep(.93, .96, dot(n, normalize(vec3(-.5, .6, .62)))); gl_FragColor = vec4(mix(vec3(.55, .85, .95), vec3(1.), s), .07 + f * .75 + s * .75); }"});
    put(new T.SphereGeometry(.74, 32, 24), glass, 0, .5, .02, head).castShadow = false; put(new T.TorusGeometry(.52, .075, 10, 36).rotateX(Math.PI / 2), GOLD, 0, -.03, .02, head); tube(.02, .02, .34, DARK, .3, 1.16, 0, head, 8); put(new T.SphereGeometry(.06, 12, 8), mat("#ff5a3a", {emissive: "#ff3a20", emissiveIntensity: 2}), .3, 1.53, 0, head); },
  scholar(rig) {  // spectacles and a scholar's cap
    const head = rig.getObjectByName("head"), cap = mat("#2b2447"); for (const s of [-1, 1]) put(new T.TorusGeometry(.13, .022, 8, 28), GOLD, s * .19, .4, .52, head); const bridge = put(new T.CylinderGeometry(.018, .018, .12, 6).rotateZ(Math.PI / 2), GOLD, 0, .42, .54, head); bridge.castShadow = false;
    tube(.44, .5, .2, cap, 0, .86, -.03, head, 24); const top = box(1.05, .06, 1.05, cap, 0, 1.06, -.03, head); top.rotation.y = Math.PI / 4; tube(.02, .02, .36, GOLD, .56, .72, .2, head, 6); put(new T.SphereGeometry(.06, 10, 8), GOLD, .56, .72, .2, head); },
  chain(rig) { const chest = rig.getObjectByName("chest"), c = put(new T.TorusGeometry(.27, .03, 8, 30), GOLD, 0, .1, .2, chest); c.rotation.x = -.5; c.scale.y = 1.15; put(new T.CylinderGeometry(.09, .09, .04, 20).rotateX(Math.PI / 2), GOLD, 0, -.17, .38, chest); },
};
class Figure {
  constructor(file, size, look = {}) {
    const src = files[`people/${file}.glb`]; this.root = group(); this.rig = cloneRig(src.scene); this.root.add(this.rig); this.root.scale.setScalar(size);
    this.rig.traverse(o => { if ((HELD.test(o.name) && !look.show?.test(o.name)) || look.hide?.test(o.name)) o.visible = false; if (o.isMesh) { o.castShadow = o.receiveShadow = true; o.frustumCulled = false; } }); if (look.dye) dye(this.rig, ...look.dye); if (look.wear) WEAR[look.wear](this.rig);
    this.mixer = new T.AnimationMixer(this.rig); this.clips = Object.fromEntries(src.animations.map(a => [a.name, this.mixer.clipAction(a)])); this.face = 0; this.play("Idle"); this.mixer.update(rnd() * 3);
  }
  play(name, speed = 1) { if (this.doing === name) return; const next = this.clips[name]; next.reset().setEffectiveTimeScale(speed).play(); if (this.doing) next.crossFadeFrom(this.clips[this.doing], .28, false); this.doing = name; }
  walk(tx, tz, speed, dt, clip = "Walking_A") { const p = this.root.position, dx = tx - p.x, dz = tz - p.z, d = Math.hypot(dx, dz); if (d < .12) return false; const s = Math.min(d, speed * dt); p.x += dx / d * s; p.z += dz / d * s; this.face = Math.atan2(dx, dz); this.play(clip, clip === "Walking_A" ? 1.35 : 1.1); return true; }
  update(dt) { let d = (this.face - this.root.rotation.y) % TAU; if (d > Math.PI) d -= TAU; if (d < -Math.PI) d += TAU; this.root.rotation.y += d * Math.min(1, dt * 8); this.mixer.update(dt); }
}
const folk = {}, crowd = [], faces = {}, tags = {}, overlay = document.getElementById("tags");
function tag(text, cls) { const e = document.createElement("div"); e.className = cls; e.textContent = text; overlay.append(e); return e; }
function gather() {
  for (const name in CAST) { const k = CAST[name], f = folk[name] = new Figure(k.file, 1.5, k); f.root.position.set(PLACES[st.places[name]], .06, STREET); f.root.name = name;
    f.ring = put(new T.RingGeometry(.95, 1.18, 40).rotateX(-Math.PI / 2), new T.MeshBasicMaterial({color: k.color, transparent: true, opacity: .7, depthWrite: false}), 0, .06, 0, f.root); f.ring.castShadow = false; tags[name] = tag(name, "tag"); tags[name].style.setProperty("--c", k.color); }
  const kinds = ["Rogue", "Barbarian", "Mage", "Rogue_Hooded", "Rogue"], hues = [205, 20, 130, 45, 330];
  for (let i = 0; i < 26; i++) { const f = new Figure(kinds[i % 5], 1.02 + rnd() * .14, {hide: /Hat|Cape/, dye: [70, 310, hues[(i * 3) % 5], .9 + rnd() * .3]}); f.home = [-60 + rnd() * 120, rnd() < .5 ? 3.6 + rnd() * 1.4 : 10.4 + rnd() * 2]; f.root.position.set(f.home[0], .06, f.home[1]); f.goal = [...f.home]; f.rest = rnd() * 6; const a = Math.PI * (1.03 + .94 * (i >> 1) / 12), r = 6.3 + (i % 2) * 2.1; f.rally = [Math.cos(a) * r, .6 + Math.sin(a) * r * .84];
    if (i % 3 === 0) { f.sign = group(0, 0, 0, f.root); tube(.05, .05, 2.6, WOOD, .75, 1, .2, f.sign, 6); const peace = i % 2; put(new T.BoxGeometry(1.5, .95, .06), [0, 0, 0, 0, 1, 1].map(k => k ? mat("#fff", {map: painted(192, 120, c => { c.fillStyle = peace ? "#f6efd9" : "#c93a24"; c.fillRect(0, 0, 192, 120); c.fillStyle = peace ? "#1f7f7c" : "#ffe9b8"; c.font = "bold 46px Futura, sans-serif"; c.textAlign = "center"; c.fillText(peace ? "PEACE" : "FIGHT", 96, 77); })}) : WOOD), .75, 3.9, .2, f.sign); } crowd.push(f); }
  // portraits, taken once with a small studio
  const studio = new T.Scene(), lens = new T.PerspectiveCamera(26, 1, .1, 50); studio.background = new T.Color("#1d3f52"); studio.add(new T.HemisphereLight("#dff2ff", "#6a4a34", 2.4)); const key = new T.DirectionalLight("#ffe2b8", 3); key.position.set(3, 4, 5); studio.add(key); renderer.setPixelRatio(1); renderer.setSize(256, 256, false);
  for (const name in CAST) { const f = folk[name]; studio.add(f.root); const at = f.root.position.clone(); f.root.position.set(0, 0, 0); f.root.rotation.y = .25; f.ring.visible = false; lens.position.set(0, 2.75, 5.6); lens.lookAt(0, 2.35, 0); renderer.render(studio, lens); const k = document.createElement("canvas"); k.width = k.height = 256; k.getContext("2d").drawImage(canvas, 0, 0); faces[name] = k; f.root.position.copy(at); f.ring.visible = true; scene.add(f.root); }
  for (const [text, x, y, z] of [["City hall", -44, 1, 13.4], ["Plaza", 0, 1, 13.4], ["Spaceport", 44, 1, 13.4], ["Seldon's Vault", 24, 17.5, -14], ["Power plant", -26, 22.5, -20]]) { const e = tag(text, "place"); e.at = V(x, y, z); tags[text] = e; }
}
// Everyone has a solid body: nobody walks through a person, a stall, a bench or the fountain.
const SOLID = [[0, .4, 4.6], [-10.5, -3, 2], [10.5, -3, 2], [-13.6, 1, 2], [13.6, 1, 2], [27.5, 3.1, 3.2], ...[-30, -20, 20].map(x => [x, 2.6, 1.7]), ...[-9, 9, 30].map(x => [x, 11.6, 1.7])];
function apart(dt) {
  const heroes = Object.values(folk), all = [...heroes, ...crowd.filter(f => f.here)];
  for (const f of all) { f.wide = f.root.scale.x * .6; f.give = f.tx === undefined ? 1 : f.moving ? .25 : 0; }
  for (let pass = 0; pass < 3; pass++) for (let i = 0; i < all.length; i++) {
    const a = all[i], p = a.root.position;
    for (let j = i + 1; j < all.length; j++) { const b = all[j], q = b.root.position, dx = p.x - q.x, dz = p.z - q.z, need = a.wide + b.wide, d = Math.hypot(dx, dz), give = a.give + b.give; if (d >= need || !give) continue;
      const ux = d > .01 ? dx / d : 1, uz = d > .01 ? dz / d : 0, push = need - d, side = push * .6;  // a little sideways, so that two people who meet pass each other
      p.x += (ux * push - uz * side) * a.give / give; p.z += (uz * push + ux * side) * a.give / give; q.x -= (ux * push - uz * side) * b.give / give; q.z -= (uz * push + ux * side) * b.give / give; }
    if (a.give === 1) { for (const [x, z, r] of SOLID) { const dx = p.x - x, dz = p.z - z, need = r + a.wide, d = Math.hypot(dx, dz) || .01; if (d < need) { const k = (need - d) / d; p.x += dx * k - dz * k * .5; p.z += dz * k + dx * k * .5; } } p.z = clamp(p.z, -7, 13.1); }
  }
  for (const f of crowd) { const p = f.root.position; f.stuck = f.moving && Math.hypot(p.x - f.wasX, p.z - f.wasZ) < dt ? (f.stuck || 0) + dt : 0; f.wasX = p.x; f.wasZ = p.z; if (f.stuck > .6) { f.goal = [p.x, p.z]; f.settled = st.turn; } }
}
function people(dt) {
  for (const place in PLACES) { const here = Object.keys(folk).filter(n => st.places[n] === place); here.forEach((n, i) => { folk[n].slot = i; folk[n].tx = PLACES[place] + (i - (here.length - 1) / 2) * 3.7; }); }
  for (const name in folk) {
    const f = folk[name], p = f.root.position; f.moving = f.walk(f.tx, STREET, 13, dt); if (f.moving) { if (Math.random() < dt * 9) dust.add({x: p.x, y: .2, z: p.z, vy: .5, size: .7, grow: 1.4, life: .7, color: "#d9c498", alpha: .4}); }
    else { const other = speaker && speaker !== name && st.places[speaker] === st.places[name] ? speaker : Object.keys(folk).find(n => n !== name && st.places[n] === st.places[name]); f.face = other ? Math.sign(folk[other].root.position.x - p.x) * 1.05 : .15; f.play(f.jolt > now ? "Hit_A" : speaker === name ? "Interact" : ended === "peace" || ended === "free" ? "Cheer" : "Idle", speaker === name ? .8 : 1); }
    f.update(dt); const on = speaker === name || thinker === name; f.ring.scale.setScalar(on ? 1.25 + Math.sin(now * 5) * .14 : 1); f.ring.material.opacity = on ? 1 : .55; tags[name].classList.toggle("on", on); tags[name].classList.toggle("dots", thinker === name);
  }
  const rally = st.turn >= 7, joy = ended === "peace" || ended === "free";
  crowd.forEach((f, i) => { f.here = rally || i < 12; f.root.visible = f.here && !(target && f.root.position.z > 8.4 && Math.abs(f.root.position.x - eye.x) < 13); if (!f.here) return; f.moving = false; if (f.sign) f.sign.visible = rally && ended !== "fallen"; f.rest -= dt;
    if (ended === "fallen") { if (!(f.moving = f.walk(...f.goal, 9, dt, "Running_A"))) f.goal = [-62 + Math.random() * 124, 3 + Math.random() * 10]; }
    else if (rally) { if (f.settled === st.turn || !(f.moving = f.walk(...f.rally, 7, dt))) { f.face = Math.atan2(-f.root.position.x, 9 - f.root.position.z); f.play(joy || i % 3 ? "Cheer" : "Idle", .8 + i % 4 * .1); } }
    else if (!(f.moving = f.walk(...f.goal, 3.4, dt))) { f.play("Idle"); if (f.rest < 0) { let gx = clamp(f.root.position.x + (Math.random() - .5) * 44, -62, 62); for (const c of Object.values(PLACES)) if (Math.abs(gx - c) < 8) gx = c + (gx < c ? -9 : 9); f.goal = [gx, Math.random() < .5 ? 3.4 + Math.random() * 1.2 : 10.6 + Math.random() * 1.8]; f.rest = 5 + Math.random() * 12; } } f.update(dt); }); apart(dt);
}

// ---------- particles ----------
class Cloud {
  constructor(max, add) { this.max = max; this.items = []; const g = this.g = new T.BufferGeometry(); this.p = new Float32Array(max * 3); this.c = new Float32Array(max * 4); this.s = new Float32Array(max); g.setAttribute("position", new T.BufferAttribute(this.p, 3)); g.setAttribute("tint", new T.BufferAttribute(this.c, 4)); g.setAttribute("size", new T.BufferAttribute(this.s, 1));
    this.u = {k: {value: 1}}; const points = new T.Points(g, new T.ShaderMaterial({uniforms: this.u, transparent: true, depthWrite: false, blending: add ? T.AdditiveBlending : T.NormalBlending, vertexShader: "attribute vec4 tint; attribute float size; uniform float k; varying vec4 v; void main(){ v = tint; vec4 p = modelViewMatrix * vec4(position, 1.); gl_PointSize = size * k / -p.z; gl_Position = projectionMatrix * p; }", fragmentShader: `varying vec4 v; void main(){ float r = length(gl_PointCoord - .5) * 2.; float a = ${add ? "pow(max(0., 1. - r), 2.)" : "smoothstep(1., .35, r)"}; gl_FragColor = vec4(v.rgb${add ? " * 2." : ""}, v.a * a); }`})); points.frustumCulled = false; scene.add(points); this.hue = {}; }
  add(o) { if (this.items.length < this.max) this.items.push({vx: 0, vy: 0, vz: 0, g: 0, age: 0, life: 1, size: 1, grow: 0, alpha: 1, ...o, rgb: this.hue[o.color] ??= new T.Color(o.color)}); }
  update(dt) { this.items = this.items.filter(b => (b.age += dt) < b.life); this.items.forEach((b, i) => { b.vy -= b.g * dt; b.x += b.vx * dt; b.y += b.vy * dt; b.z += b.vz * dt; const k = 1 - b.age / b.life; this.p.set([b.x, b.y, b.z], i * 3); this.c.set([b.rgb.r, b.rgb.g, b.rgb.b, b.alpha * k], i * 4); this.s[i] = b.size + b.grow * b.age; }); this.g.setDrawRange(0, this.items.length); for (const a of Object.values(this.g.attributes)) a.needsUpdate = true; }
}
const sparks = new Cloud(2600, true), dust = new Cloud(1200, false), R = n => (Math.random() - .5) * n, often = (perSecond, dt) => Math.random() < perSecond * dt;
function weather(dt) {
  const grey = day > 7 ? "#6d7690" : "#f6f3ee";
  if (powered(PLANT) && often(11, dt)) dust.add({x: PLANT - 3 + R(5), y: 18.5, z: -20 + R(5), vx: .9, vy: 3, size: 5, grow: 2, life: 5.5, color: grey, alpha: .3});
  if (powered(0)) for (let i = 0; i < 3; i++) { const a = Math.random() * TAU; dust.add({x: 0, y: 3.7, z: .4, vx: Math.cos(a) * 1.9, vz: Math.sin(a) * 1.9, vy: 4.2, g: 10, size: .32, life: .95, color: "#d9f6ff", alpha: .9}); }
  if (day > 5 && often(8, dt)) sparks.add({x: R(120), y: 1 + Math.random() * 5, z: 14 + R(30), vx: R(1), vy: .4, size: .26, life: 3, color: "#ffe28a"});
  if (ended === "fallen") for (const [x, z] of [[-52, -6], [-13, -22], [15, -24], [34, -24], [62, -20], [-34, -32]]) { if (often(26, dt)) sparks.add({x: x + R(4), y: 6 + R(3), z: z + 3, vx: R(1), vy: 5 + Math.random() * 3, size: 4.4, grow: -1.5, life: 1.1, color: "#ff7424"}); if (often(5, dt)) dust.add({x: x + R(3), y: 11, z, vx: 1, vy: 4, size: 5, grow: 3, life: 4.5, color: "#1d1719", alpha: .6}); }
  if ((ended === "peace" || ended === "free") && often(1.7, dt)) { const x = R(110), y = 30 + Math.random() * 20, z = -24 - Math.random() * 30, color = ["#ffd35c", "#6fe6ff", "#ff6f9a", "#86ffb0", "#c08bff"][Math.random() * 5 | 0]; for (let i = 0; i < 80; i++) { const v = V(R(1), R(1), R(1)).normalize().multiplyScalar(9 + Math.random() * 6); sparks.add({x, y, z, vx: v.x, vy: v.y, vz: v.z, g: 4, size: 1.9, life: 1.4 + Math.random(), color}); } }
}

// ---------- the fleet of Anacreon ----------
const RED = mat("#c4402a", {roughness: .42, metalness: .45, flatShading: true}), BLOOD = mat("#5c1712", {roughness: .5, metalness: .5, flatShading: true}), FIRE = new T.MeshBasicMaterial({color: new T.Color(6, 2.4, .8), fog: false}), GLOWS = new T.MeshBasicMaterial({color: new T.Color(3, 2.1, 1), fog: false});
function ship() {  // the nose points to +z
  const g = new T.Group(), cone = (a, b, l, m, x, y, z, sy = .62) => { const c = put(new T.CylinderGeometry(a, b, l, 8).rotateX(Math.PI / 2), m, x, y, z, g); c.scale.y = sy; return c; };
  cone(.15, 2.3, 9, RED, 0, 0, 7); cone(2.3, 2.7, 7, RED, 0, 0, -1); cone(2.7, 2, 3, BLOOD, 0, 0, -6); box(1.6, 1.3, 4.4, BLOOD, 0, 1.2, -2.4, g); box(1.2, .5, .3, GLOWS, 0, 1.8, -.2, g);
  const wing = new T.Shape([new T.Vector2(0, 3), new T.Vector2(8.6, -5.4), new T.Vector2(8.6, -7.4), new T.Vector2(0, -5.4)]), slab = new T.ExtrudeGeometry(wing, {depth: .4, bevelEnabled: false}).rotateX(Math.PI / 2); for (const s of [-1, 1]) { const w = put(slab, RED, s * 1.8, 0, -.4, g); w.scale.x = s; w.rotation.z = -s * .16; w.material = s < 0 ? Object.assign(RED.clone(), {side: T.DoubleSide}) : RED; cone(.35, .55, 5, BLOOD, s * 10, -1.4, -5.6, 1); put(new T.SphereGeometry(.3, 8, 6), FIRE, s * 10, -1.4, -2.9, g); }
  const fin = new T.ExtrudeGeometry(new T.Shape([new T.Vector2(0, 0), new T.Vector2(4.6, 0), new T.Vector2(5.8, 4.4), new T.Vector2(3.9, 4.4)]), {depth: .3, bevelEnabled: false}).rotateY(Math.PI / 2); put(fin, RED, -.15, 1.8, -2.6, g);
  for (const x of [-1.3, 0, 1.3]) { cone(.62, .75, 1.6, DARK, x, 0, -7.8, 1); put(new T.CircleGeometry(.6, 16).rotateY(Math.PI), FIRE, x, 0, -8.65, g); } for (const s of [-1, 1]) for (let i = 0; i < 6; i++) box(.1, .22, .6, GLOWS, s * (2.1 - Math.max(0, i - 3) * .28), .1, -4 + i * 1.5, g);
  g.traverse(o => { o.receiveShadow = false; }); return g;
}
const armada = group(), WINGMEN = [[-24, 3, -14], [24, 1, -16], [-44, 9, -32], [45, 7, -34], [-14, 14, -40], [18, 16, -46], [66, 14, -56]]; const flagship = ship(); flagship.scale.setScalar(2.1); armada.add(flagship);
const wingmen = WINGMEN.map(p => { const s = ship(); s.position.set(...p); s.scale.setScalar(.95); armada.add(s); return s; });
const searchlights = [0, 1, 2].map(i => { const m = new T.Mesh(new T.ConeGeometry(5, 46, 24, 1, true).translate(0, -23, 0), new T.MeshBasicMaterial({color: "#ffc58a", transparent: true, opacity: 0, side: T.DoubleSide, depthWrite: false, blending: T.AdditiveBlending, fog: false})); scene.add(m); return m; });
const AWAY = V(190, 96, -400), NEAR = V(14, 31, -44), YARD = V(-2, 8.6, -37); let heading = -.5;
function fleet(dt) {
  const near = clamp((12 - far) / 11, 0, 1), e = 1 - (1 - near) ** 1.7, leaving = st.order === "withdraw" || ended === "peace" || ended === "free"; armada.visible = far < 11.85; armada.position.lerpVectors(AWAY, NEAR, e); armada.position.y += Math.sin(now * .6) * .8;
  heading = lerp(heading, leaving ? Math.PI - .5 : -.5, Math.min(1, dt * 1.2)); flagship.rotation.y = heading; flagship.rotation.z = Math.sin(now * .5) * .03; wingmen.forEach((s, i) => { s.rotation.y = heading; s.position.y = WINGMEN[i][1] + Math.sin(now * .8 + i * 2) * .9; s.visible = i < 2 + near * 6; });
  if (landing >= 0) { const t = clamp((now - landing) / 6, 0, 1), k = 1 - (1 - t) ** 3; flagship.position.copy(V().lerpVectors(NEAR, YARD, k)).sub(armada.position); flagship.rotation.y = lerp(-.5, -1.35, k); if (t > .5 && t < 1) { quake = Math.max(quake, .5); for (let i = 0; i < 5; i++) { const a = Math.random() * TAU; dust.add({x: YARD.x + Math.cos(a) * 9, y: 1, z: YARD.z + Math.sin(a) * 9, vx: Math.cos(a) * 14, vz: Math.sin(a) * 14, vy: 2.5, size: 5, grow: 7, life: 2, color: "#b79f78", alpha: .5}); } } } else flagship.position.set(0, 0, 0);
  if (armada.visible && often(40, dt)) { const back = V(0, 0, -18).applyAxisAngle(V(0, 1, 0), flagship.rotation.y).add(flagship.getWorldPosition(V())); sparks.add({x: back.x, y: back.y, z: back.z, vx: R(2), vy: R(2), vz: -4, size: 5 + near * 4, life: .7, color: "#ff8a3a"}); }
  searchlights.forEach((m, i) => { const on = far < 3.6 && !leaving; m.material.opacity = lerp(m.material.opacity, on ? .075 : 0, dt * 2); m.position.copy(flagship.getWorldPosition(V())); m.rotation.set(-.55 + Math.sin(now * .5 + i * 2) * .3, 0, Math.sin(now * .4 + i * 2.1) * .55); });
}

// ---------- Seldon, the whisper and the signal ----------
let ghost, ghostU = {t: waves, a: {value: 0}, wrong: {value: 0}};
function summon() {
  ghost = new Figure("Mage", 6.4, {hide: /Hat|Cape/}); ghost.play("Sit_Chair_Idle"); ghost.root.position.set(24, 14.6, -13); const chair = group(0, 0, 0, ghost.root); box(.95, .14, .9, STEEL, 0, .42, -.05, chair); box(.95, 1.2, .14, STEEL, 0, .5, -.5, chair); for (const s of [-1, 1]) { put(new T.TorusGeometry(.55, .055, 8, 32).rotateY(Math.PI / 2), STEEL, s * .62, .5, -.1, chair); box(.12, .1, .8, STEEL, s * .54, .85, 0, chair); }
  const m = new T.MeshStandardMaterial({color: "#8fdfff", transparent: true, depthWrite: true, side: T.FrontSide}); m.onBeforeCompile = s => { Object.assign(s.uniforms, ghostU); s.vertexShader = "uniform float t, wrong;\n" + s.vertexShader.replace("#include <project_vertex>", "#include <project_vertex>\n float band = floor(gl_Position.y / gl_Position.w * 26. + t * 3.); gl_Position.x += wrong * step(.82, fract(sin(band * 91.7 + floor(t * 9.) * 7.3) * 4375.5)) * gl_Position.w * .05 * sin(band * 5.);");
    s.fragmentShader = "uniform float t, a, wrong;\n" + s.fragmentShader.replace("#include <dithering_fragment>", "vec3 e = normalize(vViewPosition); float f = pow(1. - abs(dot(normalize(vNormal), e)), 1.6); float line = .72 + .28 * sin(gl_FragCoord.y * 1.1 - t * 14.); vec3 hue = mix(vec3(.25, .85, 1.25), vec3(1.4, .28, .2), wrong); gl_FragColor = vec4(hue * (.34 + f * 1.6 + dot(diffuseColor.rgb, vec3(.12))) * line, a * (.62 + f * .38));"); };
  ghost.root.traverse(o => { if (o.isMesh) { const old = o.material; o.material = m.clone(); o.material.onBeforeCompile = m.onBeforeCompile; o.material.map = old.map ?? null; o.castShadow = o.receiveShadow = false; } }); ghost.root.visible = false;
}
const veil = (r0, r1, h, color) => { const m = new T.Mesh(new T.CylinderGeometry(r1, r0, h, 40, 1, true).translate(0, h / 2, 0), new T.MeshBasicMaterial({color, transparent: true, opacity: 0, side: T.DoubleSide, depthWrite: false, blending: T.AdditiveBlending, fog: false})); m.visible = false; scene.add(m); return m; };
const holo = veil(1.4, 8, 24, "#55d8ff"), ray = veil(.5, .9, 260, "#ffffff"); holo.position.set(24, 14.4, -14); ray.position.copy(TOWER); ray.rotation.set(-.5, 0, -.25);
const pulses = [0, 1, 2, 3].map(() => { const m = put(new T.TorusGeometry(1, .06, 8, 48), new T.MeshBasicMaterial({transparent: true, depthWrite: false, blending: T.AdditiveBlending}), TOWER.x, TOWER.y, TOWER.z); m.castShadow = false; m.visible = false; return m; });
function wonders(dt) {
  const age = now - vaultAt, a = vault ? clamp((age - 1) / 1.6, 0, 1) * clamp((24 - age) / 2, 0, 1) : 0, wrong = vault === "wrong", open = vault ? clamp(age / 1.4, 0, 1) : 0; doors.forEach((d, i) => d.position.x = (i ? 1 : -1) * (.86 + open * 1.5));
  ghost.root.visible = holo.visible = a > 0; ghostU.a.value = a; ghostU.wrong.value = CALM ? (wrong ? .25 : 0) : wrong ? 1 : 0; if (a > 0) { ghost.root.rotation.y = Math.sin(now * .3) * .16; ghost.mixer.update(dt); holo.material.opacity = a * .13; holo.material.color.set(wrong ? "#ff4a36" : "#55d8ff"); if (often(40, dt)) sparks.add({x: 24 + R(9), y: 14.5, z: -14 + R(9), vy: 4 + Math.random() * 6, size: .9, life: 2.4, color: wrong ? "#ff6a50" : "#7fe6ff"}); }
  if (beam) { const t = now - beam.at, k = clamp(t * 3, 0, 1) * clamp(4 - t, 0, 1), color = {advance: "#ff5a30", hold: "#ffd050", withdraw: "#5cffc0"}[beam.order]; ray.visible = k > 0; ray.material.opacity = k * (.6 + Math.sin(now * 24) * .2); ray.material.color.set(color); pulses.forEach((m, i) => { const r = (t * .8 + i / 4) % 1; m.visible = k > 0; m.scale.setScalar(1 + r * 13); m.material.opacity = k * (1 - r); m.material.color.set(color); m.lookAt(camera.position); }); if (t > 4) beam = null; } else if (ray.visible) { ray.visible = false; pulses.forEach(m => m.visible = false); }
  if (wisp) { const p = folk[wisp.to].root.position, t = (now - wisp.at) / 2.1, e = t * t * (3 - 2 * t); if (t >= 1) { for (let i = 0; i < 70; i++) { const a = Math.random() * TAU; sparks.add({x: p.x, y: 3, z: p.z, vx: Math.cos(a) * 5, vy: R(5), vz: Math.sin(a) * 5, size: 1, life: 1, color: "#b67dff"}); } folk[wisp.to].jolt = now + .7; wisp = null; } else { const w = (1 - t) * 6, x = lerp(p.x - 16, p.x, e) + Math.cos(t * 13) * w * .5, y = lerp(9, 3.3, e) + Math.sin(t * 13) * w * .4, z = lerp(20, p.z, e); for (let i = 0; i < 4; i++) sparks.add({x: x + R(.4), y: y + R(.4), z: z + R(.4), vx: R(1.4), vy: R(1.4), vz: R(1.4), size: i ? 1 : 3, life: i ? 1.1 : .18, color: i ? "#a56bff" : "#ead8ff"}); } }
}

// ---------- the threads of the future: what the Plan expects, drawn before it happens ----------
const FATE = {move: "walk or stay", speak: "talk", signal_fleet: "signal the fleet", offer_treaty: "offer peace", accept_treaty: "accept peace"}, future = {who: "", threads: [], done: 0, home: group()};
function thread(action, chance, i, n, color) {
  const u = n > 1 ? (i - (n - 1) / 2) / ((n - 1) / 2) : 0, tip = V(u * 5.6, 8 - u * u * 1.7, -.4), curve = new T.CatmullRomCurve3([V(0, 2.6, -.5), V(u * .5, 4.2, -.9), V(u * 2.9, 6 - u * u * .5, -.8), tip]), m = new T.MeshBasicMaterial({color, transparent: true, fog: false}), t = {action, chance, tip, curve, m, at: now, alive: true};
  t.line = put(new T.TubeGeometry(curve, 48, .035 + chance * .2, 8), m, 0, 0, 0, future.home); t.bead = put(new T.IcosahedronGeometry(.17 + chance * .42, 2), m, tip.x, tip.y, tip.z, future.home); t.line.castShadow = t.bead.castShadow = false; t.label = tag(`${FATE[action] ?? action} ${Math.round(chance * 100)}%`, "fate"); if (chance > .5) t.label.classList.add("likely"); future.threads.push(t); return t;
}
function cut(t) { t.alive = false; future.home.remove(t.line, t.bead); t.line.geometry.dispose(); t.bead.geometry.dispose(); t.m.dispose(); t.label.remove(); }
function foresee(name, odds) { future.threads.forEach(cut); future.threads = []; future.done = 0; future.who = name && odds ? name : ""; if (future.who) { const list = Object.entries(odds); list.forEach(([a, p], i) => thread(a, p, i, list.length, new T.Color(1.35, .62, .05))); } }
function fulfil(did, surprised) {
  if (!future.threads.length) return; future.done = now; const n = future.threads.length, i = future.threads.findIndex(t => t.action === did), p = future.home.position;
  if (!surprised) { future.threads.forEach((t, k) => t.end = k === i ? "true" : "fade"); return; }
  for (const t of future.threads) { for (let k = 0; k < 46; k++) { const q = t.curve.getPoint(k / 45); if (k % 2 === 0 || t.chance > .3) sparks.add({x: p.x + q.x, y: q.y, z: p.z + q.z, vx: R(7), vy: R(6) + 2, vz: R(5), g: 6, size: .35 + Math.random() * .55, life: 1 + Math.random() * 1.6, color: k % 3 ? "#ffb63a" : "#ff5a34"}); } }
  const chance = future.threads[i]?.chance ?? 0; future.threads.forEach(cut); future.threads = []; const t = thread(did, .75, Math.max(0, i), n, new T.Color(1.5, .09, .04)); t.end = "true"; t.label.textContent = `${FATE[did] ?? did}! Only ${Math.round(chance * 100)}%`; t.label.className = "fate broken";
}
function threads() {
  if (!future.who) return; future.home.position.copy(folk[future.who].root.position); if (future.done && now - future.done > 3.2) return foresee();
  for (const t of future.threads) {
    const grow = CALM ? 1 : clamp((now - t.at) / (t.end ? .35 : 1.3), 0, 1), g = 1 - (1 - grow) ** 3, fade = t.end === "fade" ? clamp(1 - (now - future.done) * 2, 0, 1) : future.done ? clamp(3.2 - (now - future.done), 0, 1) : 1; t.line.geometry.setDrawRange(0, Math.floor(g * 48) * 48); t.bead.scale.setScalar(grow > .8 ? 1 + Math.sin(now * 3 + t.tip.x) * .1 : .001); t.m.opacity = fade;
    if (!t.end && Math.random() < t.chance * .9) { const q = t.curve.getPoint(Math.random() * g); sparks.add({x: future.home.position.x + q.x, y: q.y, z: future.home.position.z + q.z, vx: R(.5), vy: .7, vz: R(.5), size: .45, life: .9, color: "#ffd070"}); }
    spot.copy(t.tip).add(future.home.position).project(camera); const show = grow > .8 && fade > .3 && target === future.who && !speaker && spot.z < 1; t.label.style.opacity = show ? 1 : 0; if (show) t.label.style.transform = `translate(${clamp((spot.x + 1) / 2 * innerWidth, 80, innerWidth - 80)}px,${Math.max(110, (1 - spot.y) / 2 * innerHeight - 16)}px) translate(-50%,-100%)`;
  }
}

// ---------- the camera ----------
const SHOTS = {wide: [0, 28, 84, 0, 5.5, -10], "city hall": [-40, 8, 27, -44, 10, -8], spaceport: [40, 9, 30, 46, 10, -10], vault: [20, 8, 27, 24, 17, -14], fleet: [-16, 6, 27, 10, 21, -40], signal: [22, 7, 24, 36, 23, -18], landing: [-6, 9, 32, 0, 11, -34]};
const eye = V(0, 40, 110), gaze = V(0, 10, -12), wantEye = V(), wantGaze = V(), hand = {pan: 0, yaw: 0, pitch: 0, zoom: 1}; let shot = "wide", target = null, partner = null, drag = null, dragged = 0;
function direct(dt) {
  const narrow = Math.max(1, 1.55 / camera.aspect);
  if (target) { const p = folk[target].root.position, q = partner && st.places[partner] === st.places[target] ? folk[partner].root.position : null, x = q ? (p.x + q.x) / 2 : p.x, wide = q ? Math.min(9, Math.abs(p.x - q.x)) : 0, r = (12 + wide * .75) * Math.min(1.5, narrow); wantGaze.set(x, 1.25, STREET - 1); wantEye.set(x + Math.sin(now * .22) * 1.4 + (q ? 0 : 2.4), 4.3, STREET + r); if (target === future.who && !q) { wantGaze.y = 3.6; wantEye.set(x + Math.sin(now * .22), 3.4, STREET + 17 * Math.min(1.7, narrow)); } }
  else { const s = SHOTS[shot]; wantEye.set(s[0], s[1], s[2]); wantGaze.set(s[3], s[4], s[5]); const arm = wantEye.clone().sub(wantGaze); if (shot === "wide") { const o = new T.Spherical().setFromVector3(arm); o.theta += hand.yaw + (drag ? 0 : Math.sin(now * .1) * .035); o.phi = clamp(o.phi - hand.pitch, .35, 1.5); o.radius *= hand.zoom; arm.setFromSpherical(o); wantGaze.x += hand.pan; } arm.multiplyScalar(shot === "wide" ? Math.min(1.35, narrow) : Math.min(1.25, narrow)); wantEye.copy(wantGaze).add(arm); wantEye.y = Math.max(3, wantEye.y); }
  const k = CALM ? 1 : 1 - Math.exp(-dt * (drag ? 12 : 2.1)); eye.lerp(wantEye, k); gaze.lerp(wantGaze, k); camera.position.copy(eye); if (quake > 0 && !CALM) camera.position.add(V(R(quake), R(quake), 0)); quake = Math.max(0, quake - dt * 1.2); camera.lookAt(gaze);
}
canvas.addEventListener("pointerdown", e => { drag = {x: e.clientX, y: e.clientY, turn: e.button === 2 || e.shiftKey}; dragged = 0; canvas.setPointerCapture(e.pointerId); });
canvas.addEventListener("pointermove", e => { if (!drag) return; const dx = e.clientX - drag.x, dy = e.clientY - drag.y; dragged += Math.abs(dx) + Math.abs(dy); drag.x = e.clientX; drag.y = e.clientY; if (shot !== "wide" || target) return; if (drag.turn) { hand.yaw = clamp(hand.yaw - dx * .004, -.9, .9); hand.pitch = clamp(hand.pitch + dy * -.004, -.12, .85); } else { hand.pan = clamp(hand.pan - dx * .09 * hand.zoom, -56, 56); hand.pitch = clamp(hand.pitch - dy * .002, -.12, .85); } });
for (const end of ["pointerup", "pointercancel"]) canvas.addEventListener(end, () => drag = null); canvas.addEventListener("contextmenu", e => e.preventDefault());
canvas.addEventListener("wheel", e => { e.preventDefault(); hand.zoom = clamp(hand.zoom * Math.exp(e.deltaY * .001), .3, 1.4); }, {passive: false});

// ---------- one frame ----------
const composer = new EffectComposer(renderer, new T.WebGLRenderTarget(1, 1, {type: T.HalfFloatType, samples: 4})), bloom = new UnrealBloomPass(new T.Vector2(1, 1), .4, .55, .92);
for (const target of [composer.renderTarget1, composer.renderTarget2]) target.depthTexture = new T.DepthTexture(1, 1, T.UnsignedIntType);
// The last step turns the picture into a printed page: ink lines where the depth bends, dots in the shadows, cream paper.
const print = new ShaderPass({uniforms: {tDiffuse: {value: null}, depth: {value: null}, px: {value: new T.Vector2()}, scale: {value: 1}, near: {value: 1}, far: {value: 900}},
  vertexShader: "varying vec2 v; void main(){ v = uv; gl_Position = vec4(position.xy, 0., 1.); }",
  fragmentShader: `uniform sampler2D tDiffuse, depth; uniform vec2 px; uniform float scale, near, far; varying vec2 v;
    float h(vec2 p){ return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
    float n(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3. - 2. * f); return mix(mix(h(i), h(i + vec2(1, 0)), f.x), mix(h(i + vec2(0, 1)), h(i + vec2(1, 1)), f.x), f.y); }
    float iz(vec2 p){ return (far - texture2D(depth, p).x * (far - near)) / (far * near); }  // one over the distance: straight on every flat surface
    void main(){
      vec2 at = v / px / scale, u = v + (vec2(n(at * .09), n(at * .09 + 40.)) - .5) * px * scale * 1.6, w = px * max(1., floor(scale * .95 + .5)); u = (floor(u / px) + .5) * px;  // whole pixels, or flat ground gets lines too
      float c = iz(u), l = iz(u - vec2(w.x, 0.)), r = iz(u + vec2(w.x, 0.)), a = iz(u + vec2(0., w.y)), b = iz(u - vec2(0., w.y));
      float bend = (abs(l + r - 2. * c) + abs(a + b - 2. * c)) / max(c, max(max(l, r), max(a, b))), dist = 1. / max(c, .0001);
      float ink = max(smoothstep(.003, .009, bend) * (1. - smoothstep(60., 150., dist)), smoothstep(.05, .16, bend) * (1. - .55 * smoothstep(120., 420., dist)));
      vec3 k = texture2D(tDiffuse, v).rgb; k.r = mix(k.r, texture2D(tDiffuse, v + px * scale * vec2(1.3, .5)).r, .8);
      float L = max(dot(k, vec3(.3, .59, .11)), .001), q = L * 6.; q = (floor(q) + smoothstep(.3, .7, fract(q))) / 6.; k *= mix(1., (q + .03) / L, .5); k = mix(vec3(dot(k, vec3(.3, .59, .11))), k, 1.16);
      vec2 g = mat2(.866, -.5, .5, .866) * at / 4.6; float d = length(fract(g) - .5), size = sqrt(smoothstep(.6, .06, L)) * .6; k = mix(k, k * vec3(.58, .56, .8), smoothstep(size + .09, size - .09, d) * step(.03, size) * .62);
      k = mix(k, vec3(.075, .055, .15), ink * .9);
      k = mix(vec3(.085, .07, .16), vec3(1., .965, .875), clamp(k * 1.05, 0., 1.)); k *= .965 + .05 * n(at * .7) + .03 * h(floor(at)); k *= 1. - .22 * smoothstep(.45, .95, length(v - .5) * 1.25);
      gl_FragColor = vec4(k, 1.); }`});
const keepDepth = {enabled: true, needsSwap: false, clear: false, renderToScreen: false, setSize() {}, dispose() {}, render(r, write, read) { print.uniforms.depth.value = read.depthTexture; }};
for (const pass of [new RenderPass(scene, camera), keepDepth, bloom, new OutputPass(), print]) composer.addPass(pass);
let ratio = Math.min(devicePixelRatio || 1, 1.75);
function resize() { const w = innerWidth, h = innerHeight; camera.aspect = w / h; camera.updateProjectionMatrix(); renderer.setPixelRatio(ratio); renderer.setSize(w, h, false); composer.setPixelRatio(ratio); composer.setSize(w, h); print.uniforms.px.value.set(1 / (w * ratio), 1 / (h * ratio)); print.uniforms.scale.value = ratio * clamp(h / 860, .8, 1.5); for (const c of [sparks, dust]) c.u.k.value = h * ratio / (2 * Math.tan(T.MathUtils.degToRad(camera.fov / 2))); }
addEventListener("resize", resize);
const A = new T.Color(), B = new T.Color();
function daylight(dt) {
  day = lerp(day, ended === "peace" || ended === "free" ? 6.3 : Math.min(9, st.turn), 1 - Math.exp(-dt * .5)); let i = 0; while (i < SKY.length - 2 && day > SKY[i + 1][0]) i++; const p = SKY[i], q = SKY[i + 1], k = clamp((day - p[0]) / (q[0] - p[0]), 0, 1), night = clamp((day - 5) / 3.4, 0, 1), dim = st.power ? 1 : .34, red = ended === "fallen" ? .55 : 0;
  ["top", "mid", "low"].forEach((n, j) => air[n].value.copy(A.set(p[j + 1])).lerp(B.set(q[j + 1]), k).lerp(B.set(["#1c0510", "#5c1410", "#c23a16"][j]), red)); air.night.value = night; const a = .5 + day / 8.2 * 2.3, high = Math.sin(clamp(day / 8, 0, 1) * Math.PI * .92 + .22); air.sun.value.set(-Math.cos(a - .2) * -90, 14 + high * 74, -90 + high * 40);
  scene.fog.color.copy(air.low.value).lerp(air.mid.value, .5); sun.position.set(-62 + day * 13, 42 + high * 46, 62); sun.intensity = lerp(p[4], q[4], k) * dim * 1.15; sun.color.copy(A.set("#fff4e0")).lerp(B.set(night > .55 || !st.power ? "#8fa6ff" : "#ff9a5c"), clamp(Math.abs(day - 2.5) / 5, 0, .75)); ambient.intensity = lerp(1.25, .5, night) * (st.power ? 1 : .55); ambient.color.copy(air.mid.value).lerp(A.set("#ffffff"), .35); renderer.toneMappingExposure = lerp(.92, 1.12, night);
  const need = .06 + clamp((day - 3.2) / 3.5, 0, 1); for (const e of electric.values()) { e.level = lerp(e.level, powered(e.x) ? 1 : 0, Math.min(1, dt * 14)); e.m.emissiveIntensity = e.level * e.strength * (e.strength > 4 ? .5 + need * .5 : need); } for (const l of lamps) l.intensity = lerp(l.intensity, powered(l.position.x) ? need * 46 : 0, Math.min(1, dt * 12)); redLight.intensity = lerp(redLight.intensity, ended === "fallen" ? 170 : 0, dt); bloom.strength = lerp(.2, .36, night);
}
const spot = V(), feet = V();
function labels() { for (const n in tags) { const e = tags[n], f = folk[n]; if (f) spot.copy(f.root.position).setY(4.55); else spot.copy(e.at); const d = spot.distanceTo(camera.position); spot.project(camera); const show = spot.z < 1 && Math.abs(spot.x) < 1.1 && Math.abs(spot.y) < 1.05 && (f || (!target && shot === "wide")); e.style.opacity = show ? 1 : 0; if (show) e.style.transform = `translate(${(spot.x + 1) / 2 * innerWidth}px,${(1 - spot.y) / 2 * innerHeight}px) translate(-50%,-100%) translateY(${f && d > 40 ? -(f.slot % 2) * 28 : 0}px) scale(${f ? clamp(34 / d, .8, 1.25) : 1})`; } }
let slow = 0;
function frame(ms) {
  requestAnimationFrame(frame); const t = ms / 1000, raw = t - now, dt = clamp(raw, 0, .05); now = t; waves.value = t; far = lerp(far, ended === "peace" ? 12 : st.distance, 1 - Math.exp(-dt * (ended === "peace" ? .35 : .8)));
  daylight(dt); fleet(dt); people(dt); wonders(dt); weather(dt); for (const f of moving) f(t, dt); clouds.forEach((g, i) => { g.position.x += dt * (1 + i % 3 * .5); if (g.position.x > 280) g.position.x = -280; }); sparks.update(dt); dust.update(dt); direct(dt); labels(); threads(); composer.render(dt);
  slow = raw > .03 && raw < .5 ? slow + 1 : Math.max(0, slow - 1); if (slow > 70 && ratio > .8) { ratio = Math.max(.8, ratio * .8); slow = 0; resize(); }  // a slower computer gets fewer pixels
}

window.Scene = {
  setState(next, jump) { if (next.power !== st.power) cutAt = jump ? -99 : now; if (next.distance === 0 && st.distance !== 0) landing = jump ? now - 60 : now; st = next; if (jump) { day = st.turn; far = st.distance; for (const n in folk) folk[n].root.position.x = PLACES[st.places[n]]; } },
  reset() { landing = -1; ended = vault = speaker = thinker = ""; foresee(); beam = wisp = null; sparks.items = []; dust.items = []; Object.assign(hand, {pan: 0, yaw: 0, pitch: 0, zoom: 1}); for (const f of crowd) { f.root.position.set(f.home[0], .06, f.home[1]); f.goal = [...f.home]; f.settled = -1; } },
  focus(name, other) { target = name; partner = other; }, shot(name) { target = null; shot = name; }, overview() { target = null; shot = "wide"; },
  speak(name) { speaker = name; }, think(name) { thinker = name; }, mood(name, mood) { if (mood === "afraid" || mood === "angry") folk[name].jolt = now + .6; },
  foresee, fulfil, whisper(to) { wisp = {to, at: now}; }, signal(order) { beam = {order, at: now}; }, vault(kind) { vault = kind; vaultAt = now; }, end(kind) { ended = kind; }, shake(n) { quake = n * .05; },
  portrait(k, name, talk) { const g = k.getContext("2d"), w = k.width, t = performance.now() / 1000, up = talk ? Math.abs(Math.sin(t * 9)) * w * .018 : 0; g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, w, w); g.translate(w / 2, w); if (talk) g.rotate(Math.sin(t * 4.5) * .025); g.drawImage(faces[name], -w * .54, -w * 1.08 - up, w * 1.08, w * 1.08); },
  at(x, y) { if (dragged > 8 || drag) return; return Object.keys(folk).find(n => { feet.copy(folk[n].root.position).setY(2).project(camera); const s = innerHeight * 1.9 / folk[n].root.position.distanceTo(camera.position); return Math.abs((feet.x + 1) / 2 * innerWidth - x) < s * .9 && Math.abs((1 - feet.y) / 2 * innerHeight - y) < s * 1.5; }); },
};
await Promise.all([furnish(), ...["Mage", "Knight", "Barbarian", "Rogue", "Rogue_Hooded"].map(n => load(`people/${n}.glb`))]);
gather(); summon(); resize(); document.getElementById("loading").remove(); requestAnimationFrame(frame);
document.body.append(Object.assign(document.createElement("script"), {src: "/game.js"}));
