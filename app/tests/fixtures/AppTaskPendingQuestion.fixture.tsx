import { mountApp } from "./appHarness";

mountApp({
  task: "t2",
  setup: (daemon) => {
    const task = daemon.tasks.find((item) => item.id === "t2");
    if (task) task.pendingQuestionId = "q2";
  },
  controls: {
    "original-question-id": (daemon) => {
      const task = daemon.tasks.find((item) => item.id === "t2");
      if (!task) return;
      task.pendingQuestionId = "q1";
      daemon.touchTask("t2");
    },
    "new-question-id": (daemon) => {
      const task = daemon.tasks.find((item) => item.id === "t2");
      if (!task) return;
      task.pendingQuestionId = "q2";
      daemon.touchTask("t2");
    },
    "missed-timeout": (daemon) => {
      const task = daemon.tasks.find((item) => item.id === "t2");
      if (!task) return;
      // No task event arrived at this device. HTTP sees the timeout with the same ledger time.
      task.waiting = false;
      task.pendingQuestionId = null;
    },
    "deliver-question": (daemon) => {
      const task = daemon.tasks.find((item) => item.id === "t2");
      if (!task) return;
      const at = new Date().toISOString();
      const text = "需要无烟房吗？";
      if (task.questions[0]) Object.assign(task.questions[0], { answer: "不带早餐", answeredAt: at });
      task.questions.push({ id: "q2", text, askedAt: at });
      daemon.putEntry("t2", { n: daemon.nextN("t2"), at, kind: "question", text, questionId: "q2" });
      daemon.touchTask("t2");
    },
  },
});
