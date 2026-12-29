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
  startsUnasked,
  stopDictation,
  submitAfterDictation,
  transcribes,
} from "./Dictation";
import { DictationPill, MicButton } from "./DictationControls";
import { useDictationKeys, useShowsDraft } from "./dictationPresence";
import Environment from "./Environment";
import {
  canCaptureVoice,
  draftOwner,
  type IDictationDraft,
  type IDictationField,
  type IPanelField,
  type IThreadField,
  NO_THREAD,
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

/** Dictates into a field of the thread on screen. */
export function useFieldVoice(field: () => IThreadField | null): IFieldVoice {
  const session = useProvider(ThreadSession);
  const sessionState = useEntity(session);
  return useVoice(() => sessionState().ThreadId, field);
}

/** Dictates into a comment box on an issue or a pull request, in a thread or out of one. */
export const usePanelVoice = (field: () => IPanelField | null): IFieldVoice =>
  useVoice(() => NO_THREAD, field);

// Follows useTextFieldSpeech in apps/web/src/speech/useTextFieldSpeech.tsx. The mic stays hidden
// where a press would open Voice settings, which leaves the page the field is on.
function useVoice(threadId: () => string, field: () => IDictationField | null): IFieldVoice {
  const environment = useProvider(Environment);
  const environmentState = useEntity(environment);
  const can = useSelect(transcribes, environment);
  const unasked = useSelect(startsUnasked, environment);
  const dictation = useProvider(Dictation);
  const current = useSelect(recording, dictation);
  const dispatch = useDispatch();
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
      can() &&
      (environmentState().Local.Preferences.VoiceDestination !== null || unasked()),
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

/** Sends what a comment box holds, or once what's being said is in it. */
export function sendDictated(voice: IFieldVoice, submit: IFieldSubmit, send: () => void): void {
  if (voice.busy()) {
    voice.submit(submit);
    return;
  }
  voice.forget();
  send();
}

/** Whether a comment box has something to send, or will once what's being said is in it. */
export const hasWords = (voice: IFieldVoice, written: boolean): boolean =>
  voice.busy() ? voice.held()?.Phase !== "preparing" : written;

/** Ends the recording at an Escape, before that closes what the comment box is in. */
export function forgetOnEscape(voice: IFieldVoice, event: KeyboardEvent): boolean {
  if (event.key !== "Escape" || event.isComposing || event.keyCode === 229) return false;
  if (voice.held() === null) return false;
  event.preventDefault();
  event.stopPropagation();
  voice.forget();
  return true;
}

/** The mic beside a text field's buttons, and the recording in its place while there is one. */
export function FieldDictation(props: {
  voice: IFieldVoice;
  box: () => HTMLTextAreaElement;
  /** What's written is being sent, so there's nothing to add to. */
  disabled?: boolean;
}) {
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
      else if (
        voice.offered() &&
        !voice.elsewhere() &&
        props.disabled !== true &&
        document.activeElement === props.box()
      )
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
            disabled={props.voice.elsewhere() || props.disabled === true}
            onStart={start}
          />
        </Show>
      }
    >
      {(held) => <DictationPill compact dictation={held()} onRetry={start} />}
    </Show>
  );
}
