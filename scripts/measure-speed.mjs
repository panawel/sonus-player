// Measures how fast a built Sonus is, with a made-up library of 20,000 songs in a throwaway folder.
// Your own library is never read or changed, and nothing leaves the Mac.
//
//   node scripts/measure-speed.mjs [path/to/Sonus.app | electron] [--songs=20000] [--launches=5]
//   node scripts/measure-speed.mjs [same] --new-design   the new design instead (View > New Design)
//   node scripts/measure-speed.mjs [same] --small   the small player instead (~2 min)
//   node scripts/measure-speed.mjs [same] --why     what the GPU is busy with while a song plays
//
//   node scripts/measure-speed.mjs [same] --new-design --lyrics   Now Playing alone, its timed lyrics moving
//   node scripts/measure-speed.mjs [same] --new-design --looks   Now Playing in each look
//   node scripts/measure-speed.mjs [same] --new-design --memory[=songs,wall] [--cover=big.jpg]   what holds the memory,
//     page by page (and --parts: in Chromium's words too, which makes the pages after the first read high); every song then has that picture, as large as real ones are (the fixture's is 300px)
//   node scripts/measure-speed.mjs [same] --new-design --without[=picture,page]   memory without one thing at a time
//   node scripts/measure-speed.mjs [same] --new-design --floor   what any drawing at all costs, on bare pages (~2 min)
//   node scripts/measure-speed.mjs [same] --new-design --surfaces   every surface the graphics process holds (~1 min, macOS)
//   node scripts/measure-speed.mjs [same] --new-design --peel   one thing changed at a time while it runs, [all, GPU] MB in three rounds (~4 min)
//   node scripts/measure-speed.mjs [same] --screens   Listen, Care, the Chill scenes, and adding 20,000 songs (~5 min)
//   node scripts/measure-speed.mjs [same] --chill   the Chill scenes alone (~2.5 min)
//
// "electron" (the default) measures the code in this folder: run `npx vite build` first. Quit Sonus
// and leave the Mac alone while it runs (~2 min), on power: the GPU number includes every app. The
// electron/perfTest.mjs header says what each number means. Prints the result and saves it as a .json file.
import { spawn } from 'child_process';
import crypto from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';
import NodeID3 from 'node-id3';
import { createRequire } from 'module';
import { fileURLToPath } from 'url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const option = (name, fallback) => Number(args.find((a) => a.startsWith(`--${name}=`))?.split('=')[1]) || fallback;
const target = args.find((a) => !a.startsWith('--')) || 'electron';
const songs = option('songs', 20000);
const launches = option('launches', 5);
const small = args.includes('--small');
const newDesign = small || args.includes('--new-design') || args.includes('--screens') || args.includes('--chill');
const command = target === 'electron' ? [createRequire(import.meta.url)('electron'), root] : [path.join(path.resolve(target), 'Contents', 'MacOS', 'Sonus')];

const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'sonus-speed-'));

// Every song is a real file (one fixture, hard-linked), so the app's missing-file checks keep them
// all. Albums of 12, artists of 4 albums, covers shared per album, lyrics on a third of the songs.
function makeLibrary() {
  const music = path.join(profile, 'music');
  fs.mkdirSync(music);
  const source = path.join(profile, 'source.mp3');
  fs.copyFileSync(path.join(root, 'test-fixture.mp3'), source);
  // A line every two and a half seconds: the new design's lyrics light and glide while it measures.
  const timed = Array.from({ length: 40 }, (_, i) => `[${String(Math.floor(i * 2.5 / 60)).padStart(2, '0')}:${((i * 2.5) % 60).toFixed(2).padStart(5, '0')}]Line ${i + 1} of a made-up song for measuring`).join('\n');
  NodeID3.update({ unsynchronisedLyrics: { language: 'eng', text: timed } }, source);
  const cover = args.find((a) => a.startsWith('--cover='))?.slice(8);
  if (cover) NodeID3.update({ image: { mime: 'image/jpeg', type: { id: 3 }, description: '', imageBuffer: fs.readFileSync(cover) } }, source);
  const { mtimeMs } = fs.statSync(source);
  const genres = ['Rock', 'Jazz', 'Pop', 'Electronic', 'Classical', 'Soul', 'Folk', 'Metal'];
  const lyrics = Array.from({ length: 40 }, (_, i) => `Line ${i + 1} of a made-up song for measuring`).join('\n');
  const covers = Array.from({ length: 200 }, (_, i) => {
    const id = crypto.createHash('sha1').update(`cover ${i}`).digest('hex');
    const dir = path.join(profile, 'thumbs', id.slice(0, 2));
    fs.mkdirSync(dir, { recursive: true });
    fs.copyFileSync(path.join(root, 'scripts', 'fixture-cover.jpg'), path.join(dir, `${id}.jpg`));
    return `sonus-thumb://art/${id}.jpg?v=1`;
  });
  const tracks = {};
  for (let i = 0; i < songs; i++) {
    const album = Math.floor(i / 12);
    const artist = `Artist ${Math.floor(album / 4)}`;
    const file = path.join(music, `${String(i).padStart(5, '0')}.mp3`);
    fs.linkSync(source, file);
    tracks[file] = {
      mtimeMs, title: `${i % 7 === 0 ? 'שיר' : 'Song'} ${(i * 7919) % songs}`, artist, album: `Album ${album}`, albumArtist: artist,
      year: 1960 + (album % 65), duration: 20, genre: genres[album % genres.length], thumb: covers[album % covers.length],
      lyrics: i % 3 === 0 ? lyrics : null, lyricsRead: 1, trackNumber: String((i % 12) + 1), trackTotal: '12', discNumber: '', discTotal: '',
      composer: '', comment: '', bpm: '', bitrate: 128, codecProfile: null, dateAdded: 1700000000000 + i * 1000,
    };
  }
  const list = Object.keys(tracks);
  const write = (name, data) => fs.writeFileSync(path.join(profile, name), JSON.stringify(data));
  write('library-index.json', { version: 1, tracks });
  write('library.json', { trackPaths: list, currentTrackPath: list[0], currentTime: 0 });
  write('session.json', { view: 'library', currentTrackPath: list[0], repeatMode: 'one' });
}

