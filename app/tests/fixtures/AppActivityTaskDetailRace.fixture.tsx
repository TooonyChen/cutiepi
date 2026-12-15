import { mountApp } from "./appHarness";

let release = () => {};
mountApp({
  page: "activity",
  setup: (daemon) => {
    daemon.state.noTaskPages = true;
    const task = daemon.tasks.find((item) => item.id === "t2");
    if (task) {
      task.waiting = false;
      task.questions = [];
    }
    daemon.holdNextTaskDetail("t2", new Promise<void>((resolve) => { release = resolve; }));
  },
  controls: {
    "remote-task-answer": (daemon) => {
      daemon.changeTask("t2", (task) => {
        const at = new Date().toISOString();
        task.questions = [{ id: "q1", text: "要订带早餐的房间吗？", askedAt: at, answer: "不需要早餐。", answeredAt: at }];
      });
    },
    "release-task-detail": () => release(),
  },
});
