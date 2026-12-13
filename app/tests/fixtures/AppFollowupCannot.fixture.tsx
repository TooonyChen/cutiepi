// The page of a follow-up that cannot be checked and is looked at less often, with the record of its last check.
import { followupControls, mountApp } from "./appHarness";

mountApp({ page: "activity", followup: "f3", controls: followupControls });
