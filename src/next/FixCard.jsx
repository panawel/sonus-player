import { Button, IconButton } from './ui/Button.jsx';
import { cardWords } from './care.js';

// Many songs being changed, or put back: how far it is, with Stop; then what came of it, with Undo.
// (the look of the card of music being added, AddCard.jsx)
export default function FixCard({ fixing, on }) {
  const { title, text } = cardWords(fixing);
  const { finished, done, total, failed, undo } = fixing;
  return (
    <section className="nx-add" data-of="fix" aria-label="Changing songs">
      <div className="nx-add-words"><b>{title}</b><span>{text}</span></div>
      <p className="nx-hidden-words" role="status">{finished ? `${title}. ${text}` : 'Changing songs'}</p>
      {!finished ? <Button onClick={on.stop}>Stop</Button> : <>
        {failed.length > 0 && <Button aria-haspopup="menu" onClick={(e) => on.failed(failed, e.currentTarget.getBoundingClientRect())}>Show</Button>}
        {undo && <Button onClick={undo}>Undo</Button>}
        <IconButton name="close" label="Close" onClick={on.close} />
      </>}
      {!finished && <i style={{ transform: `scaleX(${total ? done / total : 0})` }} />}
    </section>
  );
}
