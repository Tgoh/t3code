import { expect, it, onTestFinished, vi } from "vite-plus/test";

it("sends transcription audio in 100 ms chunks, so the recognizer hears it sooner", async () => {
  class Worklet {
    readonly port = {
      onmessage: null as ((event: { data: string }) => void) | null,
      postMessage: vi.fn<(data: unknown) => void>(),
    };
  }
  let Processor!: new () => Worklet & { process(inputs: Float32Array[][]): boolean };
  vi.stubGlobal("sampleRate", 16_000);
  vi.stubGlobal("AudioWorkletProcessor", Worklet);
  vi.stubGlobal("registerProcessor", (_name: string, processor: typeof Processor) => {
    Processor = processor;
  });
  onTestFinished(() => void vi.unstubAllGlobals());
  await import("./pcmWorklet");
  const capture = new Processor();
  capture.port.onmessage?.({ data: "start" });
  capture.process([[new Float32Array(3_300).fill(0.1)]]);
  capture.port.onmessage?.({ data: "stop" });
  const chunks = capture.port.postMessage.mock.calls
    .map(([data]) => data)
    .filter((data) => data instanceof Float32Array);
  expect(chunks.map((chunk) => chunk.length)).toEqual([1_600, 1_600, 100]);
});
