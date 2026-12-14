// Speech to text in a composer, shared by the conversation and the task page: the PromptBar's
// own dictation button (Beautiful UI) starts and stops a recording, a row above the composer
// says it is recording (Beautiful UI's LoadingState with the time) or transcribing, with a
// Cancel button (Beautiful UI's Button), and the text goes into the field for the person to
// read and send. What went wrong is a Toast in the app's words. While speech to text is not
// set up on the daemon, the button opens 设置 > 语音 instead; on a daemon or a platform
// without it, there is no button. Where the browser keeps the microphone from the page because
// it was not loaded over https or from localhost, the button stays and says so when pressed.

import type { JSX } from "nsh";
import { View, cleanup } from "nsh";
import { Button } from "../components/Button";
import { LoadingState } from "../components/LoadingState";
import { toast } from "../components/ui/toast";
import type { Store } from "../data/store";
import type { VoiceFailure, VoiceListener } from "../data/voice";
import { s } from "../strings";

/** The words of a failure, in the app's language: the recorder's, or the daemon's refusal by its `code`. */
export function voiceFailureText(failure: VoiceFailure): string {
  if (failure.kind === "refused") return s.voiceRefusedFor(failure.code, failure.reason);
  if (failure.kind === "denied") return s.voiceDenied;
  if (failure.kind === "no_device") return s.voiceNoDevice;
  return s.voiceUnsupported;
}

/** The text added to what is typed: after it, with a space between when needed. */
export function withDictated(draft: string, text: string): string {
  if (!draft) return text;
  return /\s$/.test(draft) ? `${draft}${text}` : `${draft} ${text}`;
}

export function composerVoice(props: {
  store: Store;
  draft: () => string;
  setDraft: (text: string) => void;
  /** Capture a task's draft and question before opening the mic. Return false if the text was not inserted. */
  captureInsertion?: () => (text: string) => boolean;
  /** Only a stable draft can show/cancel its already stopped dictation after remount. */
  transcriptionScope?: object;
  /** Puts the keyboard focus back in the field. */
  focus: () => void;
  /** Opens 设置 > 语音, for a daemon where speech to text is not set up. */
  openSettings?: () => void;
}) {
  const voice = props.store.voice;
  let owner: VoiceListener | undefined;
  const scope = props.transcriptionScope;
  const ownsRun = () => owner !== undefined && voice.owns(owner);
  const busy = () => voice.phase() !== "idle" && (ownsRun() || (scope !== undefined && voice.ownsTranscription(scope)));
  const shown = () => voice.blocked() || (voice.available() && (voice.phase() === "idle" || ownsRun()) && (voice.ready() || !!props.openSettings));
  const cancelVisible = () => {
    if (owner && voice.owns(owner)) voice.cancel(owner);
    else if (scope !== undefined) voice.cancelTranscription(scope);
  };
  cleanup(() => {
    // Leaving the composer must not keep an invisible microphone recording. An
    // already stopped dictation may finish without the composer (chat keeps its draft).
    const phase = voice.phase();
    if (owner && (phase === "starting" || phase === "recording")) voice.cancel(owner);
  });

  const toggle = () => {
    if (voice.blocked()) {
      // Nothing to set up on the daemon: the page's address is what keeps the microphone away.
      toast(s.voiceNeedsSecure, { id: "voice", testID: "voice-note" });
      return;
    }
    if (!voice.ready()) {
      props.openSettings?.();
      return;
    }
    const phase = voice.phase();
    if (phase === "recording") {
      if (owner) void voice.stop(owner);
      return;
    }
    if (phase !== "idle") return;
    const insert = props.captureInsertion?.();
    owner = {
      ...(scope === undefined ? {} : { transcriptionScope: scope }),
      onText: (text) => {
        if (!text) {
          toast(s.voiceNothingHeard, { id: "voice", testID: "voice-note" });
          return;
        }
        if (insert) {
          if (!insert(text)) return;
        } else props.setDraft(withDictated(props.draft(), text));
        props.focus();
      },
      onFailure: (failure) => toast.error(voiceFailureText(failure), { id: "voice", testID: "voice-note" }),
      onLimit: () => toast(s.voiceLimit, { id: "voice-limit", testID: "voice-limit" }),
    };
    void voice.start(owner);
  };

  /** The row above the composer while it records or transcribes. */
  const status = (): JSX.Element => (
    <If when={busy()}>
      <View class="flex-row items-center justify-between gap-3 px-1" testID="voice-status">
        <If when={voice.phase() === "transcribing"} else={<LoadingState label={s.voiceRecording} elapsed={voice.seconds()} />}>
          <LoadingState label={s.voiceTranscribing} />
        </If>
        <Button variant="quiet" size="xs" label={s.cancel} onPress={cancelVisible} testID="voice-cancel" />
      </View>
    </If>
  );

  return {
    /** The PromptBar props for its dictation button. */
    bar: () => ({
      hideDictation: !shown(),
      listening: voice.phase() === "recording" && ownsRun(),
      onDictationToggle: toggle,
      labels: { listening: s.voiceListening, dictate: voice.blocked() ? s.voiceNeedsSecureLabel : voice.ready() ? s.voiceDictate : s.voiceSetUp, stopDictating: s.voiceStop },
    }),
    status,
  };
}
