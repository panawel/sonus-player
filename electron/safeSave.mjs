// Replaces a song file's bytes so that a crash, a power cut or a full disk can't cost the song.
// Electron-free, so vitest covers it directly (by cutting the save off at every single step).
//
// The bytes go into the same file, never into a new one renamed over it: that would need
// permission on the folder (which macOS may refuse: Desktop, Documents) and would lose the file's
// creation date, Finder tags and permissions. Writing in place can be cut off half way, so first:
//   1. a copy of the song is made in `dir`, in Sonus's own folder (on APFS, in the same volume,
//      it is a clone: instant, and it takes no space until the song changes);
//   2. a note beside it says which song it belongs to, and the fingerprints of both versions;
//   3. the song is written and read back;
//   4. the note and the copy are deleted.
// A note still there at launch is a save that was cut off: `recover` puts that song right.
// Each step is flushed to the disk before the next (on macOS Node's sync() is F_FULLFSYNC).
import fs from 'fs/promises';
import crypto from 'crypto';
import path from 'path';

const hash = (data) => crypto.createHash('sha256').update(data).digest('hex');
const LATER_MS = 60_000;
const SPARE_BYTES = 1024 * 1024;

// Some network and external drives can't flush: the save is still worth making there.
async function sync(handle) {
  try { await handle.sync(); } catch (err) {
    if (!['EINVAL', 'ENOTSUP', 'EOPNOTSUPP', 'ENOSYS', 'ENOTTY'].includes(err.code)) throw err;
  }
}

// `sameAudio(filePath, a, b)`: are these two versions of one song apart from their tags?
// `io` is fs/promises, or a test's version of it that stops or fails half way.
export function createSafeSaver({ dir, sameAudio = () => false, io = fs }) {
  const named = (id, ext) => path.join(dir, `${id}${ext}`);
  const idOf = (filePath) => crypto.createHash('sha1').update(filePath).digest('hex');

  async function using(file, flags, work) {
    const handle = await io.open(file, flags);
    try { return await work(handle); } finally { await handle.close(); }
  }

  const syncDir = () => using(dir, 'r', sync).catch(() => {});

  // Over the old bytes, and only then cut to length: the file is never empty in between.
  async function fill(handle, data) {
    for (let at = 0; at < data.length;) {
      const { bytesWritten } = await handle.write(data, at, data.length - at, at);
      at += bytesWritten;
    }
    await handle.truncate(data.length);
    await sync(handle);
  }

  // The note first: a copy without a note is only litter, a note without its copy is a lost song.
  async function forget(id) {
    await io.rm(named(id, '.json'), { force: true });
    await syncDir();
    await io.rm(named(id, '.bak'), { force: true });
  }

  async function putBack(filePath, data, mtimeMs) {
    await using(filePath, 'r+', async (handle) => {
      await fill(handle, data);
      await handle.utimes(new Date(), new Date(mtimeMs)); // as it was: the index needn't read it again
    });
  }

  async function checkSpace(filePath, before, after) {
    const growth = Math.max(0, after.length - before.length);
    const sameDisk = (await io.stat(dir)).dev === (await io.stat(filePath)).dev;
    const needs = sameDisk ? [[dir, before.length + growth]] : [[dir, before.length], [filePath, growth]];
    for (const [where, bytes] of needs) {
      let disk;
      try { disk = await io.statfs(where); } catch { continue; } // a drive that can't say
      if (disk.blocks && disk.bavail * disk.bsize < bytes + SPARE_BYTES) throw new Error('Not enough free space to save safely');
    }
  }

  // true: nothing is left to do for this song. false: it can't be reached now (an unplugged
  // drive, no permission), so its copy is kept for the next time.
  async function finish(id) {
    let note;
    try { note = JSON.parse(await io.readFile(named(id, '.json'), 'utf8')); } catch (err) {
      if (err.code && err.code !== 'ENOENT') return false;
      await forget(id);
      return true;
    }
    let now;
    try { now = await io.readFile(note.path); } catch { return false; }
    const found = hash(now);
    if (found !== note.before && found !== note.after) {
      let copy = null;
      try { copy = await io.readFile(named(id, '.bak')); } catch (err) { if (err.code !== 'ENOENT') return false; }
      if (!copy || hash(copy) !== note.before) {
        console.error('A save was cut off and its safety copy is gone:', path.basename(note.path));
      } else {
        // Whole, and changed well after the save was cut off: another app's work, not ours.
        const { mtimeMs } = await io.stat(note.path);
        const edited = mtimeMs > note.at + LATER_MS && sameAudio(note.path, now, copy);
        if (!edited) {
          try { await putBack(note.path, copy, note.mtimeMs); } catch (err) {
            console.error('Could not put a song back yet:', err.message);
            return false;
          }
        }
      }
    }
    await forget(id);
    return true;
  }

  return {
    // At launch, before anything reads a song.
    async recover() {
      let names;
      try { names = await io.readdir(dir); } catch { return; } // no save was ever made
      const notes = new Set(names.filter((n) => n.endsWith('.json')).map((n) => n.slice(0, -5)));
      for (const id of notes) {
        try { await finish(id); } catch (err) { console.error('Could not finish a cut-off save:', err.message); }
      }
      for (const n of names) {
        if (!n.endsWith('.json') && !notes.has(path.parse(n).name)) await io.rm(path.join(dir, n), { force: true }).catch(() => {});
      }
    },

    // Call before reading a song that is about to be saved.
    async settle(filePath) {
      if (!await finish(idOf(filePath))) throw new Error('An earlier save of this song could not be undone yet');
    },

    // `before`: the file's bytes, read when its stat was `stat`. Rejects with the song unchanged.
    async save(filePath, before, after, stat) {
      const id = idOf(filePath);
      await using(filePath, 'r+', async (song) => { // first: a locked file fails before anything else
        try {
          await io.mkdir(dir, { recursive: true });
          await checkSpace(filePath, before, after);
          await io.rm(named(id, '.bak'), { force: true });
          await io.copyFile(filePath, named(id, '.bak'), fs.constants.COPYFILE_FICLONE);
          await using(named(id, '.bak'), 'r+', sync);
          const now = await io.stat(filePath);
          if (now.mtimeMs !== stat.mtimeMs || now.size !== before.length) throw new Error('The file was changed by another app');
          const note = { path: filePath, before: hash(before), after: hash(after), mtimeMs: stat.mtimeMs, at: Date.now() };
          await using(named(id, '.tmp'), 'w', async (h) => { await h.writeFile(JSON.stringify(note)); await sync(h); });
          await io.rename(named(id, '.tmp'), named(id, '.json'));
          await syncDir();
        } catch (err) {
          await forget(id).catch(() => {});
          throw err;
        }
        try {
          await fill(song, after);
          if (!after.equals(await io.readFile(filePath))) throw new Error('The saved file does not read back right');
        } catch (err) {
          // If even this fails, the note stays and the next launch tries again.
          await putBack(filePath, before, stat.mtimeMs).then(() => forget(id))
            .catch((e) => console.error('Could not put the song back:', e.message));
          throw err;
        }
      });
      await forget(id).catch(() => {}); // saved: a note left behind is recognised as done
    },
  };
}
