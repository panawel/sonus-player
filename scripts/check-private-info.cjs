// Stops private details from getting into this public repo, whose history is
// permanent. Runs before every commit (.githooks/pre-commit, switched on by
// `npm install`), and again in `npm run build`. By hand:
//   node scripts/check-private-info.cjs
//
// It reads what is staged, and looks for local-only files, home-folder paths,
// personal email addresses, access keys, and this computer's own user name and
// git name and email. Those last ones are read here, never written down here.
const os = require('os');
const { execFileSync } = require('child_process');

const git = (args, opts = {}) => execFileSync('git', args, { maxBuffer: 1 << 28, ...opts });
const config = (args) => {
  try { return git(['config', ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim(); } catch { return ''; }
};

const LOCAL_ONLY = /(^|\/)(\.claude\/settings\.local\.json|screenshoots\/|\.env(\.|$)|\.DS_Store$|Thumbs\.db$)/;
const RULES = [
  ['a home-folder path', /(?<![\w.])\/(?:Users|home)\/(?!(?:you|user|name|username|Shared|runner)\b)[A-Za-z][\w.-]*/],
  ['a personal email address', /[A-Za-z0-9._%+-]+@(?:gmail|googlemail|outlook|hotmail|live|yahoo|icloud|me|proton|protonmail|walla)\.[a-z.]{2,6}\b/i],
  ['an access key', /\b(?:gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{30,}|sk-[A-Za-z0-9_-]{30,}|AKIA[0-9A-Z]{16}|AIza[0-9A-Za-z_-]{35})\b|-----BEGIN [A-Z ]*PRIVATE KEY-----/],
];

function ownDetails() {
  const out = [];
  const add = (what, value) => out.push([what, value.toLowerCase()]);
  const publicName = config(['--local', 'user.name']).toLowerCase();
  const name = config(['--global', 'user.name']);
  const email = config(['--global', 'user.email']);
  const user = os.userInfo().username;
  if (/\S\s+\S/.test(name) && name.toLowerCase() !== publicName) add("this computer's git name", name);
  if (email.includes('@') && !/noreply/.test(email)) add("this computer's git email", email);
  if (user.length >= 6 && user.toLowerCase() !== publicName && user !== 'runner') add("this computer's user name", user);
  return out;
}

const problems = [];
const own = ownDetails();
// "git ls-files -s" lists the staged version of every tracked file.
const staged = git(['ls-files', '-s', '-z'], { encoding: 'utf8' }).split('\0').filter(Boolean)
  .map((line) => { const [meta, file] = line.split('\t'); return { id: meta.split(' ')[1], file }; });
const blobs = git(['cat-file', '--batch'], { input: staged.map((f) => `${f.id}\n`).join('') });
let at = 0;
for (const { file } of staged) {
  // Each blob comes back as "<id> blob <size>\n<content>\n".
  const start = blobs.indexOf(10, at) + 1;
  const end = start + Number(blobs.toString('latin1', at, start).split(' ')[2]);
  at = end + 1;
  if (LOCAL_ONLY.test(file)) { problems.push(`${file}: a local-only file`); continue; }
  const text = blobs.toString('utf8', start, end);
  const lower = text.toLowerCase();
  if (file !== 'package-lock.json') for (const [what, re] of RULES) if (re.test(text)) problems.push(`${file}: ${what}`);
  for (const [what, value] of own) if (lower.includes(value) || file.toLowerCase().includes(value)) problems.push(`${file}: ${what}`);
}
// The address a commit is made with is public too.
const author = process.env.GIT_AUTHOR_EMAIL || config(['user.email']);
if (process.argv.includes('--commit') && author && !/noreply/.test(author)) {
  problems.push('the commit itself: your real email. Run: git config user.email <your address from github.com/settings/emails>');
}

if (problems.length) {
  // Names the place, not the value: this output can end up in a public log.
  console.error(`Private details found:\n${problems.map((p) => `  - ${p}`).join('\n')}`);
  process.exit(1);
}
console.log('No private details in the tracked files.');
