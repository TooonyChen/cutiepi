// A daemon from before endpoint search: no `webSearch` on the models, and the search test answers 404.
import { mountApp } from "./appHarness";

mountApp({ settings: "models", setup: (daemon) => (daemon.state.noWebSearch = true) });
