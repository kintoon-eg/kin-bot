// Tiny concurrency limiter. Keeps one download from starving the 0.1 CPU box.

export function createLimiter(max) {
  let active = 0;
  const waiting = [];

  function next() {
    if (active >= max) return;
    const job = waiting.shift();
    if (!job) return;
    active += 1;
    Promise.resolve()
      .then(job.task)
      .then(job.resolve, job.reject)
      .finally(() => {
        active -= 1;
        next();
      });
  }

  return function run(task) {
    return new Promise((resolve, reject) => {
      waiting.push({ task, resolve, reject });
      next();
    });
  };
}
