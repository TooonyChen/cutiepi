// The app opened straight on the long running task's page (as a reload on it does).
import { appControls, mountApp } from "./appHarness";

mountApp({ task: "t4", setup: (daemon) => daemon.addLongTask(), controls: appControls });
