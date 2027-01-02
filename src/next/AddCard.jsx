import { Button, IconButton } from './ui/Button.jsx';
import { addWords } from './addWords.js';

// Music being added: how far it is, with Stop; then what came in, with Play, Play next and Undo.
export default function AddCard({ adding, on }) {
  const { title, text } = addWords(adding);
  const { finished, covers, paths, added, done, total } = adding;
  return (
    <section className="nx-add" aria-label="Adding music">
      {covers.length > 0 && <div className="nx-add-covers" aria-hidden="true">{covers.map((c) => <img key={c} src={c} alt="" />)}</div>}
      <div className="nx-add-words"><b>{title}</b><span>{text}</span></div>
      {/* (spoken once at the start and once at the end, not at every count) */}
      <p className="nx-hidden-words" role="status">{finished ? `${title}. ${text}` : 'Adding songs'}</p>
      {!finished ? <Button onClick={on.stop}>Stop</Button> : <>
        {paths.length > 0 && <Button kind="main" onClick={on.play}>Play</Button>}
        {paths.length > 0 && <Button onClick={on.playNext}>Play next</Button>}
        {added > 0 && <Button onClick={on.undo}>Undo</Button>}
        <IconButton name="close" label="Close" onClick={on.close} />
      </>}
      {!finished && <i style={{ transform: `scaleX(${total ? done / total : 0})` }} />}
    </section>
  );
}
