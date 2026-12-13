// The settings on daemons from before skills (no section) and before the skills index (no authors).
import { mountApp } from "./appHarness";

mountApp({ settings: "general", setup: (daemon) => (daemon.state.noSkills = true) });
