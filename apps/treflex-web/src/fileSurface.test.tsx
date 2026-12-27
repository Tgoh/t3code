import { render } from "@solidjs/web";
import { createSignal, flush } from "solid-js";
import { implementation, settled } from "treflex";
import { expect, it, vi } from "vite-plus/test";

import { useSignedMedia } from "./fileSurface";
import { assetUrlEffect } from "./Infrastructure/commandEffects";
import { serverFailure } from "./Infrastructure/serverError";
import { featureTree } from "./testing/featureTree";

const connection = vi.hoisted(() => ({ status: () => ({ state: "live", detail: "connected" }) }));

vi.mock("treflex-solid", async (importOriginal) => ({
  ...(await importOriginal<typeof import("treflex-solid")>()),
  useResource: () => ({ status: () => connection.status() }),
}));

vi.mock("./diffWorkers", () => ({ diffWorkers: () => undefined }));

it("signs an image or font that failed again once the server is back, and leaves a shown one alone", async () => {
  const [detail, setDetail] = createSignal("backoff");
  connection.status = () => ({ state: "live", detail: detail() });
  let asked = 0;
  const { Features } = featureTree(
    {},
    {
      implementations: [
        implementation(assetUrlEffect, () => {
          asked += 1;
          if (asked === 1) throw serverFailure("not connected");
          return { Url: "https://host/image", ExpiresAt: Number.MAX_SAFE_INTEGER };
        }),
      ],
    },
  );
  function Probe() {
    const { media, latest } = useSignedMedia(
      { _tag: "attachment", attachmentId: "a-1" } as never,
      () => 0,
    );
    return <p>{media.state.Failed ? "failed" : (latest() ?? "loading")}</p>;
  }
  const host = document.createElement("div");
  const dispose = render(
    () => (
      <Features>
        <Probe />
      </Features>
    ),
    host,
  );
  const reach = async (next: string) => {
    setDetail(next);
    flush();
    await settled();
    flush();
  };
  flush();
  await settled();
  flush();
  expect(host.textContent).toBe("failed");

  await reach("connected");
  expect(host.textContent).toBe("https://host/image");

  await reach("backoff");
  await reach("connected");
  expect(asked).toBe(2);
  dispose();
});
