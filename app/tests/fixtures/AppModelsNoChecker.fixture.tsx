// A daemon from before the checker model: no `models.checker`.
import { mountApp } from "./appHarness";

mountApp({ settings: "models", setup: (daemon) => (daemon.state.noChecker = true) });
