// A daemon from before follow-ups: their routes answer 404.
import { mountApp } from "./appHarness";

mountApp({ page: "activity", setup: (daemon) => (daemon.state.noFollowups = true) });
