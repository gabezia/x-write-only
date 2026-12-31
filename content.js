(() => {
  const root = document.documentElement;
  const $ = (sel, from = document) => from.querySelector(sel);
  // Overlays X opens on top of the page: pop-ups, menus, confirmations.
  const DIALOG = '[role="dialog"], [role="alertdialog"]';
  const OVERLAY = `${DIALOG}, [data-base-ui-portal], [popover]`;
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const store = chrome.storage.local;

  // Hide the page before the first paint; undone below if writing mode is off.
  // X owns <html> and wipes its attributes when it starts, so put the classes back whenever they go.
  const classes = new Set(['wo-on', 'wo-wait']);
  const applyClasses = () => { for (const c of classes) if (!root.classList.contains(c)) root.classList.add(c); };
  const setClass = (name, on) => {
    if (on) classes.add(name); else classes.delete(name);
    root.classList.toggle(name, on);
  };
  const keepClasses = new MutationObserver(applyClasses);
  applyClasses();
  keepClasses.observe(root, { attributes: true, attributeFilter: ['class'] });

  let s = { on: true, startedAt: 0, handle: '', drafts: [], posts: [], replies: [], postsV: 0, backdrop: '', scene: null, collapsed: false };
  let view = 'wait';
  let composer = null;
  let activeDraft = null;
  let missingSince = 0; // when the post box was last seen to be gone
  let tabTries = 0;
  // When X's home page has no post box, X's own post window stands in for it: opened here and styled to look the same.
  let docking = false; // the post window on this page is standing in for the box, or about to
  let opens = 0; // times it was opened without staying open
  let openedAt = 0;
  let unseenSince = 0;
  let retries = 0; // times X's error page was told to try again
  let retriedAt = 0;
  let followedFor = 0; // the retry that already moved to Following
  let boxSince = 0;
  let lastError = '';
  let blockedAt = 0;
  let ui;
  let observer;
  let timer;

  // Resolves to false if Chrome couldn't store it, for example after the extension was reloaded.
  const save = async (patch) => {
    Object.assign(s, patch);
    try { await store.set(patch); return true; } catch { return false; }
  };
  const endsAt = () => s.startedAt + WO_DAYS * 864e5;
  const dayLabel = (t) => new Date(t).toLocaleDateString(undefined, { month: 'long', day: 'numeric' });

  store.get(Object.keys(s)).then((saved) => {
    s = { ...s, ...saved };
    // Lists saved before 1.2.2 mixed in replies. Start clean; My profile refills it.
    if (s.postsV !== 2) save({ posts: [], postsV: 2 });
    if (!s.startedAt) save({ on: true, startedAt: Date.now() });
    if (!s.on || Date.now() >= endsAt()) {
      keepClasses.disconnect();
      root.classList.remove(...classes);
      return;
    }
    if (document.body) start();
    else new MutationObserver((_, o) => { if (document.body) { o.disconnect(); start(); } }).observe(root, { childList: true });
  });

  chrome.storage.onChanged.addListener((c) => {
    // Turned on or off from the toolbar popup.
    if ((c.on && c.on.newValue !== s.on) || (c.startedAt && c.startedAt.newValue !== s.startedAt)) return location.reload();
    // Another X tab changed the lists.
    let changed = false;
    for (const k of ['drafts', 'posts', 'backdrop', 'scene']) {
      if (c[k] && JSON.stringify(c[k].newValue) !== JSON.stringify(s[k])) { s[k] = c[k].newValue; changed = true; }
    }
    if (changed && ui) { ui.lists(); ui.backdrop(); }
  });

  // If newer files are on disk, the extension restarts and this page reloads to pick them up.
  function checkUpdate() {
    if (Date.now() - Number(sessionStorage.getItem('wo-updated') || 0) < 60000) return; // never loop
    chrome.runtime.sendMessage('check-update').then((newer) => {
      if (!newer) return;
      sessionStorage.setItem('wo-updated', Date.now());
      setTimeout(() => location.reload(), 1200);
    }).catch(() => {});
  }

  function start() {
    checkUpdate();
    ui = buildPanel();
    let queued = false;
    observer = new MutationObserver(() => {
      if (queued) return;
      queued = true;
      requestAnimationFrame(() => { queued = false; tick(); });
    });
    observer.observe(root, { childList: true, subtree: true });
    timer = setInterval(tick, 500); // catches URL changes that don't touch the DOM
    document.addEventListener('click', onSubmit, true);
    document.addEventListener('click', onDelete, true);
    document.addEventListener('keydown', (e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) onSubmit(e); }, true);
    for (const t of ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click', 'focusin', 'focusout', 'keydown']) window.addEventListener(t, keepOpen, true);
    // The hidden timeline must not play video.
    document.addEventListener('play', (e) => {
      if (view === 'home' && !(composer && composer.contains(e.target)) && !e.target.closest(OVERLAY)) e.target.pause();
    }, true);
    const note = sessionStorage.getItem('wo-note');
    if (note) { sessionStorage.removeItem('wo-note'); ui.note(note); }
    tick();
  }

  function tick() {
    // The extension was updated or reloaded, so this copy can't save any more.
    if (!chrome.runtime?.id) {
      observer.disconnect();
      clearInterval(timer);
      return ui.note('Writer was updated. Refresh this page to keep going.', true);
    }
    if (Date.now() >= endsAt()) return location.reload();
    if (!ui.host.isConnected) document.body.prepend(ui.host);

    const link = profileLink();
    const handle = link && link.getAttribute('href').split('/')[1];
    if (handle && handle !== s.handle) { save({ handle, posts: [], replies: [] }); ui.lists(); }

    const route = woRoute(location.pathname, s.handle);
    if (route === 'block') return leave();
    blockedAt = 0;
    if (route !== view) setView(route);
    // e.g. /name/status/123/photo/1, /name/status/123/video/1, /name/photo
    ui.viewer(/^\/[^/]+\/(status\/\d+\/(photo|video)|photo|header_photo)(\/|$)/i.test(location.pathname));
    if (view === 'home') {
      // Replies and threads open in X's own window, so clear the space behind it.
      // The window standing in for the post box doesn't count.
      const box = windowBox();
      // Both the normal box and the window are here. Use the window, which is on top, unless the box has text in it.
      if (box && composer && composer !== box) { if (readText().trim()) docking = false; else composer = null; }
      const opening = docking && !box && !docked() && Date.now() - openedAt < 4000;
      const dialog = !opening && [...document.querySelectorAll(DIALOG)].some((n) => n !== composer && !(docking && n === box));
      setClass('wo-docking', opening);
      ui.title(!dialog);
      try { tagComposer(dialog); } catch (e) {
        lastError = String(e?.stack || e).slice(0, 400);
        composer = null;
        boxMissing(dialog);
      }
    }
    if (view === 'profile' || view === 'status') { clearSidebar(); readPosts(); resumeDelete(); }
    const title = document.title.replace(/^\(\d+\+?\) /, ''); // unread count
    if (title !== document.title) document.title = title;
  }

  function setView(v) {
    docking = view === 'wait' && plainWindow(); // the page was loaded or refreshed with the window open
    if (docking) openedAt = Date.now();
    opens = 0;
    view = v;
    missingSince = Date.now();
    tabTries = 0;
    retries = retriedAt = followedFor = 0;
    setClass('wo-home', v === 'home');
    setClass('wo-profile', v === 'profile' || v === 'status');
    setClass('wo-wait', v === 'wait');
    ui.view(v);
  }

  function leave() {
    const note = `That page is closed until ${dayLabel(endsAt())}.`;
    if (!blockedAt) {
      blockedAt = Date.now();
      const home = navLink('/home');
      if (home) { ui.note(note); return home.click(); }
    } else if (Date.now() - blockedAt < 1000) return;
    sessionStorage.setItem('wo-note', note);
    location.replace('/home');
  }

  // X's own sidebar stays on the page, hidden, and its links switch pages without a reload.
  const navLink = (path) => $(`[data-app-frame-nav] a[href="${path}"]`);

  // Your profile is the link to a bare /name with the plain person icon.
  function profileLink() {
    const mine = s.handle && navLink(`/${s.handle}`);
    if (mine) return mine;
    return [...document.querySelectorAll('[data-app-frame-nav] a[href^="/"]')].find((a) => {
      const name = a.getAttribute('href').slice(1);
      return /^\w{1,15}$/.test(name) && name !== 'home' && !WO_BLOCKED.has(name) && !WO_NATIVE.has(name)
        && $('svg[data-icon="icon-person"], svg[data-icon="icon-person-fill"]', a);
    });
  }

  function goTo(...paths) {
    const link = paths.map(navLink).find(Boolean);
    if (link) link.click(); else location.assign(paths[0]);
  }

  // ---- composer ----

  // X closes its window on Escape or a click outside it, and pulls the focus back into it.
  // While the window stands in for the post box, the sidebar has to work and the box has to stay.
  function keepOpen(e) {
    if (!docked()) return;
    const inPanel = (n) => n === ui.host;
    if (e.type.startsWith('focus')) {
      if (inPanel(e.target) || inPanel(e.relatedTarget)) e.stopImmediatePropagation();
      return;
    }
    const portal = composer.closest('[data-base-ui-portal]');
    const menuOpen = [...document.querySelectorAll('[data-base-ui-portal]')].some((n) => n !== portal && [...n.children].some(drawn));
    if (e.type === 'keydown') {
      if (e.key === 'Escape' && !menuOpen && !inPanel(e.target)) e.stopImmediatePropagation();
      return;
    }
    if (inPanel(e.target)) {
      const target = e.composedPath()[0];
      e.stopImmediatePropagation();
      // Hand the click to the panel without letting X see it.
      if (e.type === 'click') { e.preventDefault(); target.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true })); }
    } else if (!menuOpen && !e.target.closest?.(OVERLAY)) e.stopImmediatePropagation();
  }

  // The post button is the last one in the box that has words on it, in any language.
  const postButton = (box) => [...box.querySelectorAll('button')].reverse().find((b) => b.id !== 'wo-save' && b.textContent.trim());

  const drawn = (n) => n.getClientRects().length > 0; // X can keep an unused copy of the box around, not displayed
  const unseen = new WeakSet(); // boxes that are on the page but can't be seen
  const proven = new WeakSet(); // boxes that have been seen working; never given up on, as they may hold text

  // Whether the box really shows on screen, not just that it exists.
  function onScreen(box) {
    if (!box.checkVisibility({ opacityProperty: true, visibilityProperty: true })) return false;
    const b = box.getBoundingClientRect();
    if (b.width < 100 || b.height < 40) return false;
    const top = document.elementFromPoint(b.left + b.width / 2, b.top + 12);
    return !!top && box.contains(top);
  }

  // When its timeline won't load, X swaps the whole home page, post box included, for "Something went wrong".
  // Returns that page's "Try again" button, which comes after "Refresh".
  function tryAgain() {
    if ($('main [data-pinned-timeline]')) return null;
    for (const n of document.querySelectorAll('main [role="alert"]')) {
      const buttons = n.querySelectorAll('button');
      if (buttons.length > 1) return buttons[buttons.length - 1];
    }
    return null;
  }
  const RETRY_WAITS = [0, 8000, 20000, 45000, 60000]; // spaced out, as X may be limiting requests

  const followingTab = () => $('main [data-pinned-timeline="following"]');

  // Following loads separately from For you, so it often works when For you doesn't.
  function leaveForYou() {
    const tab = retries > followedFor && followingTab();
    if (!tab) return;
    followedFor = retries;
    if (tab.getAttribute('aria-selected') !== 'true') tab.click();
  }

  const plainWindow = () => location.pathname === '/compose/post' && !location.search;
  const docked = () => !!composer && composer.isConnected && composer.matches(DIALOG);

  // X's post window, if it is standing in for the box. Replies and quotes keep X's own look.
  function windowBox() {
    if (!docking || !plainWindow()) return null;
    return [...document.querySelectorAll('[role="dialog"][data-composer]')].find((n) => $('textarea', n) && postButton(n) && !$('article', n)) || null;
  }

  function openWindow() {
    docking = true;
    openedAt = Date.now();
    const link = navLink('/compose/post') || $('a[href="/compose/post"]');
    if (link) return link.click();
    history.pushState({}, '', '/compose/post');
    window.dispatchEvent(new PopStateEvent('popstate', { state: {} })); // X's router listens for this
  }

  // X took the box away with text in it. The old box still holds the text.
  function rescueText() {
    const text = readText();
    if (!text.trim() || watching || s.drafts.some((d) => d.text === text)) return;
    keepText().then((ok) => { if (ok) { ui.lists(); ui.note('X reloaded its post box. Your text is in Drafts.'); } });
    activeDraft = null;
  }

  function boxMissing(dialog) {
    if (!$('main')) { // X itself is still loading
      if (Date.now() - missingSince < 12000) return ui.fallback(false);
    }
    const gone = Date.now() - missingSince;
    // X leaves the box off its For you tab for some people, for example with an ad blocker on.
    // Following still has it, and the timeline is hidden either way.
    const tab = followingTab();
    if (tab && tabTries < 2 && gone > 1200 + tabTries * 2500 && tab.getAttribute('aria-selected') !== 'true') { tabTries++; tab.click(); }
    const again = tryAgain();
    const failed = !!again && retries > 0 && Date.now() - retriedAt > 1000; // trying again didn't help
    // Still nothing: use X's own post window, which doesn't depend on its home page.
    // If it was needed in the last day, don't wait long for the home page again.
    const patience = Date.now() - Number(localStorage.getItem('wo-window') || 0) < 864e5 ? 800 : 3000;
    if (!dialog && opens < 3 && (failed || gone > patience) && Date.now() - openedAt > 4000) {
      opens++;
      openWindow();
    } else if (again && !dialog && retries < RETRY_WAITS.length && Date.now() - retriedAt > RETRY_WAITS[retries]) {
      retries++;
      retriedAt = Date.now();
      again.click();
    }
    const gaveUp = opens >= 3 && Date.now() - openedAt > 4000;
    ui.fallback(!dialog && (failed || gone > 1500) ? (gaveUp ? (again ? 'down' : 'failed') : 'loading') : false);
  }

  // What the extension can see, for a bug report. No post text and no names.
  function details() {
    const style = (n) => { const c = getComputedStyle(n); const b = n.getBoundingClientRect(); return `${n.tagName.toLowerCase()} ${c.display}/${c.visibility}/${c.opacity}/${c.position}/z${c.zIndex} ${[b.left, b.top, b.width, b.height].map(Math.round)}`; };
    const boxes = [...document.querySelectorAll('[data-composer]')];
    const out = [
      `Writer ${chrome.runtime.getManifest().version}, X ${(root.dataset.appVersion || '?').slice(0, 8)}, ${innerWidth}x${innerHeight}`,
      `classes ${root.className}; main ${document.querySelectorAll('main').length}; textareas ${document.querySelectorAll('textarea').length}; dialogs ${document.querySelectorAll(DIALOG).length}`,
      `tabs ${[...document.querySelectorAll('[data-pinned-timeline]')].map((n) => `${n.dataset.pinnedTimeline.split(':')[0]}=${n.getAttribute('aria-selected')}`)}; tries ${tabTries}; window ${opens}/${docking}/${docked()}; link ${!!navLink('/compose/post')}; error page ${!!tryAgain()}; retries ${retries}`,
      `boxes ${boxes.length}; error ${lastError || 'none'}`,
    ];
    for (const n of boxes) {
      out.push(`box ${n.dataset.composer} main=${!!n.closest('main')} textarea=${!!$('textarea', n)} post=${!!postButton(n)} unseen=${unseen.has(n)}`);
      for (let e = n; e && e !== root; e = e.parentElement) out.push(`  ${style(e)}`);
    }
    return out.join('\n');
  }

  function tagComposer(dialog) {
    leaveForYou();
    if (!composer || !composer.isConnected || !$('textarea', composer) || !drawn(composer) || unseen.has(composer)) {
      if (composer && !unseen.has(composer)) missingSince = Date.now();
      if (composer && !composer.isConnected) rescueText();
      composer = null;
      const box = windowBox() || [...document.querySelectorAll('[data-composer]')].find((n) => !n.closest(OVERLAY) && !unseen.has(n) && $('textarea', n) && postButton(n) && drawn(n));
      if (!box) return boxMissing(dialog);
      document.querySelectorAll('[data-wo-composer]').forEach((n) => n.removeAttribute('data-wo-composer'));
      box.setAttribute('data-wo-composer', box.dataset.composer);
      composer = box;
      if (docked()) {
        proven.add(box);
        localStorage.setItem('wo-window', Date.now());
        box.closest('[data-base-ui-portal]')?.setAttribute('data-wo-dock', '');
      }
      setClass('wo-docking', false);
      tabTries = 0;
      unseenSince = 0;
      boxSince = Date.now();
      ui.fallback(false);
      const editor = $('textarea', box);
      editor.placeholder = 'Write a post…';
      for (let n = editor.parentElement; n !== box; n = n.parentElement) {
        if (n.dataset.slot !== 'xds-modal-scroller' && /auto|scroll/.test(getComputedStyle(n).overflowY)) { n.setAttribute('data-wo-scroll', ''); break; }
      }
      flatten();
      editor.focus({ preventScroll: true });
    }

    if (Date.now() - boxSince > 5000) {
      opens = 0;
      if (!docked()) localStorage.removeItem('wo-window'); // the normal box is back for good
    }
    if (retries && Date.now() - boxSince > 15000) retries = retriedAt = followedFor = 0; // it stayed

    // Your picture sits in a column beside the text.
    if (!$('[data-wo-avatar]', composer)) {
      for (let n = $('textarea', composer); n !== composer; n = n.parentElement) {
        const side = n.previousElementSibling;
        if (side && (side.matches('img') || $('img', side))) { side.setAttribute('data-wo-avatar', ''); break; }
      }
    }
    const post = postButton(composer);
    if (post && !post.hasAttribute('data-wo-post')) {
      $('[data-wo-post]', composer)?.removeAttribute('data-wo-post');
      post.setAttribute('data-wo-post', '');
    }
    // X can restyle the page around the box while it loads, which would move it.
    const want = parseFloat(getComputedStyle(composer).top);
    if (Math.abs(composer.getBoundingClientRect().top - want) > 2) flatten();
    if (proven.has(composer) || dialog || document.hidden) unseenSince = 0;
    else if (onScreen(composer) || readText().trim()) proven.add(composer);
    else if (!unseenSince) unseenSince = Date.now();
    else if (Date.now() - unseenSince > 2500) { unseen.add(composer); return; }

    let btn = $('#wo-save', composer);
    if (!btn) {
      btn = document.createElement('button');
      btn.id = 'wo-save';
      btn.type = 'button';
      btn.textContent = 'Save draft';
      btn.addEventListener('click', (e) => { e.stopPropagation(); saveDraft(); });
      if (!post) return; // X is redrawing the box; the next tick tries again
      post.parentElement.insertBefore(btn, post);
      if (getComputedStyle(post.parentElement).flexDirection === 'column') post.parentElement.style.flexDirection = 'row';
    }
    const empty = !readText().trim();
    if (btn.disabled !== empty) btn.disabled = empty;
  }

  // position: fixed only works if no ancestor is transformed or contained.
  function flatten() {
    for (let n = composer.parentElement; n && n !== document.body; n = n.parentElement) {
      const c = getComputedStyle(n);
      if (['transform', 'translate', 'rotate', 'scale', 'filter', 'backdropFilter', 'contain', 'perspective'].some((k) => c[k] && c[k] !== 'none')
        || c.willChange !== 'auto' || (c.containerType && c.containerType !== 'normal') || c.contentVisibility === 'auto') n.setAttribute('data-wo-flat', '');
    }
  }

  function readText() {
    // More than one in the post window, when it holds a thread.
    const texts = composer ? [...composer.querySelectorAll('textarea')].map((n) => n.value) : [];
    return texts.length > 1 ? texts.filter((x) => x.trim()).join('\n\n') : texts[0] || '';
  }

  async function setText(text) {
    const editor = composer && $('textarea', composer);
    if (!editor) return false;
    replaced = true;
    for (const other of [...composer.querySelectorAll('textarea')].slice(1)) {
      if (!other.value) continue;
      other.focus({ preventScroll: true });
      other.select();
      document.execCommand('delete');
    }
    editor.focus({ preventScroll: true });
    editor.select();
    // Typing it in, rather than setting the value, tells X about the change and keeps undo working.
    if (editor.value || text) document.execCommand(text ? 'insertText' : 'delete', false, text);
    if (editor.value !== text) {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(editor, text);
      editor.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText' }));
    }
    await sleep(80);
    return readText().trim() === text.trim();
  }

  // Returns false only if there was text and it could not be stored.
  async function keepText() {
    const text = readText();
    if (!text.trim()) return true;
    const old = s.drafts.find((d) => d.id === activeDraft);
    const draft = { id: old ? old.id : crypto.randomUUID(), text, at: Date.now() };
    if (await save({ drafts: [draft, ...s.drafts.filter((d) => d.id !== draft.id)] })) return true;
    ui.note("Couldn't save the draft. Copy your text, then refresh the page.");
    return false;
  }

  // Before going to another page. X would ask about unsaved text in its window, but it is in Drafts by now.
  async function leaveBox() {
    if (!(await keepText())) return false;
    if (docked()) await setText('');
    activeDraft = null;
    ui.lists();
    return true;
  }

  async function saveDraft() {
    const hasMedia = !!$('[data-tile-slot], img[src^="blob:"], video', composer);
    if (!(await keepText())) return;
    activeDraft = null;
    // With media attached the composer stays as it is: only text can be saved.
    if (!hasMedia) await setText('');
    ui.lists();
    ui.note(hasMedia ? 'Text saved. Images and video are not kept in drafts.' : 'Draft saved.');
  }

  async function openDraft(id) {
    if (view !== 'home' && !(await goHome())) return;
    if (id === activeDraft || !(await keepText())) return;
    const draft = s.drafts.find((d) => d.id === id);
    activeDraft = null;
    if (await setText(draft.text)) activeDraft = id;
    else ui.note("X's editor didn't take the whole draft. It is still saved.");
    ui.lists();
  }

  async function newPost() {
    if (view !== 'home') return goHome();
    if (!composer) return openWindow();
    if (!(await keepText())) return;
    activeDraft = null;
    await setText('');
    ui.lists();
  }

  async function goHome() {
    goTo('/home');
    for (let i = 0; i < 100; i++) {
      await sleep(100);
      if (view === 'home' && composer && composer.isConnected) return true;
    }
    return false;
  }

  // Watch a submitted post until X empties the box, then tidy up drafts and the list.
  let watching = false;
  let replaced = false; // the box was emptied or refilled from the sidebar, not by posting
  async function onSubmit(e) {
    if (watching || view !== 'home' || !composer || !e.target.closest || !composer.contains(e.target)) return;
    if (e.type === 'click') {
      const btn = e.target.closest('[data-wo-post]');
      if (!btn || btn.disabled || btn.getAttribute('aria-disabled') === 'true') return;
    } else if (!e.target.matches('textarea')) return;

    const draftId = activeDraft;
    const sentAt = Date.now();
    const box = composer;
    const inWindow = docked();
    if (!readText().trim()) return; // nothing to tidy; My profile will list it
    watching = true;
    replaced = false;
    try {
      let sent = false;
      for (let i = 0; i < 120 && !sent && !replaced; i++) {
        await sleep(250);
        // The post window closes once the post is sent; the normal box stays and empties.
        sent = !replaced && (inWindow ? view === 'home' && !box.isConnected : !!composer && composer.isConnected && !readText().trim());
      }
      if (!sent) return;
      if (draftId) {
        if (activeDraft === draftId) activeDraft = null;
        await save({ drafts: s.drafts.filter((d) => d.id !== draftId) });
        ui.lists();
      }
      // X adds a new post to the hidden timeline. If it doesn't, the next visit to My profile lists it.
      for (let i = 0; i < 40; i++) {
        const fresh = articles().map(readArticle).filter((p) => p && p.mine && Number(BigInt(p.id) >> 22n) + 1288834974657 > sentAt - 60000);
        if (fresh.length) { await addPosts(fresh.map(({ id, text }) => ({ id, text }))); break; }
        await sleep(250);
      }
    } finally {
      watching = false;
      ui.lists();
    }
  }

  // ---- your posts ----

  // Slide X's column right when it would sit under the sidebar.
  let shift = 0;
  function clearSidebar() {
    const column = $('main');
    if (!column) return;
    if (shift && !root.style.getPropertyValue('--wo-shift')) shift = 0; // X wiped it
    const side = s.collapsed ? 52 : 236;
    const want = Math.max(0, Math.ceil(side + 12 - (column.getBoundingClientRect().left - shift)));
    if (want !== shift) { shift = want; root.style.setProperty('--wo-shift', `${shift}px`); }
  }

  const plain = (node) => [...node.childNodes].map((n) => n.nodeType === 3 ? n.data : n.nodeName === 'IMG' ? n.alt : plain(n)).join('');

  // Posts on the page, leaving out posts quoted inside them.
  const articles = () => [...document.querySelectorAll('main article')].filter((art) => !art.parentElement.closest('article'));
  const statusOf = (a) => a.getAttribute('href').match(/^\/(\w+)\/status\/(\d+)/);

  function readArticle(art) {
    const first = [...art.querySelectorAll('a[href*="/status/"]')].map(statusOf).find(Boolean);
    if (!first) return null;
    const [, name, id] = first;
    // The post's words carry a language. Skip any that belong to a quoted post.
    const quoted = (n) => {
      for (let p = n.parentElement; p && p !== art; p = p.parentElement) {
        const ids = [...p.querySelectorAll('a[href*="/status/"]')].map(statusOf).filter(Boolean).map((m) => m[2]);
        if (ids.length) return !ids.includes(id);
      }
      return false;
    };
    const body = [...art.querySelectorAll('[lang]:not(button), .whitespace-pre-wrap')].find((n) => !quoted(n));
    return { id, mine: name.toLowerCase() === s.handle.toLowerCase(), text: body ? plain(body).trim() : '' };
  }

  // X joins a reply to the post above it with a thin vertical line through the avatars.
  function threadLine(art, where) {
    const avatar = art && $('[data-post-avatar]', art);
    const a = avatar && avatar.getBoundingClientRect();
    if (!a || !a.width) return false;
    const middle = a.left + a.width / 2;
    return [...art.querySelectorAll('div, span')].some((n) => {
      const r = n.getBoundingClientRect();
      if (r.width < 1 || r.width > 3 || r.height < 3 || Math.abs(r.left + r.width / 2 - middle) > 3) return false;
      return where === 'above' ? r.bottom <= a.top + 4 : r.top >= a.bottom - 4;
    });
  }

  function readPosts() {
    const found = [];
    const replies = [];
    // Only the main tab: "Replies" and single-post pages are full of replies.
    const listing = location.pathname.split('/').filter(Boolean).length === 1;
    let previous = null;
    const order = []; // your posts, top to bottom
    for (const art of articles()) {
      const post = readArticle(art);
      const mine = !!post && post.mine;
      if (art.hasAttribute('data-wo-mine') !== mine) art.toggleAttribute('data-wo-mine', mine);
      const above = previous;
      previous = art;
      if (!mine || !listing) continue;
      if (threadLine(art, 'above') || threadLine(above, 'below')) replies.push(post.id);
      else { found.push({ id: post.id, text: post.text }); order.push(post.id); }
    }
    addPosts(found, replies);
    if (listing) dropMissing(order);
  }

  // Posts deleted elsewhere: listed in the sidebar, but absent from where they should be
  // on your profile. If this is ever wrong, scrolling past the post lists it again.
  function dropMissing(order) {
    const ids = order.map(BigInt);
    if (ids.length > 1 && ids[0] < ids[1]) ids.shift(); // pinned post
    if (ids.length < 2 || ids.some((id, i) => i && id >= ids[i - 1])) return;
    const shown = new Set(order);
    const recent = BigInt(Date.now() - 1288834974657 - 120000) << 22n; // post ids contain their time
    const gone = (p) => {
      const id = BigInt(p.id);
      if (shown.has(p.id) || id < ids[ids.length - 1]) return false;
      return id < ids[0] || (window.scrollY < 50 && id < recent);
    };
    const posts = s.posts.filter((p) => !gone(p));
    if (posts.length === s.posts.length) return;
    save({ posts });
    ui.lists();
  }

  async function addPosts(found, replies = []) {
    // Remember replies, because the line can't be seen once the post above scrolls away.
    const skip = new Set([...s.replies, ...replies]);
    if (skip.size > s.replies.length) save({ replies: [...skip].slice(-1000) });
    const known = new Set(s.posts.map((p) => p.id));
    const fresh = found.filter((p) => !known.has(p.id) && !skip.has(p.id));
    const kept = s.posts.filter((p) => !skip.has(p.id));
    if (!fresh.length && kept.length === s.posts.length) return;
    const posts = [...kept, ...fresh].sort((a, b) => (BigInt(b.id) > BigInt(a.id) ? 1 : -1)).slice(0, 300);
    await save({ posts });
    ui.lists();
  }

  // ---- deleting ----

  // X does the deleting and asks you to confirm. This opens the right menu for you,
  // then drops the post from the sidebar once X has removed it.
  const articleOf = (id) => articles().find((art) => readArticle(art)?.id === id);
  const CARET = 'button[aria-haspopup="menu"]:has(svg[data-icon*="more-dots"])';
  const isDelete = (item) => !!$('svg[data-icon^="icon-trashcan"]', item); // works in every language
  // X's menus open on press, not on click.
  const press = (n) => {
    const init = { bubbles: true, cancelable: true, composed: true, button: 0, detail: 1, pointerType: 'mouse', pointerId: 1, isPrimary: true };
    n.dispatchEvent(new PointerEvent('pointerdown', { ...init, buttons: 1 }));
    n.dispatchEvent(new MouseEvent('mousedown', { ...init, buttons: 1 }));
    n.dispatchEvent(new PointerEvent('pointerup', init));
    n.dispatchEvent(new MouseEvent('mouseup', init));
    n.dispatchEvent(new MouseEvent('click', init));
  };

  async function deletePost(id) {
    if (!(await leaveBox())) return;
    sessionStorage.setItem('wo-delete', id);
    location.assign(`/${s.handle}/status/${id}`);
  }

  async function resumeDelete() {
    const id = sessionStorage.getItem('wo-delete');
    if (!id) return;
    sessionStorage.removeItem('wo-delete');
    if (location.pathname.split('/')[3] !== id) return;
    for (let i = 0; i < 60; i++) {
      await sleep(200);
      const art = articleOf(id);
      const caret = art && $(CARET, art);
      if (caret) {
        press(caret);
        for (let j = 0; j < 20; j++) {
          await sleep(100);
          const item = [...document.querySelectorAll('[role="menuitem"]')].find(isDelete);
          if (item) return item.click();
        }
        return ui.note('Choose Delete from the post’s “…” menu.');
      }
    }
    ui.note('X didn’t load that post. If you already deleted it, use Remove from list.');
    ui.missing(id);
  }

  let menuPost = null;
  let deleting = null;
  async function onDelete(e) {
    if (!e.target.closest) return;
    const caret = e.target.closest(CARET);
    if (caret) {
      const art = caret.closest('article');
      const post = art && readArticle(art);
      menuPost = post && post.mine ? post.id : null;
      deleting = null;
      return;
    }
    const item = e.target.closest('[role="menuitem"]');
    if (item) { deleting = isDelete(item) ? menuPost : null; return; }
    if (!deleting || !e.target.closest(DIALOG)?.contains(e.target.closest('button'))) return;
    const id = deleting;
    deleting = null;
    for (let i = 0; i < 40; i++) {
      await sleep(250);
      if ($(DIALOG) || articleOf(id)) continue; // still asking, or you chose Cancel
      await addPosts([], [id]); // also keeps it from being listed again
      ui.note('Post deleted.');
      if (location.pathname.split('/')[3] === id) goHome();
      return;
    }
  }

  // ---- sidebar and backdrop ----

  function buildPanel() {
    const host = document.createElement('div');
    host.id = 'wo-host';
    const shadow = host.attachShadow({ mode: 'open' });
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(WO_PANEL_CSS);
    shadow.adoptedStyleSheets = [sheet];
    // Static markup only. Anything from X or from drafts goes in through textContent.
    shadow.innerHTML = `
      <div class="scene"><img alt=""></div>
      <button class="music" aria-pressed="false" aria-label="Classical music" title="Play classical music"><svg viewBox="0 0 16 16"><path d="M6 12V3l7-1.5v9"/><circle cx="4.2" cy="12" r="1.8"/><circle cx="11.2" cy="10.5" r="1.8"/><path class="slash" d="M2 2l12 12"/></svg></button>
      <h1 class="title"></h1>
      <div class="fallback" hidden><span></span><div><button class="solid">Open the post window</button><button class="copy">Copy details</button></div></div>
      <button class="open" aria-label="Show sidebar" hidden><svg viewBox="0 0 16 16"><rect x="1.5" y="2.5" width="13" height="11" rx="2"/><path d="M6 2.5v11"/></svg></button>
      <nav class="side" aria-label="Writer">
        <div class="head">
          <button class="brand" aria-haspopup="true" aria-expanded="false"><svg viewBox="0 0 16 16"><path d="M2 14c1-6 5-11 12-12-1 6-5 9-9 9M2 14l5-6"/></svg>Writer<svg viewBox="0 0 16 16" style="width:11px"><path d="m3 6 5 5 5-5"/></svg></button>
          <button class="icon find-btn" aria-label="Search drafts and posts"><svg viewBox="0 0 16 16"><circle cx="7" cy="7" r="4.5"/><path d="m10.5 10.5 3.5 3.5"/></svg></button>
          <button class="icon hide-btn" aria-label="Hide sidebar"><svg viewBox="0 0 16 16"><rect x="1.5" y="2.5" width="13" height="11" rx="2"/><path d="M6 2.5v11"/></svg></button>
        </div>
        <div class="menu" hidden>
          <button data-do="settings">X settings</button>
        </div>
        <input class="file" type="file" accept="image/*" hidden>
        <input class="find" type="search" placeholder="Search drafts and posts" aria-label="Search drafts and posts" hidden>
        <button class="nav new"><svg viewBox="0 0 16 16"><path d="M13.5 8.5v4a1.5 1.5 0 0 1-1.5 1.5H3.5A1.5 1.5 0 0 1 2 12.5V4a1.5 1.5 0 0 1 1.5-1.5h4M6 10l.5-2.5L12.5 1.5l2 2L8.5 9.5z"/></svg>New post</button>
        <button class="nav me"><svg viewBox="0 0 16 16"><circle cx="8" cy="5" r="3"/><path d="M2.5 14.5c.5-3 2.5-4.5 5.5-4.5s5 1.5 5.5 4.5"/></svg>My profile</button>
        <button class="nav dms"><svg viewBox="0 0 16 16"><rect x="1.5" y="3" width="13" height="10" rx="2"/><path d="m2 4.5 6 4.5 6-4.5"/></svg>Messages</button>
        <div class="lists">
          <button class="sec" aria-expanded="true">Drafts <svg viewBox="0 0 16 16"><path d="m3 6 5 5 5-5"/></svg></button><div class="group drafts"></div>
          <button class="sec" aria-expanded="true">My posts <svg viewBox="0 0 16 16"><path d="m3 6 5 5 5-5"/></svg></button><div class="group posts"></div>
        </div>
        <div class="foot">
          <div class="scenes" role="group" aria-label="Backdrop" hidden></div>
          <button class="pick" aria-expanded="false">Change backdrop</button>
          <div class="day"></div>
        </div>
      </nav>
      <button class="back solid" hidden>Back to writing</button>
      <div class="note" role="status" hidden></div>`;
    const q = (sel) => shadow.querySelector(sel);
    const show = (sel, on) => { q(sel).hidden = !on; };
    const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; n.textContent = text; return n; };
    const find = q('.find');
    let noteTimer;
    const { version } = chrome.runtime.getManifest();
    let missing = null; // a listed post that X could not show

    // Keep X's keyboard shortcuts (n, j, /…) from firing while typing in the search box.
    for (const t of ['keydown', 'keypress', 'keyup']) shadow.addEventListener(t, (e) => { if (e.target === find) e.stopPropagation(); });

    const menu = (on) => { show('.menu', on); q('.brand').setAttribute('aria-expanded', on); };
    q('.brand').onclick = () => menu(q('.menu').hidden);
    document.addEventListener('click', (e) => { if (!e.composedPath().some((n) => n === q('.brand') || n === q('.menu'))) menu(false); });
    q('.menu').onclick = (e) => {
      const act = e.target.dataset.do;
      menu(false);
      if (act === 'settings') location.assign('/settings/account');
    };
    q('.pick').onclick = () => {
      const open = q('.scenes').hidden;
      show('.scenes', open);
      q('.pick').setAttribute('aria-expanded', open);
      q('.pick').textContent = open ? 'Done' : 'Change backdrop';
    };

    // '' is the painting, 'custom' the uploaded image, anything else one of WO_SCENES.
    const sceneNow = () => {
      const id = s.scene ?? (s.backdrop ? 'custom' : ''); // null: saved before there was a choice
      if (id === 'custom') return s.backdrop ? id : '';
      return WO_SCENES.some((x) => x.id === id) ? id : '';
    };
    const file = (name) => chrome.runtime.getURL(name);
    const still = matchMedia('(prefers-reduced-motion: reduce)');
    let shown = null;
    let stopScene = null;
    const animate = async (id) => {
      stopScene?.(); stopScene = null;
      q('.scene canvas')?.remove();
      if (!WO_SHADERS[id] || still.matches) return;
      try {
        const bmp = await createImageBitmap(await (await fetch(file(`backdrops/${id}.jpg`))).blob());
        if (shown !== id || still.matches) return; // changed again while loading
        q('.scene canvas')?.remove();
        const canvas = document.createElement('canvas');
        q('.scene').append(canvas);
        stopScene = woAnimate(canvas, id, bmp, () => canvas.classList.add('on'));
        if (!stopScene) canvas.remove(); // no WebGL: the still picture stays
      } catch { /* the still picture stays */ }
    };
    still.addEventListener('change', () => animate(shown));

    // Music: silent until clicked, and silent again after a reload. One piece follows another.
    let audio = null;
    let track = 0;
    let fade;
    const music = (on) => {
      if (!audio) {
        if (!on) return;
        audio = new Audio(file(`music/${WO_MUSIC[track].id}.mp3`));
        audio.volume = 0;
        audio.onended = () => {
          track = (track + 1) % WO_MUSIC.length;
          audio.src = file(`music/${WO_MUSIC[track].id}.mp3`);
          music(true);
        };
      }
      const b = q('.music');
      b.setAttribute('aria-pressed', on);
      b.title = on ? `Stop the music (${WO_MUSIC[track].name})` : 'Play classical music';
      clearInterval(fade);
      if (on) audio.play().catch(() => { if (b.getAttribute('aria-pressed') === 'true') { music(false); api.note("The music couldn't start. Try again."); } });
      fade = setInterval(() => {
        audio.volume = Math.max(0, Math.min(0.5, audio.volume + (on ? 0.025 : -0.05)));
        if (on ? audio.volume >= 0.5 : audio.volume <= 0) { clearInterval(fade); if (!on) audio.pause(); }
      }, 40);
    };
    q('.music').onclick = () => music(q('.music').getAttribute('aria-pressed') !== 'true');
    q('.file').onchange = async (e) => {
      const file = e.target.files[0];
      e.target.value = '';
      if (!file) return;
      try {
        const bmp = await createImageBitmap(file);
        const k = Math.min(1, 2560 / Math.max(bmp.width, bmp.height));
        const c = document.createElement('canvas');
        c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k);
        c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
        if (await save({ backdrop: c.toDataURL('image/jpeg', 0.88), scene: 'custom' })) api.backdrop();
        else api.note("Couldn't save that image. Refresh the page and try again.");
      } catch { api.note("That image couldn't be opened. Try a JPG or PNG."); }
    };
    const collapse = (on) => {
      setClass('wo-collapsed', on);
      show('.side', !on); show('.open', on);
    };
    q('.hide-btn').onclick = () => { save({ collapsed: true }); collapse(true); q('.open').focus(); };
    q('.open').onclick = () => { save({ collapsed: false }); collapse(false); q('.hide-btn').focus(); };
    q('.find-btn').onclick = () => { find.hidden = !find.hidden; find.value = ''; api.lists(); if (!find.hidden) find.focus(); };
    find.oninput = () => api.lists();
    q('.new').onclick = newPost;
    q('.back').onclick = () => location.assign('/home');
    q('.copy').onclick = async () => {
      try { await navigator.clipboard.writeText(details()); api.note('Details copied.'); } catch { api.note("Couldn't copy. Click the page and try again."); }
    };
    q('.fallback .solid').onclick = () => { if (location.pathname === '/compose/post') location.reload(); else goTo('/compose/post'); };
    q('.me').onclick = async () => { if (await leaveBox()) goTo(s.handle ? `/${s.handle}` : '/home'); };
    q('.dms').onclick = async () => { if (await leaveBox()) goTo('/i/chat', '/messages'); };
    for (const b of shadow.querySelectorAll('.sec')) b.onclick = () => {
      const open = b.getAttribute('aria-expanded') !== 'true';
      b.setAttribute('aria-expanded', open);
      b.nextElementSibling.hidden = !open;
    };

    const api = {
      host,
      note(text, stay) {
        const n = q('.note');
        n.textContent = text; n.hidden = false;
        clearTimeout(noteTimer);
        if (!stay) noteTimer = setTimeout(() => { n.hidden = true; }, 4000);
      },
      title(on) { if (title.hidden === on) title.hidden = !on; },
      viewer(on) { host.classList.toggle('viewer', on); },
      missing(id) { missing = id; api.lists(); },
      // false, 'loading', 'failed' or 'down' (X's home page has an error)
      fallback(state) {
        if (state === (q('.fallback').hidden ? false : q('.fallback').dataset.state)) return;
        show('.fallback', !!state);
        if (!state) return;
        q('.fallback').dataset.state = state;
        q('.fallback span').textContent = {
          loading: 'Getting X’s post box…',
          failed: 'X isn’t showing its post box here. You can still write in its post window.',
          down: 'X’s home page isn’t loading right now. You can still write in its post window.',
        }[state];
        show('.fallback div', state !== 'loading');
      },
      backdrop() {
        const id = sceneNow();
        host.classList.toggle('custom', id === 'custom');
        const src = id === 'custom' ? s.backdrop : file(id ? `backdrops/${id}.jpg` : 'backdrop.jpg');
        if (q('.scene img').src !== src) q('.scene img').src = src;
        if (id !== shown) { shown = id; animate(id); }
        const tile = (key, name, thumb) => {
          const b = el('button', 'tile', '');
          const img = el('img', '', '');
          img.alt = ''; img.src = thumb;
          b.append(img, el('span', '', name));
          b.setAttribute('aria-pressed', key === id);
          b.dataset.scene = key;
          b.onclick = async () => {
            await save({ scene: key });
            api.backdrop();
            q(`.tile[data-scene="${key}"]`).focus();
          };
          return b;
        };
        const own = el('button', 'own', s.backdrop ? 'Replace your image' : 'Use your own image');
        own.onclick = () => q('.file').click();
        q('.scenes').replaceChildren(
          tile('', 'Painting', file('backdrops/painting-thumb.jpg')),
          ...WO_SCENES.map((x) => tile(x.id, x.name, file(`backdrops/${x.id}-thumb.jpg`))),
          ...(s.backdrop ? [tile('custom', 'Your image', s.backdrop)] : []),
          own,
        );
      },
      view(v) {
        const native = v === 'native';
        show('.scene', !native);
        show('.music', !native);
        if (native) music(false);
        show('.title', v === 'home');
        show('.back', native && !!s.handle);
        if (v !== 'home') api.fallback(false);
        if (native) { show('.side', false); show('.open', false); } else collapse(s.collapsed);
        q('.new').toggleAttribute('aria-current', false);
        q('.me').toggleAttribute('aria-current', false);
        if (v === 'home') q('.new').setAttribute('aria-current', 'page');
        if (v === 'profile') q('.me').setAttribute('aria-current', 'page');
      },
      lists() {
        const want = find.value.trim().toLowerCase();
        const match = (x) => x.text.toLowerCase().includes(want);
        const drafts = s.drafts.filter(match).map((d) => {
          const row = el('div', d.id === activeDraft ? 'row active' : 'row', '');
          const open = el('button', '', d.text.trim());
          open.title = d.text;
          open.onclick = () => openDraft(d.id);
          const del = el('button', 'del', 'Delete');
          del.onclick = async () => {
            if (!del.classList.contains('sure')) { del.classList.add('sure'); del.textContent = 'Sure?'; return; }
            if (activeDraft === d.id) activeDraft = null;
            await save({ drafts: s.drafts.filter((x) => x.id !== d.id) });
            api.lists();
          };
          row.append(open, del);
          return row;
        });
        const posts = s.posts.filter(match).map((p) => {
          const row = el('div', 'row', '');
          const open = el('button', '', p.text.replace(/\s+/g, ' ') || 'Post without text');
          open.title = p.text;
          open.onclick = async () => { if (await keepText()) location.assign(`/${s.handle}/status/${p.id}`); };
          const del = el('button', 'del', p.id === missing ? 'Remove from list' : 'Delete');
          if (p.id === missing) del.classList.add('sure');
          del.onclick = async () => {
            if (p.id !== missing) return deletePost(p.id);
            await save({ posts: s.posts.filter((x) => x.id !== p.id) });
            api.lists();
          };
          row.append(open, del);
          return row;
        });
        q('.drafts').replaceChildren(...(drafts.length ? drafts : [el('div', 'empty', want ? 'No matching drafts' : 'No drafts yet')]));
        q('.posts').replaceChildren(...(posts.length ? posts : [el('div', 'empty', want ? 'No matching posts' : 'Open My profile and scroll. Your posts will be listed here.')]));
        const day = Math.min(WO_DAYS, Math.floor((Date.now() - s.startedAt) / 864e5) + 1);
        q('.day').textContent = `Day ${day} of ${WO_DAYS} · v${version}`;
      },
    };
    // Cycle the headline, but hold still while there is text in the post box.
    const title = q('.title');
    let line = 0;
    title.textContent = WO_HEADLINES[0];
    setInterval(() => {
      if (view !== 'home' || document.hidden || WO_HEADLINES.length < 2 || readText().trim()) return;
      title.classList.add('fade');
      setTimeout(() => {
        line = (line + 1) % WO_HEADLINES.length;
        title.textContent = WO_HEADLINES[line];
        title.classList.remove('fade');
      }, 400);
    }, WO_HEADLINE_SECONDS * 1000);

    api.backdrop();
    api.lists();
    api.view('wait');
    document.body.prepend(host);
    return api;
  }
})();
