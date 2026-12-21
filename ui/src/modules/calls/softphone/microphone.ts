/** The member's microphone as a call sends it, and what closes it when the call ends. */
export type Microphone = { stream: MediaStream; close: () => void };

/**
 * The browser's own filters. Its noise suppression takes out steady noise such as a fan, and its
 * gain control keeps the operator's voice at one level, which the gate below counts on.
 */
const CONSTRAINTS: MediaStreamConstraints = {
  audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 },
  video: false,
};

/** RNNoise works on 48 kHz audio. */
const SAMPLE_RATE = 48_000;

/**
 * The operator talks into the microphone, so their voice arrives far louder than people talking
 * across the room, which RNNoise keeps as speech. The gate opens on the operator's level and
 * closes, after a pause, below it, so the room goes quiet between the operator's words.
 */
const GATE = { openThreshold: -26, closeThreshold: -32, holdMs: 300, maxChannels: 1 };

const loadFiles = () =>
  Promise.all([
    import('@sapphi-red/web-noise-suppressor'),
    import('@sapphi-red/web-noise-suppressor/rnnoiseWorklet.js?url'),
    import('@sapphi-red/web-noise-suppressor/noiseGateWorklet.js?url'),
    import('@sapphi-red/web-noise-suppressor/rnnoise.wasm?url'),
    import('@sapphi-red/web-noise-suppressor/rnnoise_simd.wasm?url'),
  ]);

/**
 * The RNNoise binary, fetched once per page and kept for each call after. The library reads any
 * answer as the binary, so a 404 after a deploy would make a worklet that sends silence: a binary
 * that isn't WebAssembly fails here, and the call sends the microphone without the filter.
 */
let rnnoise: Promise<ArrayBuffer> | undefined;

const loadDenoiser = async () => {
  const [library, rnnoiseWorklet, gateWorklet, wasm, simdWasm] = await loadFiles();

  rnnoise ??= library
    .loadRnnoise({ url: wasm.default, simdUrl: simdWasm.default })
    .then((binary) => {
      if (!WebAssembly.validate(binary)) throw new Error('RNNoise is not WebAssembly');

      return binary;
    });

  // A failed fetch is tried again on the next call.
  const binary = await rnnoise.catch((error: unknown) => {
    rnnoise = undefined;
    throw error;
  });

  return { library, worklets: [rnnoiseWorklet.default, gateWorklet.default], binary };
};

/** Starts fetching RNNoise while the phone rings, so Answer doesn't wait for it. */
export const prepareMicrophone = () => {
  void loadDenoiser().catch(() => undefined);
};

/**
 * `raw` run through RNNoise, then the gate, in its own audio graph, or null where the browser
 * can't run it.
 */
const denoised = async (raw: MediaStream): Promise<Microphone | null> => {
  const context = new AudioContext({ sampleRate: SAMPLE_RATE });

  try {
    const { library, worklets, binary } = await loadDenoiser();

    await Promise.all(worklets.map((url) => context.audioWorklet.addModule(url)));
    await context.resume();

    // A context the browser keeps suspended would send silence.
    if (context.state !== 'running') throw new Error('The audio context did not start');

    const source = context.createMediaStreamSource(raw);

    const denoiser = new library.RnnoiseWorkletNode(context, {
      maxChannels: 1,
      wasmBinary: binary,
    });

    const gate = new library.NoiseGateWorkletNode(context, GATE);
    const output = context.createMediaStreamDestination();

    source.connect(denoiser).connect(gate).connect(output);

    return {
      stream: output.stream,
      close: () => {
        source.disconnect();
        denoiser.destroy();
        void context.close();

        for (const track of raw.getTracks()) track.stop();
      },
    };
  } catch {
    void context.close();

    return null;
  }
};

/**
 * Opens the microphone for a call, with the room's noise taken out before it reaches the caller.
 * Where the browser can't run the filter (no AudioWorklet, RNNoise didn't load), the call sends
 * the microphone with the browser's own filters, so it is never silent. Rejects when the browser
 * gives no microphone.
 */
export const openMicrophone = async (): Promise<Microphone> => {
  const raw = await navigator.mediaDevices.getUserMedia(CONSTRAINTS);

  return (
    (await denoised(raw)) ?? {
      stream: raw,
      close: () => {
        for (const track of raw.getTracks()) track.stop();
      },
    }
  );
};
