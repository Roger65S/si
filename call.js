// Speaking with SI. The microphone opens only when you press one of its two buttons and closes
// when you press it again. Dictation puts your words in the message box; a call sends them and
// reads the answers aloud. Everything is worked out on this PC and no sound is kept.
import { $, put, make, keep, post, si } from './bits.js';
import { Listener } from './listen.js';

const RATE = 16000;
let ctx = null, stream = null, mic = null, listener = null, mode = null; // 'dictate' or 'call'
const audio = async () => { ctx ??= new AudioContext({ sampleRate: 24000 }); if (ctx.state === 'suspended') await ctx.resume(); return ctx; };

async function ask(pieces) {
  const all = new Float32Array(pieces.length * 512); pieces.forEach((p, i) => all.set(p, i * 512)); const r = await fetch('/hear', { method: 'POST', body: all }), d = await r.json(); if (!r.ok) throw new Error(d.error);
  return /[\p{L}\p{N}]/u.test(d.text) && !/^(m+|h+m+|uh+|um+)[.!?]*$/i.test(d.text) ? d.text : '';
}
async function openMic(on) {
  try { stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 } }); }
  catch (e) { throw new Error(e.name === 'NotFoundError' ? 'SI can’t find a microphone. Plug one in and try again.' : e.name === 'NotAllowedError' ? 'Windows isn’t letting SI use the microphone. You can allow it in Windows’ privacy settings.' : 'The microphone is busy or not working. Check it and try again.'); }
  mic = new AudioContext({ sampleRate: RATE }); await mic.audioWorklet.addModule('/mic.js'); const from = mic.createMediaStreamSource(stream), node = new AudioWorkletNode(mic, 'mic', { numberOfOutputs: 1 }), mute = mic.createGain(); mute.gain.value = 0; from.connect(node); node.connect(mute).connect(mic.destination);
  listener = new Listener({ ask, ...on }); node.port.onmessage = ({ data }) => listener?.hear(data);
}
function closeMic() { for (const t of stream?.getTracks() ?? []) t.stop(); mic?.close().catch(() => { }); stream = mic = listener = null; $('mic').style.removeProperty('--level'); $('call').style.removeProperty('--level'); }
const show = (el, l) => el.style.setProperty('--level', Math.min(1, l * 9).toFixed(2));
let ready = null; const warm = async () => { ready = await (await fetch('/speech')).json(); if (!ready.ears) throw new Error('The files SI needs to understand speech aren’t on this PC.'); return post('/warm'); };

// ---- Dictation
let base = '', waiting = 0;
const join = (a, b) => (a && b ? a.replace(/\s+$/, '') + ' ' + (/[.!?]\s*$/.test(a) ? b[0].toUpperCase() + b.slice(1) : b) : a || b), fill = (t) => { const x = $('text'); x.value = t; x.dispatchEvent(new CustomEvent('input', { detail: 'voice' })); x.scrollTop = x.scrollHeight; };
$('text').addEventListener('input', (e) => { if (e.detail !== 'voice') base = $('text').value; });
export async function dictate() {
  if (mode === 'dictate') return stopDictating(); if (mode === 'call') return; mode = 'dictate'; base = $('text').value; waiting = 0; $('mic').setAttribute('aria-pressed', 'true'); si.say('Getting ready to listen…', false);
  try { const w = warm(); await openMic({ pause: .7, level: (l) => show($('mic'), l), part: (t) => mode === 'dictate' && fill(join(base, t)), said: (p) => { waiting++; p.then((t) => { base = join(base, t); fill(base); }, (e) => si.say(e.message)).finally(() => { waiting--; }); } }); await w; if (mode === 'dictate') si.say('Listening. Press the microphone again when you’re done.', false); } catch (e) { stopDictating(); si.say(e.message); }
}
export async function stopDictating() { if (mode !== 'dictate') return; listener?.done(); mode = null; closeMic(); $('mic').setAttribute('aria-pressed', 'false'); si.say(''); for (let i = 0; waiting && i < 60; i++) await new Promise((r) => setTimeout(r, 50)); $('text').focus(); }
export const dictating = () => mode === 'dictate';

