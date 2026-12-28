import { settled } from "treflex";
import { describe, expect, it } from "vite-plus/test";

import { openView } from "./Settings";
import { workflowsApp } from "./testing/workflows";
import {
  definitionShown,
  deleteDefinition,
  dropDefinition,
  saveDefinition,
  writeDefinition,
} from "./WorkflowDefinitions";

type IApp = Awaited<ReturnType<typeof workflowsApp>>;

const TEMPLATE = "// a new workflow";
const A = "a.ts";

async function opened(files: Record<string, string>, file: string | null = A) {
  const app = await workflowsApp();
  app.server.Files = files;
  await app.showFiles(file);
  return app;
}

function held() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

const shown = (app: IApp, name = A) => {
  const data = app.page().Files.Data!;
  return definitionShown(
    data.files.find((file) => file.name === name),
    app.environment().Local.WorkflowDrafts[name],
    TEMPLATE,
    data.revision,
  );
};
const type = (app: IApp, text: string, name = A) =>
  app.runtime.dispatch(writeDefinition, app.envId(), name, text, shown(app, name).Start);
const save = (app: IApp, name = A) =>
  app.runtime.dispatch(saveDefinition, app.envId(), name, shown(app, name).Start);
/** The server loads its files again, which it says with a whole list of runs. */
const reload = (app: IApp) => {
  app.server.Revision += 1;
  return app.sendRuns({ workflows: [], runs: [], questions: [] });
};

