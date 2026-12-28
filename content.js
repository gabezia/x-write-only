(() => {
  const root = document.documentElement;
  const $ = (sel, from = document) => from.querySelector(sel);
  const EDITOR = '[data-testid="tweetTextarea_0"]';
  const POST = '[data-testid="tweetButtonInline"]';
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const store = chrome.storage.local;

  // Hide the page before the first paint; undone below if writing mode is off.
  root.classList.add('wo-on', 'wo-wait');

  let s = { on: true, startedAt: 0, handle: '', drafts: [], posts: [], replies: [], postsV: 0, backdrop: '', scene: null, collapsed: false };
  let view = 'wait';
  let composer = null;
  let activeDraft = null;
  let homeSince = 0;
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
      root.classList.remove('wo-on', 'wo-wait');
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
    observer.observe(document.body, { childList: true, subtree: true });
    timer = setInterval(tick, 500); // catches URL changes that don't touch the DOM
    document.addEventListener('click', onSubmit, true);
    document.addEventListener('click', onDelete, true);
    document.addEventListener('keydown', (e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) onSubmit(e); }, true);
    // The hidden timeline must not play video.
    document.addEventListener('play', (e) => {
      if (view === 'home' && !(composer && composer.contains(e.target)) && !e.target.closest('#layers')) e.target.pause();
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

    const link = $('a[data-testid="AppTabBar_Profile_Link"]');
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
      const dialog = !!$('#layers [role="dialog"]');
      ui.title(!dialog);
      tagComposer(dialog);
    }
    if (view === 'profile' || view === 'status') { clearSidebar(); readPosts(); resumeDelete(); }
    const title = document.title.replace(/^\(\d+\+?\) /, ''); // unread count
    if (title !== document.title) document.title = title;
  }

  function setView(v) {
    view = v;
    homeSince = Date.now();
    root.classList.toggle('wo-home', v === 'home');
    root.classList.toggle('wo-profile', v === 'profile' || v === 'status');
    root.classList.toggle('wo-wait', v === 'wait');
    ui.view(v);
  }

  function leave() {
    const note = `That page is closed until ${dayLabel(endsAt())}.`;
    if (!blockedAt) {
      blockedAt = Date.now();
      const home = $('a[data-testid="AppTabBar_Home_Link"]');
      if (home) { ui.note(note); return home.click(); }
    } else if (Date.now() - blockedAt < 1000) return;
    sessionStorage.setItem('wo-note', note);
    location.replace('/home');
  }

  function goTo(testid, path) {
    const link = $(`a[data-testid="${testid}"]`);
    if (link) link.click(); else location.assign(path);
  }

  // ---- composer ----

  function tagComposer(dialog) {
    if (!composer || !composer.isConnected || !$(EDITOR, composer)) {
      composer = null;
      const column = $('[data-testid="primaryColumn"]');
      const editor = column && $(EDITOR, column);
      let box = editor;
      while (box && box !== column && !($(POST, box) && $('[data-testid="toolBar"]', box))) box = box.parentElement;
      if (!box || box === column) {
        ui.fallback(!dialog && Date.now() - homeSince > 10000);
        return;
      }
      document.querySelectorAll('[data-wo-composer]').forEach((n) => n.removeAttribute('data-wo-composer'));
      box.setAttribute('data-wo-composer', '');
      composer = box;
      ui.fallback(false);

      // If the avatar sits inside the box, hide the column it is in.
      let avatar = $('[data-testid^="UserAvatar-Container"]', box);
      while (avatar && avatar.parentElement !== box && !avatar.parentElement.contains(editor)) avatar = avatar.parentElement;
      if (avatar) avatar.setAttribute('data-wo-avatar', '');

      // position: fixed only works if no ancestor is transformed.
      for (let n = box.parentElement; n && n !== document.body; n = n.parentElement) {
        const c = getComputedStyle(n);
        if (c.transform !== 'none' || c.filter !== 'none' || c.willChange !== 'auto' || c.contain !== 'none' || c.perspective !== 'none') n.setAttribute('data-wo-flat', '');
      }
      editor.focus({ preventScroll: true });
    }

    let btn = $('#wo-save', composer);
    if (!btn) {
      btn = document.createElement('button');
      btn.id = 'wo-save';
      btn.type = 'button';
      btn.textContent = 'Save draft';
      btn.addEventListener('click', (e) => { e.stopPropagation(); saveDraft(); });
      const post = $(POST, composer);
      if (!post) return; // X is redrawing the box; the next tick tries again
      post.parentElement.insertBefore(btn, post);
      if (getComputedStyle(post.parentElement).flexDirection === 'column') post.parentElement.style.flexDirection = 'row';
    }
    const empty = !readText().trim();
    if (btn.disabled !== empty) btn.disabled = empty;
  }

  function readText(box = composer) {
    const editor = box && $(EDITOR, box);
    if (!editor) return '';
    const blocks = editor.querySelectorAll('[data-block="true"]');
    return (blocks.length ? [...blocks].map((b) => b.textContent).join('\n') : editor.innerText).replace(/\u200b/g, '');
  }

  // X's editor keeps its own state, so text has to go in the way a paste would.
  async function setText(text) {
    const editor = composer && $(EDITOR, composer);
    if (!editor) return false;
    const target = editor.isContentEditable ? editor : $('[contenteditable="true"]', editor) || editor;
    target.focus({ preventScroll: true });
    await sleep(30);
    if (readText()) {
      document.execCommand('selectAll');
      await sleep(60);
      // A synthetic Backspace goes through the editor's own handler. Deleting with
      // execCommand would change the DOM behind React's back and crash the page.
      target.dispatchEvent(new KeyboardEvent('keydown', { key: 'Backspace', code: 'Backspace', keyCode: 8, which: 8, bubbles: true, cancelable: true }));
      await sleep(80);
      if (readText()) return false;
    }
    if (text) {
      const data = new DataTransfer();
      data.setData('text/plain', text);
      target.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
      await sleep(120);
    }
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

  async function saveDraft() {
    const media = $('[data-testid="attachments"]', composer);
    if (!(await keepText())) return;
    activeDraft = null;
    // With media attached the composer stays as it is: only text can be saved.
    const hasMedia = media && media.childElementCount;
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
    if (!(await keepText())) return;
    activeDraft = null;
    await setText('');
    ui.lists();
  }

  async function goHome() {
    goTo('AppTabBar_Home_Link', '/home');
    for (let i = 0; i < 50; i++) {
      await sleep(100);
      if (view === 'home' && composer && composer.isConnected) return true;
    }
    return false;
  }

  // Watch a submitted post until X confirms it, then tidy up drafts and the list.
  let watching = false;
  async function onSubmit(e) {
    if (watching || view !== 'home' || !e.target.closest) return;
    const dialog = e.target.closest('[role="dialog"]');
    const box = dialog || (composer && composer.contains(e.target) ? composer : null);
    if (!box) return;
    if (e.type === 'click') {
      const btn = e.target.closest('[data-testid="tweetButton"], [data-testid="tweetButtonInline"]');
      if (!btn || btn.disabled || btn.getAttribute('aria-disabled') === 'true') return;
    } else if (!e.target.closest(EDITOR)) return;

    const text = readText(box);
    const draftId = dialog ? null : activeDraft;
    const toastLink = () => { const a = $('[data-testid="toast"] a[href*="/status/"]'); return a && a.href; };
    const before = toastLink();
    let cleared = 0;
    watching = true;
    try {
      for (let i = 0; i < 120; i++) {
        await sleep(250);
        const url = toastLink();
        const id = url && url !== before && (url.match(/status\/(\d+)/) || [])[1];
        if (!cleared && (id || (!dialog && text.trim() && composer && composer.isConnected && !readText().trim()))) {
          cleared = i + 1;
          if (draftId) {
            if (activeDraft === draftId) activeDraft = null;
            await save({ drafts: s.drafts.filter((d) => d.id !== draftId) });
          }
        }
        // X's pop-up window is also used for replies, so only trust the main post box.
        // Posts made in the window are listed on the next visit to My profile.
        if (id && !dialog) await addPosts([{ id, text: text.trim() }]);
        if (id || (cleared && i - cleared > 20)) break;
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
    const column = $('[data-testid="primaryColumn"]');
    if (!column) return;
    const side = s.collapsed ? 52 : 236;
    const want = Math.max(0, Math.ceil(side + 12 - (column.getBoundingClientRect().left - shift)));
    if (want !== shift) { shift = want; root.style.setProperty('--wo-shift', `${shift}px`); }
  }

  const plain = (node) => [...node.childNodes].map((n) => n.nodeType === 3 ? n.data : n.nodeName === 'IMG' ? n.alt : plain(n)).join('');

  // X joins a reply to the post above it with a thin vertical line through the avatars.
  function threadLine(art, where) {
    const avatar = art && $('[data-testid="Tweet-User-Avatar"], [data-testid^="UserAvatar-Container"]', art);
    const a = avatar && avatar.getBoundingClientRect();
    if (!a || !a.width) return false;
    const middle = a.left + a.width / 2;
    return [...art.querySelectorAll('div')].some((n) => {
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
    for (const art of document.querySelectorAll('article[data-testid="tweet"]')) {
      const author = $('[data-testid="User-Name"] a[href]', art);
      const mine = !!author && author.getAttribute('href').toLowerCase() === `/${s.handle.toLowerCase()}`;
      if (art.hasAttribute('data-wo-mine') !== mine) art.toggleAttribute('data-wo-mine', mine);
      const above = previous;
      previous = art;
      if (!mine || !listing) continue;
      const time = $('a[href*="/status/"] time', art);
      const id = time && (time.closest('a').getAttribute('href').match(/status\/(\d+)/) || [])[1];
      const body = $('[data-testid="tweetText"]', art);
      if (!id) continue;
      if (threadLine(art, 'above') || threadLine(above, 'below')) replies.push(id);
      else { found.push({ id, text: body ? plain(body).trim() : '' }); order.push(id); }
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
  const articleOf = (id) => [...document.querySelectorAll('article[data-testid="tweet"]')]
    .find((art) => [...art.querySelectorAll('a[href*="/status/"]')].some((a) => a.querySelector('time') && a.getAttribute('href').split('/')[3] === id));
  // X's Delete item is the red one. Going by colour works in every language.
  const isDelete = (item) => [item, ...item.querySelectorAll('*')].some((n) => {
    const [r, g, b] = getComputedStyle(n).color.match(/[\d.]+/g).map(Number);
    return r > 200 && g < 90 && b < 100;
  });

  async function deletePost(id) {
    if (!(await keepText())) return;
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
      const caret = art && $('[data-testid="caret"]', art);
      if (caret) {
        caret.click();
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
    const caret = e.target.closest('[data-testid="caret"]');
    if (caret) {
      const art = caret.closest('article');
      const time = art && $('a[href*="/status/"] time', art);
      menuPost = time && art.hasAttribute('data-wo-mine') ? time.closest('a').getAttribute('href').split('/')[3] : null;
      deleting = null;
      return;
    }
    const item = e.target.closest('[role="menuitem"]');
    if (item) { deleting = isDelete(item) ? menuPost : null; return; }
    if (!deleting || !e.target.closest('[data-testid="confirmationSheetConfirm"]')) return;
    const id = deleting;
    deleting = null;
    for (let i = 0; i < 40; i++) {
      await sleep(250);
      if ($('[data-testid="confirmationSheetConfirm"]') || articleOf(id)) continue;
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
      <div class="fallback" hidden>X’s post box didn’t load here. Its full-screen version may still work.<br><button class="solid">Open the post window</button></div>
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
      root.classList.toggle('wo-collapsed', on);
      show('.side', !on); show('.open', on);
    };
    q('.hide-btn').onclick = () => { save({ collapsed: true }); collapse(true); q('.open').focus(); };
    q('.open').onclick = () => { save({ collapsed: false }); collapse(false); q('.hide-btn').focus(); };
    q('.find-btn').onclick = () => { find.hidden = !find.hidden; find.value = ''; api.lists(); if (!find.hidden) find.focus(); };
    find.oninput = () => api.lists();
    q('.new').onclick = newPost;
    q('.back').onclick = () => location.assign('/home');
    q('.fallback button').onclick = () => location.assign('/compose/post');
    q('.me').onclick = async () => { if (await keepText()) { activeDraft = null; api.lists(); goTo('AppTabBar_Profile_Link', s.handle ? `/${s.handle}` : '/home'); } };
    q('.dms').onclick = async () => { if (await keepText()) { activeDraft = null; api.lists(); goTo('AppTabBar_DirectMessage_Link', '/messages'); } };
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
      fallback(on) { if (q('.fallback').hidden === on) show('.fallback', on); },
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
