import { mountApp } from "./appHarness";

mountApp({
  setup: (daemon) => {
    daemon.browser.control = "assistant";
    daemon.browser.task = "t2";
  },
});
