import styles from './HomeSections.module.css'

const reduceMotion = typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)');
const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(x, a));
const bell = n => Math.exp(-n * n);

// DOMRects are rendered pixels. Position the reveal in the tile's local
// CSS pixels, including zoom applied by the public layout above the tile.
function pageScale(node) {
  if (node.currentCSSZoom > 0) return node.currentCSSZoom;
  const layout = node.closest('.public-layout');
  return layout ? Number(getComputedStyle(layout).zoom) || 1 : 1;
}

// Measure each real line, including partial last lines. Each protected area
// covers the union of both ends of the zoom, so it is safe at every frame.
function textZones(tile, heading, copy, zoom, lead) {
  const zones = [];
  const factor = pageScale(tile);
  const pill = tile.querySelector('.' + styles.sectionLabel);
  if (pill) zones.push({
    x0:pill.offsetLeft*factor, y0:pill.offsetTop*factor, x1:(pill.offsetLeft+pill.offsetWidth)*factor,
    y1:(pill.offsetTop+pill.offsetHeight)*factor, gap:8, feather:18
  });
  for (const block of [heading, copy]) {
    const title = block === heading;
    const style = getComputedStyle(block);
    const scale = style.transform === 'none' ? 1 : new DOMMatrixReadOnly(style.transform).a;
    const rect = block.getBoundingClientRect();
    const origin = (parseFloat(style.transformOrigin.split(' ')[1]) || 0) * factor;
    const endScale = title && !reduceMotion.matches ? zoom : 1;
    const dy = title && !lead && !reduceMotion.matches ? (window.innerWidth < 768 ? -1 : -3) : 0;
    const texts = document.createTreeWalker(block, NodeFilter.SHOW_TEXT);
    const range = document.createRange();
    while (texts.nextNode()) {
      if (!texts.currentNode.textContent.trim()) continue;
      range.selectNodeContents(texts.currentNode);
      for (const part of range.getClientRects()) {
        const top = (part.top - rect.top) / scale;
        const bottom = (part.bottom - rect.top) / scale;
        zones.push({
          x0: block.offsetLeft * factor + (part.left - rect.left) / scale,
          x1: block.offsetLeft * factor + (part.right - rect.left) / scale * endScale,
          y0: block.offsetTop * factor + Math.min(top, origin + (top - origin) * endScale + dy),
          y1: block.offsetTop * factor + Math.max(bottom, origin + (bottom - origin) * endScale + dy),
          gap: title ? (lead ? 13 : 10) : 9,
          feather: title && lead ? 36 : 23
        });
      }
    }
  }
  return zones;
}

function clearance(x, y, radius, zones) {
  let fade = 1;
  for (const {x0,x1,y0,y1,gap,feather} of zones) {
    const distance = Math.hypot(Math.max(x0-x,0,x-x1), Math.max(y0-y,0,y-y1));
    if (distance <= gap + radius) return 0;
    fade = Math.min(fade, (distance - gap - radius) / feather);
  }
  return fade * fade * (3 - 2 * fade);
}

function waveAt(progress) {
  const line = Array.from({length:61}, (_, index) => {
    const x = index / 60;
    const crest = 16 * Math.sin(2 * Math.PI * (x - .85 * progress + .18)) + 10 * (x - .5);
    const y = 101 - 102 * progress - Math.sin(Math.PI * progress) * crest;
    return (100 * x) + '% ' + y.toFixed(2) + '%';
  });
  return 'polygon(0% 100%,' + line.join(',') + ',100% 100%)';
}
const wave = Array.from({length:41}, (_, i) => waveAt(i / 40));
const reverseWave = [...wave].reverse();

