// Keep just the peaks through the draft → pending → uploaded handoff, never the audio.
const peaks = new Map<string, number[]>();
export const waveformBars = Array.from({ length: 36 }, (_, i) => String(i));

/** The levels of a recording made on this page, while it is among the latest. */
export const recentRecordingPeaks = (name: string): number[] | undefined => peaks.get(name);

/** `finishedAt` is in epoch milliseconds. */
export function recordingFile(wav: Uint8Array<ArrayBuffer>, finishedAt: number) {
  const name = `recording-${finishedAt}.wav`;
  const file = new File([wav], name, { type: "audio/wav" });
  peaks.set(name, recordingPeaks(wav.buffer, wav.byteOffset, wav.byteLength));
  if (peaks.size > 64) peaks.delete(peaks.keys().next().value!);
  return file;
}

export function recordingPeaks(buffer: ArrayBuffer, offset = 0, length = buffer.byteLength) {
  if (length <= 44 || length % 2 !== 0) return [];
  const samples = new Int16Array(buffer, offset + 44, (length - 44) / 2);
  const bars = waveformBars.length;
  const values = waveformBars.map((_, i) => {
    const end = Math.floor(((i + 1) * samples.length) / bars);
    let energy = 0;
    for (let j = Math.floor((i * samples.length) / bars); j < end; j++) {
      energy += samples[j]! ** 2;
    }
    return energy;
  });
  const max = Math.max(1, ...values);
  return values.map((peak) => Math.sqrt(peak / max));
}
