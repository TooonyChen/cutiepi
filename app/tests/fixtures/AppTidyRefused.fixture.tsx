import { mountApp } from "./appHarness";

mountApp({ setup: (daemon) => (daemon.state.refuseNewSession = "tasks_running") });
