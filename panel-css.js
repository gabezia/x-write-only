// Styles for the sidebar and backdrop, which live in their own shadow root.
const WO_PANEL_CSS = `
:host { all: initial; }
* { box-sizing: border-box; }
[hidden] { display: none !important; }
.scene, .side, .title, .fallback, .open, .back, .note { font-family: system-ui, -apple-system, "Segoe UI", sans-serif; color: #ece4d6; }
.scene { position: fixed; inset: 0; z-index: 0; background: #0c0a08; }
.scene img { width: 100%; height: 100%; object-fit: cover; object-position: right center; display: block; }
.scene canvas { position: absolute; inset: 0; width: 100%; height: 100%; opacity: 0; transition: opacity .8s; }
.scene canvas.on { opacity: 1; }
/* The sidebar covers the left edge, so slide the painting over and give the composer room. */
:host(:not(.custom)) .scene :is(img, canvas) { transform: translateX(calc(var(--wo-side) / 2)); }
.title { position: fixed; z-index: 0; bottom: calc(100vh - var(--wo-top) + 22px); left: var(--wo-left); width: var(--wo-w); margin: 0;
  text-align: center; font: 400 27px/1.25 "Iowan Old Style", Palatino, "Palatino Linotype", Georgia, serif; text-wrap: balance; text-shadow: 0 1px 12px #000; transition: opacity .4s; }
.title.fade { opacity: 0; }
.fallback { position: fixed; z-index: 1; top: var(--wo-top); left: var(--wo-left); width: var(--wo-w); padding: 18px; border-radius: 14px; background: rgb(18 15 12 / .9); font-size: 14px; line-height: 1.5; }
.fallback div { display: flex; align-items: center; gap: 8px; margin-top: 12px; }
.copy { padding: 9px 12px; color: #cfc5b4; font-size: 13px; }
.side { position: fixed; z-index: 2; inset: 0 auto 0 0; width: 236px; display: flex; flex-direction: column; padding: 10px 8px; background: rgb(14 12 10 / .84); border-right: 1px solid rgb(236 228 214 / .08); font-size: 13px; }
button { font: inherit; color: inherit; background: none; border: 0; cursor: pointer; border-radius: 8px; }
button:hover { background: rgb(236 228 214 / .09); }
button:focus-visible, input:focus-visible { outline: 2px solid #d9a441; outline-offset: -2px; }
svg { width: 16px; height: 16px; fill: none; stroke: currentColor; stroke-width: 1.6; stroke-linecap: round; stroke-linejoin: round; flex: none; display: block; }
.head { display: flex; align-items: center; margin-bottom: 10px; }
.brand { display: flex; align-items: center; gap: 7px; font-weight: 600; font-size: 14px; padding: 7px 8px; margin-right: auto; }
.icon { padding: 8px; color: #b8ad9c; }
.nav { display: flex; align-items: center; gap: 10px; width: 100%; padding: 8px; text-align: left; }
.nav[aria-current=page] { background: rgb(236 228 214 / .13); }
.lists { flex: 1; min-height: 0; overflow-y: auto; margin-top: 14px; scrollbar-width: thin; scrollbar-color: #4a4036 transparent; }
.sec { display: flex; align-items: center; gap: 5px; width: 100%; padding: 6px 8px; color: #b8ad9c; font-size: 12px; text-align: left; }
.sec svg { width: 12px; height: 12px; transition: transform .15s; }
.sec[aria-expanded=false] svg { transform: rotate(-90deg); }
.group { margin-bottom: 14px; }
.row { display: flex; align-items: center; border-radius: 8px; }
.row:hover { background: rgb(236 228 214 / .07); }
.row > button:first-child { flex: 1; min-width: 0; padding: 7px 8px; text-align: left; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; background: none; }
.row.active { background: rgb(236 228 214 / .13); }
.del { flex: none; padding: 5px 8px; color: #b8ad9c; font-size: 12px; opacity: 0; }
.row:hover .del, .row:focus-within .del, .del.sure { opacity: 1; }
.del.sure { color: #f0916a; }
.empty { padding: 6px 8px; color: #a99f8f; line-height: 1.45; font-size: 12.5px; }
.find { width: 100%; margin: 0 0 8px; padding: 8px 10px; border: 1px solid rgb(236 228 214 / .18); border-radius: 8px; background: rgb(0 0 0 / .35); color: inherit; font: inherit; }
.foot { padding-top: 8px; border-top: 1px solid rgb(236 228 214 / .1); }
.scenes { display: grid; grid-template-columns: 1fr 1fr; gap: 4px; max-height: 46vh; overflow-y: auto; padding-bottom: 4px; scrollbar-width: thin; scrollbar-color: #4a4036 transparent; }
.foot .tile { padding: 4px; font-size: 12px; color: #cfc5b4; }
.tile img { display: block; width: 100%; aspect-ratio: 16 / 10; object-fit: cover; border-radius: 6px; margin-bottom: 4px; }
.tile[aria-pressed=true] { background: rgb(236 228 214 / .16); color: #fff; }
.own { grid-column: 1 / -1; }
.music { position: fixed; z-index: 2; right: 16px; bottom: 16px; padding: 10px; border-radius: 50%; color: #cfc5b4; background: rgb(14 12 10 / .6); }
.music:hover { background: rgb(40 34 28 / .85); }
.music[aria-pressed=true] { color: #17120d; background: #e9dfca; }
.music[aria-pressed=true] .slash { display: none; }
:host(.viewer) .music { display: none; }
.foot button { display: block; width: 100%; padding: 7px 8px; text-align: left; }
.day { padding: 6px 8px 4px; color: #b8ad9c; font-size: 12.5px; font-variant-numeric: tabular-nums; }
.menu { position: absolute; top: 46px; left: 8px; right: 8px; z-index: 3; padding: 5px; border-radius: 10px; background: #211b16; border: 1px solid rgb(236 228 214 / .15); box-shadow: 0 12px 30px rgb(0 0 0 / .5); }
.menu button { display: block; width: 100%; padding: 8px; text-align: left; }
/* X's photo and video viewer fills the window and has its close button at the top left. */
:host(.viewer) .side, :host(.viewer) .open { display: none !important; }
.open { position: fixed; z-index: 2; top: 10px; left: 10px; padding: 10px; background: rgb(14 12 10 / .7); }
.solid { padding: 9px 15px; border-radius: 18px; background: #e9dfca; color: #17120d; font-size: 13px; font-weight: 600; }
.solid:hover { background: #fff; }
.back { position: fixed; z-index: 2; right: 20px; bottom: 20px; }
.note { position: fixed; z-index: 5; left: 50%; bottom: 28px; transform: translateX(-50%); max-width: 90vw; padding: 10px 16px; border-radius: 10px; background: #e9dfca; color: #17120d; font-size: 13.5px; }
@media (prefers-reduced-motion: reduce) { * { transition: none !important; } }
`;
