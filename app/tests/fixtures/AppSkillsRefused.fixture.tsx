// Settings > Skills on a daemon that refuses every delete as outside the skills folder.
import { mountApp } from "./appHarness";

mountApp({ settings: "skills", setup: (daemon) => (daemon.state.refuseSkill = "outside") });
