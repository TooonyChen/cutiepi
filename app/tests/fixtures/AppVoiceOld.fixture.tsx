// A daemon from before speech to text, with a microphone on the device.
import { mountApp } from "./appHarness";

mountApp({ microphone: true, setup: (daemon) => (daemon.state.noVoice = true) });
