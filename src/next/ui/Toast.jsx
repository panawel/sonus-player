import './ui.css';

// A short message. `actions`: up to two { label, onPick }. `progress`: 0..1, a line along its bottom.
export default function Toast({ text, actions = [], progress = null, onClose }) {
  return (
    <div className="nx-toast" role="status">
      <span dir="auto">{text}</span>
      {actions.slice(0, 2).map((a) => <button key={a.label} onClick={() => { a.onPick(); onClose?.(); }}>{a.label}</button>)}
      {progress !== null && <i style={{ transform: `scaleX(${Math.min(1, Math.max(0, progress))})` }} />}
    </div>
  );
}
