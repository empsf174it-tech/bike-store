/* ==========================================================================
   PRORIDER — Interaction Layer
   1.  Helpers
   2.  Injected chrome (preloader, progress rail, cursor, toasts, to-top)
   3.  Bike cursor engine
   4.  Navigation (scroll state, drawer, theme)
   5.  Scroll systems (reveal, parallax, count-up, meters, progress)
   6.  Micro-interactions (magnetic, spotlight, tilt, accordion, marquee)
   7.  Commerce (cart, favourites, shop filters, product gallery)
   8.  Forms (validation, password tools)
   ========================================================================== */
(function () {
  'use strict';

  /* ========================================================================
     1. Helpers
     ======================================================================== */
  const $  = (sel, ctx) => (ctx || document).querySelector(sel);
  const $$ = (sel, ctx) => Array.from((ctx || document).querySelectorAll(sel));
  const clamp = (v, min, max) => Math.min(Math.max(v, min), max);
  const lerp = (a, b, t) => a + (b - a) * t;

  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const finePointer  = window.matchMedia('(hover: hover) and (pointer: fine)').matches;

  const store = {
    get(key, fallback) {
      try { const v = localStorage.getItem(key); return v === null ? fallback : JSON.parse(v); }
      catch (e) { return fallback; }
    },
    set(key, value) {
      try { localStorage.setItem(key, JSON.stringify(value)); } catch (e) { /* private mode */ }
    }
  };

  /* ========================================================================
     2. Injected chrome — every page gets it without extra markup
     ======================================================================== */
  // Preloader (injected immediately so it covers the remaining page load).
  // A spoked wheel rolls while a bar creeps toward 92%, then snaps to full the
  // moment the page finishes — the crawl means the bar never sits frozen on a
  // slow asset, and the snap makes the finish read as a finish.
  const preloader = document.createElement('div');
  preloader.className = 'preloader';

  const plSpokes = (() => {
    const out = [];
    for (let i = 0; i < 6; i++) {
      const a = (Math.PI / 6) * i;
      const dx = (Math.cos(a) * 22).toFixed(2), dy = (Math.sin(a) * 22).toFixed(2);
      out.push('<line class="pl-spoke" x1="' + -dx + '" y1="' + -dy + '" x2="' + dx + '" y2="' + dy + '"/>');
    }
    return out.join('');
  })();

  preloader.innerHTML =
    '<div class="pl-inner">' +
      '<div class="pl-wheel">' +
        '<svg width="76" height="76" viewBox="-30 -30 60 60" aria-hidden="true">' +
          '<circle class="pl-tyre" r="25"/>' +
          '<circle class="pl-rim" r="22"/>' +
          plSpokes +
          '<circle class="pl-hub" r="3.2"/>' +
        '</svg>' +
        '<span class="pl-arc"></span>' +
      '</div>' +
      '<div class="pl-word">Prorider</div>' +
      '<div class="pl-bar"><i></i></div>' +
    '</div>';
  preloader.setAttribute('role', 'status');
  preloader.setAttribute('aria-label', 'Loading');
  document.body.appendChild(preloader);

  const plFill = preloader.querySelector('.pl-bar i');
  let plPct = 0;
  const setPl = (v) => {
    plPct = Math.min(100, Math.max(plPct, v)); // progress only ever moves forward
    plFill.style.width = plPct + '%';
  };
  const plCrawl = setInterval(() => setPl(plPct + (92 - plPct) * 0.12), 90);

  const dismissPreloader = () => {
    if (preloader.classList.contains('done')) return;
    clearInterval(plCrawl);
    setPl(100);
    setTimeout(() => preloader.classList.add('done'), 240);
  };
  window.addEventListener('load', () => setTimeout(dismissPreloader, 160));
  setTimeout(dismissPreloader, 2200); // hard ceiling — never trap the page

  // Marquee — duplicate the content so the loop is seamless. This runs now
  // rather than in init() because this file sits at the end of <body>: the
  // track exists, and the copy is made before i18n.js translates on
  // DOMContentLoaded, so both halves keep their English source.
  $$('.marquee-track').forEach((track) => {
    track.innerHTML = track.innerHTML + track.innerHTML;
  });

  document.addEventListener('DOMContentLoaded', init);

  function init() {
    const body = document.body;

    // Scroll progress rail + the little rider that travels along it
    const rail = document.createElement('div');
    rail.className = 'progress-rail';
    rail.innerHTML = '<i></i>';
    body.appendChild(rail);
    const railFill = $('i', rail);

    const rider = document.createElement('div');
    rider.className = 'progress-rider';
    rider.innerHTML = '<i class="ph ph-person-simple-bike"></i>';
    body.appendChild(rider);

    // Toast stack
    const toastStack = document.createElement('div');
    toastStack.className = 'toast-stack';
    body.appendChild(toastStack);

    // Back to top
    const toTop = document.createElement('button');
    toTop.className = 'to-top';
    toTop.setAttribute('aria-label', 'Back to top');
    toTop.innerHTML = '<i class="ph ph-arrow-up"></i>';
    toTop.addEventListener('click', () => window.scrollTo({ top: 0, behavior: 'smooth' }));
    body.appendChild(toTop);

    function toast(title, sub, icon) {
      const el = document.createElement('div');
      el.className = 'toast';
      el.innerHTML =
        '<i class="ph ' + (icon || 'ph-check-circle') + '"></i>' +
        '<div><div class="t-title">' + title + '</div>' +
        (sub ? '<div class="t-sub">' + sub + '</div>' : '') + '</div>';
      toastStack.appendChild(el);
      requestAnimationFrame(() => el.classList.add('in'));
      setTimeout(() => {
        el.classList.remove('in');
        setTimeout(() => el.remove(), 400);
      }, 3200);
    }
    window.proriderToast = toast;

    /* ======================================================================
       3. Bike cursor engine
       ====================================================================== */
    let bikeCursor = null;
    let cursorEnabled = false;

    // Rendered footprint of the rig. The artwork is a 60×40 viewBox, so these
    // numbers set how big the bike draws; BIKE_DROP and DUST_BACK are derived
    // from them so the pointer stays on the saddle and the dust keeps landing
    // behind the rear wheel whenever the size is retuned.
    const BIKE_W = 64;
    const BIKE_H = 44;
    const BIKE_DROP = Math.round(BIKE_H * 0.19); // ride just below the pointer
    const DUST_BACK = Math.round(BIKE_W * 0.29); // rear wheel contact patch

    function buildBike() {
      const wrap = document.createElement('div');
      wrap.className = 'bike-cursor';
      wrap.setAttribute('aria-hidden', 'true');

      const spokes = (cx, cy, r) => {
        const out = [];
        for (let i = 0; i < 4; i++) {
          const a = (Math.PI / 4) * i;
          const dx = Math.cos(a) * r, dy = Math.sin(a) * r;
          out.push('<line class="spoke" x1="' + (cx - dx).toFixed(2) + '" y1="' + (cy - dy).toFixed(2) +
                   '" x2="' + (cx + dx).toFixed(2) + '" y2="' + (cy + dy).toFixed(2) + '"/>');
        }
        return out.join('');
      };

      wrap.innerHTML =
        '<svg width="' + BIKE_W + '" height="' + BIKE_H + '" viewBox="-30 -20 60 40">' +
          '<g class="rig">' +
            '<g class="wheel-g" data-wheel="rear">' +
              '<circle class="wheel" cx="-15" cy="6" r="8"/>' + spokes(-15, 6, 8) +
              '<circle class="hub" cx="-15" cy="6" r="1.7"/>' +
            '</g>' +
            '<g class="wheel-g" data-wheel="front">' +
              '<circle class="wheel" cx="15" cy="6" r="8"/>' + spokes(15, 6, 8) +
              '<circle class="hub" cx="15" cy="6" r="1.7"/>' +
            '</g>' +
            '<path class="frame-line" d="M-15 6 L-8 -5 M-8 -5 L0 6 M0 6 L-15 6 M-8 -5 L8 -7 ' +
                  'M0 6 L8 -7 M8 -7 L15 6 M-8 -5 L-8 -8.5 M-12 -9.5 L-4.5 -8.5 M8 -7 L6 -11 M3 -12 L10 -11"/>' +
            '<circle class="hub" cx="0" cy="6" r="2.2"/>' +
          '</g>' +
        '</svg>';

      const dot = document.createElement('div');
      dot.className = 'cursor-dot';
      dot.setAttribute('aria-hidden', 'true');

      body.appendChild(wrap);
      body.appendChild(dot);

      const rearWheel  = $('[data-wheel="rear"]', wrap);
      const frontWheel = $('[data-wheel="front"]', wrap);
      const rig = $('.rig', wrap);

      const state = {
        tx: window.innerWidth / 2, ty: window.innerHeight / 2, // target (real pointer)
        bx: window.innerWidth / 2, by: window.innerHeight / 2, // bike (eased)
        rot: 0, spin: 0, dir: 1, dustAt: 0, started: false
      };

      const HOVER_SEL = 'a, button, .card, .product-card, .tile, .chip, .size-opt, .swatch, ' +
                        '.acc-head, .icon-btn, [role="button"], label';
      const TEXT_SEL = 'input:not([type="checkbox"]):not([type="radio"]), textarea, select';

      document.addEventListener('pointermove', (e) => {
        state.tx = e.clientX;
        state.ty = e.clientY;
        if (!state.started) {
          state.started = true;
          state.bx = e.clientX; state.by = e.clientY;
          wrap.classList.add('ready');
          dot.classList.add('ready');
        }
        dot.style.transform = 'translate3d(' + e.clientX + 'px,' + e.clientY + 'px,0)';

        const t = e.target;
        const overHot  = t.closest && t.closest(HOVER_SEL);
        const overText = t.closest && t.closest(TEXT_SEL);
        wrap.classList.toggle('hot', !!overHot);
        dot.classList.toggle('hot', !!overHot && !overText);
        dot.classList.toggle('text', !!overText);
      }, { passive: true });

      document.addEventListener('pointerdown', () => {
        wrap.classList.add('click');
        puff(state.bx, state.by, 5);
      });
      document.addEventListener('pointerup', () => wrap.classList.remove('click'));

      document.addEventListener('pointerleave', () => {
        wrap.classList.remove('ready');
        dot.classList.remove('ready');
      });
      document.addEventListener('pointerenter', () => {
        if (state.started) { wrap.classList.add('ready'); dot.classList.add('ready'); }
      });

      // Dust kicked up behind the rear wheel
      function puff(x, y, count) {
        for (let i = 0; i < count; i++) {
          const d = document.createElement('div');
          d.className = 'dust';
          d.style.left = (x - DUST_BACK * state.dir + (Math.random() * 10 - 5)) + 'px';
          d.style.top  = (y + 8 + (Math.random() * 6 - 3)) + 'px';
          d.style.setProperty('--dx', (-state.dir * (10 + Math.random() * 22)).toFixed(1) + 'px');
          d.style.setProperty('--dy', (-(8 + Math.random() * 20)).toFixed(1) + 'px');
          d.style.width = d.style.height = (3 + Math.random() * 4).toFixed(1) + 'px';
          body.appendChild(d);
          setTimeout(() => d.remove(), 700);
        }
      }

      (function frame(now) {
        const px = state.bx, py = state.by;
        state.bx = lerp(state.bx, state.tx, 0.16);
        state.by = lerp(state.by, state.ty, 0.16);

        const dx = state.bx - px;
        const dy = state.by - py;
        const dist = Math.hypot(dx, dy);

        if (Math.abs(dx) > 0.6) state.dir = dx > 0 ? 1 : -1;

        // Wheels roll in proportion to distance travelled
        state.spin += (dist / 8) * (180 / Math.PI) * state.dir;
        const spin = state.spin.toFixed(1);
        rearWheel.setAttribute('transform', 'rotate(' + spin + ' -15 6)');
        frontWheel.setAttribute('transform', 'rotate(' + spin + ' 15 6)');

        // Lean into the movement
        const targetRot = clamp(dy * 1.6, -18, 18) * state.dir;
        state.rot = lerp(state.rot, targetRot, 0.12);

        // Offset so the bike rides just below the pointer instead of covering it
        wrap.style.transform =
          'translate3d(' + (state.bx - BIKE_W / 2) + 'px,' + (state.by - BIKE_DROP) + 'px,0)';
        rig.style.transform =
          'rotate(' + state.rot.toFixed(2) + 'deg) scaleX(' + state.dir + ')' +
          (wrap.classList.contains('hot') ? ' rotate(-14deg) scale(1.1)' : '') +
          (wrap.classList.contains('click') ? ' scale(0.88)' : '');

        // Kick dust when riding fast
        if (dist > 9 && now - state.dustAt > 55) {
          state.dustAt = now;
          puff(state.bx, state.by, 1);
        }

        requestAnimationFrame(frame);
      })(0);

      return { wrap, dot };
    }

    function setCursor(on) {
      cursorEnabled = on;
      if (on && !bikeCursor) bikeCursor = buildBike();
      body.classList.toggle('bike-cursor-on', on);
      if (bikeCursor) {
        bikeCursor.wrap.style.display = on ? '' : 'none';
        bikeCursor.dot.style.display = on ? '' : 'none';
      }
      $$('.cursor-toggle').forEach((btn) => {
        btn.classList.toggle('is-on', on);
        btn.setAttribute('aria-pressed', String(on));
        btn.title = on ? 'Disable bike cursor' : 'Enable bike cursor';
      });
      store.set('bikeCursor', on);
    }

    if (finePointer && !reduceMotion) {
      setCursor(store.get('bikeCursor', true));
    } else {
      $$('.cursor-toggle').forEach((btn) => btn.remove());
    }

    $$('.cursor-toggle').forEach((btn) => {
      btn.addEventListener('click', () => {
        setCursor(!cursorEnabled);
        toast(cursorEnabled ? 'Bike cursor on' : 'Bike cursor off',
              cursorEnabled ? 'Ride around the page.' : 'Standard pointer restored.',
              'ph-bicycle');
      });
    });

    /* ======================================================================
       4. Navigation
       ====================================================================== */
    const navbar = $('.navbar');
    const drawer = $('#drawer');
    const drawerOverlay = $('#drawer-overlay');
    const hamburger = $('#hamburger');
    const drawerClose = $('#drawer-close');

    const openDrawer = (open) => {
      if (!drawer) return;
      drawer.classList.toggle('open', open);
      if (drawerOverlay) drawerOverlay.classList.toggle('open', open);
      body.classList.toggle('no-scroll', open);
    };
    if (hamburger) hamburger.addEventListener('click', () => openDrawer(true));
    if (drawerClose) drawerClose.addEventListener('click', () => openDrawer(false));
    if (drawerOverlay) drawerOverlay.addEventListener('click', () => openDrawer(false));
    document.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape') return;
      openDrawer(false);
      if (typeof closeCartOnEscape === 'function') closeCartOnEscape();
    });

    // Theme
    const root = document.documentElement;
    const setTheme = (theme) => {
      if (theme === 'dark') root.setAttribute('data-theme', 'dark');
      else root.removeAttribute('data-theme');
      store.set('theme', theme);
      $$('.theme-toggle').forEach((btn) => {
        btn.innerHTML = theme === 'dark' ? '<i class="ph ph-sun"></i>' : '<i class="ph ph-moon"></i>';
        btn.title = theme === 'dark' ? 'Switch to light' : 'Switch to dark';
      });
    };
    const savedTheme = store.get('theme', null) ||
      (window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
    setTheme(savedTheme);
    $$('.theme-toggle').forEach((btn) => {
      btn.addEventListener('click', () =>
        setTheme(root.getAttribute('data-theme') === 'dark' ? 'light' : 'dark'));
    });

    // Language (and therefore text direction) lives in assets/js/i18n.js —
    // it owns the <html lang>/<html dir> attributes and the switcher UI.

    /* ======================================================================
       5. Scroll systems
       ====================================================================== */
    const parallaxEls = $$('[data-parallax]');
    let ticking = false;

    function onScroll() {
      const y = window.scrollY;
      const max = document.documentElement.scrollHeight - window.innerHeight;
      const pct = max > 0 ? clamp(y / max, 0, 1) : 0;

      railFill.style.width = (pct * 100).toFixed(2) + '%';
      rider.style.left = (pct * 100).toFixed(2) + '%';
      rider.classList.toggle('show', y > 40);

      if (navbar) navbar.classList.toggle('scrolled', y > 24);
      toTop.classList.toggle('show', y > window.innerHeight * 0.8);

      if (!reduceMotion) {
        parallaxEls.forEach((el) => {
          const speed = parseFloat(el.dataset.parallax) || 0.12;
          const rect = el.getBoundingClientRect();
          const offset = (rect.top + rect.height / 2 - window.innerHeight / 2) * -speed;
          el.style.transform = 'translate3d(0,' + offset.toFixed(1) + 'px,0)';
        });
      }
      ticking = false;
    }
    window.addEventListener('scroll', () => {
      if (!ticking) { ticking = true; requestAnimationFrame(onScroll); }
    }, { passive: true });
    onScroll();

    // Reveal on scroll — staggers siblings automatically
    const revealEls = $$('[data-reveal], .reveal-lines');
    if ('IntersectionObserver' in window && revealEls.length) {
      const io = new IntersectionObserver((entries) => {
        entries.forEach((entry) => {
          if (!entry.isIntersecting) return;
          const el = entry.target;
          const delay = parseFloat(el.dataset.revealDelay || 0);
          setTimeout(() => el.classList.add('in'), delay * 1000);
          io.unobserve(el);
        });
      }, { threshold: 0.12, rootMargin: '0px 0px -8% 0px' });

      revealEls.forEach((el, i) => {
        if (!el.dataset.revealDelay) {
          const siblings = el.parentElement ? Array.from(el.parentElement.children) : [];
          const idx = siblings.indexOf(el);
          el.dataset.revealDelay = String(Math.min(idx, 5) * 0.08);
        }
        io.observe(el);
      });
    } else {
      revealEls.forEach((el) => el.classList.add('in'));
    }

    // Count-up numbers
    function runCount(el) {
      if (el.dataset.counted) return;
      el.dataset.counted = '1';
      const target = parseFloat(el.dataset.count);
      const decimals = (el.dataset.count.split('.')[1] || '').length;
      const dur = 1400;
      const t0 = performance.now();
      (function step(now) {
        const p = clamp((now - t0) / dur, 0, 1);
        const eased = 1 - Math.pow(1 - p, 3);
        el.textContent = (target * eased).toFixed(decimals);
        if (p < 1) requestAnimationFrame(step);
      })(t0);
    }

    const counters = $$('[data-count]');
    if ('IntersectionObserver' in window && counters.length) {
      const cio = new IntersectionObserver((entries) => {
        entries.forEach((entry) => {
          if (!entry.isIntersecting) return;
          runCount(entry.target);
          cio.unobserve(entry.target);
        });
      }, { threshold: 0.5 });
      counters.forEach((el) => cio.observe(el));
    } else {
      counters.forEach(runCount);
    }

    // Spec meters fill when they scroll in
    const fillMeter = (el) => { el.style.width = (el.dataset.value || 70) + '%'; };
    const meters = $$('.meter-bar i');
    if ('IntersectionObserver' in window && meters.length) {
      const mio = new IntersectionObserver((entries) => {
        entries.forEach((entry) => {
          if (!entry.isIntersecting) return;
          fillMeter(entry.target);
          mio.unobserve(entry.target);
        });
      }, { threshold: 0.4 });
      meters.forEach((el) => mio.observe(el));
    } else {
      meters.forEach(fillMeter);
    }

    // Content hidden behind a tab is never observed, so play its entrances on demand
    function playEntrances(container) {
      $$('[data-reveal], .reveal-lines', container).forEach((el) => el.classList.add('in'));
      $$('[data-count]', container).forEach(runCount);
      $$('.meter-bar i', container).forEach(fillMeter);
    }

    /* ======================================================================
       6. Micro-interactions
       ====================================================================== */
    // Magnetic buttons — pull gently toward the pointer
    if (finePointer && !reduceMotion) {
      $$('.magnetic').forEach((el) => {
        const strength = parseFloat(el.dataset.magnetic) || 0.35;
        el.addEventListener('pointermove', (e) => {
          const r = el.getBoundingClientRect();
          const x = (e.clientX - r.left - r.width / 2) * strength;
          const y = (e.clientY - r.top - r.height / 2) * strength;
          el.style.transform = 'translate3d(' + x.toFixed(1) + 'px,' + y.toFixed(1) + 'px,0)';
        });
        el.addEventListener('pointerleave', () => { el.style.transform = ''; });
      });

      // Card spotlight follows the cursor
      $$('.spotlight').forEach((el) => {
        el.addEventListener('pointermove', (e) => {
          const r = el.getBoundingClientRect();
          el.style.setProperty('--mx', (e.clientX - r.left) + 'px');
          el.style.setProperty('--my', (e.clientY - r.top) + 'px');
        });
      });

      // 3D tilt
      $$('.tilt').forEach((el) => {
        const max = parseFloat(el.dataset.tilt) || 7;
        el.addEventListener('pointermove', (e) => {
          const r = el.getBoundingClientRect();
          const px = (e.clientX - r.left) / r.width - 0.5;
          const py = (e.clientY - r.top) / r.height - 0.5;
          el.style.transform =
            'perspective(1000px) rotateY(' + (px * max).toFixed(2) + 'deg) rotateX(' +
            (-py * max).toFixed(2) + 'deg) translateZ(0)';
        });
        el.addEventListener('pointerleave', () => { el.style.transform = ''; });
      });
    }

    // Accordion
    $$('.acc-head').forEach((head) => {
      head.addEventListener('click', () => {
        const item = head.closest('.acc-item');
        const isOpen = item.classList.contains('open');
        $$('.acc-item', item.closest('.accordion')).forEach((i) => i.classList.remove('open'));
        item.classList.toggle('open', !isOpen);
        head.setAttribute('aria-expanded', String(!isOpen));
      });
    });

    // Tabbed panels (dashboard) — [data-tab="x"] shows #tab-x
    const tabLinks = $$('[data-tab]');
    if (tabLinks.length) {
      const showTab = (name, focus) => {
        const panel = $('#tab-' + name);
        if (!panel) return;

        $$('.tab-content').forEach((p) => { p.style.display = 'none'; });
        panel.style.display = '';

        tabLinks.forEach((l) => {
          const on = l.dataset.tab === name;
          l.classList.toggle('active', on);
          if (on) l.setAttribute('aria-current', 'page');
          else l.removeAttribute('aria-current');
        });

        playEntrances(panel);

        // Move focus to the panel heading so keyboard and screen readers follow along
        if (focus) {
          const heading = $('h2, h3', panel);
          if (heading) {
            heading.setAttribute('tabindex', '-1');
            heading.focus({ preventScroll: true });
          }
        }
        store.set('dashTab', name);
      };

      tabLinks.forEach((link) => {
        link.addEventListener('click', (e) => {
          e.preventDefault();
          showTab(link.dataset.tab, true);
        });
      });

      // Deep link (#orders) wins, otherwise fall back to the last tab used
      const fromHash = location.hash.replace('#', '');
      const initial = ($('#tab-' + fromHash) && fromHash) || store.get('dashTab', null);
      if (initial && $('#tab-' + initial)) showTab(initial, false);
    }

    /* ======================================================================
       7. Commerce — bag & mock checkout
       ====================================================================== */
    // Model: [{ id, name, meta, image, price, qty }]
    // Earlier builds stored a plain count, so anything non-array is discarded.
    const rawCart = store.get('cart', []);
    let cart = Array.isArray(rawCart) ? rawCart : [];

    const saveCart = () => store.set('cart', cart);
    const cartCount = () => cart.reduce((n, item) => n + item.qty, 0);
    const cartSubtotal = () => cart.reduce((n, item) => n + item.price * item.qty, 0);
    const money = (n) =>
      '$' + n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    const escapeHtml = (s) => String(s).replace(/[&<>"']/g,
      (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

    const SHIPPING = {
      standard: { label: 'Standard delivery', note: '3–5 working days', price: 0 },
      express:  { label: 'Express delivery',  note: 'Next working day',  price: 29 },
      pickup:   { label: 'Studio collection', note: 'Portland, ready in 24h', price: 0 }
    };
    const checkout = { step: 'bag', shipping: 'standard', details: {}, orderNo: '' };

    function renderBadge() {
      const count = cartCount();
      $$('.cart-count').forEach((el) => {
        el.textContent = count;
        el.classList.toggle('show', count > 0);
      });
    }
    renderBadge();

    // ---- Read a product straight out of the surrounding markup ----
    const readPrice = (text) => {
      const m = (text || '').match(/\$\s*([\d,]+(?:\.\d{1,2})?)/);
      return m ? parseFloat(m[1].replace(/,/g, '')) : 0;
    };

    function readProduct(btn) {
      const name = btn.dataset.addCart || 'Prorider bike';
      const card = btn.closest('.product-card');

      if (card) {
        const cat = $('.product-cat', card);
        const img = $('.product-media img', card);
        return {
          name: name,
          meta: cat ? cat.textContent.trim() : '',
          image: img ? img.src : '',
          price: readPrice(($('.price', card) || {}).textContent),
          qty: 1
        };
      }

      // Product detail page — pick up the chosen size, finish and quantity
      const size = $('[data-opt-label="size"]');
      const colour = $('[data-opt-label="colour"]');
      const qtyEl = $('[data-qty-value]');
      const img = $('[data-gallery-main] img');
      const meta = [size && size.textContent.trim(), colour && colour.textContent.trim()]
        .filter(Boolean).join(' · ');
      return {
        name: name,
        meta: meta,
        image: img ? img.src : '',
        price: readPrice(($('.price-tag') || {}).textContent),
        qty: qtyEl ? Math.max(1, parseInt(qtyEl.textContent, 10) || 1) : 1
      };
    }

    function addToCart(product) {
      const id = (product.name + '|' + product.meta).toLowerCase();
      const existing = cart.filter((item) => item.id === id)[0];
      if (existing) existing.qty = Math.min(existing.qty + product.qty, 9);
      else cart.push({ id: id, name: product.name, meta: product.meta,
                       image: product.image, price: product.price, qty: product.qty });
      saveCart();
      renderBadge();
      $$('.cart-count').forEach((el) => {
        el.classList.remove('bump');
        void el.offsetWidth;
        el.classList.add('bump');
      });
    }

    // ---- Panel chrome (injected once, so every page gets the bag) ----
    const cartOverlay = document.createElement('div');
    cartOverlay.className = 'cart-overlay';

    const cartPanel = document.createElement('aside');
    cartPanel.className = 'cart-panel';
    cartPanel.setAttribute('aria-label', 'Shopping bag');
    cartPanel.setAttribute('aria-hidden', 'true');
    cartPanel.innerHTML =
      '<div class="cart-head">' +
        '<div><h3 data-cart-title>Your bag</h3><span class="count-note" data-cart-note></span></div>' +
        '<button class="icon-btn" data-cart-close aria-label="Close bag"><i class="ph ph-x"></i></button>' +
      '</div>' +
      '<div class="cart-stage" data-cart-stage></div>';

    body.appendChild(cartOverlay);
    body.appendChild(cartPanel);

    const stage = $('[data-cart-stage]', cartPanel);
    const cartTitle = $('[data-cart-title]', cartPanel);
    const cartNote = $('[data-cart-note]', cartPanel);

    function openCart(open) {
      cartPanel.classList.toggle('open', open);
      cartOverlay.classList.toggle('open', open);
      cartPanel.setAttribute('aria-hidden', String(!open));
      body.classList.toggle('no-scroll', open);
      if (open) {
        // Reopening always starts at the bag — including after an order was placed
        checkout.step = 'bag';
        renderStage();
        const close = $('[data-cart-close]', cartPanel);
        if (close) close.focus();
      }
    }

    // ---- Views ----
    const STEP_ORDER = ['details', 'delivery', 'payment'];

    function stepperHtml(current) {
      const labels = { details: '1 · Details', delivery: '2 · Delivery', payment: '3 · Payment' };
      const idx = STEP_ORDER.indexOf(current);
      return '<div class="co-steps">' + STEP_ORDER.map((key, i) =>
        '<div class="co-step ' + (i < idx ? 'done' : i === idx ? 'active' : '') + '">' +
          '<span class="bar"></span><span class="lbl">' + labels[key] + '</span>' +
        '</div>').join('') + '</div>';
    }

    function summaryHtml() {
      const sub = cartSubtotal();
      const ship = SHIPPING[checkout.shipping];
      return '<div class="sum-row"><span>Subtotal</span><span>' + money(sub) + '</span></div>' +
        '<div class="sum-row' + (ship.price === 0 ? ' free' : '') + '"><span>' + ship.label + '</span>' +
          '<span>' + (ship.price === 0 ? 'Free' : money(ship.price)) + '</span></div>' +
        '<div class="sum-row total"><span>Total</span><b>' + money(sub + ship.price) + '</b></div>';
    }

    function bagView() {
      if (!cart.length) {
        return '<div class="cart-body"><div class="cart-empty">' +
            '<i class="ph ph-shopping-bag"></i>' +
            '<h4>Your bag is empty</h4>' +
            '<p>Nothing in here yet. Go and find something worth riding.</p>' +
            '<a href="shop.html" class="btn btn-primary">Browse bikes <i class="ph ph-arrow-right"></i></a>' +
          '</div></div>';
      }

      const lines = cart.map((item, i) =>
        '<div class="cart-line">' +
          (item.image ? '<img src="' + escapeHtml(item.image) + '" alt="">'
                      : '<div class="cl-thumb"></div>') +
          '<div class="cl-main">' +
            '<div class="cl-top">' +
              '<div><div class="cl-name">' + escapeHtml(item.name) + '</div>' +
              (item.meta ? '<div class="cl-meta">' + escapeHtml(item.meta) + '</div>' : '') + '</div>' +
              '<div class="cl-price">' + money(item.price * item.qty) + '</div>' +
            '</div>' +
            '<div class="cl-bottom">' +
              '<div class="qty qty-sm">' +
                '<button data-cart-qty="-1" data-i="' + i + '" aria-label="Decrease quantity"><i class="ph ph-minus"></i></button>' +
                '<output>' + item.qty + '</output>' +
                '<button data-cart-qty="1" data-i="' + i + '" aria-label="Increase quantity"><i class="ph ph-plus"></i></button>' +
              '</div>' +
              '<button class="cl-remove" data-cart-remove="' + i + '" aria-label="Remove ' +
                escapeHtml(item.name) + '"><i class="ph ph-trash"></i></button>' +
            '</div>' +
          '</div>' +
        '</div>').join('');

      return '<div class="cart-body">' + lines + '</div>' +
        '<div class="cart-foot">' + summaryHtml() +
          '<button class="btn btn-primary btn-block btn-lg mt-3" data-co-go="details">' +
            'Checkout <i class="ph ph-arrow-right"></i></button>' +
          '<div class="trust-row" style="border:none;padding-top:.8rem;margin-top:.4rem">' +
            '<span><i class="ph ph-truck"></i> Free standard delivery</span>' +
            '<span><i class="ph ph-arrows-clockwise"></i> 30-day swap</span>' +
          '</div>' +
        '</div>';
    }

    function detailsView() {
      const d = checkout.details;
      const val = (k) => (d[k] ? ' value="' + escapeHtml(d[k]) + '"' : '');
      return stepperHtml('details') +
        '<div class="cart-body"><form data-co-form="details" novalidate>' +
          '<div class="form-group"><label class="form-label" for="co-name">Full name</label>' +
            '<input class="form-control" id="co-name" name="name" required placeholder="Alex Morgan"' + val('name') + '>' +
            '<div class="error-msg"></div></div>' +
          '<div class="form-group"><label class="form-label" for="co-email">Email</label>' +
            '<input class="form-control" id="co-email" name="email" type="email" required placeholder="you@example.com"' + val('email') + '>' +
            '<div class="error-msg"></div></div>' +
          '<div class="form-group"><label class="form-label" for="co-address">Address</label>' +
            '<input class="form-control" id="co-address" name="address" required placeholder="123 Trailblazer Rd"' + val('address') + '>' +
            '<div class="error-msg"></div></div>' +
          '<div class="grid grid-2" style="gap:0 var(--space-2)">' +
            '<div class="form-group"><label class="form-label" for="co-city">City</label>' +
              '<input class="form-control" id="co-city" name="city" required placeholder="Portland"' + val('city') + '>' +
              '<div class="error-msg"></div></div>' +
            '<div class="form-group"><label class="form-label" for="co-zip">Postcode</label>' +
              '<input class="form-control" id="co-zip" name="zip" required placeholder="97205"' + val('zip') + '>' +
              '<div class="error-msg"></div></div>' +
          '</div>' +
        '</form></div>' +
        '<div class="cart-foot">' +
          '<button class="btn btn-primary btn-block btn-lg" data-co-submit="details">' +
            'Continue to delivery <i class="ph ph-arrow-right"></i></button>' +
          '<button class="btn btn-ghost btn-block mt-3" data-co-go="bag">' +
            '<i class="ph ph-arrow-left"></i> Back to bag</button>' +
        '</div>';
    }

    function deliveryView() {
      const opts = Object.keys(SHIPPING).map((key) => {
        const o = SHIPPING[key];
        return '<label class="ship-opt' + (checkout.shipping === key ? ' active' : '') + '" data-ship="' + key + '">' +
          '<input type="radio" name="shipping" value="' + key + '"' +
            (checkout.shipping === key ? ' checked' : '') + '>' +
          '<span><span class="so-k">' + o.label + '</span><span class="so-v">' + o.note + '</span></span>' +
          '<span class="so-p">' + (o.price === 0 ? 'Free' : money(o.price)) + '</span>' +
        '</label>';
      }).join('');

      return stepperHtml('delivery') +
        '<div class="cart-body">' +
          '<div class="co-mini"><i class="ph ph-map-pin"></i><span>Delivering to <b>' +
            escapeHtml(checkout.details.address || '') + ', ' +
            escapeHtml(checkout.details.city || '') + '</b></span></div>' +
          opts +
        '</div>' +
        '<div class="cart-foot">' + summaryHtml() +
          '<button class="btn btn-primary btn-block btn-lg mt-3" data-co-go="payment">' +
            'Continue to payment <i class="ph ph-arrow-right"></i></button>' +
          '<button class="btn btn-ghost btn-block mt-3" data-co-go="details">' +
            '<i class="ph ph-arrow-left"></i> Back to details</button>' +
        '</div>';
    }

    function paymentView() {
      return stepperHtml('payment') +
        '<div class="cart-body">' +
          '<div class="demo-note"><i class="ph ph-warning-circle"></i>' +
            '<span><b>Demo checkout.</b> This is a front-end prototype — nothing is sent anywhere ' +
            'and no payment is taken. Please don\'t type a real card number. ' +
            'Use <b>Fill demo details</b> below.</span></div>' +
          '<form data-co-form="payment" novalidate autocomplete="off">' +
            '<div class="form-group"><label class="form-label" for="co-card">Card number</label>' +
              '<input class="form-control" id="co-card" name="card" inputmode="numeric" required ' +
                'placeholder="4242 4242 4242 4242" autocomplete="off">' +
              '<div class="error-msg"></div></div>' +
            '<div class="grid grid-2" style="gap:0 var(--space-2)">' +
              '<div class="form-group"><label class="form-label" for="co-exp">Expiry</label>' +
                '<input class="form-control" id="co-exp" name="exp" required placeholder="12 / 30" autocomplete="off">' +
                '<div class="error-msg"></div></div>' +
              '<div class="form-group"><label class="form-label" for="co-cvc">CVC</label>' +
                '<input class="form-control" id="co-cvc" name="cvc" required placeholder="123" autocomplete="off">' +
                '<div class="error-msg"></div></div>' +
            '</div>' +
            '<button type="button" class="btn btn-outline btn-sm btn-block" data-co-demo>' +
              '<i class="ph ph-magic-wand"></i> Fill demo details</button>' +
          '</form>' +
        '</div>' +
        '<div class="cart-foot">' + summaryHtml() +
          '<button class="btn btn-primary btn-block btn-lg mt-3" data-co-submit="payment">' +
            '<i class="ph ph-lock-key"></i> Place order</button>' +
          '<button class="btn btn-ghost btn-block mt-3" data-co-go="delivery">' +
            '<i class="ph ph-arrow-left"></i> Back to delivery</button>' +
        '</div>';
    }

    function doneView() {
      const ship = SHIPPING[checkout.shipping];
      return '<div class="cart-body"><div class="order-done">' +
          '<div class="tick"><i class="ph ph-check"></i></div>' +
          '<h3>Order confirmed</h3>' +
          '<p>Thanks, ' + escapeHtml((checkout.details.name || '').split(' ')[0] || 'rider') +
            '. A confirmation is on its way to ' + escapeHtml(checkout.details.email || '') + '.</p>' +
          '<div class="order-no">' + checkout.orderNo + '</div>' +
          '<div class="co-mini" style="justify-content:center"><i class="ph ph-truck"></i>' +
            '<span>' + ship.label + ' — ' + ship.note + '</span></div>' +
          '<a href="shop.html" class="btn btn-primary btn-block mt-3">Continue shopping</a>' +
          '<button class="btn btn-ghost btn-block mt-3" data-cart-close>Close</button>' +
        '</div></div>';
    }

    function renderStage() {
      const views = { bag: bagView, details: detailsView, delivery: deliveryView,
                      payment: paymentView, done: doneView };
      stage.innerHTML = (views[checkout.step] || bagView)();

      const count = cartCount();
      if (checkout.step === 'done') {
        cartTitle.textContent = 'All set';
        cartNote.textContent = 'Order placed';
      } else if (checkout.step === 'bag') {
        cartTitle.textContent = 'Your bag';
        cartNote.textContent = count === 0 ? 'Empty' : count + (count === 1 ? ' item' : ' items');
      } else {
        cartTitle.textContent = 'Checkout';
        cartNote.textContent = count + (count === 1 ? ' item' : ' items') + ' · ' +
          money(cartSubtotal() + SHIPPING[checkout.shipping].price);
      }
    }

    function goStep(step) {
      if (step === 'details' && !cart.length) return;
      checkout.step = step;
      renderStage();
    }

    function collectForm(form) {
      let valid = true;
      $$('.form-control[required]', form).forEach((input) => {
        if (!validateInput(input, form)) valid = false;
      });
      if (!valid) {
        const first = $('.form-control.error', form);
        if (first) first.focus();
        return null;
      }
      const out = {};
      $$('.form-control', form).forEach((input) => { out[input.name] = input.value.trim(); });
      return out;
    }

    function placeOrder(btn) {
      const original = btn.innerHTML;
      btn.disabled = true;
      btn.innerHTML = '<i class="ph ph-circle-notch"></i> Processing';
      setTimeout(() => {
        checkout.orderNo = 'PR-' + Math.floor(1000 + Math.random() * 9000);
        checkout.step = 'done';
        cart = [];
        saveCart();
        renderBadge();
        renderStage();
        toast('Order placed', checkout.orderNo + ' — demo order, nothing was charged.', 'ph-check-circle');
      }, 1100);
    }

    // ---- Delegated panel behaviour ----
    cartPanel.addEventListener('click', (e) => {
      const target = e.target;

      if (target.closest('[data-cart-close]')) { openCart(false); return; }

      const qtyBtn = target.closest('[data-cart-qty]');
      if (qtyBtn) {
        const i = parseInt(qtyBtn.dataset.i, 10);
        const item = cart[i];
        if (!item) return;
        item.qty = clamp(item.qty + parseInt(qtyBtn.dataset.cartQty, 10), 1, 9);
        saveCart();
        renderBadge();
        renderStage();
        return;
      }

      const removeBtn = target.closest('[data-cart-remove]');
      if (removeBtn) {
        const i = parseInt(removeBtn.dataset.cartRemove, 10);
        const removed = cart[i];
        if (!removed) return;
        cart.splice(i, 1);
        saveCart();
        renderBadge();
        renderStage();
        toast('Removed', removed.name + ' is no longer in your bag.', 'ph-trash');
        return;
      }

      const ship = target.closest('[data-ship]');
      if (ship) {
        checkout.shipping = ship.dataset.ship;
        renderStage();
        return;
      }

      const demo = target.closest('[data-co-demo]');
      if (demo) {
        const form = demo.closest('form');
        const fill = { card: '4242 4242 4242 4242', exp: '12 / 30', cvc: '123' };
        $$('.form-control', form).forEach((input) => {
          if (fill[input.name]) {
            input.value = fill[input.name];
            input.classList.remove('error');
          }
        });
        $$('.error-msg', form).forEach((m) => { m.style.display = 'none'; });
        return;
      }

      const submit = target.closest('[data-co-submit]');
      if (submit) {
        const which = submit.dataset.coSubmit;
        const form = $('[data-co-form="' + which + '"]', cartPanel);
        const values = collectForm(form);
        if (!values) return;
        if (which === 'details') {
          checkout.details = values;
          goStep('delivery');
        } else {
          placeOrder(submit);
        }
        return;
      }

      const go = target.closest('[data-co-go]');
      if (go) goStep(go.dataset.coGo);
    });

    cartPanel.addEventListener('submit', (e) => e.preventDefault());
    cartOverlay.addEventListener('click', () => openCart(false));

    // Hoisted so the Escape handler set up earlier can reach it
    function closeCartOnEscape() {
      if (cartPanel.classList.contains('open')) openCart(false);
    }

    // ---- Entry points ----
    $$('.cart-btn').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.preventDefault();
        openCart(true);
      });
    });

    $$('[data-add-cart]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.preventDefault();
        const product = readProduct(btn);
        addToCart(product);
        checkout.step = 'bag';
        if (cartPanel.classList.contains('open')) renderStage();
        toast('Added to bag', product.name + (product.qty > 1 ? ' × ' + product.qty : '') +
              ' — ' + money(product.price * product.qty), 'ph-shopping-bag-open');
      });
    });

    // Favourites
    const favs = store.get('favs', []);
    $$('.product-fav').forEach((btn) => {
      const key = btn.dataset.fav || '';
      if (favs.indexOf(key) > -1) {
        btn.classList.add('is-fav');
        btn.innerHTML = '<i class="ph-fill ph-heart"></i>';
      }
      btn.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        const idx = favs.indexOf(key);
        if (idx > -1) {
          favs.splice(idx, 1);
          btn.classList.remove('is-fav');
          btn.innerHTML = '<i class="ph ph-heart"></i>';
          toast('Removed from saved', key, 'ph-heart-break');
        } else {
          favs.push(key);
          btn.classList.add('is-fav');
          btn.innerHTML = '<i class="ph-fill ph-heart"></i>';
          toast('Saved', key + ' added to your list', 'ph-heart');
        }
        store.set('favs', favs);
      });
    });

    // Shop filters + sort
    const productGrid = $('[data-product-grid]');
    if (productGrid) {
      const cards = $$('.product-card', productGrid);
      const countEl = $('[data-result-count]');
      const emptyEl = $('.empty-state', productGrid);
      const active = { type: 'all', price: 'all', terrain: 'all' };

      const inPrice = (value, bucket) => {
        if (bucket === 'all') return true;
        if (bucket === 'low') return value < 1500;
        if (bucket === 'mid') return value >= 1500 && value <= 3500;
        return value > 3500;
      };

      function applyFilters() {
        let shown = 0;
        cards.forEach((card) => {
          const okType = active.type === 'all' || card.dataset.type === active.type;
          const okTerrain = active.terrain === 'all' || card.dataset.terrain === active.terrain;
          const okPrice = inPrice(parseFloat(card.dataset.price || 0), active.price);
          const visible = okType && okTerrain && okPrice;
          card.classList.toggle('is-hidden', !visible);
          if (visible) {
            shown++;
            card.style.animation = 'none';
            void card.offsetWidth;
            card.style.animation = '';
          }
        });
        if (countEl) countEl.textContent = shown;
        if (emptyEl) emptyEl.style.display = shown === 0 ? '' : 'none';
      }

      $$('[data-filter]').forEach((chip) => {
        chip.addEventListener('click', () => {
          const group = chip.dataset.filter;
          $$('[data-filter="' + group + '"]').forEach((c) => c.classList.remove('active'));
          chip.classList.add('active');
          active[group] = chip.dataset.value;
          applyFilters();
        });
      });

      const sortSelect = $('[data-sort]');
      if (sortSelect) {
        sortSelect.addEventListener('change', () => {
          const mode = sortSelect.value;
          const sorted = cards.slice().sort((a, b) => {
            const pa = parseFloat(a.dataset.price || 0);
            const pb = parseFloat(b.dataset.price || 0);
            if (mode === 'price-asc') return pa - pb;
            if (mode === 'price-desc') return pb - pa;
            return (parseInt(a.dataset.rank || 0, 10)) - (parseInt(b.dataset.rank || 0, 10));
          });
          sorted.forEach((card) => productGrid.appendChild(card));
          if (emptyEl) productGrid.appendChild(emptyEl);
        });
      }

      const resetBtn = $('[data-filter-reset]');
      if (resetBtn) {
        resetBtn.addEventListener('click', () => {
          active.type = active.price = active.terrain = 'all';
          $$('[data-filter]').forEach((c) =>
            c.classList.toggle('active', c.dataset.value === 'all'));
          applyFilters();
        });
      }

      applyFilters();
    }

    // Product gallery — thumbnails, hover zoom
    const galleryMain = $('[data-gallery-main]');
    if (galleryMain) {
      const mainImg = $('img', galleryMain);

      $$('[data-gallery-thumb]').forEach((thumb) => {
        thumb.addEventListener('click', () => {
          $$('[data-gallery-thumb]').forEach((t) => t.classList.remove('active'));
          thumb.classList.add('active');
          mainImg.style.opacity = '0';
          setTimeout(() => {
            mainImg.src = thumb.dataset.galleryThumb;
            mainImg.style.opacity = '1';
          }, 180);
        });
      });

      if (finePointer && !reduceMotion) {
        galleryMain.addEventListener('pointerenter', () => galleryMain.classList.add('zoom'));
        galleryMain.addEventListener('pointerleave', () => {
          galleryMain.classList.remove('zoom');
          mainImg.style.transformOrigin = 'center center';
        });
        galleryMain.addEventListener('pointermove', (e) => {
          const r = galleryMain.getBoundingClientRect();
          const x = ((e.clientX - r.left) / r.width) * 100;
          const y = ((e.clientY - r.top) / r.height) * 100;
          mainImg.style.transformOrigin = x.toFixed(1) + '% ' + y.toFixed(1) + '%';
        });
      }
    }

    // Size / colour selectors
    $$('[data-opt-group]').forEach((group) => {
      const label = $('[data-opt-label="' + group.dataset.optGroup + '"]');
      $$('button', group).forEach((btn) => {
        btn.addEventListener('click', (e) => {
          e.preventDefault();
          $$('button', group).forEach((b) => {
            b.classList.remove('active');
            b.setAttribute('aria-pressed', 'false');
          });
          btn.classList.add('active');
          btn.setAttribute('aria-pressed', 'true');
          if (label) label.textContent = btn.dataset.optLabel || btn.textContent.trim();
        });
      });
    });

    // Quantity stepper
    const qtyValue = $('[data-qty-value]');
    if (qtyValue) {
      $$('[data-qty]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const next = clamp(parseInt(qtyValue.textContent, 10) + parseInt(btn.dataset.qty, 10), 1, 9);
          qtyValue.textContent = next;
        });
      });
    }

    /* ======================================================================
       8. Forms
       ====================================================================== */
    // Password visibility + strength
    $$('.pw-toggle').forEach((btn) => {
      btn.addEventListener('click', () => {
        const input = $('input', btn.parentElement);
        if (!input) return;
        const show = input.type === 'password';
        input.type = show ? 'text' : 'password';
        btn.innerHTML = show ? '<i class="ph ph-eye-slash"></i>' : '<i class="ph ph-eye"></i>';
      });
    });

    $$('[data-strength]').forEach((input) => {
      const bar = $('i', $('#' + input.dataset.strength));
      if (!bar) return;
      input.addEventListener('input', () => {
        const v = input.value;
        let score = 0;
        if (v.length >= 8) score++;
        if (/[A-Z]/.test(v)) score++;
        if (/[0-9]/.test(v)) score++;
        if (/[^A-Za-z0-9]/.test(v)) score++;
        bar.style.width = (score / 4) * 100 + '%';
        bar.style.backgroundColor =
          score <= 1 ? '#e0463c' : score === 2 ? '#d8b26a' : score === 3 ? '#8bbf5a' : '#2f9e5f';
      });
    });

    // Validation
    const showError = (input, message) => {
      input.classList.add('error');
      input.classList.remove('success');
      const msg = input.closest('.form-group') ?
        $('.error-msg', input.closest('.form-group')) : null;
      if (msg) { msg.textContent = message; msg.style.display = 'block'; }
    };
    const clearError = (input) => {
      input.classList.remove('error');
      input.classList.add('success');
      const msg = input.closest('.form-group') ?
        $('.error-msg', input.closest('.form-group')) : null;
      if (msg) msg.style.display = 'none';
    };

    function validateInput(input, form) {
      const value = input.value.trim();
      if (!value) { showError(input, 'This field is required'); return false; }
      if (input.type === 'email' && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) {
        showError(input, 'Enter a valid email address'); return false;
      }
      if (input.type === 'password' && input.id !== 'confirmPassword' && value.length < 8) {
        showError(input, 'Use at least 8 characters'); return false;
      }
      if (input.id === 'confirmPassword') {
        const pwd = $('#password', form);
        if (pwd && value !== pwd.value) { showError(input, 'Passwords do not match'); return false; }
      }
      clearError(input);
      return true;
    }

    $$('form[data-validate]').forEach((form) => {
      const inputs = $$('.form-control[required]', form);

      inputs.forEach((input) => {
        input.addEventListener('blur', () => { if (input.value.trim()) validateInput(input, form); });
        input.addEventListener('input', () => {
          if (input.classList.contains('error') && input.value.trim()) validateInput(input, form);
        });
      });

      form.addEventListener('submit', (e) => {
        e.preventDefault();
        let valid = true;
        inputs.forEach((input) => { if (!validateInput(input, form)) valid = false; });

        const terms = $('input[type="checkbox"][required]', form);
        if (terms && !terms.checked) {
          valid = false;
          toast('One more thing', 'Please accept the Terms & Conditions.', 'ph-warning-circle');
        }

        if (!valid) {
          const firstError = $('.form-control.error', form);
          if (firstError) firstError.focus();
          return;
        }

        const submitBtn = $('[type="submit"]', form);
        const original = submitBtn ? submitBtn.innerHTML : '';
        if (submitBtn) {
          submitBtn.disabled = true;
          submitBtn.innerHTML = '<i class="ph ph-circle-notch"></i> Sending';
        }
        setTimeout(() => {
          if (submitBtn) { submitBtn.disabled = false; submitBtn.innerHTML = original; }
          toast(form.dataset.successTitle || 'Sent',
                form.dataset.successText || 'We\'ll be in touch shortly.', 'ph-check-circle');
          form.reset();
          inputs.forEach((input) => input.classList.remove('success'));
          $$('.pw-strength i', form).forEach((bar) => { bar.style.width = '0'; });
        }, 900);
      });
    });

    // Newsletter (footer) — no required fields, own tiny flow
    $$('form[data-newsletter]').forEach((form) => {
      form.addEventListener('submit', (e) => {
        e.preventDefault();
        const input = $('input[type="email"]', form);
        if (!input || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(input.value.trim())) {
          toast('Check your email', 'That address doesn\'t look right.', 'ph-warning-circle');
          return;
        }
        toast('You\'re on the list', 'Watch your inbox for the next drop.', 'ph-paper-plane-tilt');
        form.reset();
      });
    });
  }
})();
