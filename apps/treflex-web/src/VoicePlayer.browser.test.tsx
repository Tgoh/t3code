import { render } from "@solidjs/web";
import { encodeSpeechWav } from "@t3tools/shared/speech";
import { createSignal, flush, Show } from "solid-js";
import { TreflexProvider } from "treflex-solid";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "./index.css";
import Environment from "./Environment";
import OpenThread from "./OpenThread";
import { connect } from "./testing/server";
import { commandItem, emptyProjection, localRow, snapshotOf } from "./testing/threadFixture";
import ThreadSession from "./ThreadSession";
import { TimelineRow } from "./TimelineRows";

const SECONDS = 20;
/** Loud for its first half, then silent. */
const wav = encodeSpeechWav(
  Float32Array.from({ length: 16_000 * SECONDS }, (_, at) =>
    at < 8_000 * SECONDS ? Math.sin(at / 5) / 2 : 0,
  ),
);
const recording = (id = "voice-1") => ({
  type: "file",
  id,
  name: "recording-1790000000000.wav",
  mimeType: "audio/wav",
  sizeBytes: wav.byteLength,
});

const cleanups: (() => void)[] = [];
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
  document.body.replaceChildren();
});

async function mount(
  message: { text?: string; attachments?: object[]; records?: object[] },
  address: () => string | null = () => URL.createObjectURL(new Blob([wav], { type: "audio/wav" })),
) {
  await page.viewport(1000, 700);
  const assetUrl = vi.fn(() => {
    const url = address();
    if (url === null) throw new Error("gone");
    return { Url: url, ExpiresAt: Number.MAX_SAFE_INTEGER };
  });
  const server = await connect({ commands: { assetUrl } });
  await server.open();
  const item = {
    ...commandItem("said", "run-1", 1),
    type: "user_message",
    messageId: "m-1",
    text: message.text ?? "",
    attachments: message.attachments ?? [recording()],
    ...(message.records && { context: { version: 1, records: message.records } }),
  };
  const visibleTurnItems = [localRow(item as never, 0)];
  await server.sendThread(
    snapshotOf({ ...emptyProjection(), turnItems: [item], visibleTurnItems } as never, 1),
  );
  await server.sendThread({ kind: "synchronized" });
  const [shown, setShown] = createSignal(true);
  const host = document.body.appendChild(document.createElement("div"));
  cleanups.push(
    render(
      () => (
        <TreflexProvider value={server.runtime}>
          <Environment value={server.environment()}>
            <ThreadSession value={server.session()}>
              <OpenThread value={server.thread()}>
                <Show when={shown()}>
                  <TimelineRow id="said" meta={false} />
                </Show>
              </OpenThread>
            </ThreadSession>
          </Environment>
        </TreflexProvider>
      ),
      host,
    ),
  );
  flush();
  const audio = () => host.querySelector("audio");
  return {
    server,
    host,
    assetUrl,
    audio,
    bars: () => [...host.querySelectorAll<HTMLElement>("[data-voice-player] span[aria-hidden]")],
    slider: () => host.querySelector<HTMLInputElement>("input[type=range]")!,
    leave: () => {
      setShown(false);
      flush();
    },
    loaded: () =>
      vi.waitFor(() => {
        expect(audio()?.readyState).toBeGreaterThan(0);
        expect(host.querySelector<HTMLInputElement>("input[type=range]")!.disabled).toBe(false);
      }),
  };
}

const button = (name: string) => page.getByRole("button", { name, exact: true });

