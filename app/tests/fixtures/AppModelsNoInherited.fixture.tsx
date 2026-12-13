// A daemon from before `inherited`, with a background model of its own name.
import { mountApp } from "./appHarness";

mountApp({
  settings: "models",
  setup: (daemon) => {
    daemon.state.noInherited = true;
    daemon.setSlot("background", { id: "example-small", efforts: [] });
  },
});
