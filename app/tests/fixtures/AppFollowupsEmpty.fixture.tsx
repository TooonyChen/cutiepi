// A daemon with follow-ups but none yet: the activity page says how to get one.
import { mountApp } from "./appHarness";

mountApp({ page: "activity", setup: (daemon) => daemon.clearFollowups() });
