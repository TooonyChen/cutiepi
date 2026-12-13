// The app opened on a subtask's page (t7, the second of the parent task t5).
import { mountApp, subtaskControls } from "./appHarness";

mountApp({ task: "t7", setup: (daemon) => daemon.addParentTask(), controls: subtaskControls });
