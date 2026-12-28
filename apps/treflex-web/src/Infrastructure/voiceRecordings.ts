import { createVoiceRecordingStore } from "@t3tools/client-runtime/voice-input/recording-store";

import { everyDraftsFiles } from "./draftMemory";
import { readStash } from "./stashMemory";

// Follows referencedRecordingNames in apps/web/src/lib/voiceRecordingStore.ts.
/** The bytes of recordings not sent yet, which outlast the server's copy. */
export const voiceRecordings = createVoiceRecordingStore(
  () =>
    new Set(
      [...everyDraftsFiles(), ...readStash().flatMap((entry) => entry.Files)].map(
        (file) => file.Name,
      ),
    ),
);
