import { PROVIDER_SEND_TURN_MAX_ATTACHMENTS } from "@t3tools/contracts";
import { action, type ActionGenerator, settled } from "treflex";
import { describe, expect, it } from "vite-plus/test";

import type {
  ILinkAnswer,
  IRespondRequest,
  ISecretAnswer,
  IWireModelSelection,
} from "./Infrastructure/commandEffects";
import type { IPickedFile } from "./Infrastructure/composerFiles";
import { serverFailure } from "./Infrastructure/serverError";
import type { IWireThreadItem, IWireTurnItem } from "./Infrastructure/wire";
import { answerLink, answerSecret, itemAnswerError } from "./ItemRequest";
import { pendingApprovalIds, requestItems } from "./OpenThread";
import { type IQuestion, questionProgress } from "./questions";
import {
  answerRequest,
  canAnswer,
  dismissRequest,
  type IRuntimeRequest,
  Responding,
} from "./RuntimeRequest";
import {
  addAttachments,
  advanceQuestion,
  chooseQuestionOption,
  setDraft,
  setModelSelection,
  setQuestionCustomAnswer,
  setQuestionIndex,
  toggleQuestionOption,
} from "./ThreadSession";
import {
  connect,
  copy,
  ENV,
  inFlightOf,
  type IStoredDrafts,
  type ITestServer,
} from "./testing/server";
import {
  commandItem,
  emptyProjection,
  event,
  snapshotOf,
  THREAD_ID,
} from "./testing/threadFixture";