function revealLayer(layer) {
  let animation, from = 0, to = 0, mode;
  function cancel() {
    if (animation) {
      animation.onfinish = null;
      animation.cancel();
      animation = null;
    }
    from = to = 0;
    delete layer.dataset.closing;
  }
  function play(target) {
    // Resume from the currently visible contour, even on rapid direction changes.
    const progress = animation?.effect.getComputedTiming().progress ?? 0;
    const start = from + (to - from) * progress;
    cancel();
    if (!layer.animate || Math.abs(start-target) < .001) return;
    from = start;
    to = target;
    const plan = mode === 'plan-wave';
    const length = target ? (plan ? 940 : 760) : (plan ? 800 : 680);
    const duration = length * Math.sqrt(Math.abs(to-from));
    const circle = p => 'circle(' + (72*p) + '% at 50% 50%)';
    let clipPath;
    if (!plan) clipPath = [circle(from), circle(to)];
    else if (from === 0 && to === 1) clipPath = wave;
    else if (from === 1 && to === 0) clipPath = reverseWave;
    else clipPath = Array.from({length:41}, (_,i) => waveAt(from + (to-from)*i/40));
    if (!target) layer.dataset.closing = 'true';
    const enterEase = plan ? 'cubic-bezier(.32,.08,.28,1)' : 'cubic-bezier(.23,.58,.3,1)';
    animation = layer.animate({clipPath}, {
      duration, fill:'both', easing: target ? enterEase : 'cubic-bezier(.32,.04,.32,1)'
    });
    if (!target) animation.onfinish = cancel;
  }
  return {
    enter(effect) { mode = effect; play(1); },
    exit() { play(0); },
    cancel
  };
}

// The points share one square lattice across all five tiles. Only the lighting
// responds to the pointer. Use whole pixels for pitch and center each dot on a pixel.
function makeGrid({width, height, left, top, ratio, lead, copyY, titleY, titleHeight, zones = []}) {
  const pitch = Math.round((window.innerWidth < 768 ? 14 : 16) * ratio);
  const startAt = offset => ((Math.round(pitch / 2) - Math.round(offset * ratio)) % pitch + pitch) % pitch + .5;
  const smooth = n => {
    const s = clamp(n);
    return s * s * (3 - 2 * s);
  };
  const points = [];
  const space = copyY - (titleY + titleHeight);
  const open = lead && space > 58;
  const centerY = open ? titleY + titleHeight + space * .51 : height * (lead ? .34 : .23);
  const depth = open ? Math.max(56, space * .57) : height * .36;
  const maxRadius = (lead ? 2.08 : 1.72) * Math.min(1, pitch / (16 * ratio));
  for (let sy = startAt(top); sy < height * ratio; sy += pitch) {
    const py = sy / ratio;
    for (let sx = startAt(left); sx < width * ratio; sx += pitch) {
      const px = sx / ratio;
      const u = px / width;
      const v = py / height;
      const edge = smooth(Math.min(px, py, width - px, height - py) / 26);
      const fade = clearance(px,py,maxRadius,zones);
      const mask = fade * (.35 + .65 * edge);
      // Soft, overlapping pools of blue. No hard changes in hue between columns.
      const axis = centerY - (u - .55) * depth * (open ? .85 : .4);
      const main = bell((py - axis) / depth) * bell((u - .64) / .57);
      const rim = bell((u - .94) / .26) * bell((v - .23) / .39);
      const light = .14 + .57 * main + .42 * rim;
      const color = smooth(.18 + .67 * u + .20 * (1 - v));
      const red = Math.round(80 - 52 * color);
      const green = Math.round(107 + 70 * color);
      points.push({px, py, light, mask, fade, rgb: 'rgb(' + red + ',' + green + ',255)'});
    }
  }
  return {points, maxRadius};
}

