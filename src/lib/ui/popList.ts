import autoAnimate from '@formkit/auto-animate';

// Ref callback for a list container: when its children change, new ones pop in,
// removed ones fade out, and the rest glide to their new places. No reload, no jump.
export function popList(el: HTMLElement | null) {
  if (el) autoAnimate(el, { duration: 220, easing: 'ease-out' });
}
