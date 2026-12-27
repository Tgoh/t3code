import { PROVIDER_SEND_TURN_MAX_ATTACHMENTS } from "@t3tools/contracts";
import type { ResourceContext } from "treflex";
import { beforeEach, describe, expect, it, onTestFinished, vi } from "vite-plus/test";

import { composerFiles, type IComposerFilesView } from "./composerFiles";
import type { IStoredAttachment } from "./draftMemory";

const server = vi.hoisted(() => ({
  connected: true,
  expired: false,
  /** How many of the next requests find their upload gone. */
  expiredNext: 0,
}));
const kept = vi.hoisted(() => new Map<string, File>());

vi.mock("./voiceRecordings", () => ({
  voiceRecordings: {
    save: (file: File) => void kept.set(file.name, file),
    read: async (file: { name: string }) => kept.get(file.name) ?? null,
    forget: (name: string) => void kept.delete(name),
  },
}));

vi.mock("./connection", async () => {
  const Exit = await import("effect/Exit");
  return {
    connectionRuntime: {
      runPromiseExit: async () =>
        server.expired || server.expiredNext-- > 0
          ? Exit.fail({ _tag: "AssetAttachmentNotFoundError", message: "gone" })
          : server.connected
            ? Exit.succeed({ attachmentId: "minted", relativeUrl: "/upload" })
            : Exit.fail({ message: "host is not connected." }),
    },
  };
});

