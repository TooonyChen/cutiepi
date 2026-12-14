// Another client saves other main addresses while the models section is open: one each time
// 测试连接 is pressed for the main model.
import { mountApp } from "./appHarness";

mountApp({
  settings: "models",
  setup: (daemon) => (daemon.state.moveMainOnTest = ["https://moved.example.test/v1", "https://moved-again.example.test/v1"]),
});
