import assert from 'node:assert/strict';

class MockHTMLElement {
  offsetLeft = 0;
  offsetTop = 0;
  offsetWidth = 0;
  offsetHeight = 0;
  scrollLeft = 0;
  scrollTop = 0;
  clientLeft = 0;
  clientTop = 0;
  offsetParent: MockHTMLElement | null = null;
  private rect: DOMRect = {
    left: 0,
    top: 0,
    right: 0,
    bottom: 0,
    width: 0,
    height: 0,
    x: 0,
    y: 0,
    toJSON() {
      return this;
    },
  };

  setRect(left: number, top: number, width: number, height: number) {
    this.rect = {
      left,
      top,
      right: left + width,
      bottom: top + height,
      width,
      height,
      x: left,
      y: top,
      toJSON() {
        return this;
      },
    };
  }

  getBoundingClientRect(): DOMRect {
    return this.rect;
  }
}

(globalThis as unknown as { HTMLElement: typeof MockHTMLElement }).HTMLElement =
  MockHTMLElement;

async function main() {
  const { measureUnscaledRect } = await import(
    '../src/components/ui/GlideHighlightList'
  );

  // 1. Scale(0.96) .popover invariance via offsetParent walk
  {
    const container = new MockHTMLElement();
    container.offsetWidth = 628;
    container.offsetHeight = 200;
    container.scrollTop = 0;
    // Scaled getBoundingClientRect (0.96x) simulating mid-popover-in frame
    container.setRect(100, 100, 628 * 0.96, 200 * 0.96);

    const item = new MockHTMLElement();
    item.offsetParent = container;
    item.offsetLeft = 6;
    item.offsetTop = 42;
    item.offsetWidth = 616;
    item.offsetHeight = 36;
    item.setRect(100 + 6 * 0.96, 100 + 42 * 0.96, 616 * 0.96, 36 * 0.96);

    const geom = measureUnscaledRect(
      container as unknown as HTMLElement,
      item as unknown as HTMLElement,
    );
    assert.deepEqual(
      geom,
      { x: 6, y: 42, w: 616, h: 36 },
      'offsetParent walk must ignore ancestor scale(0.96)',
    );
  }

  // 2. Nested offsetParent chain + clientLeft/clientTop + scrolled intermediate ancestor
  {
    const container = new MockHTMLElement();
    container.offsetWidth = 640;
    container.offsetHeight = 320;
    container.clientLeft = 2; // must NOT be added for container itself
    container.clientTop = 2;
    container.scrollTop = 80; // must NOT be double-subtracted when container is offsetParent

    const scroller = new MockHTMLElement();
    scroller.offsetParent = container;
    scroller.offsetLeft = 10;
    scroller.offsetTop = 50;
    scroller.clientLeft = 1;
    scroller.clientTop = 3;
    scroller.scrollLeft = 12;
    scroller.scrollTop = 40;

    const item = new MockHTMLElement();
    item.offsetParent = scroller;
    item.offsetLeft = 8;
    item.offsetTop = 100;
    item.offsetWidth = 300;
    item.offsetHeight = 32;

    const geom = measureUnscaledRect(
      container as unknown as HTMLElement,
      item as unknown as HTMLElement,
    );
    // x = item.offsetLeft (8) + scroller.clientLeft (1) + scroller.offsetLeft (10) - scroller.scrollLeft (12) = 7
    // y = item.offsetTop (100) + scroller.clientTop (3) + scroller.offsetTop (50) - scroller.scrollTop (40) = 113
    assert.deepEqual(
      geom,
      { x: 7, y: 113, w: 300, h: 32 },
      'nested offsetParent walk must include intermediate borders/scroll and exclude container scroll',
    );
  }

  // 3. item.scrollTop = 24 and item.scrollLeft = 15 must NOT shift pill position
  {
    const container = new MockHTMLElement();
    container.offsetWidth = 400;
    container.offsetHeight = 200;

    const item = new MockHTMLElement();
    item.offsetParent = container;
    item.offsetLeft = 12;
    item.offsetTop = 48;
    item.offsetWidth = 220;
    item.offsetHeight = 64;
    item.scrollTop = 24;
    item.scrollLeft = 15;

    const geom = measureUnscaledRect(
      container as unknown as HTMLElement,
      item as unknown as HTMLElement,
    );
    assert.deepEqual(
      geom,
      { x: 12, y: 48, w: 220, h: 64 },
      'item own scrollTop/scrollLeft must never be subtracted from pill x/y',
    );
  }

  // 4. Fallback when container is NOT an offsetParent (static positioning) under scale(0.96)
  {
    const container = new MockHTMLElement();
    container.offsetWidth = 600;
    container.offsetHeight = 200;
    container.scrollLeft = 0;
    container.scrollTop = 20;
    container.setRect(50, 80, 600 * 0.96, 200 * 0.96);

    const item = new MockHTMLElement();
    item.offsetParent = null; // does not reach container
    item.offsetWidth = 580;
    item.offsetHeight = 36;
    item.setRect(50 + 10 * 0.96, 80 + 36 * 0.96, 580 * 0.96, 36 * 0.96);

    const geom = measureUnscaledRect(
      container as unknown as HTMLElement,
      item as unknown as HTMLElement,
    );
    assert.deepEqual(
      geom,
      { x: 10, y: 56, w: 580, h: 36 },
      'fallback must undo ancestor scale(0.96) and add container.scrollTop',
    );
  }

  // 5. Hidden zero-sized item returns null
  {
    const container = new MockHTMLElement();
    const item = new MockHTMLElement();
    item.offsetParent = container;
    item.offsetWidth = 0;
    item.offsetHeight = 0;
    const geom = measureUnscaledRect(
      container as unknown as HTMLElement,
      item as unknown as HTMLElement,
    );
    assert.equal(geom, null, 'zero-sized item must return null');
  }

  console.log('self-check-glide: all 5 assertions passed');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
