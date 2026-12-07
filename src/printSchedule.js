// When will each queued order be printed?
//
// Jobs are handed out in queue order to whichever printer is free first. One print can't
// be split across printers, so a single 10 hour print takes 10 hours of one machine
// however many printers there are. With one printer this is a plain running total.
//
// queue: [{ id, jobs: [hours, hours, ...] }] in the order they will be printed.
export function scheduleQueue(queue, { printers, hrsPerDay, now = new Date() }) {
  const busy = new Array(Math.max(1, printers || 1)).fill(0); // printing hours booked on each
  const estimates = {};
  let hrsQueued = 0;
  for (const { id, jobs } of queue) {
    const hrsThis = jobs.reduce((s, h) => s + h, 0);
    let finish = Math.min(...busy);
    for (const hrs of jobs) {
      const free = busy.indexOf(Math.min(...busy));
      busy[free] += hrs;
      finish = Math.max(finish, busy[free]);
    }
    estimates[id] = {
      hrsAhead: hrsQueued,
      hrsThis,
      estDate: hrsPerDay > 0 ? new Date(now.getTime() + (finish / hrsPerDay) * 24 * 60 * 60 * 1000) : null,
      produced: false,
    };
    hrsQueued += hrsThis;
  }
  return estimates;
}
