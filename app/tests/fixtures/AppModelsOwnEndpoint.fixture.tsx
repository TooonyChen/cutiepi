// Follow-up checks on a model of their own, on another endpoint with its own key.
import { mountApp } from "./appHarness";

mountApp({
  settings: "models",
  setup: (daemon) => daemon.setSlot("checker", { id: "cheap-model", baseUrl: "https://cheap.example.test/v1", efforts: null }, "made-up-checker-key"),
});
