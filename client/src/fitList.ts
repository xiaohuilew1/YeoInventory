// A list that drops down from a box inside a popup (the phone field's country list, a search box's list) never changes
// the popup: the popup keeps its height and never scrolls because of the list. The list stays inside the part of the
// popup on screen, 16px clear of its border. It opens under its box when it fits there; near the bottom it opens above
// its box; when neither side has room for all of it, it takes the side with more room and gets shorter to fit, so
// only the list scrolls. While it stays open it keeps its side, so typing in the box (fewer entries) does not make it
// jump. Closing the list puts it back under its box at its own length (unfitList).
// A box that is not inside a popup (.modal) is left alone: fitList returns false.

const CLEAR = 16;                              // space kept between the list and the popup's border
const upward = new WeakSet<HTMLElement>();     // the open lists that opened above their box

// pop: the list as it is placed (absolute, under its box); scroller: the part of it that scrolls (gets shorter).
// Call it each time the list opens and when its entries change.
export function fitList(pop: HTMLElement, scroller: HTMLElement): boolean {
  const popup = pop.closest<HTMLElement>('.modal'), box = pop.offsetParent as HTMLElement | null;
  if (!popup || !box || !popup.contains(box)) return false;
  pop.style.top = pop.style.bottom = scroller.style.maxHeight = '';

  // where things are inside the popup's content, from its top (scrolling and the opening animation's scale left out)
  const frame = popup.getBoundingClientRect(), scale = frame.height / popup.offsetHeight || 1;
  const y = (el: HTMLElement) => (el.getBoundingClientRect().top - frame.top) / scale - popup.clientTop + popup.scrollTop;
  const boxTop = y(box), boxEnd = boxTop + box.offsetHeight, popTop = y(pop), tall = pop.offsetHeight;
  const gap = popTop >= boxEnd ? popTop - boxEnd : boxTop - popTop - tall;   // the page's space between box and list

  // the room under and above the box, inside the part of the popup on screen
  const roomBelow = popup.scrollTop + popup.clientHeight - CLEAR - (boxEnd + gap);
  const roomAbove = boxTop - gap - (popup.scrollTop + CLEAR);

  const side = (up: boolean) => {
    if (up) { pop.style.top = 'auto'; pop.style.bottom = `calc(100% + ${gap}px)`; upward.add(pop); }
    else upward.delete(pop);
  };

  // all of it fits: on the side it is already on, else under the box, else above it
  const keepUp = upward.has(pop) && tall <= roomAbove;
  if (keepUp || (tall > roomBelow && tall <= roomAbove)) { side(true); return true; }
  if (tall <= roomBelow) { side(false); return true; }

  // neither side holds all of it: the side with more room, and the list gets shorter to fit there, never under one
  // entry (only a window too short even for one entry lets the list reach past the popup's edge)
  const up = roomAbove > roomBelow;
  side(up);
  const first = scroller.querySelector<HTMLElement>('[role="option"]');
  const one = first ? first.offsetTop + first.offsetHeight + scroller.offsetHeight - scroller.clientHeight : scroller.offsetHeight;
  const cut = Math.min(tall - (up ? roomAbove : roomBelow), scroller.offsetHeight - one);
  if (cut > 0) scroller.style.maxHeight = scroller.offsetHeight - cut + 'px';
  return true;
}

// the list closed: back to its own place and length
export function unfitList(pop: HTMLElement, scroller: HTMLElement) {
  pop.style.top = pop.style.bottom = scroller.style.maxHeight = '';
  upward.delete(pop);
}
