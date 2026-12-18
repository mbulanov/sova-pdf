// One live editcore page. Only nearby sheets and visible thumbnails need
// bitmaps. Previewing a page must never change the engine's current page,
// selection, history or cache ownership.
function preview(engine, index, maxSize) {
  const { M } = engine;
  const cached = engine._pageCache?.get(index);
  const page = cached || M._FPDF_LoadPage(engine.doc, index);
  if (!page) return;
  try {
    const pageWidth = M._FPDF_GetPageWidthF(page);
    const pageHeight = M._FPDF_GetPageHeightF(page);
    const longest = Math.max(pageWidth, pageHeight);
    if (!(longest > 0) || longest > 30000) return;
    const view = Object.assign(Object.create(engine), { page, pageWidth, pageHeight, _renderScratch: null });
    const { width, height, data } = view.renderPage(maxSize / longest);
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    canvas.getContext('2d').putImageData(new ImageData(data, width, height), 0, 0);
    return { canvas, pageWidth, pageHeight };
  } finally {
    if (!cached) M._FPDF_ClosePage(page);
  }
}

export function setupPages(api, t) {
  const byId = id => document.getElementById(id);
  const stage = byId('stage'), wrap = byId('pageWrap'), input = byId('pageInput');
  const flow = document.createElement('div');
  flow.className = 'sova-flow';
  const rail = document.createElement('nav');
  rail.className = 'sova-thumbs';
  rail.setAttribute('aria-label', t.pages);
  stage.before(rail);
  stage.append(flow);
  const toggle = document.createElement('button');
  toggle.className = 'btn icon';
  toggle.title = t.pages;
  toggle.setAttribute('aria-label', t.pages);
  toggle.innerHTML = '<i class="ph ph-squares-four"></i>';
  byId('prev').before(toggle);
  let expanded = innerWidth >= 1150;
  let active = -1, zoom, sheets = [], thumbs = [];
  function setRail() {
    toggle.hidden = sheets.length < 2;
    rail.hidden = toggle.hidden || !expanded;
    toggle.setAttribute('aria-expanded', String(!rail.hidden));
  }
  toggle.onclick = () => {
    expanded = !expanded;
    setRail();
    api.fit();
  };
  const sizes = [];
  function size(i, width, height) {
    sizes[i] = [width, height];
    sheets[i].style.width = Math.round(width * zoom) + 'px';
    sheets[i].style.height = Math.round(height * zoom) + 'px';
    thumbs[i].style.aspectRatio = width + '/' + height;
  }
  const visible = new Set();
  function draw(el) {
    const i = Number(el.dataset.index);
    const small = el === thumbs[i];
    if (!visible.has(el) || (!small && i === active)) return;
    const result = preview(api.engine(), i, small ? 190 : 1500);
    if (!result) return;
    size(i, result.pageWidth, result.pageHeight);
    el.replaceChildren(result.canvas);
  }
  function observe(root) {
    return new IntersectionObserver(entries => {
      for (const { target, isIntersecting } of entries) {
        if (!target.isConnected) continue;
        if (isIntersecting) {
          visible.add(target);
          draw(target);
        } else {
          visible.delete(target);
          if (!target.contains(wrap)) target.replaceChildren();
        }
      }
    }, { root, rootMargin: '320px 0px' });
  }
  const pages = observe(stage), sidebar = observe(rail);

  function sync(scroll = true) {
    const engine = api.engine();
    if (!engine?.doc || !sheets.length) return;
    const i = engine.pageIndex;
    if (engine.pageCount !== sheets.length) return open();
    const old = active;
    active = i;
    if (zoom !== api.state.zoom) {
      zoom = api.state.zoom;
      sizes.forEach((dimensions, i) => size(i, ...dimensions));
    } else if (old === i) return;
    size(i, engine.pageWidth, engine.pageHeight);
    if (old !== i) {
      sheets[i].replaceChildren(wrap);
      if (old >= 0) {
        thumbs[old].removeAttribute('aria-current');
        draw(sheets[old]);
        draw(thumbs[old]);
      }
      thumbs[i].setAttribute('aria-current', 'page');
      if (!rail.hidden) thumbs[i].scrollIntoView({ block: 'nearest' });
    }
    if (scroll) stage.scrollTop = sheets[i].offsetTop;
  }
  function go(i, scroll = true) {
    if (!sheets[i]) return;
    if (i !== active) api.goToPage(i);
    sync(false);
    if (scroll) stage.scrollTop = sheets[i].offsetTop;
  }
  // Activate the page under the middle of the viewport, keeping the
  // wheel's position. Explicit navigation still aligns to the page top.
  stage.addEventListener('scroll', () => {
    if (active < 0 || stage.closest('[inert]')) return;
    const y = stage.scrollTop + stage.clientHeight / 2 - flow.offsetTop;
    const current = sheets[active];
    if (y >= current.offsetTop && y <= current.offsetTop + current.offsetHeight) return;
    // A fast wheel or scrollbar jump can land outside the last batch
    // delivered by IntersectionObserver. Look up the sheet by geometry.
    let lo = 0, hi = sheets.length - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (sheets[mid].offsetTop + sheets[mid].offsetHeight < y) lo = mid + 1;
      else hi = mid;
    }
    if (sheets[lo].offsetTop <= y) go(lo, false);
  });
  new MutationObserver(() => sync()).observe(byId('pageLabel'), { childList: true });
  window.addEventListener('keydown', e => {
    if (active < 0 || byId('text-editor-app').hidden) return;
    if (e.target === input && e.key === 'Enter') {
      e.preventDefault();
      e.stopImmediatePropagation();
      const i = input.valueAsNumber - 1;
      input.blur();
      go(i);
    } else if (['PageDown', 'PageUp'].includes(e.key) && !e.target.closest('input,select,textarea')) {
      e.preventDefault();
      e.stopImmediatePropagation();
      go(active + (e.key === 'PageDown' ? 1 : -1));
    }
  }, true);

  function open() {
    const engine = api.engine();
    pages.disconnect();
    sidebar.disconnect();
    visible.clear();
    flow.replaceChildren();
    rail.replaceChildren();
    active = -1;
    zoom = api.state.zoom;
    sizes.length = 0;
    sheets = [];
    thumbs = [];
    for (let i = 0; i < engine.pageCount; i++) {
      const sheet = document.createElement('div'), thumb = document.createElement('button');
      sheets.push(sheet);
      thumbs.push(thumb);
      sheet.dataset.index = thumb.dataset.index = i;
      thumb.dataset.number = i + 1;
      thumb.setAttribute('aria-label', t.page + ' ' + (i + 1));
      thumb.onclick = () => go(i);
      sheet.onclick = () => { if (active !== i) go(i, false); };
      size(i, engine.pageWidth, engine.pageHeight);
      flow.append(sheet);
      rail.append(thumb);
      pages.observe(sheet);
      sidebar.observe(thumb);
    }
    setRail();
    sync();
    api.fit();
  }
  return { open };
}
