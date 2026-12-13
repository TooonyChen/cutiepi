// A follow-up's page on a daemon from before `checking`: only the app's own turn after 现在检查.
import { followupControls, mountApp } from "./appHarness";

mountApp({ page: "activity", followup: "f2", controls: followupControls, setup: (daemon) => (daemon.state.noChecking = true) });
