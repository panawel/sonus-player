// The window is reused for song after song: nothing started for one may end up in the next.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import '@testing-library/jest-dom';
import { render, screen, fireEvent, act, cleanup } from '@testing-library/react';
import TagEditorWindow from './TagEditorWindow.jsx';

const A = { filePath: '/a.mp3', title: 'Song A', artist: 'Artist A', lyrics: 'words of A' };
const B = { filePath: '/b.mp3', title: 'Song B', artist: 'Artist B', lyrics: 'words of B' };
const later = () => { let done; const promise = new Promise((r) => { done = r; }); return { promise, done }; };
const json = (data) => ({ ok: true, json: async () => data });

let open, writeTag;
beforeEach(() => {
  writeTag = vi.fn(async () => ({ success: true }));
  window.electronAPI = { onTagEditorLoad: (cb) => { open = (t) => act(async () => cb(t)); return () => {}; }, writeTag };
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); delete window.electronAPI; });
const click = (name) => act(async () => { fireEvent.click(screen.getByText(name)); });
const ITUNES = { resultCount: 1, results: [{ trackName: 'Found A', artistName: 'Artist A', collectionName: 'Album A' }] };

describe('the Tag Editor, opened on another song meanwhile', () => {
  it('drops an online result that was still loading', async () => {
    const lyrics = later();
    vi.stubGlobal('fetch', vi.fn((url) => (url.includes('itunes') ? Promise.resolve(json(ITUNES)) : lyrics.promise)));
    render(<TagEditorWindow />);
    await open(A);
    await click('Search Online');
    await click('Use this');
    await open(B);
    await act(async () => lyrics.done(json([{ plainLyrics: 'found words' }])));
    expect(screen.getByDisplayValue('Song B')).toBeInTheDocument();
    expect(screen.getByDisplayValue('words of B')).toBeInTheDocument();
    expect(screen.queryByDisplayValue('Found A')).toBeNull();
  });

  it('drops search results that were still loading', async () => {
    const found = later();
    vi.stubGlobal('fetch', vi.fn(() => found.promise));
    render(<TagEditorWindow />);
    await open(A);
    await click('Search Online');
    await open(B);
    await act(async () => found.done(json(ITUNES)));
    expect(screen.queryByText('Use this')).toBeNull();
    expect(screen.getByText('Search Online')).toBeEnabled();
  });

  it('sends lyrics only when they were edited', async () => {
    const saving = later();
    render(<TagEditorWindow />);
    await open(A);
    writeTag.mockReturnValueOnce(saving.promise);
    await click('Save Tags to File');
    await open(B);
    await act(async () => saving.done({ success: true })); // A's save ends after B is open
    await click(/Save Tags to File|Saved/);
    expect(writeTag.mock.calls.map(([p, tags]) => [p, 'lyrics' in tags])).toEqual([['/a.mp3', false], ['/b.mp3', false]]);
    fireEvent.change(screen.getByDisplayValue('words of B'), { target: { value: 'new words' } });
    await click(/Save Tags to File|Saved/);
    expect(writeTag.mock.calls[2][1].lyrics).toBe('new words');
  });
});