describe("the workflow files", () => {
  it("are read while they show, and again only when the server loads them", async () => {
    const app = await opened({ [A]: "one" }, null);
    expect(app.server.FileReads).toBe(1);
    await app.sendRuns({ _tag: "changed", runs: [], removed: [], questions: [], closed: [] });
    expect(app.server.FileReads).toBe(1);
    app.server.Files[A] = "two";
    await reload(app);
    expect(shown(app).Text).toBe("two");

    await app.show(false);
    await reload(app);
    expect(app.server.FileReads).toBe(2);
    await app.showFiles();
    expect(app.server.FileReads).toBe(3);
  });

  it("stay on screen through a read that fails", async () => {
    const app = await opened({ [A]: "one" });
    app.server.Refusal = "No access";
    await reload(app);
    expect(app.page().Files.Error).toBe("No access");
    expect(shown(app).Text).toBe("one");
    app.server.Refusal = null;
    await reload(app);
    expect(app.page().Files.Error).toBeNull();
  });

  it("keep an unsaved file when it's left, and forget one whose edits were undone", async () => {
    const app = await opened({ [A]: "one\r\ntwo\n" });
    await type(app, "mine");
    await app.runtime.dispatch(openView, app.envId(), null);
    await app.showFiles(A);
    expect(shown(app)).toMatchObject({ Text: "mine", Dirty: true, Stale: false });
    await type(app, "one\ntwo\n");
    expect(shown(app)).toMatchObject({ Text: "one\r\ntwo\n", Dirty: false });
    await app.showFiles();
    expect(app.environment().Local.WorkflowDrafts).toEqual({});
  });

  it("follow the file on disk, and say when it changes under an edit", async () => {
    const app = await opened({ [A]: "one" });
    app.server.Files[A] = "two";
    await reload(app);
    expect(shown(app)).toMatchObject({ Text: "two", Stale: false });
    await type(app, "mine");
    app.server.Files[A] = "three";
    await reload(app);
    expect(shown(app)).toMatchObject({ Text: "mine", Stale: true });
    app.server.Files[A] = "two";
    await reload(app);
    expect(shown(app).Stale).toBe(false);
    app.server.Files[A] = "four";
    await reload(app);
    await app.runtime.dispatch(dropDefinition, app.envId(), A);
    expect(shown(app)).toMatchObject({ Text: "four", Dirty: false, Stale: false });
  });

  it("save over a change shown, and take what was typed meanwhile as the next edit", async () => {
    const app = await opened({ [A]: "one" });
    await type(app, "mine");
    app.server.Files[A] = "theirs";
    await reload(app);
    const reply = held();
    app.server.Reply = reply.promise;
    const saving = save(app);
    await type(app, "one");
    // The server loads the saved text before it answers.
    app.server.Files[A] = "mine";
    await reload(app);
    expect(shown(app)).toMatchObject({ Saving: true, Stale: false });
    reply.resolve();
    await saving;
    await settled();
    expect(shown(app)).toMatchObject({ Text: "one", Dirty: true, Stale: false, Saving: false });
    await save(app);
    expect(app.server.Files[A]).toBe("one");
    expect(shown(app)).toMatchObject({ Dirty: false, Running: true });
  });

  it("don't go back to the text from before a save when a read made earlier lands after it", async () => {
    const app = await opened({ [A]: "one" });
    await type(app, "mine");
    const reading = held();
    app.server.Reading = reading.promise;
    const reloading = reload(app);
    await save(app);
    expect(shown(app).Text).toBe("mine");
    app.server.Reading = null;
    reading.resolve();
    await reloading;
    await settled();
    expect(shown(app)).toMatchObject({ Text: "mine", Stale: false, Dirty: false });
  });

  it("say why a save was refused, or doesn't run yet until the file loads", async () => {
    const app = await opened({ [A]: "one" });
    const problems = [{ message: "Unexpected token", line: 3 }];
    await type(app, "bad");
    app.server.Change = { changed: false, problems };
    await save(app);
    expect(shown(app)).toMatchObject({ Dirty: true, Written: false, Problems: problems });
    expect(app.server.Files[A]).toBe("one");

    app.server.Change = { changed: true, problems };
    app.server.Broken[A] = problems;
    await save(app);
    expect(shown(app)).toMatchObject({ Dirty: false, Written: true, Problems: problems });
    expect(shown(app).Running).toBe(false);
    app.server.Broken = {};
    await reload(app);
    expect(shown(app)).toMatchObject({ Problems: [], Running: true });

    await type(app, "next");
    app.server.Refusal = "Connection lost";
    await save(app);
    expect(shown(app)).toMatchObject({ Failure: "Connection lost", Dirty: true });
    expect(app.takeToasts()).toEqual([]);
  });

  it("say in a toast how a save ended once the page has closed", async () => {
    const app = await opened({ [A]: "one" });
    await type(app, "bad");
    const reply = held();
    app.server.Reply = reply.promise;
    app.server.Change = { changed: false, problems: [{ message: "Unexpected token" }] };
    const saving = save(app);
    await app.runtime.dispatch(openView, app.envId(), null);
    reply.resolve();
    await saving;
    expect(app.takeToasts()).toMatchObject([
      { Title: "Could not save a.ts", Description: "Unexpected token" },
    ]);
    expect(app.environment().Local.WorkflowDrafts[A]?.Text).toBe("bad");
  });

  it("start a new file from the template, which can be saved as it is", async () => {
    const app = await opened({}, "new.ts");
    expect(shown(app, "new.ts")).toMatchObject({ Text: TEMPLATE, Dirty: true, Edited: false });
    await save(app, "new.ts");
    expect(app.server.Files["new.ts"]).toBe(TEMPLATE);
    expect(shown(app, "new.ts")).toMatchObject({ Dirty: false, Running: true });
  });

  it("go back to the list once a file is deleted, and stay on one that wasn't", async () => {
    const app = await opened({ [A]: "one" });
    const file = () => {
      const view = app.environment().Local.View;
      return view?.Kind === "workflows" ? view.File : undefined;
    };
    app.server.Change = { changed: false, problems: [{ message: "2 runs still use it" }] };
    await app.runtime.dispatch(deleteDefinition, app.envId(), A);
    expect(file()).toBe(A);
    expect(app.page().Refusal).toMatchObject({ Deleted: false });

    app.server.Change = { changed: true, problems: [{ message: "The engine did not start" }] };
    await app.runtime.dispatch(deleteDefinition, app.envId(), A);
    await settled();
    expect(file()).toBeNull();
    expect(app.page().Files.Data?.files).toEqual([]);
    expect(app.page().Refusal).toMatchObject({ Deleted: true });
    await app.show(false);
    await app.showFiles("b.ts");
    expect(app.page().Refusal).toBeNull();
  });
});
