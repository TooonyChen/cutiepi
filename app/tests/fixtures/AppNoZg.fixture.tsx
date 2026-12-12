// zg could not be run, so the daemon lists no search models.
import { mountApp } from "./appHarness";

mountApp({ settings: "models", setup: (daemon) => (daemon.settings.search.available = []) });
