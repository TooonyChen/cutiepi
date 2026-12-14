// Settings > Skills on a daemon from before the skills index: no `author`, changes or history.
import { mountApp } from "./appHarness";

mountApp({ settings: "skills", setup: (daemon) => (daemon.state.noSkillAuthors = true) });