function dotField(tile, lead) {
  const layer = document.createElement('div');
  layer.className = styles.ink;
  layer.setAttribute('aria-hidden', 'true');
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d');
  layer.append(canvas);
  // A single clip edge switches both ink and type. The accessible
  // content remains in the card itself, outside this decorative layer.
  layer.inert = true;
  for (const child of tile.children) {
    if (child.matches('.' + styles.featureCard__topRow)) continue;
    const copy = child.cloneNode(true);
    copy.removeAttribute('id');
    for (const el of copy.querySelectorAll('[id]')) el.removeAttribute('id');
    layer.append(copy);
  }
  tile.append(layer);
  const reveal = revealLayer(layer);
  let width, height, grid, frame, enabled = false;
  let x, y, aimX, aimY, t;

  function measure() {
    if (!ctx) return;
    const rect = layer.getBoundingClientRect();
    // Percentage clips follow resizes without interrupting the reveal.
    const section = tile.closest('.' + styles.business).getBoundingClientRect();
    const ratio = Math.min(3, window.devicePixelRatio || 1);
    const left = rect.left - section.left;
    const top = rect.top - section.top;
    width = rect.width;
    height = rect.height;
    if (!width || !height) return;
    const w = Math.round(width * ratio);
    const h = Math.round(height * ratio);
    if (canvas.width !== w) canvas.width = w;
    if (canvas.height !== h) canvas.height = h;
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    const copy = tile.querySelector('.' + (lead ? styles.business__description : styles.featureCard__description));
    const heading = tile.querySelector('h1,h2,h3');
    const zoom = reduceMotion.matches ? 1 : Number(tile.style.getPropertyValue('--grow')) || 1;
    const factor = pageScale(tile);
    const titleHeight = heading.offsetHeight * zoom * factor;
    const alignTop = lead && window.matchMedia('(min-width:1025px)').matches;
    const shift = alignTop ? 0 : (titleHeight - heading.offsetHeight * factor) / 2;
    grid = makeGrid({
      width, height, left, top, ratio, lead,
      titleY: heading.offsetTop * factor - shift - (lead ? 0 : 3),
      zones: textZones(tile, heading, copy, zoom, lead),
      titleHeight, copyY: copy.offsetTop * factor
    });
    if (enabled) {
      x = aimX = clamp(aimX, 0, width);
      y = aimY = clamp(aimY, 0, height);
      requestDraw();
    }
  }

  function draw(now) {
    if (!ctx || !enabled || !grid) return;
    const damp = 1 - Math.exp(-clamp(now - t, 1, 64) / 96);
    t = now;
    x += (aimX - x) * damp;
    y += (aimY - y) * damp;
    const spread = clamp(width * .32, 96, 174);
    const halo = ctx.createRadialGradient(x, y, 0, x, y, spread * 1.55);
    halo.addColorStop(0, 'rgba(22,103,242,.094)');
    halo.addColorStop(1, 'rgba(22,103,242,0)');
    ctx.globalAlpha = 1;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = halo;
    ctx.fillRect(0, 0, width, height);
    for (const {px, py, light, mask, fade, rgb} of grid.points) {
      if (fade === 0) continue;
      const spot = Math.exp(-((px - x) ** 2 + (py - y) ** 2) / (spread * spread));
      const intensity = clamp(mask * (light + .40 * spot));
      const radius = .70 + (grid.maxRadius - .70) * intensity;
      ctx.globalAlpha = .04 * fade + .90 * intensity;
      ctx.fillStyle = rgb;
      ctx.beginPath();
      ctx.arc(px, py, radius, 0, Math.PI * 2);
      ctx.fill();
    }
    if (Math.abs(aimX - x) + Math.abs(aimY - y) > .25) requestDraw();
  }

  function requestDraw() {
    if (frame || !enabled) return;
    frame = requestAnimationFrame(now => {frame = 0; draw(now)});
  }
  function move(evt) {
    if (!enabled) return;
    const bounds = layer.getBoundingClientRect();
    aimX = clamp(evt.clientX - bounds.left, 0, width);
    aimY = clamp(evt.clientY - bounds.top, 0, height);
    requestDraw();
  }
  return {
    measure, move,
    show(effect,evt) {
      measure();
      enabled = true;
      reveal.enter(effect,evt);
      t = performance.now();
      x = aimX = width * .72;
      y = aimY = height * (lead ? .55 : .29);
      if (evt) move(evt);
      requestDraw();
    },
    hide() {
      reveal.exit();
      enabled = false;
      cancelAnimationFrame(frame);
      frame = 0;
    },
    reset: reveal.cancel,
    destroy() { this.hide(); reveal.cancel(); layer.remove() }
  };
}

// Keep line breaks, the footprint of the grid and the copy below each title stable.
function fitTitle(tile, lead) {
  const title = tile.querySelector('h1,h2,h3');
  const range = document.createRange();
  range.selectNodeContents(title);
  const current = getComputedStyle(title).transform;
  const k = current === 'none' ? 1 : new DOMMatrixReadOnly(current).a;
  const left = title.getBoundingClientRect().left;
  const used = Math.max(1, ...Array.from(range.getClientRects(), r => (r.right - left) / k));
  const compact = window.matchMedia('(max-width: 1024px)').matches;
  const edge = 3;
  const maxZoom = tile.closest('#root') && !compact ? (lead ? 1.11 : 1.13) : lead ? (compact ? 1.10 : 1.29) : 1.38;
  const zoom = clamp((title.offsetWidth + edge) * pageScale(tile) / used, 1, maxZoom);
  tile.style.setProperty('--grow', zoom.toFixed(3));
}

