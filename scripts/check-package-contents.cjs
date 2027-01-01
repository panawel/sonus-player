// Stops a build that would ship anything private.
//
// electron-builder packs every file in the folder unless package.json's
// "build.files" says otherwise, and it does not read .gitignore. Releases 1.0.0
// to 1.10.0 went out with the local screenshots folder and a settings file full
// of home-folder paths because of that, and nothing looked wrong.
//
// Runs by itself as electron-builder's "afterPack" hook, so `npm run build`
// fails before a .dmg or .zip exists. By hand, on any packaged app:
//   node scripts/check-package-contents.cjs release/mac-universal/Sonus.app
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const ALLOWED = ['dist/', 'electron/', 'node_modules/', 'package.json', 'test-fixture.mp3', 'scripts/fixture-cover.jpg'];
const HOME_PATH = /\/(?:Users|home)\/[A-Za-z0-9._-]+\//;

function readAsar(file) {
  const buf = fs.readFileSync(file);
  const header = JSON.parse(buf.toString('utf8', 16, 16 + buf.readUInt32LE(12)));
  const base = 8 + buf.readUInt32LE(4);
  const out = [];
  (function walk(node, prefix) {
    for (const [name, entry] of Object.entries(node.files)) {
      if (entry.files) walk(entry, `${prefix}${name}/`);
      else {
        const start = base + Number(entry.offset);
        out.push({ name: prefix + name, data: entry.offset === undefined ? null : buf.subarray(start, start + entry.size) });
      }
    }
  })(header, '');
  return out;
}

function git(...args) {
  return execFileSync('git', args, { cwd: ROOT, encoding: 'utf8', maxBuffer: 1 << 26 }).split('\0').filter(Boolean);
}

function findProblems(asarFile) {
  const tracked = new Set(git('ls-files', '-z'));
  const home = os.homedir();
  const problems = [];
  const files = readAsar(asarFile);
  for (const { name, data } of files) {
    if (!ALLOWED.some((a) => (a.endsWith('/') ? name.startsWith(a) : name === a))) {
      problems.push(`${name}: not on the list of files the app needs`);
      continue;
    }
    const dependency = name.startsWith('node_modules/');
    // dist/ is generated, so its files are never tracked; its inputs are checked below.
    if (!dependency && !name.startsWith('dist/') && !tracked.has(name)) {
      problems.push(`${name}: a local file that is not in git`);
    }
    if (!data) continue;
    const text = data.toString('latin1');
    // Dependencies may quote their own authors' example paths; only this Mac's home counts there.
    if ((home.length > 5 && text.includes(home)) || (!dependency && HOME_PATH.test(text))) {
      problems.push(`${name}: contains a home-folder path`);
    }
  }
  // Vite copies public/ into dist/ as it is, ignored files included.
  for (const name of git('ls-files', '-z', '--others', '--', 'public')) {
    if (path.basename(name) !== '.DS_Store') problems.push(`${name}: a local file that is not in git`);
  }
  return { count: files.length, problems };
}

function check(asarFile) {
  const { count, problems } = findProblems(asarFile);
  if (problems.length) {
    throw new Error(`Private or unexpected files in the package:\n${problems.map((p) => `  - ${p}`).join('\n')}`);
  }
  console.log(`  • package contents checked: ${count} files, nothing private`);
}

exports.default = async function afterPack({ appOutDir, packager, electronPlatformName }) {
  const resources = electronPlatformName === 'darwin'
    ? path.join(appOutDir, `${packager.appInfo.productFilename}.app`, 'Contents', 'Resources')
    : path.join(appOutDir, 'resources');
  check(path.join(resources, 'app.asar'));
};

if (require.main === module) {
  try {
    check(path.join(process.argv[2] || 'release/mac-universal/Sonus.app', 'Contents', 'Resources', 'app.asar'));
  } catch (err) {
    console.error(err.message);
    process.exit(1);
  }
}
