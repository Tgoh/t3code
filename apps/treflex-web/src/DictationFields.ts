import { resolveTranscriptCommit } from "@t3tools/client-runtime/voice-input";
import {
  action,
  type ActionGenerator,
  getData,
  handOff,
  select,
  type SelectorGenerator,
} from "treflex";

import { cancelDictation, type IFieldSubmit, recording, startDictation } from "./Dictation";
import { finishDiffNote, writeDiffNote } from "./DiffNotes";
import type { IEnvironment } from "./Environment";
import { finishNote, writeNote } from "./FileNotes";
import type { IDictationField, ITranscript } from "./Infrastructure/dictation";
import { pendingQuestionIds, requestItems } from "./OpenThread";
import { type IQuestion, seededDrafts } from "./questions";
import { diffOf } from "./RightPanel";
import {
  advanceQuestion,
  filePanels,
  type IThreadSession,
  setQuestionCustomAnswer,
  setQuestionIndex,
} from "./ThreadSession";

type IAnswerField = Extract<IDictationField, { Kind: "answer" }>;

const noted = (session: IThreadSession, noteId: string) =>
  filePanels(session).find((panel) => panel.Note?.Id === noteId);

const notedDiff = (session: IThreadSession, noteId: string) => {
  const panel = diffOf(session.Panels.Right);
  return panel?.Note?.Record.contextId === noteId ? panel : null;
};

/** The request's questions, while it still waits for its answers. */
const pendingQuestions = (requestId: string) =>
  function* pendingQuestions(draft: IThreadSession): SelectorGenerator<ReadonlyArray<IQuestion>> {
    const open = (yield* getData(draft, "Replica"))?.OpenThreads[draft.ThreadId];
    if (open === undefined || !(yield* select(pendingQuestionIds, open)).includes(requestId))
      return [];
    const item = (yield* select(requestItems, open))[requestId];
    return item?.type === "user_input_request" ? item.questions : [];
  };

const answerable = ({ RequestId, QuestionId }: IAnswerField) =>
  function* answerable(
    draft: IThreadSession,
  ): SelectorGenerator<{ Question: IQuestion; Questions: ReadonlyArray<IQuestion> } | null> {
    const questions = yield* pendingQuestions(RequestId)(draft);
    const question = questions.find(({ id }) => id === QuestionId);
    return question === undefined || question.allowCustomAnswer === false
      ? null
      : { Question: question, Questions: questions };
  };

/** What's in a field that's dictated into; null once it's gone. */
export const fieldText = (field: IDictationField) =>
  function* fieldText(draft: IThreadSession): SelectorGenerator<string | null> {
    switch (field.Kind) {
      case "answer": {
        const held = yield* answerable(field)(draft);
        if (held === null) return null;
        const drafts = seededDrafts(held.Questions, draft.QuestionAnswers[field.RequestId]);
        return drafts[field.QuestionId]?.customAnswer ?? "";
      }
      case "diffNote":
        return notedDiff(draft, field.NoteId)?.Note?.Text ?? null;
      case "fileNote":
        return noted(draft, field.NoteId)?.Note?.Text ?? null;
    }
  };

/** Goes to the question whose answer is being dictated, if it's still asked. */
export const showDictatedQuestion = action(function* showDictatedQuestion(
  draft: IEnvironment,
): ActionGenerator {
  const { ThreadId, Field } = yield* select(recording, draft.Local.Dictation);
  if (ThreadId === null || Field?.Kind !== "answer") return;
  const { RequestId, QuestionId } = Field;
  const session = draft.Local.ThreadSessions[ThreadId];
  if (session === undefined) return;
  const questions = yield* select(pendingQuestions(RequestId), session);
  const at = questions.findIndex(({ id }) => id === QuestionId);
  if (at !== -1) yield* handOff(setQuestionIndex(session, RequestId, at));
});

/** Transcribes a failed recording again, or records again, for a draft that isn't on screen. */
export const retryDictation = action(function* retryDictation(
  draft: IEnvironment,
): ActionGenerator {
  const { ThreadId, Field } = yield* select(recording, draft.Local.Dictation);
  const session = ThreadId === null ? undefined : draft.Local.ThreadSessions[ThreadId];
  if (session === undefined) return;
  const text = Field === null ? session.Draft : yield* select(fieldText(Field), session);
  if (text === null) {
    yield* handOff(cancelDictation(draft.Local.Dictation));
    return;
  }
  const at = { Text: text, Start: text.length, End: text.length };
  yield* handOff(startDictation(draft, session.ThreadId, at, Field && { ...Field }));
});

/** Puts a transcript in its field, then submits the field if that was waiting for it. */
export const applyFieldTranscript = action(
  function* applyFieldTranscript(
    draft: IThreadSession,
    field: IDictationField,
    { Captured, Transcript, Locale }: ITranscript,
    submit: IFieldSubmit | null,
  ): ActionGenerator {
    const held = yield* select(fieldText(field), draft);
    if (held === null) return;
    const ownerKey = "field";
    const landed = resolveTranscriptCommit(
      { ownerKey, text: Captured.Text, selection: { start: Captured.Start, end: Captured.End } },
      { ownerKey, text: held, selection: { start: held.length, end: held.length } },
      Transcript,
      Locale,
    );
    if (landed.kind !== "commit") return;
    if (field.Kind === "answer") {
      const asked = yield* select(answerable(field), draft);
      if (asked === null) return;
      yield* setQuestionCustomAnswer(draft, field.RequestId, asked.Question, landed.text);
      const shown = asked.Questions[draft.QuestionIndex[field.RequestId] ?? 0];
      if (submit?.Kind === "answer" && shown?.id === field.QuestionId)
        yield* advanceQuestion(draft, field.RequestId, asked.Questions, submit.BlockedIds);
    } else if (field.Kind === "diffNote") {
      const panel = notedDiff(draft, field.NoteId);
      if (panel === null) return;
      yield* writeDiffNote(panel, landed.text);
      if (submit?.Kind === "diffNote") yield* finishDiffNote(draft, submit.Record, landed.text);
    } else {
      const panel = noted(draft, field.NoteId);
      if (panel === undefined) return;
      yield* writeNote(draft, panel.$Id, landed.text);
      if (submit?.Kind === "fileNote")
        yield* finishNote(draft, panel.$Id, landed.text.trim(), submit.Contents);
    }
  },
  { redactArgs: true },
);
