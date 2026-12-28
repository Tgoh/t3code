import { Show } from "solid-js";
import { useDispatch, useEntity, useProvider, useSelect } from "treflex-solid";

import { dictationTakesEscape } from "./composerFocusRedirect";
import Dictation, {
  cancelDictation,
  dictationBusy,
  type IFieldSubmit,
  type IRecording,
  recording,
  recordsInto,
  startDictation,
  stopDictation,
  submitAfterDictation,
} from "./Dictation";
import { DictationPill, MicButton } from "./DictationControls";
import { useDictationKeys, useShowsDraft } from "./dictationPresence";
import Environment from "./Environment";
import {
  canCaptureVoice,
  draftOwner,
  type IDictationDraft,
  type IDictationField,
} from "./Infrastructure/dictation";
import { useNavigation } from "./navigation";
import { useOverlays } from "./overlays";
import ThreadSession from "./ThreadSession";

/** Dictating into a text field outside the message box. */
export interface IFieldVoice {
  /** The field's draft, from `draftOwner`. */
  owner: () => string | null;
  /** This field's recording or its error; null while there's neither. */
  held: () => IRecording | null;
  /** It's recording or transcribing, so the field takes no typing. */
  busy: () => boolean;
  offered: () => boolean;
  /** Another draft has the microphone. */
  elsewhere: () => boolean;
  start: (text: IDictationDraft) => void;
  stop: () => void;
  /** Ends this field's recording, or clears its error. */
  forget: () => void;
  submit: (submit: IFieldSubmit) => void;
}

// Follows useTextFieldSpeech in apps/web/src/speech/useTextFieldSpeech.tsx. The mic stays hidden
// until a destination is picked, since picking one leaves the page the field is on.
export function useFieldVoice(field: () => IDictationField | null): IFieldVoice {
  const environment = useProvider(Environment);
  const environmentState = useEntity(environment);
  const session = useProvider(ThreadSession);
  const sessionState = useEntity(session);
  const dictation = useProvider(Dictation);
  const current = useSelect(recording, dictation);
  const dispatch = useDispatch();
  const threadId = () => sessionState().ThreadId;
  const held = () => {
    const at = field();
    return at !== null && recordsInto(current(), threadId(), at) ? current() : null;
  };
  const busy = () => held() !== null && dictationBusy(current().Phase);
  return {
    owner: () => {
      const at = field();
      return at && draftOwner(threadId(), at);
    },
    held,
    busy,
    offered: () =>
      canCaptureVoice() &&
      environmentState().Local.Preferences.VoiceDestination === "server" &&
      environmentState().Replica.Config?.environment.capabilities.voiceTranscription === true,
    elsewhere: () => held() === null && dictationBusy(current().Phase),
    start: (text) => void dispatch(startDictation, environment, threadId(), text, field()),
    stop: () => void dispatch(stopDictation, dictation),
    forget: () => {
      if (held() !== null) void dispatch(cancelDictation, dictation);
    },
    submit: (submit) => {
      const at = field();
      if (at !== null) void dispatch(submitAfterDictation, dictation, threadId(), at, submit);
    },
  };
}

/** The mic beside a text field's buttons, and the recording in its place while there is one. */
export function FieldDictation(props: { voice: IFieldVoice; box: () => HTMLTextAreaElement }) {
  const navigation = useNavigation();
  const overlays = useOverlays();
  useShowsDraft(() => props.voice.owner());
  const start = () => {
    const { value, selectionStart, selectionEnd } = props.box();
    props.voice.start({ Text: value, Start: selectionStart, End: selectionEnd });
  };
  useDictationKeys(
    () => {
      const { voice } = props;
      if (voice.busy()) voice.stop();
      else if (voice.offered() && !voice.elsewhere() && document.activeElement === props.box())
        start();
    },
    (event, composingIn) => {
      if (!props.voice.busy() || !dictationTakesEscape(event, overlays.open(), composingIn)) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      props.voice.forget();
    },
  );
  return (
    <Show
      when={props.voice.held()}
      fallback={
        <Show when={props.voice.offered()}>
          <MicButton
            compact
            attaches={false}
            shortcut={navigation.shortcut("composer.dictation")}
            disabled={props.voice.elsewhere()}
            onStart={start}
          />
        </Show>
      }
    >
      {(held) => <DictationPill compact dictation={held()} onRetry={start} />}
    </Show>
  );
}
