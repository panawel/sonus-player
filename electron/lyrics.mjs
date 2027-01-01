// Lyrics, with or without the time of each line. Pure, so vitest covers it directly.
//
// Where a song keeps them: ID3 has USLT (words) and SYLT (words with times); FLAC has LYRICS,
// UNSYNCEDLYRICS and SYNCEDLYRICS. Any of the plain ones may hold LRC text, whose lines start
// with their time: "[01:02.50]words".
//
// One shape for all of them: lines of { time, text, parts? }. `time` is in ms, or null for a line
// with none (a blank line between verses, mostly). `parts` is there when the words inside the line
// are timed too: [{ time, text }].
//
// The Tag Editor shows and edits the words only. A save gives the new words back their times.

const CODE = String.raw`(\d{1,3}):(\d{2})(?:[.:](\d{1,3}))?`;
const LINE_CODES = new RegExp(String.raw`^\s*(?:\[${CODE.replaceAll('(\\', '(?:\\')}\]\s*)+`);
const ONE_CODE = new RegExp(String.raw`\[${CODE}\]`, 'g');
const WORD_CODE = new RegExp(`<${CODE}>`, 'g');
const META = /^\s*\[([a-z#]{1,8}):([^\]]*)\]\s*$/i; // "[ar:Artist]", "[offset:+250]"

const toMs = ([, m, s, f = '']) => Number(m) * 60_000 + Number(s) * 1000 + Number(f.padEnd(3, '0'));
function toCode(ms) {
  const t = Math.max(0, Math.round(ms));
  const two = (n) => String(n).padStart(2, '0');
  const frac = t % 10 ? String(t % 1000).padStart(3, '0') : two((t % 1000) / 10);
  return `${two(Math.floor(t / 60_000))}:${two(Math.floor(t / 1000) % 60)}.${frac}`;
}

const splitLines = (text) => text.split(/\r\n|\r|\n/);
const isBlank = (line) => line.text === '';

export const wordsOf = (lines) => lines.map((l) => l.text).join('\n').trim();

// ── LRC ───────────────────────────────────────────────────────────────────────

// → { lines, meta, offset }, or null when the text has no times. The offset (ms, to take away
// from each time) is not applied to the lines, so they can be written back beside it.
export function parseLrc(text) {
  if (typeof text !== 'string' || !splitLines(text).some((l) => LINE_CODES.test(l))) return null;
  const meta = [];
  let lines = [], repeated = false, offset = 0;
  for (const raw of splitLines(text)) {
    const codes = LINE_CODES.exec(raw)?.[0];
    const tag = codes ? null : META.exec(raw);
    if (tag) {
      meta.push(raw.trim());
      if (tag[1].toLowerCase() === 'offset') offset = Number(tag[2]) || 0;
      continue;
    }
    const rest = codes ? raw.slice(codes.length) : raw;
    const times = codes ? [...codes.matchAll(ONE_CODE)].map(toMs) : [null];
    repeated ||= times.length > 1;
    for (const time of times) {
      const line = { time, text: rest.replace(WORD_CODE, '').replace(/\s+/g, ' ').trim() };
      const marks = [...rest.matchAll(WORD_CODE)];
      if (marks.length && times.length === 1) {
        const lead = rest.slice(0, marks[0].index);
        line.parts = [
          ...(lead.trim() ? [{ time, text: lead }] : []),
          ...marks.map((m, i) => ({ time: toMs(m), text: rest.slice(m.index + m[0].length, marks[i + 1]?.index) })),
        ];
        // "<..> Hello <..> world": of the spaces around a code, one belongs to the words.
        line.parts.forEach((p, i, all) => {
          p.text = p.text.replace(/\s+/g, ' ');
          if (i === 0 || all[i - 1].text.endsWith(' ')) p.text = p.text.trimStart();
        });
      }
      lines.push(line);
    }
  }
  if (repeated) { // "[00:10.00][01:10.00]chorus": one line each, in the order they are sung
    let last = 0;
    lines = lines.filter((l) => l.time !== null || !isBlank(l)).map((l) => ({ ...l, time: (last = l.time ?? last) }));
    lines.sort((a, b) => a.time - b.time);
  }
  while (lines.length && lines[0].time === null && isBlank(lines[0])) lines.shift();
  while (lines.at(-1)?.time === null && isBlank(lines.at(-1))) lines.pop();
  return { lines, meta, offset };
}

export function buildLrc({ lines, meta = [] }) {
  return [...meta, ...lines.map(({ time, text, parts }) => {
    const words = parts ? parts.map((p) => `<${toCode(p.time)}>${p.text}`).join('') : text;
    return time === null ? words : `[${toCode(time)}]${words}`;
  })].join('\n');
}

// ── SYLT ──────────────────────────────────────────────────────────────────────

// An entry may be a line, a word or a syllable. Where any has a line break, the breaks say where
// the lines are; otherwise each entry is a line.
export function linesFromSylt(entries) {
  if (!entries.some((e) => /[\r\n]/.test(e.text))) {
    return entries.map((e) => ({ time: e.timestamp, text: e.text.trim() }));
  }
  const lines = [];
  let cur = { time: null, text: '', parts: [] };
  for (const { text, timestamp: time } of entries) {
    const pieces = splitLines(text);
    pieces.forEach((piece, i) => {
      if (i > 0) { lines.push(cur); cur = { time, text: '', parts: [] }; }
      if (!piece && pieces.length > 1) return;
      if (cur.time === null || (piece.trim() && !cur.text.trim())) cur.time = time;
      cur.text += piece;
      cur.parts.push({ time, text: piece });
    });
  }
  lines.push(cur);
  const out = lines.map(({ time, text, parts }) => ({ time, text: text.trim(), ...(parts.length > 1 ? { parts } : {}) }));
  if (isBlank(out[0])) out.shift();                       // every line starts with a break
  if (out.length && isBlank(out.at(-1)) && !lines.at(-1).parts.length) out.pop(); // every line ends with one
  return out;
}

// `breaks`: 'all' (each line starts with a line break), 'between' (each but the first) or null
// (none: each entry is a line).
export function syltFromLines(lines, breaks = null) {
  const timed = lines.filter((l) => l.time !== null);
  const style = breaks ?? (timed.some((l) => l.parts) ? 'between' : null);
  return timed.flatMap(({ time, text, parts }, i) => (parts ?? [{ time, text }]).map((p, j) => ({
    text: (style && j === 0 && (i > 0 || style === 'all') ? '\n' : '') + p.text,
    timeStamp: Math.max(0, Math.round(p.time)),
  })));
}

// ── New words on old times ────────────────────────────────────────────────────

const pairsOf = (s) => {
  const t = s.toLowerCase().replace(/\s+/g, ' ');
  if (t.length < 2) return [t];
  return Array.from({ length: t.length - 1 }, (_, i) => t.slice(i, i + 2));
};
// 0..1: how many of their letter pairs two lines share.
function likeness(a, b) {
  if (a.text === b.text) return 1;
  if (isBlank(a) || isBlank(b)) return -1; // never one in place of the other
  const left = new Map();
  for (const p of (a.pairs ??= pairsOf(a.text))) left.set(p, (left.get(p) ?? 0) + 1);
  let shared = 0;
  for (const p of (b.pairs ??= pairsOf(b.text))) {
    const n = left.get(p) ?? 0;
    if (n) { shared += 1; left.set(p, n - 1); }
  }
  return (2 * shared) / (a.pairs.length + b.pairs.length);
}

// Which old line each new one is: [oldIndex | -1, newIndex | -1] in order. The cheapest set of
// changes, where replacing a line costs by how different it is, and adding or removing costs half.
function align(a, b) {
  const n = a.length, m = b.length, W = m + 1;
  const cost = new Float32Array((n + 1) * W);
  for (let i = n; i >= 0; i--) {
    for (let j = m; j >= 0; j--) {
      if (i === n || j === m) { cost[i * W + j] = (n - i + m - j) * 0.5; continue; }
      cost[i * W + j] = Math.min(
        cost[(i + 1) * W + j + 1] + 1 - likeness(a[i], b[j]),
        cost[(i + 1) * W + j] + 0.5, cost[i * W + j + 1] + 0.5,
      );
    }
  }
  const out = [];
  for (let i = 0, j = 0; i < n || j < m;) {
    const c = cost[i * W + j];
    const is = (v) => Math.abs(c - v) < 1e-3;
    if (i < n && j < m && is(cost[(i + 1) * W + j + 1] + 1 - likeness(a[i], b[j]))) out.push([i++, j++]);
    else if (i < n && is(cost[(i + 1) * W + j] + 0.5)) out.push([i++, -1]);
    else out.push([-1, j++]);
  }
  return out;
}
const MAX_COMPARED = 2_000_000; // pairs of lines: far more than any song

// A line the user added gets a time between its neighbours'.
function fillTimes(lines) {
  const known = lines.filter((l) => l.time !== null).map((l) => l.time);
  const usual = known.length > 1 ? Math.max(0, (known.at(-1) - known[0]) / (known.length - 1)) : 3000;
  for (let i = 0; i < lines.length; i++) {
    if (lines[i].time !== null || isBlank(lines[i])) continue;
    const group = [lines[i]];
    let end = i + 1;
    for (; end < lines.length && lines[end].time === null; end++) if (!isBlank(lines[end])) group.push(lines[end]);
    const from = lines.slice(0, i).findLast((l) => l.time !== null)?.time ?? null;
    const to = lines[end]?.time ?? null;
    group.forEach((line, k) => {
      if (to === null) line.time = (from ?? 0) + usual * (k + 1);
      else if (from === null) line.time = (to * k) / group.length;
      else line.time = from + ((to - from) * (k + 1)) / (group.length + 1);
      line.time = Math.round(line.time);
    });
    i = end - 1;
  }
  return lines;
}

// The new words as timed lines: a line that stays, or whose words were corrected, keeps its time.
// null when these are not the same lyrics any more, so the old times mean nothing.
// `keepPauses`: the user was not shown this copy's blank lines, so their absence is not an edit.
export function retime(old, text, { keepPauses = false } = {}) {
  const a = old.map((line) => ({ text: line.text, line }));
  const b = splitLines(text.trim()).map((t) => ({ text: t.replace(/\s+/g, ' ').trim() }));
  let start = 0, end = 0;
  while (start < a.length && start < b.length && a[start].text === b[start].text) start++;
  while (end < a.length - start && end < b.length - start && a.at(-1 - end).text === b.at(-1 - end).text) end++;
  const midA = a.slice(start, a.length - end), midB = b.slice(start, b.length - end);
  if (midA.length * midB.length > MAX_COMPARED) return null;
  const steps = [
    ...a.slice(0, start).map((_, i) => [i, i]),
    ...align(midA, midB).map(([i, j]) => [i < 0 ? -1 : i + start, j < 0 ? -1 : j + start]),
    ...a.slice(a.length - end).map((_, i) => [a.length - end + i, b.length - end + i]),
  ];

  const count = (list) => list.filter((l) => !isBlank(l)).length;
  const alike = steps.filter(([i, j]) => i >= 0 && j >= 0 && !isBlank(a[i]) && likeness(a[i], b[j]) >= 0.5).length;
  const [was, is] = [count(a), count(b)];
  if (!was || !is || (was !== is && alike < Math.min(was, is) / 3)) return null;

  const out = [];
  for (const [i, j] of steps) {
    if (j < 0) { if (keepPauses && isBlank(a[i])) out.push({ ...a[i].line }); }
    else if (i < 0) out.push({ time: null, text: b[j].text });
    else out.push(a[i].text === b[j].text ? { ...a[i].line } : { time: a[i].line.time, text: b[j].text });
  }
  return fillTimes(out);
}

// ── A song's lyrics, from music-metadata's { common, native } ─────────────────

const WORDS = { USLT: 'USLT', ULT: 'USLT', LYRICS: 'LYRICS', UNSYNCEDLYRICS: 'UNSYNCEDLYRICS' };
const SYLT_WORDS = 2; // content types 0-2 are words; chords, events and pictures are not lyrics

// Every place in the file that holds lyrics: { id, n (the nth of that id), text, lines?, ... }
function placesIn(native) {
  const out = [];
  for (const [type, tags] of Object.entries(native ?? {})) {
    if (!/^ID3v2|^vorbis$/i.test(type)) continue;
    const seen = {};
    for (const tag of tags) {
      const id = WORDS[tag.id.toUpperCase()] ?? tag.id.toUpperCase();
      const n = (seen[id] = (seen[id] ?? -1) + 1);
      if (id === 'SYLT') {
        const v = tag.value;
        if (!v?.syncText?.length || v.contentType > SYLT_WORDS) continue;
        const entries = v.syncText;
        const breaks = !entries.some((e) => /[\r\n]/.test(e.text)) ? null : /^[\r\n]/.test(entries[0].text) ? 'all' : 'between';
        const lines = linesFromSylt(entries);
        out.push({ id, n, timedOnly: true, lines, text: wordsOf(lines), breaks, format: v.timeStampFormat,
          head: { language: v.language, contentType: v.contentType, shortText: v.descriptor } });
      } else if (WORDS[id] || id === 'SYNCEDLYRICS') {
        const raw = typeof tag.value === 'string' ? tag.value : tag.value?.text;
        const lrc = parseLrc(raw);
        const text = lrc ? wordsOf(lrc.lines) : (raw ?? '');
        if (text.trim()) out.push({ id, n, timedOnly: id === 'SYNCEDLYRICS', text, ...(lrc ?? {}) });
      }
    }
  }
  return out;
}

const MS = 2; // SYLT's other unit is MPEG frames: such times are kept in the file, but not given out

// { text, lines }: the words to show (null for none), and the timed lines where there are any.
export function readLyrics({ common, native }) {
  const places = placesIn(native);
  const shown = places.find((p) => !p.timedOnly) ?? places[0];
  const timed = places.find((p) => p.timedOnly && p.lines) ?? places.find((p) => p.lines);
  const lines = timed && (timed.format ?? MS) === MS ? withOffset(timed) : null;
  return { text: shown?.text ?? (common.lyrics?.[0]?.text || null), lines, shown, timed };
}

export function withOffset({ lines, offset }) {
  if (!offset) return lines;
  const at = (t) => (t === null ? null : Math.max(0, t - offset));
  return lines.map((l) => ({ ...l, time: at(l.time), ...(l.parts ? { parts: l.parts.map((p) => ({ ...p, time: at(p.time) })) } : {}) }));
}

// What the editor shows for lyrics typed or pasted there.
export function plainWords(text) {
  const lrc = parseLrc(text);
  return lrc ? wordsOf(lrc.lines) : text;
}

// What a save has to write for new lyrics: [{ id, n, text }], [{ id, n, sylt }] or [{ id, n,
// remove }]; `n` is missing for one the file doesn't have yet. Each place keeps its own form, so
// the other players a song is used in go on finding what they read there.
export function planLyrics(metadata, text, { plain, timed: timedId }) {
  const { shown, timed } = readLyrics(metadata);
  const pasted = parseLrc(text);
  const words = plainWords(text);
  const pastedLines = () => fillTimes(withOffset(pasted).map((l) => ({ ...l })));
  const sylt = (lines, place) => ({
    ...(place?.head ?? { language: 'eng', contentType: 1, shortText: '' }),
    timeStampFormat: pasted ? MS : place.format,
    synchronisedText: syltFromLines(lines, place?.breaks),
  });

  const plan = [];
  for (const place of new Set([shown, timed])) {
    if (!place) continue;
    const at = { id: place.id, n: place.n };
    if (!place.lines) { plan.push({ ...at, text: pasted && !timed && !timedId ? text : words }); continue; }
    const lines = pasted ? pastedLines()
      : retime(place.lines, text, { keepPauses: place !== shown });
    if (place.id === 'SYLT') plan.push(lines ? { ...at, sylt: sylt(lines, place) } : { ...at, remove: true });
    else if (pasted) plan.push({ ...at, text });
    else if (lines) plan.push({ ...at, text: buildLrc({ lines, meta: place.meta }) });
    else plan.push(place.timedOnly ? { ...at, remove: true } : { ...at, text: words });
  }
  // The words are always there on their own too: many players read nothing else.
  if (!shown || shown.timedOnly) plan.push({ id: plain, text: pasted && !timed && !timedId ? text : words });
  if (pasted && !timed && timedId) plan.push({ id: timedId, sylt: sylt(pastedLines()) });
  return plan;
}
