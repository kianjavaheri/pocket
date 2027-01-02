import type { Breathe } from '@shared/speed';

/** Long work on the one thread there is: every `ms` it lets the screen draw. (Not a timer: those wait a full second in a hidden window.) */
export function breather(ms = 12): Breathe {
  let then = performance.now();
  return () => {
    if (performance.now() - then < ms) return undefined;
    return new Promise<void>((done) => {
      const { port1, port2 } = new MessageChannel();
      port1.onmessage = () => {
        port1.close();
        then = performance.now();
        done();
      };
      port2.postMessage(0);
    });
  };
}

/** Sound worked out from a buffer, as one. */
export async function bufferOf(from: AudioBuffer, work: (channels: Float32Array[]) => Promise<Float32Array[]>): Promise<AudioBuffer> {
  const channels = await work(Array.from({ length: from.numberOfChannels }, (_, c) => from.getChannelData(c)));
  const made = new AudioBuffer({ length: Math.max(1, channels[0]!.length), numberOfChannels: channels.length, sampleRate: from.sampleRate });
  channels.forEach((c, i) => made.copyToChannel(c as Float32Array<ArrayBuffer>, i));
  return made;
}
