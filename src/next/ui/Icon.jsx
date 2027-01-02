// The new design's icons: heavy, rounded, filled where they can be, so they hold on a picture.
const PATHS = {
  play: <path d="M7 4.6v14.8c0 1 1.1 1.6 2 1.1l11.4-7.4a1.3 1.3 0 0 0 0-2.2L9 3.5c-.9-.5-2 .1-2 1.1z" />,
  pause: <><rect x="5" y="3.5" width="5" height="17" rx="1.5" /><rect x="14" y="3.5" width="5" height="17" rx="1.5" /></>,
  next: <path d="M2 6.3v11.4c0 .9 1 1.4 1.7.9l7.8-5.4v4.5c0 .9 1 1.4 1.7.9l8.3-5.7a1.1 1.1 0 0 0 0-1.8l-8.3-5.7c-.7-.5-1.7 0-1.7.9v4.5L3.7 5.4C3 4.9 2 5.4 2 6.3z" />,
  shuffle: <path className="nx-line" d="M2.5 7h3.4c1.5 0 2.5.7 3.3 1.9l4.3 6.2c.8 1.2 1.8 1.9 3.3 1.9H20M2.5 17h3.4c1.5 0 2.5-.7 3.3-1.9M12.8 9c.9-1.3 2-2 3.5-2H20M17.8 4.2 20.8 7l-3 2.800M17.8 14.200l3 2.8-3 2.8" />,
  repeat: <path className="nx-line" d="M4 11.500V10a3.5 3.5 0 0 1 3.5-3.500H19M16 3.300l3.2 3.200L16 9.700M20 12.500V14a3.5 3.5 0 0 1-3.5 3.500H5M8 20.700l-3.2-3.200L8 14.3" />,
  volume: <><path d="M3 9.500v5c0 .6.4 1 1 1h3l4.3 3.700c.7.5 1.7.1 1.7-.8V5.600c0-.9-1-1.3-1.7-.8L7 8.500H4c-.6 0-1 .4-1 1z" /><path className="nx-line" d="M16 9.200a4 4 0 0 1 0 5.600M18.8 6.400a8 8 0 0 1 0 11.2" /></>,
  mute: <><path d="M3 9.500v5c0 .6.4 1 1 1h3l4.3 3.700c.7.5 1.7.1 1.7-.8V5.600c0-.9-1-1.3-1.7-.8L7 8.500H4c-.6 0-1 .4-1 1z" /><path className="nx-line" d="m16.5 9.5 5 5m0-5-5 5" /></>,
  heart: <path d="M12 20.600c-.4 0-.8-.1-1.1-.4C6.4 16.7 2.5 13.3 2.5 9.1 2.5 6 4.8 3.7 7.7 3.700c1.7 0 3.3.8 4.3 2.2 1-1.4 2.6-2.2 4.3-2.2 2.9 0 5.2 2.3 5.2 5.4 0 4.2-3.9 7.6-8.4 11.1-.3.3-.7.4-1.1.4z" />,
  lyrics: <path fillRule="evenodd" d="M5.5 3.500h13a3 3 0 0 1 3 3v8a3 3 0 0 1-3 3h-5.300L9 21.200c-.7.6-1.7.1-1.7-.8v-2.900H5.500a3 3 0 0 1-3-3v-8a3 3 0 0 1 3-3zM7 8.200v3h2c0 1-.5 1.6-1.4 1.900l.5 1.200c1.7-.5 2.7-1.7 2.7-3.800V8.200zm6.3 0v3h2c0 1-.5 1.6-1.4 1.900l.5 1.200c1.7-.5 2.7-1.7 2.7-3.800V8.200z" />,
  songs: <><rect x="3" y="4" width="4.6" height="4.6" rx="1.3" /><rect x="3" y="10.5" width="4.6" height="4.6" rx="1.3" /><rect x="3" y="17" width="4.6" height="4.6" rx="1.3" /><path className="nx-line" d="M11.5 6.300H20M11.5 12.800H20M11.5 19.300H17" /></>,
  back: <path className="nx-line" d="M15 5.5 8.5 12 15 18.5" />,
  open: <path className="nx-line" d="M9 5.5 15.500 12 9 18.500" />,
  upnext: <><rect x="3" y="4" width="18" height="8.4" rx="2.6" /><path className="nx-line" d="M4.3 16.2h15.4M4.3 20.5h9.4" /></>,
  more: <><circle cx="5" cy="12" r="2.3" /><circle cx="12" cy="12" r="2.3" /><circle cx="19" cy="12" r="2.3" /></>,
  search: <path d="M10.5 3a7.5 7.5 0 1 0 4.6 13.400l4.2 4.200a1.3 1.3 0 0 0 1.8-1.800l-4.2-4.200A7.5 7.5 0 0 0 10.5 3zm0 2.600a4.9 4.9 0 1 1 0 9.8 4.9 4.9 0 0 1 0-9.800z" />,
  plus: <path className="nx-line" d="M12 4.500v15M4.5 12h15" />,
  note: <path d="M9.500 4.700v9.500a3.700 3.700 0 1 0 2.300 3.400V8.300l6.700-1.500v5.400a3.700 3.700 0 1 0 2.300 3.400V3.300c0-.8-.7-1.400-1.500-1.200l-8.300 1.400c-.9.200-1.500.5-1.500 1.200z" />,
  grow: <path className="nx-line" d="M14 4.500h5.500V10M19 5l-6 6M10 19.500H4.500V14M5 19l6-6" />,
  small: <><rect className="nx-line" x="3" y="5" width="18" height="14" rx="3.5" /><rect x="11.5" y="11" width="6.5" height="5" rx="1.3" /></>,
  close: <path className="nx-line" d="m6.5 6.5 11 11m0-11-11 11" />,
};

export default function Icon({ name }) {
  return <svg viewBox="0 0 24 24" aria-hidden="true" className={name === 'previous' ? 'nx-icon nx-flip' : 'nx-icon'}>{PATHS[name === 'previous' ? 'next' : name]}</svg>;
}
