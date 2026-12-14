import { mountApp } from "./appHarness";

mountApp({
  task: "t6",
  setup(daemon) {
    daemon.addParentTask();
    const at = new Date().toISOString();
    daemon.taskEntries.t6 = [
      { n: 1, at, kind: "reopened", by: "requester" },
      { n: 2, at, kind: "requester", text: "Check other dates" },
      { n: 3, at, kind: "answer", answeredBy: "requester", text: "After March" },
    ];
  },
});
