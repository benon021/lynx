/** Target mono sample rate for compact, fast uploads over slow connections. */
const TARGET_SAMPLE_RATE = 16_000;
const BAR_COUNT = 32;

/** Downsamples mono PCM samples using linear interpolation. */
export function downsampleLinear(input: Float32Array, fromRate: number, toRate: number): Float32Array {
  if (fromRate === toRate || input.length === 0) return input;
  const ratio = fromRate / toRate;
  const outLength = Math.max(1, Math.floor(input.length / ratio));
  const out = new Float32Array(outLength);
  for (let i = 0; i < outLength; i++) {
    const pos = i * ratio;
    const lo = Math.floor(pos);
    const hi = Math.min(input.length - 1, lo + 1);
    const frac = pos - lo;
    out[i] = input[lo]! * (1 - frac) + input[hi]! * frac;
  }
  return out;
}

/** Encodes mono [-1, 1] Float32 PCM samples into a 16-bit PCM WAV Blob. */
export function encodeWav(samples: Float32Array, sampleRate = TARGET_SAMPLE_RATE): Blob {
  const numSamples = samples.length;
  const dataBytes = numSamples * 2;
  const buffer = new ArrayBuffer(44 + dataBytes);
  const view = new DataView(buffer);

  const writeStr = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i++) view.setUint8(offset + i, str.charCodeAt(i));
  };

  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + dataBytes, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true); // PCM chunk size
  view.setUint16(20, 1, true); // PCM format
  view.setUint16(22, 1, true); // Mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true); // byte rate
  view.setUint16(32, 2, true); // block align
  view.setUint16(34, 16, true); // bits per sample
  writeStr(36, 'data');
  view.setUint32(40, dataBytes, true);

  let offset = 44;
  for (let i = 0; i < numSamples; i++) {
    const clamped = Math.max(-1, Math.min(1, samples[i]!));
    view.setInt16(offset, clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff, true);
    offset += 2;
  }
  return new Blob([buffer], { type: 'audio/wav' });
}

export interface CaptureOptions {
  durationMs?: number;
  signal?: AbortSignal;
  onLevel?: (bars: number[], elapsedMs: number) => void;
}

/**
 * Captures microphone audio for [durationMs], emits live visualizer levels,
 * and stops/releases the microphone immediately on finish, cancel, or error.
 */
export async function captureMicSample({
  durationMs = 7500,
  signal,
  onLevel,
}: CaptureOptions = {}): Promise<Blob> {
  if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
    throw new Error('Microphone access is not supported in this browser.');
  }

  let stream: MediaStream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        // Music played from speakers gets filtered out if browser voice cancellation runs.
        echoCancellation: false,
        noiseSuppression: false,
        autoGainControl: true,
      },
    });
  } catch (error) {
    if (error instanceof DOMException && (error.name === 'NotAllowedError' || error.name === 'PermissionDeniedError')) {
      throw new Error('Microphone permission was denied. Allow microphone access in your browser to identify songs.');
    }
    if (error instanceof DOMException && error.name === 'NotFoundError') {
      throw new Error('No microphone was found on this device.');
    }
    throw error instanceof Error ? error : new Error('Could not access the microphone.');
  }

  const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AudioCtx) {
    stream.getTracks().forEach((t) => t.stop());
    throw new Error('Web Audio is not supported in this browser.');
  }

  const ctx = new AudioCtx();
  const source = ctx.createMediaStreamSource(stream);
  const analyser = ctx.createAnalyser();
  analyser.fftSize = 256;
  analyser.smoothingTimeConstant = 0.78;

  const processor = ctx.createScriptProcessor(4096, 1, 1);
  const silentGain = ctx.createGain();
  silentGain.gain.value = 0;

  const chunks: Float32Array[] = [];
  let totalFrames = 0;

  processor.onaudioprocess = (event) => {
    const channel = event.inputBuffer.getChannelData(0);
    chunks.push(new Float32Array(channel));
    totalFrames += channel.length;
  };

  source.connect(analyser);
  source.connect(processor);
  processor.connect(silentGain);
  silentGain.connect(ctx.destination);

  const freqBins = new Uint8Array(analyser.frequencyBinCount);
  const timeBins = new Uint8Array(analyser.fftSize);
  const started = performance.now();

  try {
    await new Promise<void>((resolve, reject) => {
      let rafId = 0;
      let timer = 0;
      let done = false;

      const finish = (err?: unknown) => {
        if (done) return;
        done = true;
        cancelAnimationFrame(rafId);
        clearTimeout(timer);
        signal?.removeEventListener('abort', onAbort);
        if (err) reject(err);
        else resolve();
      };

      const onAbort = () => finish(new DOMException('Cancelled', 'AbortError'));
      if (signal?.aborted) {
        onAbort();
        return;
      }
      signal?.addEventListener('abort', onAbort, { once: true });

      const tick = () => {
        if (done) return;
        if (onLevel) {
          analyser.getByteFrequencyData(freqBins);
          analyser.getByteTimeDomainData(timeBins);

          // Overall time-domain RMS gives responsive motion even for quiet speakers.
          let sumSq = 0;
          for (let i = 0; i < timeBins.length; i++) {
            const norm = ((timeBins[i] ?? 128) - 128) / 128;
            sumSq += norm * norm;
          }
          const rms = Math.min(1, Math.sqrt(sumSq / timeBins.length) * 4.5);

          // Musical energy sits mostly in the lower ~40 bins; mirror symmetrically around center.
          const half = Math.ceil(BAR_COUNT / 2);
          const halfLevels: number[] = [];
          const usableBins = Math.min(freqBins.length, 44);
          for (let i = 0; i < half; i++) {
            const binIndex = Math.floor(((half - 1 - i) / Math.max(1, half - 1)) * (usableBins - 1));
            const raw = (freqBins[binIndex] ?? 0) / 255;
            const boosted = Math.min(1, Math.pow(raw, 0.7) * 1.15 + rms * 0.35);
            halfLevels.push(boosted);
          }
          const bars: number[] = [];
          for (let i = 0; i < BAR_COUNT; i++) {
            const mirrorIdx = i < half ? i : BAR_COUNT - 1 - i;
            bars.push(halfLevels[mirrorIdx] ?? 0);
          }
          onLevel(bars, performance.now() - started);
        }
        rafId = requestAnimationFrame(tick);
      };
      rafId = requestAnimationFrame(tick);
      timer = window.setTimeout(() => finish(), durationMs);
    });
  } finally {
    processor.onaudioprocess = null;
    try {
      processor.disconnect();
      analyser.disconnect();
      source.disconnect();
      silentGain.disconnect();
    } catch {
      // Ignore disconnect errors on teardown.
    }
    stream.getTracks().forEach((track) => track.stop());
    await ctx.close().catch(() => undefined);
  }

  const merged = new Float32Array(totalFrames);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.length;
  }

  const downsampled = downsampleLinear(merged, ctx.sampleRate, TARGET_SAMPLE_RATE);
  return encodeWav(downsampled, TARGET_SAMPLE_RATE);
}
