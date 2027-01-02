import { useMemo, useState } from 'react';
import { IconButton } from './ui/Button.jsx';
import { careOf, songsOf } from './care.js';
import './care.css';

const n = (x) => x.toLocaleString('en-US');

// Lines of a bar each: what it is, how many, and a way to see them.
function Bars({ title, rows, onOpen }) {
  const most = Math.max(...rows.map((r) => r.count));
  return (
    <section aria-label={title}>
      <h2>{title}</h2>
      {rows.map((r) => (
        <button key={r.id} className="nx-care-bar" aria-label={`${r.name}, ${songsOf(r.count)}`} onClick={() => onOpen(r.id)}>
          <span>{r.name}</span><i style={{ '--part': r.count / most }} /><em>{n(r.count)}</em>
        </button>
      ))}
    </section>
  );
}

// A column for each year. Pointed at, or reached with the arrows, a year says its number below.
function Years({ years, older, onOpen }) {
  const [at, setAt] = useState(null);
  const most = Math.max(...years.map((y) => y.count));
  const filled = years.filter((y) => y.count);
  const step = (e) => {
    const by = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
    const from = filled.findIndex((y) => String(y.year) === e.target.dataset.year);
    if (!by || from < 0) return;
    e.preventDefault();
    const to = filled[from + by];
    if (to) e.currentTarget.querySelector(`[data-year="${to.year}"]`).focus();
  };
  const shown = years.find((y) => y.year === at);
  const stop = at && shown?.count ? at : filled.at(-1)?.year; // (Tab stops at one of them)
  return (
    <section aria-label="Years">
      <h2>Years</h2>
      <div className="nx-care-years" role="group" aria-label="Songs by year" onKeyDown={step} onPointerLeave={() => setAt(null)}>
        {years.map((y) => (y.count
          ? <button key={y.year} data-year={y.year} tabIndex={y.year === stop ? 0 : -1} aria-label={`${y.year}, ${songsOf(y.count)}`} onPointerEnter={() => setAt(y.year)} onFocus={() => setAt(y.year)} onClick={() => onOpen(String(y.year))}><i style={{ '--part': y.count / most }} /></button>
          : <span key={y.year} onPointerEnter={() => setAt(null)} />))}
      </div>
      <p className="nx-care-at">
        <span>{years[0].year}</span>
        <b>{shown?.count ? `${shown.year}, ${songsOf(shown.count)}` : older ? `${songsOf(older)} ${older === 1 ? 'is' : 'are'} older` : ''}</b>
        <span>{years.length > 1 && years.at(-1).year}</span>
      </p>
    </section>
  );
}

// Care: what the library is missing, and what it is made of. Every number opens those songs; what is
// missing is put right there (FixPanel.jsx). Counted when the page opens or the library changes.
export default function Care({ library, onBack, onPlaces, onOpen }) {
  const care = useMemo(() => careOf(library), [library]);
  return (
    <main className="nx-page nx-page-in nx-care scrollable" aria-label="Care" tabIndex={-1}>
      <header>
        {onPlaces ? <h1><button className="nx-drop" aria-haspopup="menu" onClick={(e) => onPlaces(e.currentTarget.getBoundingClientRect())}>Care</button></h1>
          : <IconButton name="back" label="Back" onClick={onBack} />}
      </header>
      <div className="nx-care-in">
        {!onPlaces && <h1>Care</h1>}
        <p className="nx-care-all">{songsOf(care.songs)}. {care.complete === care.songs ? 'Nothing is missing.' : care.complete ? `${n(care.complete)} ${care.complete === 1 ? 'has' : 'have'} everything.` : 'Each is missing something.'}</p>
        <div className="nx-care-gaps">
          {care.gaps.map((g) => <button key={g.id} disabled={!g.count} aria-label={g.count ? `${songsOf(g.count)} with ${g.words}` : `No song with ${g.words}`} onClick={() => onOpen('missing', g.id)}><b>{n(g.count)}</b><span>{g.words}</span></button>)}
        </div>
        {care.years.length > 0 && <Years years={care.years} older={care.older} onOpen={(y) => onOpen('year', y)} />}
        <div className="nx-care-two">
          {care.qualities.length > 0 && <Bars title="Sound quality" rows={care.qualities} onOpen={(id) => onOpen('quality', id)} />}
          {care.languages.length > 0 && <Bars title="Languages" rows={care.languages} onOpen={(id) => onOpen('language', id)} />}
        </div>
      </div>
    </main>
  );
}
