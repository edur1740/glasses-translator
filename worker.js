// Runs the Whisper speech model on this device. No audio leaves it.
import { AutoProcessor, AutoTokenizer, WhisperForConditionalGeneration, Tensor }
  from 'https://cdn.jsdelivr.net/npm/@huggingface/transformers@4.3.2';

let processor, tokenizer, model, queue = Promise.resolve();

async function load(size) {
  const id = 'onnx-community/whisper-' + size, files = {};
  const progress_callback = p => {
    if (p.status !== 'progress' || !p.file?.endsWith('.onnx')) return;
    files[p.file] = [p.loaded, p.total];
    const total = size === 'base' ? 77e6 : 249e6;
    const got = Object.values(files).reduce((n, f) => n + f[0], 0);
    postMessage({ type: 'progress', pct: Math.min(100, got / total * 100) });
  };
  [processor, tokenizer, model] = await Promise.all([
    AutoProcessor.from_pretrained(id), AutoTokenizer.from_pretrained(id),
    WhisperForConditionalGeneration.from_pretrained(id, { dtype: 'q8', device: 'wasm', progress_callback })]);
}

// One decoder step: the model's first guess is always the language.
async function detect(input_features) {
  const g = model.generation_config;
  const out = await model({ input_features, decoder_input_ids: new Tensor('int64', [BigInt(g.decoder_start_token_id)], [1, 1]) });
  const logits = out.logits.data, langs = Object.entries(g.lang_to_id);
  const max = Math.max(...langs.map(([, i]) => logits[i]));
  const exp = langs.map(([t, i]) => [t.slice(2, -2), Math.exp(logits[i] - max)]);
  const sum = exp.reduce((n, e) => n + e[1], 0);
  const best = exp.reduce((a, b) => b[1] > a[1] ? b : a);
  return { lang: best[0], sure: best[1] / sum };
}

async function run(input_features, language, task, seconds) {
  const ids = await model.generate({ inputs: input_features, language, task,
    max_new_tokens: Math.min(200, 20 + Math.ceil(seconds * 10)), no_repeat_ngram_size: 5 });
  return tokenizer.batch_decode(ids, { skip_special_tokens: true })[0].trim();
}

// Whisper tends to make up these lines when it hears only noise.
const NOISE = /^[\s.\[\](){}♪*!?-]*$|^[\[(♪*][^\])]*[\])♪*]$|^(thank you|thanks) (so much )?for watching[.!]*$|^(you|bye)[.!]*$|^(subtitles|captions) by /i;

async function handle({ audio, lang, original }) {
  const seconds = audio.length / 16000;
  const { input_features } = await processor(audio);
  const found = lang ? { lang, sure: 1 } : await detect(input_features);
  let text = await run(input_features, found.lang, found.lang === 'en' ? 'transcribe' : 'translate', seconds);
  if (NOISE.test(text)) text = '';
  const orig = original && text && found.lang !== 'en' ? await run(input_features, found.lang, 'transcribe', seconds) : '';
  postMessage({ type: 'result', text, original: orig, ...found });
}

onmessage = ({ data }) => {
  if (data.type === 'load') load(data.model).then(() => postMessage({ type: 'ready' }), e => postMessage({ type: 'loadError', message: e.message }));
  else queue = queue.then(() => handle(data)).catch(e => postMessage({ type: 'error', message: e.message }));
};
