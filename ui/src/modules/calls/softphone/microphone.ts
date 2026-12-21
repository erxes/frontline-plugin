/** The member's microphone as a call sends it, and what closes it when the call ends. */
export type Microphone = { stream: MediaStream; close: () => void };

/**
 * The browser's own filters. Its noise suppression takes out steady noise such as a fan; RNNoise
 * after it takes out the rest of the room, such as other people talking.
 */
const CONSTRAINTS: MediaStreamConstraints = {
  audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 },
  video: false,
};

/** RNNoise works on 48 kHz audio. */
const SAMPLE_RATE = 48_000;

/** The RNNoise binary, fetched once per page and kept for each call after. */
let rnnoise: Promise<ArrayBuffer> | undefined;

const loadDenoiser = async () => {
  const [library, worklet, wasm, simdWasm] = await Promise.all([
    import('@sapphi-red/web-noise-suppressor'),
    import('@sapphi-red/web-noise-suppressor/rnnoiseWorklet.js?url'),
    import('@sapphi-red/web-noise-suppressor/rnnoise.wasm?url'),
    import('@sapphi-red/web-noise-suppressor/rnnoise_simd.wasm?url'),
  ]);

  rnnoise ??= library.loadRnnoise({ url: wasm.default, simdUrl: simdWasm.default });

  // A failed fetch is tried again on the next call.
  const binary = await rnnoise.catch((error: unknown) => {
    rnnoise = undefined;
    throw error;
  });

  return { library, workletUrl: worklet.default, binary };
};

/** Starts fetching RNNoise while the phone rings, so Answer doesn't wait for it. */
export const prepareMicrophone = () => {
  void loadDenoiser().catch(() => undefined);
};

/** `raw` run through RNNoise in its own audio graph, or null where the browser can't run it. */
const denoised = async (raw: MediaStream): Promise<Microphone | null> => {
  const context = new AudioContext({ sampleRate: SAMPLE_RATE });

  try {
    const { library, workletUrl, binary } = await loadDenoiser();

    await context.audioWorklet.addModule(workletUrl);
    await context.resume();

    // A context the browser keeps suspended would send silence.
    if (context.state !== 'running') throw new Error('The audio context did not start');

    const source = context.createMediaStreamSource(raw);
    const node = new library.RnnoiseWorkletNode(context, { maxChannels: 1, wasmBinary: binary });
    const output = context.createMediaStreamDestination();

    source.connect(node).connect(output);

    return {
      stream: output.stream,
      close: () => {
        source.disconnect();
        node.destroy();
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
