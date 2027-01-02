// Keep as Set: up to five covers leave their rows, meet in a stack, and go to where the Set now stands.
// One short movement, 600 ms, and only with things already on screen; none with Reduce Motion.
const MS = 600, MOST = 5;

/** `covers`: the <img>s they start from. `to()`: the element they end in, asked for once it is there. */
export function gather(covers, to) {
  if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
  const from = covers.map((img) => ({ src: img.src, r: img.getBoundingClientRect() })).filter(({ r }) => r.width && r.top > -r.height && r.top < window.innerHeight).slice(0, MOST);
  if (!from.length) return;
  requestAnimationFrame(() => {
    const end = to()?.getBoundingClientRect();
    if (!end) return;
    const size = 92, x = from.reduce((s, f) => s + f.r.left, 0) / from.length - 90, y = from.reduce((s, f) => s + f.r.top, 0) / from.length - 20;
    from.toReversed().forEach(({ src, r }, k) => {
      const i = from.length - 1 - k; // (the first song's ends up in front)
      const img = Object.assign(document.createElement('img'), { src, alt: '', className: 'nx-gather' });
      img.style.width = img.style.height = `${size}px`;
      document.querySelector('.nx')?.append(img);
      const at = (px, py, s, turn) => `translate(${px}px, ${py}px) rotate(${turn}deg) scale(${s})`;
      img.animate([
        { transform: at(r.left, r.top, r.width / size, 0), opacity: 1, easing: 'cubic-bezier(.2, .8, .2, 1)' },
        { transform: at(x + i * 9, y - i * 7, 1, i * 3 - 4), opacity: 1, offset: 0.55, easing: 'cubic-bezier(.5, 0, .2, 1)' },
        { transform: at(end.left + 8, end.top + 3, 30 / size, 0), opacity: 0.9 },
      ], { duration: MS, fill: 'both' }).finished.catch(() => {}).finally(() => img.remove());
    });
  });
}