// Keep subgrid, line breaks and controls on the live, unmodified plan.
// A second, inert surface uses the measured rect of each grid cell so a
// moving wave never leaves a low-contrast strip through the text.
function planField(tile) {
  const layer = document.createElement('div');
  layer.className = styles.planInk;
  layer.inert = true;
  layer.setAttribute('aria-hidden','true');
  const cells = Array.from(tile.children, node => {
    // Keep a single real heading, price and link in each plan.
    const copy = node.cloneNode(true);
    for (const el of [copy,...copy.querySelectorAll('[id],[href],[role]')]) {
      for (const attr of ['id','role','href','aria-describedby']) el.removeAttribute(attr);
    }
    const decorate = element => {
      const span = document.createElement('span');
      span.className = element.className;
      if (element.hasAttribute('aria-disabled')) span.setAttribute('aria-disabled', 'true');
      span.dataset.caption = element.textContent;
      return span;
    };
    for (const child of copy.querySelectorAll('h3,strong,.' + styles.pricingCard__suffix)) {
      child.replaceWith(decorate(child));
    }
    const surface = copy.matches('a') ? decorate(copy) : copy;
    layer.append(surface);
    return {node,copy:surface};
  });
  tile.append(layer);
  const reveal = revealLayer(layer);
  function measure() {
    const origin = layer.getBoundingClientRect();
    const factor = pageScale(tile);
    const layout = cells.map(({node}) => node.getBoundingClientRect());
    cells.forEach(({copy},i) => {
      const r = layout[i];
      Object.assign(copy.style, {
        left:(r.left - origin.left) / factor + 'px', top:(r.top - origin.top) / factor + 'px',
        width:r.width / factor + 'px',height:r.height / factor + 'px'
      });
    });
  }
  return {
    measure, move() {},
    show() {measure(); reveal.enter('plan-wave')},
    hide:reveal.exit, reset:reveal.cancel,
    destroy() {reveal.cancel(); layer.remove()}
  };
}

// Both reveal sections share one idle timer and one hit test per scroll burst.
const scrollSections = new Map();
const scrollDelay = 120;
let scrollTimer, mouse, scrollListeners;
let lastScroll = -Infinity;

function watchScroll(section, callbacks, signal) {
  scrollSections.set(section, callbacks);
  signal.addEventListener('abort', () => {
    scrollSections.delete(section);
    if (scrollSections.size) return;
    scrollListeners.abort();
    scrollListeners = null;
    clearTimeout(scrollTimer);
    mouse = null;
    lastScroll = -Infinity;
  }, {once:true});
  if (scrollListeners) return;
  scrollListeners = new AbortController();
  const options = {signal:scrollListeners.signal, passive:true, capture:true};
  const forget = () => {
    mouse = null;
    clearTimeout(scrollTimer);
  };
  function remember(e) {
    if (e.pointerType !== 'mouse' || e.buttons) return forget();
    mouse ??= {};
    mouse.clientX = e.clientX;
    mouse.clientY = e.clientY;
  }
  window.addEventListener('pointermove', remember, options);
  window.addEventListener('pointerover', remember, options);
  window.addEventListener('pointerdown', forget, options);
  window.addEventListener('pointerout', e => {
    if (!e.relatedTarget) forget();
  }, options);
  window.addEventListener('blur', forget, options);
  document.addEventListener('visibilitychange', forget, options);
  document.addEventListener('keydown', forget, options);
  function resume() {
    if (!mouse || document.hidden || !window.matchMedia('(hover: hover) and (pointer: fine)').matches) return;
    const target = document.elementFromPoint(mouse.clientX, mouse.clientY);
    for (const [root, handlers] of scrollSections) {
      if (root.contains(target)) {
        handlers.resume(target, mouse);
        break;
      }
    }
  }
  window.addEventListener('scroll', () => {
    lastScroll = performance.now();
    for (const handlers of scrollSections.values()) handlers.stop();
    clearTimeout(scrollTimer);
    if (mouse) scrollTimer = setTimeout(resume, scrollDelay);
  }, {signal:options.signal, passive:true});
}

