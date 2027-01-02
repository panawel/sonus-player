import { Button } from './ui/Button.jsx';

// The first launch: one sentence and one button. Then the count, while the covers come up behind it.
// `busy`: that count is going on. `trouble`: the library could not be read, so it only looks empty: 'unreadable' (nothing is saved until
// Sonus is opened again) or 'damaged' (there was no backup to go back to).
export default function FirstRun({ adding, busy, trouble, onChoose, onStop }) {
  const many = (x) => x.toLocaleString('en-US');
  const [title, text] = trouble ? ['Your songs are not here', trouble === 'unreadable' ? 'Sonus could not read its library. Your music files are safe. Close Sonus and open it again.' : 'The library file was damaged. Your music files are safe, and you can add them again.']
    : !busy ? ['Bring your music', 'Drop a folder anywhere on this window. Your files stay where they are.']
      : !adding.total ? ['Looking for songs', 'Your files stay where they are.']
        : adding.finished ? [many(adding.added), adding.added === 1 ? 'song is ready' : 'songs are ready']
          : [many(adding.done), `of ${many(adding.total)} songs. You can already play the ones that are here.`];
  return (
    <section className="nx-first" data-busy={busy || undefined} aria-label="Welcome to Sonus">
      <h1>{title}</h1>
      <p>{text}</p>
      {!busy && trouble !== 'unreadable' && <Button kind="main" onClick={onChoose}>Choose a folder</Button>}
      {busy && !adding.finished && <Button onClick={onStop}>Stop</Button>}
      {busy && <span className="nx-hidden-words" role="status">{adding.finished ? `${title} ${text}` : 'Adding songs'}</span>}
    </section>
  );
}
