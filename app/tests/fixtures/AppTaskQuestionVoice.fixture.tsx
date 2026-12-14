import { mountApp } from "./appHarness";

let release = () => {};
const gate = new Promise<void>((resolve) => { release = resolve; });

mountApp({
  task: "t2",
  microphone: true,
  setup: (daemon) => { daemon.state.transcriptionGate = gate; },
  controls: {
    "resolve-question": (daemon) => {
      const task = daemon.tasks.find((item) => item.id === "t2");
      const first = task?.questions[0];
      if (!task || !first || first.answer !== undefined) return;
      const at = new Date().toISOString();
      Object.assign(first, { answer: "不带早餐", answeredBy: "person", answeredAt: at });
      task.waiting = false;
      daemon.putEntry("t2", { kind: "answer", questionId: first.id, answeredBy: "person", at, text: "不带早餐", n: daemon.nextN("t2") });
      daemon.touchTask("t2");
    },
    "next-question": (daemon) => {
      const task = daemon.tasks.find((item) => item.id === "t2");
      const first = task?.questions[0];
      if (!task || !first) return;
      const at = new Date().toISOString();
      if (first.answer === undefined) {
        Object.assign(first, { answer: "不带早餐", answeredBy: "person", answeredAt: at });
        daemon.putEntry("t2", { kind: "answer", questionId: first.id, answeredBy: "person", at, text: "不带早餐", n: daemon.nextN("t2") });
      }
      const text = "需要无烟房吗？";
      task.waiting = true;
      task.questions.push({ id: "q2", askedAt: at, text });
      daemon.putEntry("t2", { kind: "question", questionId: "q2", at, text, n: daemon.nextN("t2") });
      daemon.touchTask("t2");
    },
    "release-asr": () => release(),
  },
});