describe("writing to the server", () => {
  const requestItem = (requestId: string) =>
    ({
      ...commandItem(`approval-${requestId}`, "run-1", 1),
      type: "approval_request",
      requestId,
      requestKind: "command",
      prompt: "rm -rf build",
    }) as unknown as IWireTurnItem;
  const pendingOf = (server: ITestServer) =>
    server.runtime.select(pendingApprovalIds, server.thread());

  it("answering marks only its own request, and the stream or another device clears it", async () => {
    const answers: IRespondRequest[] = [];
    const releases: (() => void)[] = [];
    const server = await connect({
      commands: {
        respondRequest: (effect: IRespondRequest) => {
          answers.push(effect);
          return new Promise<void>((resolve) => {
            releases.push(resolve);
          });
        },
      },
    });
    await server.open();
    const request = (id: string) => ({
      id,
      kind: "command",
      status: "pending",
      responseCapability: { type: "live" },
    });
    await server.sendThread(
      snapshotOf(
        {
          ...emptyProjection(),
          runtimeRequests: [request("r-1"), request("r-2")],
          turnItems: [requestItem("r-1"), requestItem("r-2")],
        } as never,
        1,
      ),
    );
    expect(pendingOf(server)).toEqual(["r-1", "r-2"]);
    expect(server.runtime.select(requestItems, server.thread())["r-1"]?.type).toBe(
      "approval_request",
    );

    const node = (id: string) => server.thread().RuntimeRequests[id]!;
    const busy = (id: string) => inFlightOf(server.runtime, Responding, () => node(id));
    const answer = (id: string, decision: "accept" | "decline") =>
      server.runtime.dispatch(answerRequest, node(id).$Id, ENV, THREAD_ID, decision, null);
    const first = answer("r-1", "accept");
    await settled();
    expect([busy("r-1"), busy("r-2")]).toEqual([true, false]);
    expect(await answer("r-1", "decline")).toBeUndefined();
    const folded: string[] = [];
    const fold = action(function* fold(draft: IRuntimeRequest): ActionGenerator {
      folded.push(draft.kind);
    });
    void server.runtime.dispatch(fold, node("r-1").$Id);
    await settled();
    expect(folded).toEqual(["command"]);
    const second = answer("r-2", "decline");
    await settled();
    expect([busy("r-1"), busy("r-2")]).toEqual([true, true]);
    releases.forEach((release) => release());
    await Promise.all([first, second]);
    expect([busy("r-1"), busy("r-2")]).toEqual([false, false]);
    expect(answers.map((answer) => [answer.RequestId, answer.Decision])).toEqual([
      ["r-1", "accept"],
      ["r-2", "decline"],
    ]);
    expect(pendingOf(server)).toHaveLength(2);

    const held = node("r-2");
    await server.sendThread({
      kind: "event",
      sequence: 2,
      event: event("runtime-request.updated", { ...request("r-2"), status: "resolved" }),
    } as IWireThreadItem);
    expect(pendingOf(server)).toEqual(["r-1"]);
    expect(node("r-2")).toBe(held);
    await server.sendThread(
      snapshotOf(
        {
          ...emptyProjection(),
          runtimeRequests: [request("r-2")],
          turnItems: [requestItem("r-2")],
        } as never,
        3,
      ),
    );
    expect(pendingOf(server)).toEqual(["r-2"]);
    expect(node("r-2")).toBe(held);

    await server.sendThread({
      kind: "event",
      sequence: 4,
      event: event("runtime-request.updated", request("r-3")),
    } as IWireThreadItem);
    expect(pendingOf(server)).toEqual(["r-2"]);
    await server.sendThread({
      kind: "event",
      sequence: 5,
      event: event("turn-item.updated", requestItem("r-3")),
    } as IWireThreadItem);
    expect(pendingOf(server)).toEqual(["r-2", "r-3"]);
  });

  it("answers a secret or link card once, keeps what was typed out of the tree, and shows a refusal", async () => {
    const secrets: ISecretAnswer[] = [];
    const links: ILinkAnswer[] = [];
    const releases: (() => void)[] = [];
    let refusal: string | null = null;
    const server = await connect({
      commands: {
        answerSecret: (effect: ISecretAnswer) => {
          secrets.push(effect);
          if (refusal !== null) return refusal;
          return new Promise<null>((resolve) => {
            releases.push(() => resolve(null));
          });
        },
        answerLink: (effect: ILinkAnswer) => {
          links.push(effect);
          return null;
        },
      },
    });
    await server.open();
    const asked = (id: string, type: "secret_request" | "link_request", ordinal: number) =>
      ({
        ...commandItem(id, "run-1", ordinal),
        type,
        status: "waiting",
        label: "API key",
        reason: "To call the API",
        ...(type === "secret_request" ? { secretStatus: "pending" } : { linkStatus: "pending" }),
      }) as unknown as IWireTurnItem;
    const secret = asked("s-1", "secret_request", 1);
    await server.sendThread(
      snapshotOf(
        {
          ...emptyProjection(),
          turnItems: [
            secret,
            asked("s-2", "secret_request", 2),
            asked("l-1", "link_request", 3),
            asked("s-3", "secret_request", 5),
          ],
        } as never,
        1,
      ),
    );
    const node = (id: string) => server.thread().ItemRequests[id]!;
    const busy = (id: string) =>
      inFlightOf(server.runtime, [answerSecret, answerLink], () => node(id));
    const single = { label: "API key" };
    const save = (id: string, typed: string) =>
      server.runtime.dispatch(answerSecret, node(id).$Id, ENV, THREAD_ID, single, {
        type: "save",
        values: { "": typed },
      });

    expect(await save("s-1", "   ")).toBe(false);
    expect(secrets).toEqual([]);
    const first = save("s-1", " hunter2 ");
    await settled();
    expect([busy("s-1"), busy("s-2")]).toEqual([true, false]);
    expect(
      await server.runtime.dispatch(answerSecret, node("s-1").$Id, ENV, THREAD_ID, single, {
        type: "decline",
      }),
    ).toBeUndefined();
    releases.forEach((release) => release());
    expect(await first).toBe(true);
    expect(secrets.map((effect) => effect.Input)).toEqual([
      { threadId: THREAD_ID, turnItemId: "s-1", answer: { type: "save", secret: "hunter2" } },
    ]);
    expect(JSON.stringify(server.runtime.state)).not.toContain("hunter2");

    refusal = "This secret request was already answered.";
    expect(
      await server.runtime.dispatch(answerSecret, node("s-2").$Id, ENV, THREAD_ID, single, {
        type: "decline",
      }),
    ).toBe(false);
    expect(server.runtime.select(itemAnswerError, node("s-2"))).toBe(refusal);
    expect(server.runtime.select(itemAnswerError, node("s-1"))).toBeNull();
    refusal = null;
    const retry = server.runtime.dispatch(answerSecret, node("s-2").$Id, ENV, THREAD_ID, single, {
      type: "decline",
    });
    await settled();
    expect(server.runtime.select(itemAnswerError, node("s-2"))).toBeNull();
    releases.forEach((release) => release());
    await retry;
    expect(secrets.at(-1)?.Input.answer).toEqual({ type: "decline" });

    const login = {
      label: "Login",
      fields: [
        { name: "email", label: "Email", secret: false },
        { name: "password", label: "Password" },
      ],
    };
    const saveLogin = (values: Record<string, string>) =>
      server.runtime.dispatch(answerSecret, node("s-3").$Id, ENV, THREAD_ID, login, {
        type: "save",
        values,
      });
    expect(await saveLogin({ email: "a@b.c", password: " " })).toBe(false);
    const both = saveLogin({ email: " a@b.c ", password: "hunter3" });
    await settled();
    releases.forEach((release) => release());
    expect(await both).toBe(true);
    expect(secrets.at(-1)?.Input.answer).toEqual({
      type: "save",
      values: { email: "a@b.c", password: "hunter3" },
    });

    expect(
      await server.runtime.dispatch(answerLink, node("l-1").$Id, ENV, THREAD_ID, {
        type: "link",
        target: { url: " " },
        access: "approval-required",
        pairingCode: "code-123",
      }),
    ).toBe(false);
    expect(
      await server.runtime.dispatch(answerLink, node("l-1").$Id, ENV, THREAD_ID, {
        type: "link",
        target: { url: "https://box.example.ts.net" },
        access: "approval-required",
        pairingCode: " code-123 ",
      }),
    ).toBe(true);
    expect(links.map((effect) => effect.Input.answer)).toEqual([
      {
        type: "link",
        urls: ["https://box.example.ts.net"],
        access: "approval-required",
        pairingCode: "code-123",
      },
    ]);
    expect(JSON.stringify(server.runtime.state)).not.toContain("code-123");

    const held = node("s-1");
    await server.sendThread({
      kind: "event",
      sequence: 2,
      event: event("turn-item.updated", { ...secret, status: "completed", secretStatus: "saved" }),
    } as IWireThreadItem);
    expect(node("s-1")).toBe(held);
    await server.sendThread({
      kind: "event",
      sequence: 3,
      event: event("turn-item.updated", asked("l-2", "link_request", 4)),
    } as IWireThreadItem);
    expect(Object.keys(server.thread().ItemRequests).sort()).toEqual([
      "l-1",
      "l-2",
      "s-1",
      "s-2",
      "s-3",
    ]);
  });

  it("holds a question's answer per request until it's complete, and sends only what the provider can take", async () => {
    const answers: IRespondRequest[] = [];
    const server = await connect({
      commands: {
        respondRequest: (effect: IRespondRequest) => {
          answers.push(effect);
        },
      },
    });
    await server.open();
    const request = (id: string, kind: string, type: string) => ({
      id,
      kind,
      status: "pending",
      responseCapability: { type },
    });
    await server.sendThread(
      snapshotOf(
        {
          ...emptyProjection(),
          runtimeRequests: [
            request("r-1", "user_input", "message"),
            request("gone-question", "user_input", "not_resumable"),
            request("gone-approval", "command", "message"),
          ],
        } as never,
        1,
      ),
    );
    const node = (id: string) => server.thread().RuntimeRequests[id]!;
    expect(["r-1", "gone-question", "gone-approval"].map((id) => canAnswer(node(id)))).toEqual([
      true,
      false,
      false,
    ]);
    await server.runtime.dispatch(answerRequest, node("gone-question").$Id, ENV, THREAD_ID, null, {
      one: "typed",
    });
    await server.runtime.dispatch(
      answerRequest,
      node("gone-approval").$Id,
      ENV,
      THREAD_ID,
      "accept",
      null,
    );
    expect(answers).toEqual([]);
    const option = (label: string, extra: object = {}) => ({
      label,
      description: `${label} described`,
      ...extra,
    });
    const questions = [
      {
        id: "pick",
        header: "Pick",
        question: "Which?",
        options: [option("a", { preview: "```\na\n```" }), option("b", { value: "B-value" })],
      },
      {
        id: "many",
        header: "Many",
        question: "Which ones?",
        options: [option("x"), option("y"), option("z")],
        multiSelect: true,
      },
      { id: "free", header: "Free", question: "Say?", options: [option("no")] },
      {
        id: "edit",
        header: "Edit",
        question: "Edit?",
        options: [],
        initialAnswer: "suggested",
      },
    ] as unknown as IQuestion[];
    const progress = (index = 0, requestId = "r-1") =>
      questionProgress(questions, server.session().QuestionAnswers[requestId], index);
    const toggle = (questionId: string, value: string) =>
      server.runtime.dispatch(
        toggleQuestionOption,
        server.sessionId(),
        "r-1",
        questions,
        questionId,
        value,
      );
    const type = (questionIndex: number, text: string) =>
      server.runtime.dispatch(
        setQuestionCustomAnswer,
        server.sessionId(),
        "r-1",
        questions[questionIndex]!,
        text,
      );
    expect(progress(3).CustomAnswer).toBe("suggested");
    expect(progress().CanAdvance).toBe(false);
    const optional = [{ ...questions[0]!, required: false }, questions[1]!];
    expect(questionProgress(optional, undefined, 0).CanAdvance).toBe(true);
    await toggle("pick", "a");
    await toggle("pick", "B-value");
    expect(progress().SelectedOptionValues).toEqual(["B-value"]);
    await toggle("many", "x");
    await toggle("many", "z");
    await toggle("many", "x");
    await toggle("many", "y");
    expect(progress(1).SelectedOptionValues).toEqual(["z", "y"]);
    expect(progress().Answers).toBeNull();
    await type(2, "my own words");
    expect(progress(3).IsLastQuestion).toBe(true);
    expect(progress().Answers).toEqual({
      pick: "B-value",
      many: ["z", "y"],
      free: "my own words",
      edit: "suggested",
    });

    await server.runtime.dispatch(setDraft, server.sessionId(), "half a message");
    await toggle("free", "no");
    expect(server.session().Draft).toBe("half a message\n\nmy own words");
    expect(progress().Answers?.free).toBe("no");
    expect(questionProgress(questions, undefined, 0).Answers).toBeNull();

    await server.runtime.dispatch(
      answerRequest,
      node("r-1").$Id,
      ENV,
      THREAD_ID,
      null,
      progress().Answers,
    );
    expect(answers.map((answer) => answer.Answers)).toEqual([
      { pick: "B-value", many: ["z", "y"], free: "no", edit: "suggested" },
    ]);
    await server.runtime.dispatch(dismissRequest, node("r-1").$Id, ENV, THREAD_ID);
    expect(answers[1]).toMatchObject({ RequestId: "r-1", Dismiss: true, Answers: null });
  });

  it("answers a message-mode question with the composer's model when it picked another instance", async () => {
    const answers: IRespondRequest[] = [];
    const server = await connect({
      commands: {
        respondRequest: (effect: IRespondRequest) => {
          answers.push(effect);
        },
      },
    });
    await server.open();
    const request = (id: string, type: string) => ({
      id,
      kind: "user_input",
      status: "pending",
      responseCapability: { type },
    });
    await server.sendThread(
      snapshotOf(
        {
          ...emptyProjection(),
          runtimeRequests: [request("by-message", "message"), request("live", "live")],
        } as never,
        1,
      ),
    );
    const question = { id: "q", header: "Q", question: "Q?", options: [] } as unknown as IQuestion;
    const answer = async (requestId: string) => {
      await server.runtime.dispatch(
        setQuestionCustomAnswer,
        server.sessionId(),
        requestId,
        question,
        "yes",
      );
      await server.runtime.dispatch(advanceQuestion, server.sessionId(), requestId, [question]);
      await settled();
    };
    await answer("by-message");
    expect(answers.at(-1)?.ModelSelection).toBeUndefined();

    const claude = {
      instanceId: "claude",
      model: "claude-haiku-5-5",
    } as unknown as IWireModelSelection;
    await server.runtime.dispatch(setModelSelection, server.sessionId(), claude);
    await answer("by-message");
    expect(answers.at(-1)?.ModelSelection).toEqual(claude);
    await answer("live");
    expect(answers.at(-1)).toMatchObject({ RequestId: "live" });
    expect(answers.at(-1)?.ModelSelection).toBeUndefined();
  });

  it("puts typed answers in the draft when Stop cancels a question, it expires or is dismissed, and drops the rest", async () => {
    const server = await connect();
    await server.open();
    const request = (id: string, status = "pending", answers?: object) => ({
      id,
      kind: "user_input",
      status,
      responseCapability: { type: "live" },
      ...(answers === undefined ? {} : { answers }),
    });
    const ids = ["cancelled", "expired", "dismissed", "resolved", "open"];
    await server.sendThread(
      snapshotOf(
        { ...emptyProjection(), runtimeRequests: ids.map((id) => request(id)) } as never,
        1,
      ),
    );
    const question = { id: "q", header: "Q", question: "Q?", options: [] } as unknown as IQuestion;
    for (const id of ids)
      await server.runtime.dispatch(
        setQuestionCustomAnswer,
        server.sessionId(),
        id,
        question,
        `typed for ${id}`,
      );
    await server.runtime.dispatch(setQuestionIndex, server.sessionId(), "cancelled", 1);
    await server.runtime.dispatch(setDraft, server.sessionId(), "draft");
    const settle = (sequence: number, id: string, status: string, answers?: object) =>
      server.sendThread({
        kind: "event",
        sequence,
        event: event("runtime-request.updated", request(id, status, answers)),
      } as IWireThreadItem);
    await settle(2, "cancelled", "cancelled");
    await settle(3, "expired", "expired");
    await settle(4, "dismissed", "resolved");
    await settle(5, "resolved", "resolved", { q: "typed for resolved" });
    const carried = "draft\n\ntyped for cancelled\n\ntyped for expired\n\ntyped for dismissed";
    expect(server.session().Draft).toBe(carried);
    expect(Object.keys(server.session().QuestionAnswers)).toEqual(["open"]);
    expect(server.session().QuestionIndex).toEqual({});

    await server.sendThread(snapshotOf(emptyProjection() as never, 6));
    expect(server.session().QuestionAnswers).toEqual({});
    expect(server.session().Draft).toBe(carried);
  });

  it("brings begun answers back after a reload, and lets go of those closed meanwhile", async () => {
    const kept: IStoredDrafts = { Drafts: new Map(), Files: new Map() };
    const request = (id: string, status = "pending", answers?: object) => ({
      id,
      kind: "user_input",
      status,
      responseCapability: { type: "live" },
      ...(answers === undefined ? {} : { answers }),
    });
    const load = async (requests: object[]) => {
      kept.Drafts = new Map(copy([...kept.Drafts]));
      const server = await connect({ stored: kept });
      await server.open();
      const before = copy(server.session().QuestionAnswers);
      await server.sendThread(
        snapshotOf({ ...emptyProjection(), runtimeRequests: requests } as never, 1),
      );
      return { server, before };
    };
    const option = (label: string) => ({ label, description: label });
    const pick = { id: "pick", header: "P", question: "P?", options: [option("a"), option("b")] };
    const type = { id: "type", header: "T", question: "T?", options: [] };
    const questions = [pick, type] as unknown as IQuestion[];

    const ids = ["open", "stopped", "answered"];
    const { server } = await load(ids.map((id) => request(id)));
    for (const id of ids) {
      const session = server.sessionId();
      await server.runtime.dispatch(toggleQuestionOption, session, id, questions, "pick", "b");
      await server.runtime.dispatch(advanceQuestion, session, id, questions);
      await server.runtime.dispatch(
        setQuestionCustomAnswer,
        session,
        id,
        questions[1]!,
        `my ${id}`,
      );
    }

    const held = {
      pick: { selectedOptionValues: ["b"] },
      type: { customAnswer: "my open" },
    };
    const again = await load([
      request("open"),
      request("stopped", "cancelled"),
      request("answered", "resolved", { type: "my answered" }),
    ]);
    expect(again.before["open"]).toMatchObject(held);
    expect(again.server.session().QuestionAnswers).toMatchObject({ open: held });
    expect(Object.keys(again.server.session().QuestionAnswers)).toEqual(["open"]);
    expect(again.server.session().QuestionIndex).toEqual({ open: 1 });
    expect(again.server.session().Draft).toBe("my stopped");

    const last = await load([request("open")]);
    expect(Object.keys(last.before)).toEqual(["open"]);
    expect(last.server.session().Draft).toBe("my stopped");
  });

  describe("files on a question's answer", () => {
    const option = (label: string) => ({ label, description: label });
    const questions = [
      { id: "one", header: "One", question: "First?", options: [option("a"), option("b")] },
      { id: "two", header: "Two", question: "Second?", options: [] },
    ] as unknown as IQuestion[];
    const request = (id: string, status = "pending", answers?: object) => ({
      id,
      kind: "user_input",
      status,
      responseCapability: { type: "live" },
      ...(answers === undefined ? {} : { answers }),
    });
    const picked = (id: string, questionId?: string, requestId = "r-1"): IPickedFile => ({
      Id: id,
      Kind: "file",
      Name: `${id}.txt`,
      MimeType: "text/plain",
      SizeBytes: 1,
      PastedText: false,
      ...(questionId === undefined
        ? {}
        : { Question: { RequestId: requestId, QuestionId: questionId } }),
    });
    const open = async (options: { stored?: IStoredDrafts; upload?: () => void } = {}) => {
      const calls: string[] = [];
      const answers: IRespondRequest[] = [];
      const server = await connect({
        ...(options.stored === undefined ? {} : { stored: options.stored }),
        commands: {
          respondRequest: (effect: IRespondRequest) => void answers.push(effect),
          delay: () => undefined,
        },
        resources: {
          methods: {
            "Composer/Files": {
              stored: (_, ids: string[]) => ids.map((id) => picked(id)),
              upload: (_, id: string) => {
                options.upload?.();
                return { type: "file", id: `up-${id}`, name: id, mimeType: "", sizeBytes: 1 };
              },
              remove: (_, id: string) => void calls.push(`remove ${id}`),
              setAside: (_, place: { QuestionId: string }) =>
                void calls.push(`set aside ${place.QuestionId}`),
            },
          },
        },
      });
      await server.open();
      const show = (...requests: object[]) =>
        server.sendThread(
          snapshotOf({ ...emptyProjection(), runtimeRequests: requests } as never, 1),
        );
      const attach = (...files: IPickedFile[]) =>
        server.runtime.dispatch(addAttachments, server.sessionId(), files, null);
      const ids = () => ({
        Message: server.session().Attachments.map((file) => file.Id),
        Question: server.session().QuestionFiles.map((file) => file.Id),
      });
      return { server, calls, answers, show, attach, ids };
    };

    it("sends them with the answers, by question, where a file alone answers one", async () => {
      const at = await open();
      await at.show(request("r-1"));
      await at.attach(picked("m"), picked("a", "one"), picked("b", "two"), picked("c", "two"));
      expect(at.ids()).toEqual({ Message: ["m"], Question: ["a", "b", "c"] });
      const advance = (blocked: string[] = []) =>
        at.server.runtime.dispatch(
          advanceQuestion,
          at.server.sessionId(),
          "r-1",
          questions,
          blocked,
        );
      await advance(["one"]);
      expect(at.server.session().QuestionIndex["r-1"]).toBeUndefined();
      await advance();
      expect(at.server.session().QuestionIndex["r-1"]).toBe(1);
      await advance(["two"]);
      await settled();
      expect(at.answers).toEqual([]);
      await advance();
      await settled();
      expect(at.answers).toHaveLength(1);
      expect(at.answers[0]!.Answers).toEqual({ one: "", two: "" });
      const sent = Object.entries(at.answers[0]!.Attachments!).map(([id, files]) => [
        id,
        files.map((file) => file.id),
      ]);
      expect(sent).toEqual([
        ["one", ["up-a"]],
        ["two", ["up-b", "up-c"]],
      ]);
    });

    it("keeps the answer and says why when one can't be uploaded", async () => {
      const at = await open({
        upload: () => {
          throw serverFailure("No room on the server.");
        },
      });
      await at.show(request("r-1"));
      await at.attach(picked("b", "two"));
      const only = [questions[1]!];
      await at.server.runtime.dispatch(advanceQuestion, at.server.sessionId(), "r-1", only);
      await settled();
      expect(at.answers).toEqual([]);
      expect(at.server.session().AttachmentError).toBe("No room on the server.");
      expect(at.ids().Question).toEqual(["b"]);
    });

    it("an option gives them to the message, and isn't taken when they don't fit there", async () => {
      const at = await open();
      await at.show(request("r-1"));
      await at.attach(picked("a", "one"), picked("b", "two"));
      const pick = (preparing: number) =>
        at.server.runtime.dispatch(
          toggleQuestionOption,
          at.server.sessionId(),
          "r-1",
          questions,
          "one",
          "a",
          Array.from({ length: preparing }, (_, index) => ({ Id: `${index}`, Name: "shot" })),
        );
      await pick(PROVIDER_SEND_TURN_MAX_ATTACHMENTS);
      expect(at.server.session().QuestionAnswers).toEqual({});
      expect(at.ids()).toEqual({ Message: [], Question: ["a", "b"] });
      await pick(0);
      expect(at.server.session().QuestionAnswers["r-1"]!["one"]!.selectedOptionValues).toEqual([
        "a",
      ]);
      expect(at.ids()).toEqual({ Message: ["a"], Question: ["b"] });
      expect(at.server.session().Attachments[0]!.Question).toBeUndefined();
      expect(at.calls).toEqual(["set aside one"]);
    });

    it("come back after a reload; a question closed unanswered leaves its own to the message", async () => {
      const stored: IStoredDrafts = { Drafts: new Map(), Files: new Map() };
      const ids = ["r-1", "stopped", "answered"];
      const first = await open({ stored });
      await first.show(...ids.map((id) => request(id)));
      await first.attach(picked("m"), ...ids.map((id) => picked(`of-${id}`, "two", id)));
      await settled();
      stored.Files = new Map(copy([...stored.Files]));

      const again = await open({ stored });
      expect(again.ids()).toEqual({
        Message: ["m"],
        Question: ["of-r-1", "of-stopped", "of-answered"],
      });
      await again.show(
        request("r-1"),
        request("stopped", "cancelled"),
        request("answered", "resolved", { two: "" }),
      );
      await settled();
      expect(again.ids()).toEqual({ Message: ["m", "of-stopped"], Question: ["of-r-1"] });
      expect(again.calls).toEqual(["remove of-answered", "set aside two"]);

      await again.attach(picked("late", "two", "stopped"));
      expect(again.ids().Message).toEqual(["m", "of-stopped", "late"]);
    });
  });

  it("keeps a pending request's id stable when an unrelated row arrives", async () => {
    const server = await connect();
    await server.open();
    await server.sendThread(
      snapshotOf(
        {
          ...emptyProjection(),
          runtimeRequests: [{ id: "r-1", kind: "command", status: "pending" }],
          turnItems: [requestItem("r-1")],
        } as never,
        1,
      ),
    );
    expect(pendingOf(server)).toEqual(["r-1"]);
    await server.sendThread({
      kind: "event",
      sequence: 2,
      event: event("turn-item.updated", commandItem("other", "run-1", 2)),
    } as IWireThreadItem);
    expect(pendingOf(server)).toEqual(["r-1"]);
  });
});