function launch(mode, more = []) {
  return new Promise((resolve, reject) => {
    const env = { ...process.env };
    delete env.ELECTRON_RUN_AS_NODE;
    const child = spawn(command[0], [...command.slice(1), `--perf=${mode}`, `--perf-profile=${profile}`, `--perf-add=${path.join(profile, 'more')}`, `--perf-started=${Date.now()}`, ...(newDesign ? ['--look=new'] : []), ...(args.includes('--parts') ? ['--perf-parts'] : []), ...more, ...args.filter((a) => a.startsWith('--memory=')).map((a) => a.replace('--memory=', '--perf-pages=')), ...(process.env.SONUS_PERF_FLAGS?.split(' ') ?? [])], { env });
    let out = '';
    child.stdout.on('data', (d) => { out += d; });
    child.stderr.on('data', (d) => { out += d; });
    const timer = setTimeout(() => child.kill('SIGKILL'), 600000);
    child.on('error', reject);
    child.on('close', () => {
      clearTimeout(timer);
      const line = out.split('\n').find((l) => l.startsWith('PERF_RESULT:'));
      const result = line ? JSON.parse(line.slice('PERF_RESULT:'.length)) : null;
      if (result && !result.error) resolve(result);
      else reject(new Error(result?.error || `no result from the app:\n${out.slice(-2000)}`));
    });
  });
}

try {
  makeLibrary();
  if (small) {
    await launch('launch'); // (fills the caches)
    console.log(JSON.stringify(await launch('small'), null, 2));
  } else if (args.includes('--why')) {
    console.log(JSON.stringify((await launch('why')).why, null, 2));
  } else if (args.includes('--screens')) {
    fs.mkdirSync(path.join(profile, 'more'));
    for (let i = 0; i < songs; i++) fs.linkSync(path.join(profile, 'source.mp3'), path.join(profile, 'more', `${i}.mp3`));
    const { idle, screens, adding } = await launch('screens');
    console.log(JSON.stringify({ idle, screens, adding }, null, 1));
  } else if (args.includes('--chill')) {
    const { idle, screens } = await launch('chill');
    console.log(JSON.stringify({ idle, screens }, null, 1));
  } else if (args.includes('--looks')) {
    const { idle, looks, paused } = await launch('looks');
    console.log(JSON.stringify({ idle, looks, paused }, null, 1));
  } else if (args.some((a) => a.startsWith('--memory'))) {
    await launch('launch');
    console.log(JSON.stringify((await launch('memory')).memory, null, 1));
  } else if (args.includes('--floor')) {
    await launch('launch');
    console.log(JSON.stringify((await launch('floor')).floor, null, 1));
  } else if (args.includes('--surfaces')) {
    await launch('launch');
    console.log(JSON.stringify((await launch('surfaces')).surfaces, null, 1));
  } else if (args.includes('--peel')) {
    await launch('launch');
    console.log(JSON.stringify((await launch('peel')).peel));
  } else if (args.some((a) => a.startsWith('--without'))) {
    await launch('launch');
    const chosen = args.find((a) => a.startsWith('--without='))?.slice(10).split(',');
    for (const name of chosen ?? ['nothing', 'picture', 'beat', 'covers', 'blur', 'page', 'nothing']) {
      const { songs: inSongs, nowPlaying, blank, drawn, songsGpu, nowPlayingGpu, scroll } = await launch('without', [`--perf-without=${name}`]);
      console.log(name, JSON.stringify(blank ? { blank } : { songs: inSongs, nowPlaying, drawn, songsGpu, nowPlayingGpu, scroll }));
    }
  } else if (args.includes('--lyrics')) {
    console.log(JSON.stringify((await launch('lyrics')).lyrics));
  } else {
    await launch('launch'); // the first one fills the caches: not counted
    const times = [];
    for (let i = 0; i < launches; i++) times.push((await launch('launch')).launchMs);
    const result = { ...(await launch('full')), launches: times, launchMedianMs: [...times].sort((a, b) => a - b)[Math.floor(times.length / 2)] };
    delete result.launchMs;
    const file = path.join(os.tmpdir(), `sonus-speed-${new Date().toISOString().replace(/[:.]/g, '-')}.json`);
    fs.writeFileSync(file, JSON.stringify(result, null, 2));
    console.log(JSON.stringify(result, null, 2));
    console.log(`\nSaved to ${file}`);
  }
} catch (err) {
  console.error(String(err.message || err));
  process.exitCode = 1;
} finally {
  fs.rmSync(profile, { recursive: true, force: true });
}
