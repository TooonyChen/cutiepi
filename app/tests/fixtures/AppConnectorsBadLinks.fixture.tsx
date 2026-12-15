// Settings > Connectors on a daemon whose sign-in address and preset guide are not web addresses.
import { mountApp } from "./appHarness";

mountApp({ settings: "connectors", setup: (daemon) => (daemon.state.badLinks = true) });
