// Whether things should hold still: the device's "reduce motion" setting. Anything that animates asks motionOff()
// and listens with onMotionChange() for the setting changing while the page is open.

const reduce = () => (typeof matchMedia === 'function' ? matchMedia('(prefers-reduced-motion: reduce)') : null);

/** True when the device asks for reduced motion. */
export const motionOff = () => reduce()?.matches ?? false;

/** Calls fn when the reduced-motion setting changes (off: animations must now stop). Returns a function that stops listening. */
export function onMotionChange(fn: (off: boolean) => void) {
  const m = reduce();
  if (!m) return () => {};
  const on = (e: MediaQueryListEvent) => fn(e.matches);
  m.addEventListener('change', on);
  return () => m.removeEventListener('change', on);
}
