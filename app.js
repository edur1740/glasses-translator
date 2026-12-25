import { Segmenter, resample } from './audio.js';
const $ = id => document.getElementById(id);
const LANGS = 'en zh de es ru ko fr ja pt tr pl ca nl ar sv it id hi fi vi he uk el ms cs ro da hu ta no th ur hr bg lt la mi ml cy sk te fa lv bn sr az sl kn et mk br eu is hy ne mn bs kk sq sw gl mr pa si km sn yo so af oc ka be tg sd gu am yi lo uz fo ht ps tk nn mt sa lb my bo tl mg as tt haw ln ha ba jw su'.split(' ');
const names = new Intl.DisplayNames(['en'], { type: 'language' });
const nameOf = c => names.of(c === 'jw' ? 'jv' : c);
LANGS.map(c => [nameOf(c), c]).sort((a, b) => a[0].localeCompare(b[0])).forEach(([n, c]) => $('lang').add(new Option(n, c)));

// settings are remembered on this device
for (const id of ['lang', 'model', 'speak', 'orig']) {
  const el = $(id), box = el.type === 'checkbox';
  try { const v = localStorage.getItem('gt-' + id); if (v !== null) box ? el.checked = v === '1' : el.value = v; } catch {}
  el.addEventListener('change', () => { try { localStorage.setItem('gt-' + id, box ? +el.checked : el.value); } catch {} });
}

let worker, ready = null, loaded = '', running = false, stream, ctx, lock, jobs = 0, speaking = 0, session = 0;
const status = t => { $('status').textContent = t; };
const idle = () => { if (running) status(jobs ? 'Translating…' : 'Listening…'); };

function load() {
  const model = $('model').value;
  if (ready && loaded === model) return ready;
  worker?.terminate(); jobs = 0; loaded = model;
  worker = new Worker('worker.js', { type: 'module' });
  $('bar').hidden = false; $('bar').value = 0;
  ready = new Promise((ok, no) => {
    const fail = m => { $('bar').hidden = true; ready = null; no(new Error(m)); };
    worker.onerror = e => fail(e.message || 'The translator could not start.');
    worker.onmessage = ({ data: d }) => {
      if (d.type === 'progress') { $('bar').value = d.pct; status(`Downloading the translator… ${Math.round(d.pct)}%`); }
      else if (d.type === 'ready') { $('bar').hidden = true; ok(); }
      else if (d.type === 'loadError') fail(d.message);
      else if (d.type === 'result') { jobs--; show(d); idle(); }
      else if (d.type === 'error') { jobs--; status('That bit failed: ' + d.message); }
    };
  });
  worker.postMessage({ type: 'load', model });
  return ready;
}

function show(d) {
  if (!d.text) return;
  const li = document.createElement('li'), b = document.createElement('b'), s = document.createElement('small');
  b.textContent = d.text;
  const time = new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  s.textContent = nameOf(d.lang) + (d.sure < 0.5 ? ' (not sure)' : '') + ' · ' + time + (d.original ? ' · ' + d.original : '');
  li.append(b, s); $('log').prepend(li);
  if ($('speak').checked && d.lang !== 'en' && running) say(d.text);
}

function say(text) {
  if (!window.speechSynthesis) return;
  const u = new SpeechSynthesisUtterance(text);
  u.lang = 'en-US';
  // the mic is ignored while talking so the app never translates itself
  let done = false;
  const end = () => { if (!done) { done = true; clearTimeout(t); setTimeout(() => speaking--, 250); } };
  const t = setTimeout(end, 4000 + text.length * 120);
  speaking++; u.onend = u.onerror = end;
  say.keep = u;
  speechSynthesis.speak(u);
}

