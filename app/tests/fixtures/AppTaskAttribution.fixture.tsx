import { mountApp } from "./appHarness";

mountApp({
  task: "t3",
  setup(daemon) {
    const at = new Date().toISOString();
    daemon.taskEntries.t3 = [
      { n: 1, at, kind: "requester", text: "<b>Check</b> **both**" },
      { n: 2, at, kind: "answer", answeredBy: "requester", text: "Direct" },
      { n: 3, at, kind: "reopened", by: "requester" },
      { n: 4, at, kind: "requester", withPersonMessage: true, text: "Check again" },
      { n: 5, at, kind: "answer", answeredBy: "requester", withPersonMessage: true, text: "Earlier" },
      { n: 6, at, kind: "answer", answeredBy: "person", text: "No stops" },
    ];
  },
});