// ---- Reading answers aloud
const VOICES = { af_heart: 'Heart', af_bella: 'Bella', am_michael: 'Michael', am_puck: 'Puck', bf_emma: 'Emma, British', bm_george: 'George, British' };
const aloud = (t) => t.replace(/```[\s\S]*?(```|$)/g, (m, end) => (end ? '\nThere’s some code on screen.\n' : '')).replace(/(^\|.*\|[ \t]*$\n?)+/gm, '\nThere’s a table on screen.\n').replace(/!?\[([^\]]+)\]\([^)]*\)/g, '$1').replace(/https?:\/\/\S+/g, 'a link').replace(/^\s*([-*•]|\d+\.)\s+/gm, '').replace(/^#+\s*/gm, '').replace(/\*\*|__|`|\*(?=\S)|(?<=\S)\*/g, '');
const said = new Map(); let queue = [], turn = 0, playing = null, talking = false, held = false, lately = '';
// Hands over each sentence as soon as it is finished, so speaking starts while Claude still writes.
export function spoken(n, text, done) {
  if (mode !== 'call' || !said.has(n)) return; const t = aloud(text); let from = said.get(n), m; if (from === Infinity) return; const end = /[.!?…:]["”')]*(?=\s)|\n+/g; end.lastIndex = from;
  while ((m = end.exec(t))) { const s = t.slice(from, end.lastIndex).trim(); if (s.length < 12 && !m[0].includes('\n') && !done) continue; tell(s); from = end.lastIndex; } if (done) { tell(t.slice(from).trim()); from = t.length; } said.set(n, from);
}
export const newAnswer = (n) => { if (mode === 'call' && !said.has(n)) said.set(n, 0); };
const fetchSound = async (text) => { if (!ready?.voice) return null; const r = await fetch('/speak', { method: 'POST', body: JSON.stringify({ text, voice: $('voice').value }) }); if (!r.ok) return null; return ctx.decodeAudioData(await r.arrayBuffer()); };
export function tell(text) { if (!/[\p{L}\p{N}]/u.test(text)) return; for (const s of text.length > 280 ? text.match(/[\s\S]{1,260}(?=\s|$)/g) : [text]) queue.push({ text: s.trim(), sound: null }); if (!talking && !held) talk(); }
async function talk() {
  talking = true; const me = turn;
  while (queue.length && me === turn && mode === 'call') {
    const q = queue.shift(); q.sound ??= fetchSound(q.text); const s = await q.sound.catch(() => null); if (queue[0]) queue[0].sound ??= fetchSound(queue[0].text); if (me !== turn || mode !== 'call') break; lately = (lately + ' ' + q.text).slice(-900); if (listener) listener.speaking = !held; state();
    await new Promise((done) => { if (s) { const p = ctx.createBufferSource(), a = ctx.createAnalyser(), d = new Float32Array(256); p.buffer = s; p.connect(a).connect(ctx.destination); p.onended = done; playing = { stop: () => { p.onended = null; try { p.stop(); } catch { } done(); } }; p.start(); const beat = () => { if (playing?.stop && me === turn && mode === 'call') { a.getFloatTimeDomainData(d); show($('call'), Math.sqrt(d.reduce((x, v) => x + v * v, 0) / 256) * .8); requestAnimationFrame(beat); } }; beat(); } else if (window.speechSynthesis) { const u = new SpeechSynthesisUtterance(q.text); u.onend = u.onerror = done; playing = { stop: () => { speechSynthesis.cancel(); done(); } }; speechSynthesis.speak(u); } else done(); }); playing = null;
  }
  if (me === turn) { talking = false; setTimeout(() => { if (listener && !talking) listener.speaking = false; }, 350); state(); }
}
function hush() { turn++; queue = []; talking = false; playing?.stop(); playing = null; let_go(); if (listener) listener.speaking = false; }
// You started talking: SI goes quiet at once, in the middle of a word if need be. If that was only
// a noise it carries on from the same place. If you did say something, the rest is dropped.
function hold() { held = true; if (listener) listener.speaking = false; ctx?.suspend(); window.speechSynthesis?.pause(); }
function let_go() { if (!held) return; held = false; ctx?.resume(); window.speechSynthesis?.resume(); }
function carryOn() { let_go(); if (talking && listener) listener.speaking = true; else if (queue.length) talk(); state(); }
function drop() { for (const n of said.keys()) said.set(n, Infinity); hush(); }

// ---- Calls
let joining = false, hearing = false, thinking = 0, muted = false, began = 0, clock = null;
const state = () => { if (mode !== 'call') return; put('call-state', joining ? 'Connecting' : muted ? 'Muted' : hearing ? 'Hearing you' : talking && !held ? 'Talking' : thinking ? 'Working out what you said' : si.busy() ? 'Thinking' : 'Listening'); $('call').dataset.is = joining ? 'thinking' : muted ? 'muted' : talking && !held ? 'talking' : si.busy() && !hearing ? 'thinking' : 'listening'; };
export { state as callState };
// SI's own voice coming back through the speakers is not you speaking.
const echo = (t) => { const w = (x) => x.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [], mine = new Set(w(lately)), l = w(t); return !(l.length < 4 && /\b(stop|wait|hold|hang|no|yes|yeah|okay|ok|hey|claude|quiet)\b/i.test(t)) && l.filter((x) => mine.has(x)).length / l.length > .8; };
// Words in it that SI isn't saying, such as “wait”, mean it is you.
const yours = (t) => { const mine = new Set((lately + ' ' + queue.slice(0, 2).map((q) => q.text).join(' ')).toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []), l = t.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [], n = l.filter((x) => x.length > 1 && !mine.has(x)); return n.some((x) => /^(wait|stop|hold|hang|hey|claude)$/.test(x)) || (n.length > 1 && n.length / l.length >= .3); };
export async function call() {
  if (mode === 'call') return hangUp(); if (mode === 'dictate') await stopDictating(); mode = 'call'; joining = true; muted = false; hearing = false; thinking = 0; said.clear(); lately = ''; held = false; document.documentElement.classList.add('calling'); $('call').hidden = false; $('phone').setAttribute('aria-pressed', 'true'); $('mute').setAttribute('aria-pressed', 'false'); put('call-time', '0:00'); si.say(''); si.head(); state();
  try {
    const w = warm(); w.catch(() => { });
    await openMic({ pause: .85, yours, level: (l) => { if (!talking && !muted) show($('call'), l); }, start: () => { hearing = true; hold(); state(); }, said: (p, over) => { hearing = false; thinking++; state(); p.catch((e) => { si.say(e.message); return ''; }).then((t) => { thinking--; if (hearing) { if (t && !echo(t)) { drop(); hold(); heard(t); } return; } if (t && !muted && !(over && echo(t))) { drop(); heard(t); } else { if (over) listener?.mistaken(); carryOn(); } }).finally(state); } });
    await audio(); await w; if (mode !== 'call') return; joining = false; began = Date.now(); clock = setInterval(() => { const s = Math.round((Date.now() - began) / 1000); put('call-time', `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`); }, 1000); tell('Hi, I’m listening.'); state();
  } catch (e) { hangUp(); si.say(e.message); }
}
async function heard(t) {
  if (mode !== 'call') return; if (/^((okay|ok|hey|claude|please|just|no)[,.!]? )*(wait|hold on|hang on|one (second|moment)|quiet|be quiet|stop talking|shh+)[.!, ]*( a (second|minute|moment))?[.!]*$/i.test(t.trim())) return state(); if (/^((okay|ok|hey|claude|please|no)[,.!]? )*(stop|cancel|never ?mind)[.!]*$/i.test(t.trim())) { hush(); if (si.current().working) post('/stop', { id: si.current().id }).catch(() => { }); return; }
  const trouble = await si.send(t, true); if (trouble) tell(trouble); state();
}
export function onAsk(item) { if (mode === 'call' && item.state === 'waiting' && !item.told) { item.told = true; tell(item.questions ? `I have a question for you on screen. ${item.questions[0].question}` : item.plan ? 'My plan is on screen. Have a look and tell me if I can go ahead.' : `I need your OK on screen. ${item.text}.`); } }
export function hangUp() { if (mode !== 'call') return; mode = null; hush(); closeMic(); clearInterval(clock); $('call').hidden = true; $('phone').setAttribute('aria-pressed', 'false'); document.documentElement.classList.remove('calling'); si.head(); $('phone').focus(); }
export const calling = () => mode === 'call';
$('mic').onclick = dictate; $('phone').onclick = call; $('hang').onclick = hangUp;
$('quiet').onclick = () => { drop(); state(); }; $('mute').onclick = () => { muted = !muted; for (const t of stream?.getAudioTracks() ?? []) t.enabled = !muted; $('mute').setAttribute('aria-pressed', muted); state(); };
$('voice').replaceChildren(...Object.entries(VOICES).map(([v, n]) => { const o = make('option', '', n); o.value = v; return o; })); $('voice').value = VOICES[keep.get('voice')] ? keep.get('voice') : 'af_heart'; $('voice').onchange = () => { keep.set('voice', $('voice').value); hush(); if (mode === 'call') tell('This is how I sound.'); };
addEventListener('pagehide', () => { if (mode) { mode = null; closeMic(); } });
