import { mountApp } from "./appHarness";

mountApp({ settings: "notifications", setup: (daemon) => daemon.changeSettings((view) => { delete view.quietHoursTimezone; }) });
