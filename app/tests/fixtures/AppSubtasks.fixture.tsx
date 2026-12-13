// Subtasks: a parent task (t5) that split its work into three subtasks (t6, t7, t8) beside the
// other tasks, and controls that make a subtask report, the parent stop one, the parent finish.
import { mountApp, subtaskControls } from "./appHarness";

mountApp({ setup: (daemon) => daemon.addParentTask(), controls: subtaskControls });
