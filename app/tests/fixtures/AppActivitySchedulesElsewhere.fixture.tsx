import { mountApp } from "./appHarness";

mountApp({
  page: "activity",
  setup: (daemon) => {
    daemon.state.noFollowups = true;
    daemon.changeTriggers(() => []);
  },
  controls: {
    "remote-add-schedule": (daemon) =>
      daemon.changeTriggers((triggers) => [...triggers, {
        name: "morning-review",
        kind: "cron",
        timezone: "Pacific/Auckland",
        schedule: "0 9 * * *",
        title: "早间复习",
        brief: "读两篇样本笔记。",
        nextRunAt: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
        fired: 0,
        dropped: 0,
      }]),
    "remote-remove-schedule": (daemon) =>
      daemon.changeTriggers((triggers) => triggers.filter((trigger) => trigger.name !== "morning-review")),
  },
});