describe("work started by events", () => {
  it("a single-select pick moves to the next question after a beat, and answers on the last", async () => {
    const waits: Array<() => void> = [];
    const answers: IRespondRequest[] = [];
    const server = await connect({
      commands: {
        delay: () => new Promise<void>((resolve) => waits.push(resolve)),
        respondRequest: (effect: IRespondRequest) => {
          answers.push(effect);
        },
      },
    });
    await server.open();
    await server.sendThread(
      snapshotOf(
        {
          ...emptyProjection(),
          runtimeRequests: [
            {
              id: "r-1",
              kind: "user_input",
              status: "pending",
              responseCapability: { type: "live" },
            },
          ],
        } as never,
        1,
      ),
    );
    const option = (label: string) => ({ label, description: label });
    const questions = [
      { id: "one", header: "One", question: "First?", options: [option("a"), option("b")] },
      { id: "two", header: "Two", question: "Second?", options: [option("c")] },
    ] as unknown as IQuestion[];
    const choose = async (questionId: string, value: string) => {
      void server.runtime.dispatch(
        chooseQuestionOption,
        server.sessionId(),
        "r-1",
        questions,
        questionId,
        value,
      );
      await settled();
    };
    const wake = async () => {
      for (const resolve of waits.splice(0)) resolve();
      await settled();
    };
    const index = () => server.session().QuestionIndex["r-1"] ?? 0;

    await choose("one", "a");
    await choose("one", "b");
    expect(index()).toBe(0);
    await wake();
    expect(index()).toBe(1);

    await choose("two", "c");
    await wake();
    expect(answers.map((answer) => answer.Answers)).toEqual([{ one: "b", two: "c" }]);
  });
});
