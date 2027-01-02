// Adding music in the new design: songs go to the page in groups while the rest is still being read,
// with a count and a way to stop. (The old design's fs:readFiles / fs:parseFiles answer only when
// everything has been read.) Free of Electron: main.js gives it what it needs.

// The longer it goes on, the further apart the groups: each one makes the page sort its lists again.
const groupGap = (done) => Math.min(2000, 250 + done / 10);

/**
 * `expand(paths)`: every file in those folders. `isSong(file)`. `parse(files)`: the songs among them that
 * can be read. `send(message)`: { id, tracks, done, total, unreadable }, and at the end also
 * { finished: true, stopped }.
 */
export function createAddMusic({ expand, isSong, parse, send, now = Date.now, size = 24, gap = groupGap }) {
  let job = null, ids = 0;

  const run = async (mine) => {
    const files = [], seen = new Set();
    let at = 0, unreadable = 0, ready = [], last = -Infinity;
    const say = (more) => { send({ id: mine.id, tracks: ready, done: at, total: files.length, unreadable, ...more }); ready = []; last = now(); };
    while (!mine.stopped) {
      const paths = mine.asked.shift();
      if (paths) {
        const found = await expand(paths).catch(() => []);
        for (const f of found) if (isSong(f) && !seen.has(f)) { seen.add(f); files.push(f); }
        say();
      } else if (at < files.length) {
        const some = files.slice(at, at + size);
        const songs = await parse(some).catch(() => []);
        at += some.length;
        unreadable += some.length - songs.length;
        ready.push(...songs);
        if (now() - last >= gap(at)) say();
      } else break;
    }
    job = null; // (before the last word, so music added right after it is a job of its own)
    say({ finished: true, stopped: mine.stopped });
  };

  return {
    /** Adds these files and folders. While a job runs they join it. */
    add(paths) {
      if (!paths?.length) return;
      if (job && !job.stopped) { job.asked.push(paths); return; }
      job = { id: ++ids, asked: [paths], stopped: false };
      run(job);
    },
    /** What has been read already stays. */
    stop() { if (job) job.stopped = true; },
  };
}
