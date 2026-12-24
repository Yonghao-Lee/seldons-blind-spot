"use strict";
// All sound is made here, with no audio files: slow chords that tighten as the fleet comes near.
const Sound = (() => {
let audio, master, music, tension = .3, on = true, step = 0, next = 0;
const CHORDS = [[110, 164.8, 220, 261.6], [87.3, 174.6, 220, 261.6], [98, 146.8, 196, 246.9], [82.4, 164.8, 207.7, 246.9]];
function tone(freq, at, length, volume, type = "sine", out = music, slide = 0) {
  const o = audio.createOscillator(), g = audio.createGain(); o.type = type; o.frequency.setValueAtTime(freq, at); if (slide) o.frequency.exponentialRampToValueAtTime(slide, at + length);
  g.gain.setValueAtTime(0, at); g.gain.linearRampToValueAtTime(volume, at + Math.min(.08, length / 3)); g.gain.exponentialRampToValueAtTime(.0001, at + length); o.connect(g).connect(out); o.start(at); o.stop(at + length + .05);
}
function noise(length, volume, from, to) {
  const b = audio.createBuffer(1, audio.sampleRate * length, audio.sampleRate), d = b.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  const s = audio.createBufferSource(), f = audio.createBiquadFilter(), g = audio.createGain(), t = audio.currentTime; s.buffer = b; f.type = "lowpass"; f.frequency.setValueAtTime(from, t); f.frequency.exponentialRampToValueAtTime(to, t + length); g.gain.setValueAtTime(volume, t); g.gain.exponentialRampToValueAtTime(.0001, t + length); s.connect(f).connect(g).connect(master); s.start();
}
function play() {  // plan the next beats a little ahead of time
  if (audio.state !== "running") return;
  if (next < audio.currentTime) next = audio.currentTime + .05;
  while (next < audio.currentTime + .4) {
    const beat = .62 - tension * .2, chord = CHORDS[(step >> 3) % 4];
    if (step % 8 === 0) chord.forEach((f, i) => { tone(f, next, beat * 9, .05, "triangle"); tone(f * 1.004, next, beat * 9, .025, "sawtooth"); if (i === 0) tone(f / 2, next, beat * 9, .12); });
    if (step % 2 === 0 && tension > .35) tone(chord[0] / 2, next, .26, .2 * tension, "triangle", music, chord[0] / 3);
    if (tension > .6 || step % 3 === 0) tone(chord[step * 5 % 4] * (step % 7 === 0 ? 4 : 2), next, .7, .035, "sine");
    step++; next += beat;
  }
}
const ready = f => (...a) => { if (audio && on) f(audio.currentTime, ...a); };
return {
  start() { if (audio) return; audio = new AudioContext(); master = audio.createGain(); master.gain.value = on ? .7 : 0; master.connect(audio.destination); const f = audio.createBiquadFilter(); f.frequency.value = 1400; music = audio.createGain(); music.gain.value = .6; music.connect(f).connect(master); setInterval(play, 120); },
  toggle() { on = !on; if (master) master.gain.setTargetAtTime(on ? .7 : 0, audio.currentTime, .1); return on; },
  tension(v) { tension = v; },
  voice: ready((t, pitch) => tone(pitch * (.94 + Math.random() * .12), t, .06, .045, "triangle", master)),
  click: ready(t => tone(620, t, .08, .06, "sine", master)),
  whisper: ready(t => { noise(1.6, .12, 5000, 500); [880, 1108, 1318].forEach((f, i) => tone(f, t + i * .14, 1.2, .03, "sine", master, f * .7)); }),
  powerOff: ready(t => { tone(220, t, 1.7, .3, "sawtooth", master, 28); noise(.4, .3, 3000, 100); }),
  powerOn: ready(t => { tone(55, t, 1.3, .2, "sawtooth", master, 330); tone(660, t + 1.1, .6, .1, "sine", master); }),
  plan: ready(t => [523, 659, 784, 988].forEach((f, i) => tone(f, t + i * .09, 1.1, .035, "sine", master))),
  signal: ready(t => [0, .16, .32, .64].forEach(d => tone(988, t + d, .12, .1, "square", master))),
  surprise: ready(t => { tone(196, t, .9, .16, "sawtooth", master, 185); tone(277, t, .9, .14, "sawtooth", master, 262); }),
  omen: ready(t => { tone(55, t, 3, .4, "triangle", master, 41); noise(1.8, .16, 500, 60); }),
  vault: ready(t => [220, 277, 330, 440, 554].forEach((f, i) => tone(f, t + i * .22, 3.4, .08, "sine", master))),
  crash: ready(t => { noise(4, .7, 900, 40); tone(60, t, 3.5, .5, "sine", master, 24); }),
  triumph: ready(t => [262, 330, 392, 523, 659, 784].forEach((f, i) => tone(f, t + i * .17, 2.4, .11, "triangle", master))),
};
})();