export function enableMotion(section, effect) {
  const plans = effect === 'plan-wave';
  const entries = new Map();
  const cleanup = new AbortController();
  const {signal} = cleanup;
  let active = null;
  let source = '';
  let touchTimer;
  let pointerX, pointerY;
  watchScroll(section, {
    stop() {
      if (source === 'hover') clear();
    },
    resume(target, event) {
      if (source === 'touch' || source === 'focus') return;
      const tile = target.closest('article');
      if (entries.has(tile)) select(tile, 'hover', event);
    },
  }, signal);
  const resize = new ResizeObserver(changes => {
    for (const {target} of changes) update(target);
  });
  function update(tile) {
    const data = entries.get(tile);
    if (!data) return;
    if (!plans) fitTitle(tile, data.lead);
    if (active === tile || tile.querySelector(':scope > [data-closing]')) data.field.measure();
  }
  function clear(tile) {
    if (!active || (tile && active !== tile)) return;
    clearTimeout(touchTimer);
    active.classList.remove(styles.isLit);
    entries.get(active).field.hide();
    active = null;
    source = '';
  }
  function select(tile, kind, evt) {
    if (active === tile) {
      const {field} = entries.get(tile);
      if (kind === 'touch' || (kind === 'hover' && source !== 'hover')) {
        field.reset();
        field.show(effect, evt);
      } else if (evt) field.move(evt);
      source = kind;
      return;
    }
    clear();
    active = tile;
    source = kind;
    const {lead, field} = entries.get(tile);
    if (!plans) fitTitle(tile, lead);
    tile.classList.add(styles.isLit);
    field.show(effect,evt);
  }
  for (const tile of section.querySelectorAll(plans ? '.' + styles.pricingCard : '.' + styles.business__lead + ', .' + styles.featureCard)) {
    const lead = tile.classList.contains(styles.business__lead);
    if (!plans) tile.classList.add(styles.tile);
    const field = plans ? planField(tile) : dotField(tile, lead);
    entries.set(tile, {lead,field});
    resize.observe(tile);
    tile.tabIndex = 0;
    tile.addEventListener('click', e => {
      if (e.target.closest('a') || e.pointerType === 'touch' || source === 'touch' || !e.detail || !active) return;
      if (active === tile && source !== 'focus') {
        field.reset();
        field.show(effect,e);
      }
    }, {signal});
    tile.addEventListener('pointermove', e => {
      if (e.pointerType === 'touch' || (pointerX === e.clientX && pointerY === e.clientY)) return;
      pointerX = e.clientX;
      pointerY = e.clientY;
      if (performance.now() - lastScroll < scrollDelay) return;
      if (active !== tile || source !== 'hover') select(tile, 'hover', e);
      else field.move(e);
    }, {signal, passive:true});
    tile.addEventListener('pointerleave', e => {
      pointerX = pointerY = undefined;
      if (e.pointerType !== 'touch' && source === 'hover') clear(tile);
    }, {signal});
    tile.addEventListener('pointerdown', e => {
      if (e.pointerType !== 'touch' || e.target.closest('a[href]')) return;
      clearTimeout(touchTimer);
      select(tile,'touch',e);
      touchTimer = setTimeout(() => clear(tile), plans ? 2600 : 1800);
    }, {signal, passive:true});
    tile.addEventListener('pointercancel', () => clear(tile), {signal});
    tile.addEventListener('focusin', e => {
      if (e.target.matches(':focus-visible') && source !== 'touch') select(tile, 'focus');
    }, {signal});
    tile.addEventListener('focusout', e => { if (source === 'focus' && !tile.contains(e.relatedTarget)) clear(tile) }, {signal});
    tile.addEventListener('keydown', e => {
      if (e.target === tile && (e.key === 'Enter' || e.key === ' ')) {
        e.preventDefault();
        if (active === tile) clear(); else select(tile, 'focus');
      }
    }, {signal});
  }
  document.addEventListener('keydown', e => { if (e.key === 'Escape') clear() }, {signal});
  document.addEventListener('pointerdown', e => {
    if (!section.contains(e.target)) clear();
  }, {signal, passive:true});
  reduceMotion.addEventListener('change', () => {
    entries.forEach(({field})=>field.reset());
    if (active) update(active);
  }, {signal});
  document.fonts.ready.then(() => entries.forEach((_,tile) => update(tile)));
  return {
    destroy() {
      clear();
      cleanup.abort();
      resize.disconnect();
      entries.forEach(({field}, tile) => {
        field.destroy();
        tile.style.removeProperty('--grow');
        tile.removeAttribute('tabindex');
        if (!plans) tile.classList.remove(styles.tile);
      });
      entries.clear();
    }
  };
}
