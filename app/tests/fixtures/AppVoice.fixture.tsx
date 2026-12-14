// The conversation with the fake microphone, and controls for the microphone and the daemon's voice answers.
import { mountApp, voiceControls } from "./appHarness";

let releaseTranscript: (() => void) | undefined;
mountApp({
  microphone: true,
  controls: {
    ...voiceControls,
    "hold-transcript": (daemon) => {
      daemon.state.transcriptionGate = new Promise<void>((resolve) => { releaseTranscript = resolve; });
    },
    "release-transcript": (daemon) => {
      releaseTranscript?.();
      releaseTranscript = undefined;
      delete daemon.state.transcriptionGate;
    },
  },
});
