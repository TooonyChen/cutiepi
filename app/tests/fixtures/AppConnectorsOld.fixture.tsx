// The settings on a daemon from before connectors: no section.
import { mountApp } from "./appHarness";

mountApp({ settings: "general", setup: (daemon) => (daemon.state.noConnectors = true) });
