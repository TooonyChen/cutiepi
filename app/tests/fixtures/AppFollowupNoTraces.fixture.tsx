// A daemon from the first round of follow-ups: no check numbers, no records of what a check did, no back-off.
import { mountApp } from "./appHarness";

mountApp({ page: "activity", followup: "f1", setup: (daemon) => (daemon.state.noTraces = true) });
