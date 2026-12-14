// Task pages: the fake daemon with a long running task (t4) beside the others, and
// controls that make the daemon move: the session writes, a step finishes, the connection
// drops while entries are written, the task finishes, a message is refused.
import { appControls, mountApp } from "./appHarness";

mountApp({
  setup: (daemon) => daemon.addLongTask(),
  controls: {
    ...appControls,
    "old-answer-api": (daemon) => (daemon.state.refuseTask = "old-answer-api"),
    "next-question": (daemon) => {
      const task = daemon.tasks.find((item) => item.id === "t2");
      const first = task?.questions[0];
      if (!task || !first) return;
      const at = new Date().toISOString();
      Object.assign(first, { answer: "不带早餐", answeredBy: "person", answeredAt: at });
      daemon.putEntry("t2", { kind: "answer", questionId: first.id, answeredBy: "person", at, text: "不带早餐", n: daemon.nextN("t2") });
      const text = "需要无烟房吗？";
      task.questions.push({ id: "q2", askedAt: at, text });
      daemon.putEntry("t2", { kind: "question", questionId: "q2", at, text, n: daemon.nextN("t2") });
      daemon.touchTask("t2");
    },
  },
});
