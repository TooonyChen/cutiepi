// A daemon with settings but from before model lists and efforts: the list route answers 404
// and GET /settings has no efforts.
import { mountApp } from "./appHarness";

mountApp({ settings: "models", setup: (daemon) => (daemon.state.noModelList = true) });
