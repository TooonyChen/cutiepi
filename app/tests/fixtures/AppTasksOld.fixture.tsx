// A daemon from before task conversations: their routes answer 404.
import { mountApp } from "./appHarness";

mountApp({ setup: (daemon) => (daemon.state.noTaskPages = true) });
