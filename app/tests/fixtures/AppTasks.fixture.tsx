// Task pages: the fake daemon with a long running task (t4) beside the others, and
// controls that make the daemon move: the session writes, a step finishes, the connection
// drops while entries are written, the task finishes, a message is refused.
import { appControls, mountApp } from "./appHarness";

mountApp({ setup: (daemon) => daemon.addLongTask(), controls: appControls });
