// Settings > Models with a background model of its own (its name and limits), while the main model's web search is on.
import { mountApp } from "./appHarness";

mountApp({
  settings: "models",
  setup: (daemon) => {
    daemon.settings.models.main.webSearch = "endpoint";
    daemon.setSlot("background", { id: "example-small", contextWindow: 64000, maxTokens: 4096, efforts: [] });
  },
});
