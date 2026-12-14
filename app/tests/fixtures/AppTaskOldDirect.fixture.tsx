// The app opened on a task's page with a daemon from before task conversations.
import { mountApp } from "./appHarness";

mountApp({ task: "t1", setup: (daemon) => (daemon.state.noTaskPages = true) });
