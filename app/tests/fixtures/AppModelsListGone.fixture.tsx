// A daemon that knows efforts but answers 404 to the model list.
import { mountApp } from "./appHarness";

mountApp({ settings: "models", setup: (daemon) => (daemon.state.listGone = true) });
