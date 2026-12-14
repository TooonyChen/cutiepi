// A task's page with the fake microphone.
import { mountApp, voiceControls } from "./appHarness";

mountApp({ task: "t4", microphone: true, setup: (daemon) => daemon.addLongTask(), controls: voiceControls });
