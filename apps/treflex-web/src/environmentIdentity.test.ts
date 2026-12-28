import { describe, expect, it } from "vite-plus/test";

import { serverStage, stageMark, themeShowsArt } from "./environmentIdentity";

describe("environment identification", () => {
  it("follows the server's channel, unless one channel's artwork is picked", () => {
    const nightly = serverStage("0.0.30-nightly.20261220.7");
    expect([nightly, serverStage("0.0.30"), serverStage(null)]).toEqual(["nightly", "dev", "dev"]);
    expect(stageMark("artwork", nightly, true)).toEqual({ Art: "nightly", Pill: null });
    expect(stageMark("artwork", "dev", true)).toEqual({ Art: "dev", Pill: null });
    expect(stageMark("nightly-artwork", "dev", true)).toEqual({ Art: "nightly", Pill: null });
    expect(stageMark("dev-artwork", nightly, true)).toEqual({ Art: "dev", Pill: null });
  });

  it("names the channel in a pill under a theme with no artwork, but keeps None at nothing", () => {
    expect([null, "grove", "ovx-theme-1", "__preview"].map(themeShowsArt)).toEqual([
      true,
      true,
      false,
      false,
    ]);
    expect(stageMark("nightly-artwork", "dev", false)).toEqual({ Art: null, Pill: "Dev" });
    expect(stageMark("pill", "nightly", true)).toEqual({ Art: null, Pill: "Nightly" });
    expect(stageMark("none", "dev", false)).toEqual({ Art: null, Pill: null });
  });
});
