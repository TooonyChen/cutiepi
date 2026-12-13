// Speech to text on the daemon, but not set up: no key for Qwen.
import { mountApp } from "./appHarness";

mountApp({
  microphone: true,
  setup: (daemon) => {
    daemon.secrets.voice = null;
    const voice = daemon.settings.voice;
    if (voice) {
      voice.apiKeySet = false;
      voice.ready = false;
    }
  },
});
