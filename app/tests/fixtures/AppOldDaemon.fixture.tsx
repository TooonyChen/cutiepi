// A daemon too old to have settings: /settings answers 404.
import { mountApp } from "./appHarness";

mountApp({ settings: "models", setup: (daemon) => (daemon.state.noSettings = true) });