describe("a sent recording", () => {
  it("draws the recording's levels and how long it lasts", async () => {
    const at = await mount({});
    await at.loaded();
    await expect.element(button("Audio preview")).toHaveTextContent("0:20");
    const heights = at.bars().map((bar) => Number.parseFloat(bar.style.height));
    expect(heights).toHaveLength(36);
    expect(Math.min(...heights.slice(0, 17))).toBeGreaterThan(20);
    expect(Math.max(...heights.slice(19))).toBe(3);
  });

  it("plays, pauses and seeks", async () => {
    const at = await mount({});
    await at.loaded();
    await button("Play recording").click();
    await expect.element(button("Pause recording")).toBeVisible();
    expect(at.audio()!.paused).toBe(false);
    await button("Pause recording").click();
    await expect.element(button("Play recording")).toBeVisible();

    at.audio()!.currentTime = 0;
    await vi.waitFor(() => expect(at.slider().valueAsNumber).toBe(0));
    at.slider().focus();
    await userEvent.keyboard("{ArrowRight}{ArrowRight}");
    expect(at.audio()!.currentTime).toBeCloseTo(10, 1);
    await expect.element(button("Audio preview")).toHaveTextContent("0:10");
    expect(at.bars()[0]!.style.opacity).toBe("1");
    expect(at.bars()[35]!.style.opacity).toBe("0.36");
  });

  it("stops, and lets go of its sound, when its row leaves the page", async () => {
    const at = await mount({});
    await at.loaded();
    await button("Play recording").click();
    await expect.element(button("Pause recording")).toBeVisible();
    const audio = at.audio()!;
    at.leave();
    expect(audio.paused).toBe(true);
    await vi.waitFor(() => expect(audio.hasAttribute("src")).toBe(false));
  });

  it("changes nothing on the page while it isn't playing", async () => {
    const at = await mount({});
    await at.loaded();
    const changes = vi.fn();
    const observer = new MutationObserver(changes);
    observer.observe(at.host, { attributes: true, childList: true, subtree: true });
    cleanups.push(() => observer.disconnect());
    for (let frame = 0; frame < 30; frame++) await new Promise(requestAnimationFrame);
    expect(changes).not.toHaveBeenCalled();
    expect(at.host.getAnimations({ subtree: true })).toEqual([]);
  });

  it("says so when the recording is gone, and opens the file", async () => {
    const at = await mount({}, () => "/no-such-recording.wav");
    await expect.element(button("Audio preview")).toHaveTextContent("Unavailable");
    await button("Audio unavailable. Open the file or retry playback.").click();
    await vi.waitFor(() => expect(at.server.session().Panels.Right.Surfaces).toHaveLength(1));
  });

  it("sits in the bubble with its words, whose link to it is left out", async () => {
    const record = {
      kind: "file",
      contextId: "file_1",
      label: "Voice",
      attachmentId: "voice-1",
      ...recording(),
    };
    const link = "[Voice](t3-context://v1/file/file_1)";
    const at = await mount({ text: `${link} please listen`, records: [record] });
    const bubble = at.host.querySelector(".bg-message")!;
    expect(bubble.querySelector("[data-voice-player]")).not.toBeNull();
    expect(bubble.textContent).toContain("please listen");
    expect(bubble.textContent).not.toContain("Voice");

    const alone = await mount({ text: link, records: [record] });
    expect(alone.host.querySelector(".bg-message")).toBeNull();
    expect(alone.host.querySelector("[data-voice-player]")).not.toBeNull();
    expect(alone.host.querySelector("[aria-label='Copy message']")).toBeNull();
  });
});

describe("another sound file", () => {
  const song = { ...recording("song"), name: "song.wav" };

  it("plays in place, and its name opens it in the panel", async () => {
    const at = await mount({ attachments: [song] });
    expect(at.host.querySelector("[data-voice-player]")).toBeNull();
    const chip = at.host.querySelector("[data-audio-chip]")!;
    await vi.waitFor(() => expect(chip.textContent).toContain("0:20"));
    await button("Play song.wav").click();
    await expect.element(button("Pause song.wav")).toBeVisible();
    await button("Preview song.wav").click();
    await expect.element(button("Play song.wav")).toBeVisible();
    await vi.waitFor(() =>
      expect(at.server.session().Panels.Right.FrontId).toBe("attachment:song"),
    );
  });

  it("sits inside the bubble of the words it was sent with", async () => {
    const at = await mount({ text: "listen to this", attachments: [song] });
    const bubble = at.host.querySelector(".bg-message")!;
    expect(bubble.textContent).toContain("listen to this");
    expect(bubble.querySelector("[data-audio-chip]")).not.toBeNull();
  });

  it("says so when it can't be loaded, and still opens", async () => {
    const at = await mount({ attachments: [song] }, () => "/no-such-song.wav");
    await button("Audio unavailable. Open song.wav").click();
    await vi.waitFor(() =>
      expect(at.server.session().Panels.Right.FrontId).toBe("attachment:song"),
    );
  });
});
