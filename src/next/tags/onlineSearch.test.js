import { expect, it } from 'vitest';
import { searchOnline } from './onlineSearch.js';

const json = (body, status = 200) => new Response(JSON.stringify(body), { status });
const song = { title: 'A "B"', artist: 'C' };
const run = async (answers) => {
  const asked = [];
  const r = await searchOnline(song, { version: '1', fetch: async (url) => { asked.push(url); const a = answers[asked.length - 1]; if (!a) throw new Error('offline'); return a; } });
  return { ...r, asked };
};

it('asks iTunes, and MusicBrainz only when that has nothing', async () => {
  const one = await run([json({ results: [{ trackName: 'x', artworkUrl100: 'u/100x100bb.jpg', releaseDate: '2001-02-03', trackNumber: 3 }] })]);
  expect(one.asked).toHaveLength(1);
  expect(one.results[0]).toMatchObject({ title: 'x', year: '2001', trackNumber: '3', artworkUrl: 'u/600x600bb.jpg' });
  const two = await run([json({ results: [] }), json({ recordings: [{ title: 'y', releases: [{ id: 'r', title: 'Al' }] }] })]);
  expect(two.results[0]).toMatchObject({ title: 'y', album: 'Al', source: 'MusicBrainz' });
  expect(decodeURIComponent(two.asked[1])).toContain('recording:"A \\"B\\"" AND artist:"C"');
});

it('tells nothing found from no answer', async () => {
  expect((await run([null, json({ recordings: [] })])).status).toBe('none');
  expect((await run([null, null])).status).toBe('offline');
  expect((await run([json({}, 500), null])).status).toBe('offline');
});
