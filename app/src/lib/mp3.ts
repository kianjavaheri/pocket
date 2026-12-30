// WAV sound to MP3, with LAME (its JavaScript version, only loaded when it's needed).
import { codec, type Wav } from '@shared/wav';

/** MP3s only come in these. Anything else is worked out for the closest one. */
export const mp3Rate = (rate: number) => (rate === 32_000 || rate === 44_100 || rate === 48_000 ? rate : rate % 48_000 === 0 ? 48_000 : 44_100);

/** Small enough that the window keeps drawing in between. */
const STEP = 1152 * 16;

/** `blocks`: samples as they'd be in a WAV of this kind, without its header. `onPeak` hears the loudest spot (1 = as loud as it can be). 320 kbps is the best an MP3 can be. */
export async function* toMp3(blocks: AsyncIterable<Uint8Array>, w: Pick<Wav, 'rate' | 'channels' | 'bits' | 'float' | 'frame'>, onPeak: (peak: number) => void, kbps = 320): AsyncGenerator<Uint8Array> {
  const { Mp3Encoder } = await import('@breezystack/lamejs');
  const channels = Math.min(2, w.channels);
  const encoder = new Mp3Encoder(channels, w.rate, kbps);
  const { get } = codec(w);
  const size = w.bits / 8;
  let peak = 0;
  // Whole steps only: what's left over goes in front of the next block.
  const waiting = [new Int16Array(STEP), new Int16Array(STEP)];
  let have = 0;
  const encode = (n: number) => {
    const [l, r] = waiting.map((c) => c.subarray(0, n)) as [Int16Array, Int16Array];
    return new Uint8Array(channels === 2 ? encoder.encodeBuffer(l, r) : encoder.encodeBuffer(l));
  };
  for await (const block of blocks) {
    const v = new DataView(block.buffer, block.byteOffset, block.byteLength);
    const frames = Math.floor(block.length / w.frame);
    for (let i = 0; i < frames; i++) {
      for (let c = 0; c < channels; c++) {
        const x = get(v, i * w.frame + c * size);
        const loud = Math.abs(x);
        if (loud > peak) peak = loud;
        waiting[c]![have] = Math.max(-32768, Math.min(32767, Math.round(x * 32768)));
      }
      if (++have < STEP) continue;
      have = 0;
      yield encode(STEP);
    }
  }
  if (have) yield encode(have);
  yield new Uint8Array(encoder.flush());
  onPeak(peak);
}
