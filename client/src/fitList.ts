// A list that drops down from a box inside a popup (the phone field's country list, a search box's list) never makes
// the popup scroll: it stays inside the popup with 16px to the popup's border. When it would run past the bottom the
// popup grows taller (as far as its max-height allows), then the list gets shorter (never under 3 entries), and only
// when even that does not fit does the list open above its box. Closing the list gives the room back (unfitList).
// Each list keeps its own share of the room, so one list closing does not shrink the popup under another one.
// A box that is not inside a popup (.modal) is left alone: fitList returns false.

const CLEAR = 16;                                         // space kept between the list and the popup's border
const room = new WeakMap<HTMLElement, Map<HTMLElement, number>>();  // popup → the height each open list needs

// the popup is at least as tall as its open lists need (min-height; the popup's own max-height stays the limit)
function hold(popup: HTMLElement, list: HTMLElement, px: number) {
  const all = room.get(popup) ?? new Map<HTMLElement, number>();
  room.set(popup, all);
  if (px > 0) all.set(list, px); else all.delete(list);
  const most = Math.max(0, ...all.values());
  popup.style.minHeight = most ? most + 'px' : '';
}

// pop: the list as it is placed (absolute, under its box); scroller: the part of it that scrolls (gets shorter).
// Call it each time the list opens and when its entries change; the room it takes only grows until unfitList.
export function fitList(pop: HTMLElement, scroller: HTMLElement): boolean {
  const popup = pop.closest<HTMLElement>('.modal'), box = pop.offsetParent as HTMLElement | null;
  if (!popup || !box || !popup.contains(box)) return false;
  pop.style.top = pop.style.bottom = scroller.style.maxHeight = '';

  // where things are inside the popup's content, from its top (scrolling and the opening animation's scale left out)
  const frame = popup.getBoundingClientRect(), scale = frame.height / popup.offsetHeight || 1;
  const y = (el: HTMLElement) => (el.getBoundingClientRect().top - frame.top) / scale - popup.clientTop + popup.scrollTop;
  const boxTop = y(box), boxEnd = boxTop + box.offsetHeight, popTop = y(pop), tall = pop.offsetHeight;
  const gap = popTop >= boxEnd ? popTop - boxEnd : boxTop - popTop - tall;   // the page's space between box and list
  const below = boxEnd + gap, above = boxTop - gap;

  // how tall the popup's content is without the list, and how tall the popup may get
  pop.style.display = 'none';
  const content = popup.scrollHeight;
  pop.style.display = '';
  const edges = popup.offsetHeight - popup.clientHeight;
  const limit = Math.max(content, (parseFloat(getComputedStyle(popup).maxHeight) || Infinity) - edges);
  const mine = room.get(popup)?.get(pop) ?? 0;
  const take = (need: number) => hold(popup, pop, Math.max(mine, need > content ? need + edges : 0));

  // the list may get shorter down to 3 entries (all of them when it has 3 or fewer)
  const fourth = scroller.querySelectorAll<HTMLElement>('[role="option"]')[3];
  const least = fourth ? fourth.offsetTop + scroller.offsetHeight - scroller.clientHeight : scroller.offsetHeight;
  const spare = Math.max(0, scroller.offsetHeight - least);
  const shorten = (by: number) => { scroller.style.maxHeight = scroller.offsetHeight - by + 'px'; };
  const openUp = () => { pop.style.top = 'auto'; pop.style.bottom = `calc(100% + ${gap}px)`; };

  const needBelow = below + tall + CLEAR, overAbove = tall + CLEAR - above;
  if (needBelow <= limit) take(needBelow);                                              // the popup grows to hold it
  else if (needBelow - limit <= spare) { shorten(needBelow - limit); take(limit); }     // the list gets shorter
  else if (overAbove <= 0) openUp();                                                    // no room below: above the box
  else if (overAbove <= spare) { shorten(overAbove); openUp(); }
  else { shorten(spare); take(limit); }                                                 // the window is too short for it
  return true;
}

// the list closed: the popup goes back to its own height and the list to its own place and length
export function unfitList(pop: HTMLElement, scroller: HTMLElement) {
  pop.style.top = pop.style.bottom = scroller.style.maxHeight = '';
  const popup = pop.closest<HTMLElement>('.modal');
  if (popup) hold(popup, pop, 0);
}