async function openMic(id) {
  stream?.getTracks().forEach(t => t.stop());
  // voice processing is off so phones keep the glasses in music mode
  stream = await navigator.mediaDevices.getUserMedia({ audio: {
    deviceId: $('mic').value ? { exact: $('mic').value } : undefined,
    channelCount: 1, echoCancellation: false, noiseSuppression: false, autoGainControl: true } });
  if (id !== session) { stream.getTracks().forEach(t => t.stop()); return false; }
  stream.getAudioTracks()[0].onended = () => { if (running && id === session) stop('The microphone was disconnected. Press Start to go again.'); };
  const cur = $('mic').value;
  const mics = (await navigator.mediaDevices.enumerateDevices()).filter(d => d.kind === 'audioinput' && d.deviceId && d.deviceId !== 'default');
  $('mic').replaceChildren(new Option('Default', ''), ...mics.map((d, i) => new Option(d.label || 'Microphone ' + (i + 1), d.deviceId)));
  $('mic').value = cur;
  return true;
}

async function listen(id) {
  if (!await openMic(id)) return;
  await ctx?.close().catch(() => {});
  ctx = new AudioContext();
  await ctx.resume();
  await ctx.audioWorklet.addModule('mic-worklet.js');
  const node = new AudioWorkletNode(ctx, 'mic', { numberOfOutputs: 0 });
  const seg = new Segmenter(ctx.sampleRate, clip => {
    if (jobs >= 4) return status('Falling behind. Skipping some speech.');
    jobs++; idle();
    const audio = resample(clip, ctx.sampleRate, 16000);
    worker.postMessage({ type: 'audio', audio, lang: $('lang').value, original: $('orig').checked }, [audio.buffer]);
  });
  node.port.onmessage = ({ data }) => {
    if (!running) return;
    if (speaking > 0) { seg.reset(); $('level').value = 0; return; }
    $('level').value = Math.min(1, seg.push(data) * 8);
  };
  ctx.createMediaStreamSource(stream).connect(node);
}

async function wake() { try { lock = await navigator.wakeLock?.request('screen'); } catch {} }
document.addEventListener('visibilitychange', () => { if (!document.hidden && running) { wake(); ctx?.resume(); } });

async function start() {
  const id = ++session;
  running = true; $('go').textContent = 'Stop';
  // a silent line inside the tap lets iPhones talk later
  try { speechSynthesis.speak(new SpeechSynthesisUtterance(' ')); } catch {}
  try {
    if (!navigator.mediaDevices?.getUserMedia) throw new Error('This browser blocks the microphone here. Open the app from its https:// link in Chrome or Safari.');
    status('Asking for the microphone…');
    if (!await openMic(id)) return;
    status('Starting the translator…');
    await load();
    if (id !== session) return;
    await listen(id);
    if (id !== session) return;
    wake(); idle();
  } catch (e) {
    if (id !== session) return;
    stop(e.name === 'NotAllowedError' ? 'Microphone access is blocked. Allow it for this site in your browser settings, then press Start.'
      : e.name === 'NotFoundError' || e.name === 'OverconstrainedError' ? 'That microphone was not found. Pick another one in Settings.'
      : navigator.onLine === false || /fetch|network|import/i.test(e.message) ? 'The translator could not download. Check your internet and press Start again.' : 'Could not start: ' + e.message);
  }
}
function stop(msg = 'Stopped.') {
  session++; running = false; $('go').textContent = 'Start'; $('level').value = 0; $('bar').hidden = true;
  stream?.getTracks().forEach(t => t.stop()); ctx?.close().catch(() => {}); ctx = null;
  try { speechSynthesis.cancel(); lock?.release(); } catch {}
  status(msg);
}
$('go').onclick = () => running ? stop() : start();
$('clear').onclick = () => $('log').replaceChildren();
$('test').onclick = () => {
  if (!window.speechSynthesis) return status('This browser has no built-in voice, so translations will only show as text.');
  say('If you can hear this in your glasses, you are ready to go.');
};
$('mic').onchange = $('model').onchange = () => { if (running) { stop(); start(); } };
