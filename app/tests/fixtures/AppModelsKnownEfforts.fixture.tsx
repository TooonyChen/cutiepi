// The saved main model has efforts the endpoint listed earlier, kept by the daemon.
import { mountApp } from "./appHarness";

mountApp({
  settings: "models",
  setup: (daemon) => {
    daemon.settings.models.main.efforts = ["low", "high", "ultra", "persistent"];
    daemon.settings.models.main.effort = "ultra";
  },
});
