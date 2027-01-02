import { describe, it, expect } from 'vitest';
import { addWords } from './addWords.js';

const job = (o) => ({ done: 0, total: 0, added: 0, paths: [], unreadable: 0, finished: true, stopped: false, ...o });
const paths = (k) => Array.from({ length: k }, (_, i) => `/${i}`);

describe('what is said about music being added', () => {
  it('while it goes on', () => {
    expect(addWords(job({ finished: false })).title).toBe('Looking for songs');
    expect(addWords(job({ finished: false, done: 1200, total: 3412 })).title).toBe('Adding 1,200 of 3,412 songs');
  });
  it('when it is done', () => {
    expect(addWords(job({ added: 212, paths: paths(220) }))).toEqual({ title: '212 songs added', text: '8 were already here' });
    expect(addWords(job({ added: 1, paths: paths(1) }))).toEqual({ title: '1 song added', text: 'At the end of your library' });
    expect(addWords(job({ added: 5, paths: paths(6), unreadable: 2, stopped: true })).text).toBe('Stopped, 1 was already here, 2 could not be read');
  });
  it('when nothing came in', () => {
    expect(addWords(job({ paths: paths(8) })).title).toBe('These 8 songs were already here');
    expect(addWords(job({ paths: paths(1) })).title).toBe('This song was already here');
    expect(addWords(job({ unreadable: 1 })).title).toBe('1 song could not be read');
    expect(addWords(job({})).title).toBe('No songs found there');
    expect(addWords(job({ stopped: true })).title).toBe('Stopped');
  });
});
