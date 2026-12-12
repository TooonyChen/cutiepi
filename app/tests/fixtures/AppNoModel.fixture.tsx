// A daemon started with no model: the conversation's not-ready state, and the daemon's one
// answer to a message sent meanwhile.
import { mountApp } from "./appHarness";

mountApp({
  setup: (daemon) => {
    daemon.clearModel();
    daemon.history.push({
      id: daemon.history.length + 1,
      at: new Date().toISOString(),
      role: "error",
      text: "No model is configured yet, so there is nobody to answer. Choose a model in the app's settings; the next message will reach it.",
    });
  },
});
