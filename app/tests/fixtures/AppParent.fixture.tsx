// The app opened on the parent task's page (t5), with its three subtasks.
import { mountApp, subtaskControls } from "./appHarness";

mountApp({ task: "t5", setup: (daemon) => daemon.addParentTask(), controls: subtaskControls });
