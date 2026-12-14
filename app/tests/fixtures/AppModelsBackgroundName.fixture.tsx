// A background model with nothing of its own but its name (and what the endpoint said of its efforts).
import { mountApp } from "./appHarness";

mountApp({ settings: "models", setup: (daemon) => daemon.setSlot("background", { id: "example-reasoner", efforts: ["low", "medium", "high", "xhigh", "max", "ultra"] }) });
