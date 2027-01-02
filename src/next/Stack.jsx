import Icon from './ui/Icon.jsx';
import './sets.css';

// A Set's sign in the sidebar and in the picker: its first covers, one behind the other.
export default function Stack({ covers }) {
  const shown = covers.filter((c) => c.thumb);
  return <span className="nx-mini" aria-hidden="true">{shown.length ? shown.map((c) => <img key={c.id} src={c.thumb} alt="" draggable={false} />) : <i><Icon name="note" /></i>}</span>;
}
export const NewMark = () => <span className="nx-mini" aria-hidden="true"><i><Icon name="plus" /></i></span>;
