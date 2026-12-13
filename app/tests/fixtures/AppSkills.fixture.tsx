// Settings > Skills on the fake daemon: three skills (written by the assistant, added by the
// person with a script and a binary file, bundled) and a problem. A moment after the window
// opens a task writes another skill, and the daemon sends the `skills` event.
import { mountApp } from "./appHarness";

mountApp({
  settings: "skills",
  setup: (daemon) => {
    setTimeout(() => daemon.addSkill("travel-booking", "Book trains the way the person likes."), 1500);
  },
});
