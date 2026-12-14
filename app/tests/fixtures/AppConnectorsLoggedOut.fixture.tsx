// Settings > Connectors with gh installed but nobody logged in.
import { mountApp } from "./appHarness";

mountApp({ settings: "connectors", setup: (daemon) => (daemon.state.githubLoggedOut = true) });
