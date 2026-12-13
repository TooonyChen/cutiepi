// Settings > Connectors on the fake daemon: a mailbox signed in, a calendar that needs a
// sign-in, a local program that failed and one turned off; the Gmail presets; gh logged in.
import { mountApp } from "./appHarness";

mountApp({ settings: "connectors" });
