// The settings change elsewhere a moment after the window opens: another client binds the
// chat Ada and changes the quiet hours, and the daemon sends the `settings` event.
import { mountApp } from "./appHarness";

mountApp({
  settings: "channels",
  setup: (daemon) => {
    setTimeout(
      () =>
        daemon.changeSettings((view) => {
          view.telegram.chatId = 4242;
          view.telegram.waiting = [];
          view.quietHours = "22:30-07:00";
        }),
      1500,
    );
  },
});