/** An upload endpoint that accepts every post. */
class AcceptingXhr {
  status = 0;
  timeout = 0;
  upload: {
    addEventListener: (type: string, listener: (event: Partial<ProgressEvent>) => void) => void;
  } = { addEventListener: () => undefined };
  #loaded = () => {};
  open() {}
  setRequestHeader() {}
  abort() {}
  addEventListener(type: string, listener: () => void) {
    if (type === "load") this.#loaded = listener;
  }
  send() {
    this.status = 200;
    queueMicrotask(() => this.#loaded());
  }
}

class NodeFileReader {
  result: string | null = null;
  onload = () => {};
  async readAsDataURL(file: Blob) {
    const bytes = Buffer.from(await file.arrayBuffer());
    this.result = `data:${file.type};base64,${bytes.toString("base64")}`;
    this.onload();
  }
}

const THREAD = "thread-1";
const STORED_KEY = `reflex-web:draft-files:${THREAD}`;

function memoryStorage(entries: Record<string, string>) {
  const held = new Map(Object.entries(entries));
  return {
    get length() {
      return held.size;
    },
    key: (index: number) => [...held.keys()][index] ?? null,
    getItem: (key: string) => held.get(key) ?? null,
    setItem: (key: string, value: string) => void held.set(key, value),
    removeItem: (key: string) => void held.delete(key),
  };
}

function keep(files: IStoredAttachment[]) {
  vi.stubGlobal("localStorage", memoryStorage({ [STORED_KEY]: JSON.stringify(files) }));
  onTestFinished(() => void vi.unstubAllGlobals());
}

function openFiles() {
  const abort = new AbortController();
  onTestFinished(() => abort.abort());
  let value: IComposerFilesView | undefined;
  const exposed: IComposerFilesView[] = [];
  const emitted: unknown[] = [];
  let handlers: Parameters<ResourceContext<"composerFiles">["methods"]>[0] | undefined;
  let supply: Parameters<ResourceContext<"composerFiles">["onSupply"]>[0] | undefined;
  const r = {
    expose: (next: IComposerFilesView) => {
      value = next;
      exposed.push(next);
    },
    methods: (next: typeof handlers) => {
      handlers = next;
    },
    onSupply: (next: typeof supply) => {
      supply = next;
    },
    emit: async (message: unknown) => void emitted.push(message),
    signal: abort.signal,
    ownerId: "session-1",
    resumeFrom: undefined,
  } as unknown as ResourceContext<"composerFiles">;
  void composerFiles({ EnvironmentId: "env-1", ThreadId: THREAD }, r);
  const ctx = { signal: abort.signal };
  return {
    value: () => value!,
    close: () => abort.abort(),
    emitted,
    exposed,
    methods: handlers!,
    supply: supply!,
    ctx,
    pick: async (name: string) => {
      const file = new File([name], `${name}.txt`, { type: "text/plain" });
      const answer = await supply!([{ Kind: "file", File: file, PastedText: false }]);
      return answer.Picked[0]!;
    },
  };
}

const storedFile = (id: string, name: string): IStoredAttachment => ({
  Id: id,
  Kind: "file",
  Name: name,
  MimeType: "text/plain",
  SizeBytes: 1,
  PastedText: false,
  AttachmentId: `uploaded-${name}`,
});

describe("composerFiles", () => {
  it("a reopened resource holds its thread's stored files under their ids, and a new pick never reuses one", async () => {
    keep([]);
    const first = await openFiles().pick("a");
    keep([storedFile(first.Id, "a.txt")]);
    const reopened = openFiles();
    const next = await reopened.pick("b");
    expect(next.Id).not.toBe(first.Id);
    const sent = await reopened.methods.upload(reopened.ctx, first.Id);
    expect(sent.id).toBe("uploaded-a.txt");
    const stored = await reopened.methods.stored(reopened.ctx, [first.Id]);
    expect(stored.map((file) => file.Id)).toEqual([first.Id]);
  });

  it("shows a stored image's preview in its value by id, until the uploaded image is removed", async () => {
    vi.stubGlobal("XMLHttpRequest", AcceptingXhr);
    keep([
      {
        Id: "image-1",
        Kind: "image",
        Name: "shot.png",
        MimeType: "image/png",
        SizeBytes: 8,
        PastedText: false,
        DataUrl: "data:image/png;base64,iVBORw0KGgo=",
      },
    ]);
    const files = openFiles();
    const stored = await files.methods.stored(files.ctx, ["image-1"]);
    expect(stored.map((file) => file.Id)).toEqual(["image-1"]);
    expect(files.value().Previews["image-1"]).toMatch(/^blob:/);
    expect((await files.methods.upload(files.ctx, "image-1")).id).toBe("minted");
    expect(files.value().Status["image-1"]).toBeUndefined();
    expect(files.value().Uploaded).toEqual({ "image-1": "minted" });
    expect(await files.methods.remove(files.ctx, "image-1")).toBe("minted");
    expect(files.value().Previews["image-1"]).toBeUndefined();
    expect(files.value().Uploaded).toEqual({});
  });

  it("tells its owner which kept files it couldn't hold again", async () => {
    keep([
      storedFile("kept", "a.txt"),
      {
        Id: "broken",
        Kind: "image",
        Name: "shot.png",
        MimeType: "image/png",
        SizeBytes: 8,
        PastedText: false,
        DataUrl: "data:nonsense",
      },
    ]);
    const files = openFiles();
    expect(await files.methods.stored(files.ctx, ["kept", "broken"])).toHaveLength(1);
    expect(files.emitted).toEqual([{ Lost: ["broken"] }]);
  });

  it("carries a file and an image through the stash into another thread's box", async () => {
    vi.stubGlobal("XMLHttpRequest", AcceptingXhr);
    vi.stubGlobal("FileReader", NodeFileReader);
    const image = {
      Id: "image-1",
      Kind: "image" as const,
      Name: "shot.png",
      MimeType: "image/png",
      SizeBytes: 8,
      PastedText: false,
      DataUrl: "data:image/png;base64,iVBORw0KGgo=",
    };
    keep([storedFile("notes", "a.txt"), image]);
    const from = openFiles();
    const stashed = await from.methods.stash(from.ctx, ["notes", "image-1"]);
    if (stashed.Refused !== null) throw new Error(stashed.Refused);
    expect(stashed.Files).toEqual([storedFile("notes", "a.txt"), image]);
    keep([]);
    const to = openFiles();
    const back = await to.methods.unstash(to.ctx, stashed.Files, 0);
    expect(back.Picked.map((file) => file.Id)).toEqual(["notes", "image-1"]);
    expect((await to.methods.upload(to.ctx, "notes")).id).toBe("uploaded-a.txt");
    expect((await to.methods.upload(to.ctx, "image-1")).id).toBe("minted");
  });

  it("brings back only what there is room for, isn't there already, and the server still has", async () => {
    keep([storedFile("held", "same.txt")]);
    const files = openFiles();
    const back = await files.methods.unstash(
      files.ctx,
      [storedFile("again", "same.txt"), storedFile("fits", "b.txt"), storedFile("over", "c.txt")],
      PROVIDER_SEND_TURN_MAX_ATTACHMENTS - 1,
    );
    expect(back.Picked.map((file) => file.Id)).toEqual(["fits"]);
    expect(back.Skipped).toEqual(["c.txt"]);
    server.expired = true;
    onTestFinished(() => void (server.expired = false));
    const late = await files.methods.unstash(files.ctx, [storedFile("late", "d.txt")], 0);
    expect(late).toMatchObject({ Picked: [], Expired: ["d.txt"] });
  });

  describe("a recording made here", () => {
    const NAME = "recording-1790000000000.wav";
    const recording = new File([new Uint8Array(32_044)], NAME, { type: "audio/wav" });
    const stored: IStoredAttachment = {
      ...storedFile("voice", NAME),
      MimeType: "audio/wav",
      SizeBytes: recording.size,
    };
    beforeEach(() => {
      vi.stubGlobal("XMLHttpRequest", AcceptingXhr);
      kept.set(NAME, recording);
      server.expiredNext = 0;
      return () => {
        kept.clear();
        server.connected = true;
      };
    });

    it("is kept when picked, and dropped when taken off", async () => {
      kept.clear();
      keep([]);
      const files = openFiles();
      const { Picked } = await files.supply([{ Kind: "file", File: recording, PastedText: false }]);
      expect(kept.get(NAME)).toBe(recording);
      await files.methods.forget(files.ctx, []);
      expect(kept.has(NAME)).toBe(true);
      await files.methods.remove(files.ctx, Picked[0]!.Id);
      expect(kept.has(NAME)).toBe(false);
    });

    it("sends its stored upload, or uploads again once the server dropped it", async () => {
      keep([stored]);
      const files = openFiles();
      expect((await files.methods.upload(files.ctx, "voice")).id).toBe(`uploaded-${NAME}`);
      expect(files.value().Previews["voice"]).toBeDefined();
      server.expiredNext = 1;
      expect((await files.methods.upload(files.ctx, "voice")).id).toBe("minted");
    });

    it("is stored without an upload when the server can't be reached, and sent later", async () => {
      keep([]);
      server.connected = false;
      const first = openFiles();
      const { Picked } = await first.supply([{ Kind: "file", File: recording, PastedText: false }]);
      const drafted = await first.methods.stored(first.ctx, [Picked[0]!.Id]);
      expect(drafted).toMatchObject([{ Name: NAME }]);
      expect(drafted[0]).not.toHaveProperty("AttachmentId");
      server.connected = true;
      keep(drafted);
      const reopened = openFiles();
      expect((await reopened.methods.upload(reopened.ctx, Picked[0]!.Id)).id).toBe("minted");
    });

    it("comes back from the stash after its upload expired, unless its bytes are gone", async () => {
      keep([]);
      server.expiredNext = 1;
      const files = openFiles();
      const back = await files.methods.unstash(files.ctx, [stored], 0);
      expect(back).toMatchObject({ Picked: [{ Id: "voice" }], Expired: [] });
      expect((await files.methods.upload(files.ctx, "voice")).id).toBe("minted");
      kept.clear();
      server.expiredNext = 1;
      const other = openFiles();
      const late = await other.methods.unstash(other.ctx, [stored], 0);
      expect(late).toMatchObject({ Picked: [], Expired: [NAME] });
    });
  });

  it("holds a question's file apart from the message's, until it's set aside for the message", async () => {
    vi.stubGlobal("XMLHttpRequest", AcceptingXhr);
    const place = { RequestId: "r-1", QuestionId: "q" };
    keep([{ ...storedFile("kept", "kept.txt"), Place: place }]);
    const files = openFiles();
    const supply = async (question?: typeof place) => {
      const file = new File(["same"], "a.txt", { type: "text/plain" });
      const placed = question === undefined ? {} : { Place: question };
      const { Picked } = await files.supply([
        { Kind: "file", File: file, PastedText: false, ...placed },
      ]);
      return Picked;
    };
    const [asked] = await supply(place);
    expect(asked).toMatchObject({ Name: "a.txt", Place: place });
    expect(await supply(place)).toEqual([]);
    const [message] = await supply();
    expect(message!.Place).toBeUndefined();

    await files.methods.remove(files.ctx, message!.Id);
    await files.methods.setAside(files.ctx, place);
    expect(await supply()).toEqual([]);
    const stored = await files.methods.stored(files.ctx, ["kept", asked!.Id]);
    expect(stored.map((file) => file.Place)).toEqual([undefined, undefined]);
  });

  it("shows a supplied image as preparing while kept files are still being held again", () => {
    keep([
      {
        Id: "kept",
        Kind: "image",
        Name: "kept.png",
        MimeType: "image/png",
        SizeBytes: 8,
        PastedText: false,
        DataUrl: "data:image/png;base64,iVBORw0KGgo=",
      },
    ]);
    vi.stubGlobal("fetch", () => new Promise(() => {}));
    const files = openFiles();
    const image = new File(["png"], "paste.png", { type: "image/png" });
    const photo = new File(["heic"], "photo.heic", { type: "image/heic" });
    void files.supply([
      { Kind: "image", File: image, PastedText: false },
      { Kind: "image", File: photo, PastedText: false },
    ]);
    const { Preparing, Previews } = files.value();
    expect(Preparing.map((file) => file.Name)).toEqual(["paste.png", "photo.heic"]);
    expect(Previews[Preparing[0]!.Id]).toMatch(/^blob:/);
    expect(Previews[Preparing[1]!.Id]).toBeUndefined();
    const revoked = vi.spyOn(URL, "revokeObjectURL");
    files.close();
    expect(revoked).toHaveBeenCalledWith(Previews[Preparing[0]!.Id]);
  });

  it("leaves a kept image's upload to the send, so opening before the connection fails nothing", async () => {
    vi.stubGlobal("XMLHttpRequest", AcceptingXhr);
    server.connected = false;
    onTestFinished(() => {
      server.connected = true;
    });
    keep([
      {
        Id: "kept",
        Kind: "image",
        Name: "kept.png",
        MimeType: "image/png",
        SizeBytes: 8,
        PastedText: false,
        DataUrl: "data:image/png;base64,iVBORw0KGgo=",
      },
    ]);
    const files = openFiles();
    expect((await files.methods.stored(files.ctx, ["kept"]))[0]?.DataUrl).toBeDefined();
    server.connected = true;
    expect((await files.methods.upload(files.ctx, "kept")).id).toBe("minted");
    expect(files.exposed.map((value) => value.Status["kept"]?.Phase)).not.toContain("failed");
  });

  it("drops a file matching a held one by name, type and size only when its bytes match", async () => {
    vi.stubGlobal("XMLHttpRequest", AcceptingXhr);
    keep([{ ...storedFile("kept", "kept.txt"), SizeBytes: 3 }]);
    const files = openFiles();
    const text = (body: string, name = "notes.txt") =>
      new File([body], name, { type: "text/plain" });
    const offer = async (file: File) =>
      (await files.supply([{ Kind: "file", File: file, PastedText: false }])).Picked;
    expect(await offer(text("abc"))).toHaveLength(1);
    expect(await offer(text("abc"))).toHaveLength(0);
    expect(await offer(text("xyz"))).toHaveLength(1);
    // A file kept from before a reload has no bytes to compare, so it never counts as a repeat.
    expect(await offer(text("abc", "kept.txt"))).toHaveLength(1);
  });

  it("lists a prepared image until its owner has had it, without counting it", async () => {
    vi.stubGlobal("XMLHttpRequest", AcceptingXhr);
    keep([]);
    const files = openFiles();
    const image = new File(["png"], "shot.png", { type: "image/png" });
    const answer = await files.supply([{ Kind: "image", File: image, PastedText: false }]);
    const { Id } = answer.Picked[0]!;
    expect(answer.Preparing).toBe(0);
    expect(files.value().Preparing).toEqual([{ Id, Name: "shot.png" }]);
    await vi.waitFor(() => expect(files.value().Preparing).toEqual([]));
    expect(files.value().Previews[Id]).toMatch(/^blob:/);
  });

  it("names a file or image whose name is only spaces", async () => {
    vi.stubGlobal("XMLHttpRequest", AcceptingXhr);
    keep([]);
    const files = openFiles();
    const answer = await files.supply([
      { Kind: "file", File: new File(["a"], "   ", { type: "text/plain" }), PastedText: false },
      { Kind: "image", File: new File(["png"], " ", { type: "image/png" }), PastedText: false },
    ]);
    expect(answer.Picked.map((file) => file.Name)).toEqual(["file", "image"]);
  });

  it("times an upload out only once it stops moving", async () => {
    let now = 0;
    const clock = vi.spyOn(performance, "now").mockImplementation(() => now);
    onTestFinished(() => void clock.mockRestore());
    let delivered!: (xhr: StallingXhr) => void;
    const sent = new Promise<StallingXhr>((resolve) => {
      delivered = resolve;
    });
    class StallingXhr extends AcceptingXhr {
      progress: (event: Partial<ProgressEvent>) => void = () => {};
      override upload = {
        addEventListener: (_type: string, listener: (event: Partial<ProgressEvent>) => void) => {
          this.progress = listener;
        },
      };
      override send() {
        delivered(this);
      }
    }
    vi.stubGlobal("XMLHttpRequest", StallingXhr);
    keep([]);
    const files = openFiles();
    void files.pick("big");
    const xhr = await sent;
    expect(xhr.timeout).toBe(5 * 60_000);
    now = 20 * 60_000;
    xhr.progress({ lengthComputable: true, loaded: 1, total: 2 });
    expect(xhr.timeout).toBe(25 * 60_000);
  });
});
