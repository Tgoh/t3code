import { createVoiceRecordingStore } from "@t3tools/client-runtime/voice-input/recording-store";

import { readStoredComposerDrafts, useComposerDraftStore } from "../composerDraftStore";
import { usePromptStashStore } from "../promptStashStore";

function referencedRecordingNames(): Set<string> {
  const names = new Set<string>();
  for (const draft of Object.values(useComposerDraftStore.getState().draftsByThreadKey)) {
    for (const file of draft.files) names.add(file.name);
  }
  // Other tabs' drafts reach this tab only through storage.
  for (const draft of readStoredComposerDrafts()) {
    for (const file of draft.files ?? []) names.add(file.name);
  }
  for (const entry of usePromptStashStore.getState().entries) {
    for (const file of entry.files ?? []) names.add(file.name);
  }
  return names;
}

const store = createVoiceRecordingStore(referencedRecordingNames);

export const saveVoiceRecording = (file: File): void => store.save(file, Date.now());
export const readVoiceRecording = store.read;
export const forgetVoiceRecording = store.forget;
