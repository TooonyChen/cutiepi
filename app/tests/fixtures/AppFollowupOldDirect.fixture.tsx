// A follow-up's page opened on a daemon from before follow-ups.
import { mountApp } from "./appHarness";

mountApp({ page: "activity", followup: "f1", setup: (daemon) => (daemon.state.noFollowups = true) });
