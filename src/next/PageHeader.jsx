import Field from './ui/Field.jsx';
import { IconButton } from './ui/Button.jsx';

// The top of a Library page: its name (in a narrow window the name is the menu of places) or the way
// back, how many there are, what else it needs (`children`), and its search. `onDown(play)`: out of the
// search with ↓, or with Return (`play`).
export default function PageHeader({ title, count, onBack, onPlaces, query, onQuery, searchRef, onLeave, onDown, children }) {
  return (
    <header>
      {onBack ? <IconButton name="back" label="Back" onClick={onBack} />
        : <h1>{onPlaces ? <button className="nx-drop" aria-haspopup="menu" onClick={(e) => onPlaces(e.currentTarget.getBoundingClientRect())}>{title}</button> : title}</h1>}
      <span className="nx-count" role="status">{count}</span>
      {children}
      <Field search label="Search" value={query} onChange={onQuery} inputRef={searchRef} onLeave={onLeave}
        onKeyDown={(e) => { if (e.key !== 'ArrowDown' && (e.key !== 'Enter' || !query.trim())) return; if (onDown(e.key === 'Enter') !== false) e.preventDefault(); }} />
    </header>
  );
}
