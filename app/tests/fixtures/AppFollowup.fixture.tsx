// A follow-up's page opened at start (the delivery, f2), with the follow-up controls.
import { followupControls, mountApp } from "./appHarness";

mountApp({ page: "activity", followup: "f2", controls: followupControls });
