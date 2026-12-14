// Two tasks at work and nothing waiting for the person: the hotel task's question was answered.
import { appControls, mountApp } from "./appHarness";

mountApp({
  setup: (daemon) => {
    daemon.addLongTask();
    const hotel = daemon.tasks.find((t) => t.id === "t2");
    if (hotel) {
      hotel.waiting = false;
      for (const q of hotel.questions) q.answer = "要带早餐。";
    }
  },
  controls: appControls,
});
