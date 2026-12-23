import { WS_METHODS } from "@t3tools/contracts";
import { describe, expect, it, vi } from "vite-plus/test";

import { ENVIRONMENT_ID, sessionSwap } from "../testing/sessionSwap";
import { openInFileManagerImpl } from "./commandsImpl";
import { openWithEditorImpl } from "./sourceControlImpl";

vi.mock("./connection", async () => (await import("../testing/sessionSwap")).connectionMock);

describe("opening a folder in an editor", () => {
  it("asks for the exact path, with no position to parse from it", async () => {
    const sessions = sessionSwap();
    await openWithEditorImpl.fn({
      Type: "openWithEditor",
      EnvironmentId: ENVIRONMENT_ID,
      Cwd: "/repo:12",
      Editor: "vscode",
    } as never);
    await openInFileManagerImpl.fn({
      Type: "openInFileManager",
      EnvironmentId: ENVIRONMENT_ID,
      Path: "/repo/notes:3",
      Reveal: true,
    } as never);
    expect(sessions.current.requests(WS_METHODS.shellOpenInEditor)).toEqual([
      { cwd: "/repo:12", editor: "vscode", position: {} },
      { cwd: "/repo/notes:3", editor: "file-manager", position: {}, reveal: true },
    ]);
  });
});
