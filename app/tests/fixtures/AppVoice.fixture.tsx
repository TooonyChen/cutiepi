// The conversation with the fake microphone, and controls for the microphone and the daemon's voice answers.
import { mountApp, voiceControls } from "./appHarness";

mountApp({ microphone: true, controls: voiceControls });
