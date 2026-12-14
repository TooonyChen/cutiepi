// Settings > Skills on a daemon with none.
import { mountApp } from "./appHarness";

mountApp({ settings: "skills", setup: (daemon) => daemon.clearSkills() });
