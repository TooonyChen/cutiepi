// Follow-ups on the activity page, with controls that make the daemon move: the assistant
// adds one, a check asked for now ends, one is deleted elsewhere, a check is refused.
import { followupControls, mountApp } from "./appHarness";

mountApp({ page: "activity", controls: followupControls });
