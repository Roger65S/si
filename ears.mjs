// Turns speech into text on this PC. Runs in its own process, started by speech.mjs, so a long
// sentence never holds up the page. Nothing is saved and nothing leaves the computer.
import path from 'node:path';
import { createRequire } from 'node:module';

const [, , packages, model] = process.argv;
const sherpa = createRequire(path.join(packages, 'x.js'))('sherpa-onnx-node');
const ears = new sherpa.OfflineRecognizer({
  featConfig: { sampleRate: 16000, featureDim: 80 },
  modelConfig: {
    transducer: { encoder: path.join(model, 'encoder.int8.onnx'), decoder: path.join(model, 'decoder.int8.onnx'), joiner: path.join(model, 'joiner.int8.onnx') },
    tokens: path.join(model, 'tokens.txt'), modelType: 'nemo_transducer', numThreads: 4, provider: 'cpu', debug: 0,
  },
});
process.on('message', ({ id, sound }) => {
  try {
    const s = ears.createStream(); s.acceptWaveform({ sampleRate: 16000, samples: new Float32Array(sound.buffer.slice(sound.byteOffset, sound.byteOffset + sound.byteLength)) });
    ears.decode(s); process.send({ id, text: ears.getResult(s).text.trim() });
  } catch (e) { process.send({ id, error: e.message }); }
});
process.on('disconnect', () => process.exit(0));
process.send({ ready: true });
