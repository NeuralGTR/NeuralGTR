// Scrolls to the words whose middle is at x, y, wherever that is: first the boxes that hold them, from the inside out, then the page.
(x, y) => {
  const at = (n) => {
    const r = document.createRange();
    r.selectNodeContents(n);
    return [...r.getClientRects()].some((b) => x >= b.left && x <= b.right && y >= b.top && y <= b.bottom);
  };
  const texts = document.createTreeWalker(document, NodeFilter.SHOW_TEXT);
  let box = null;
  while (!box && texts.nextNode()) if (at(texts.currentNode)) box = texts.currentNode.parentElement;
  const into = (el, top, bottom, left, right) => {
    const was = [el.scrollLeft, el.scrollTop];
    const by = { left: x < left || x > right ? x - (left + right) / 2 : 0, top: y < top || y > bottom ? y - (top + bottom) / 2 : 0, behavior: "instant" };
    if (by.left || by.top) el.scrollBy(by);
    x -= el.scrollLeft - was[0];
    y -= el.scrollTop - was[1];
  };
  const page = document.scrollingElement ?? document.documentElement;
  for (let el = box; el && el !== page && el !== document.body; el = el.parentElement) {
    const b = el.getBoundingClientRect();
    if (/auto|scroll|hidden/.test(getComputedStyle(el).overflow)) into(el, b.top, b.bottom, b.left, b.right);
  }
  // Not under a bar that stays at the top.
  into(page, innerHeight * 0.15, innerHeight * 0.95, 0, innerWidth);
}
