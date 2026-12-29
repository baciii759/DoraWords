import { randomUUID } from "node:crypto";
import { dayAt } from "./leaderboard.mjs";

// A request either gets a newer snapshot or waits for a committed change.
// The epoch prevents an old version from matching after a process restart.
export function createUpdates(now) {
  const epoch = randomUUID();
  let revision = 0;
  const waiters = new Set();
  const version = () => dayAt(now()) + "-" + epoch + "-" + revision;
  function changed() {
    revision++;
    for (const wake of waiters) wake();
  }

  function wait(since, res) {
    if (since !== version()) return;
    const untilMidnight = 86400000 - ((now() + 8 * 3600000) % 86400000);
    return new Promise(resolve => {
      function wake() {
        clearTimeout(timer);
        res.off("close", wake);
        waiters.delete(wake);
        resolve();
      }
      const timer = setTimeout(wake, Math.min(20000, untilMidnight + 5));
      waiters.add(wake);
      res.once("close", wake);
    });
  }
  return { version, changed, wait };
}
