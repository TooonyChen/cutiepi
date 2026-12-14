import { mountApp } from "./appHarness";

mountApp({ setup: (daemon) => (daemon.state.refuseNewSession = "task_starting") });
