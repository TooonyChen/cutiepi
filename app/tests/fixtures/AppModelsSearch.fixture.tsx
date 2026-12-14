// Settings > Models with a main model named for the search test's outcome: `searching-model`
// unless the test's storage names another under "test.model".
import { Storage } from "nsh";
import { mountApp } from "./appHarness";

const model = (await Storage.getItem("test.model")) ?? "searching-model";
mountApp({ settings: "models", setup: (daemon) => (daemon.settings.models.main.id = model) });
