import { escapeHtml } from "./util.js";

let publicBase = "";
/** Absolute address for link previews (og:image needs a full URL). */
export const setPublicBase = (url) => { publicBase = String(url || "").replace(/\/+$/, ""); };

/*
 * One design system for every page: public site, sign-in, customer dashboard and admin console.
 * Calm, financial-grade: paper background, ink text, one green for money saved, amber for warnings.
 * Older class names (card, btn, tag, grid, grid4, notice, muted…) keep working.
 */
export const STYLE = `
:root{--ink:#14161b;--ink2:#2a2e37;--muted:#5d6371;--faint:#8a909c;--line:#e7e6e1;--line2:#d9d8d2;--bg:#fafaf7;--card:#fff;--soft:#f3f3ee;
--accent:#0b7a53;--accent2:#0e9566;--mint:#3ddc97;--accent-bg:#e9f5ef;--warn:#8a6400;--warn-bg:#fbf3dc;--amber:#f2b705;--bad:#b42318;--bad-bg:#fdecea;--blue:#2f5bd3;--blue-bg:#eaf0fd;
--r:14px;--r-sm:10px;--shadow:0 1px 2px rgba(20,22,27,.04),0 2px 8px rgba(20,22,27,.04);--shadow-lg:0 12px 40px rgba(20,22,27,.10);
--font:ui-sans-serif,system-ui,-apple-system,"Segoe UI",Inter,Roboto,"Helvetica Neue",Arial,sans-serif;--mono:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace}
*{box-sizing:border-box}html{-webkit-text-size-adjust:100%;scroll-behavior:smooth}
body{margin:0;font:15.5px/1.6 var(--font);color:var(--ink);background:var(--bg);-webkit-font-smoothing:antialiased}
a{color:inherit;text-underline-offset:3px}a:hover{color:var(--accent)}
img,svg{max-width:100%}
main{max-width:1120px;margin:0 auto;padding:20px 24px 80px}
main.narrow{max-width:760px}
/* header */
header.top{background:rgba(250,250,247,.86);backdrop-filter:saturate(1.4) blur(10px);-webkit-backdrop-filter:saturate(1.4) blur(10px);border-bottom:1px solid var(--line);position:sticky;top:0;z-index:20}
header.top .in{max-width:1120px;margin:0 auto;padding:12px 24px;display:flex;align-items:center;gap:20px}
header.top .brand{display:flex;align-items:center;text-decoration:none}
header.top nav{display:flex;gap:4px;margin-left:auto;align-items:center;font-size:14.5px}
header.top nav a{text-decoration:none;color:var(--muted);padding:7px 11px;border-radius:8px;white-space:nowrap}
header.top nav a:hover{color:var(--ink);background:var(--soft)}header.top nav a.on{color:var(--ink);font-weight:600}
header.top nav a.cta{color:#fff;background:var(--ink);font-weight:600;margin-left:6px}header.top nav a.cta:hover{background:var(--ink2)}
header.top nav a.ghost{border:1px solid var(--line2);color:var(--ink)}
.menu-toggle{display:none;margin-left:auto;background:none;border:1px solid var(--line2);border-radius:8px;padding:6px 10px;font:inherit;font-size:14px;cursor:pointer}
/* type */
h1{font-size:clamp(30px,5.2vw,52px);line-height:1.06;margin:18px 0 14px;letter-spacing:-.03em;font-weight:750}
h2{font-size:clamp(22px,3vw,30px);line-height:1.18;margin:48px 0 12px;letter-spacing:-.02em;font-weight:720}
h3{font-size:16.5px;line-height:1.3;margin:0 0 6px;letter-spacing:-.01em;font-weight:680}
p{margin:0 0 12px}.lead{font-size:clamp(17px,2.1vw,20px);color:var(--muted);max-width:660px;line-height:1.55}
.eyebrow{display:inline-flex;align-items:center;gap:8px;font-size:12.5px;font-weight:700;letter-spacing:.08em;text-transform:uppercase;color:var(--accent)}
.muted{color:var(--muted)}.faint{color:var(--faint)}.small{font-size:14px}.tiny{font-size:12.5px}.center{text-align:center}
.num{font-variant-numeric:tabular-nums}
/* buttons */
.btn{display:inline-flex;align-items:center;justify-content:center;gap:8px;padding:11px 18px;border-radius:10px;background:var(--ink);color:#fff;text-decoration:none;border:1px solid var(--ink);font:inherit;font-weight:650;font-size:15px;cursor:pointer;line-height:1.2;transition:background .15s,transform .05s}
.btn:hover{background:var(--ink2);color:#fff}.btn:active{transform:translateY(1px)}
.btn.alt{background:#fff;color:var(--ink);border-color:var(--line2)}.btn.alt:hover{background:var(--soft);color:var(--ink)}
.btn.sm{padding:6px 11px;font-size:13.5px;border-radius:8px}.btn.lg{padding:14px 22px;font-size:16px}
.btn.good{background:var(--accent);border-color:var(--accent)}.btn.good:hover{background:var(--accent2)}
.btn.bad{background:var(--bad);border-color:var(--bad)}.btn:disabled{opacity:.5;cursor:default}
.row{display:flex;gap:10px;flex-wrap:wrap;align-items:center;margin:18px 0}
/* layout */
.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(240px,1fr));gap:16px}
.grid2{display:grid;grid-template-columns:repeat(auto-fit,minmax(320px,1fr));gap:16px}
.grid2.two{grid-template-columns:repeat(2,minmax(0,1fr))}@media(max-width:720px){.grid2.two{grid-template-columns:1fr}}
.grid3{display:grid;grid-template-columns:repeat(auto-fit,minmax(260px,1fr));gap:16px}
.grid4{display:grid;grid-template-columns:repeat(auto-fit,minmax(170px,1fr));gap:12px}
.card{background:var(--card);border:1px solid var(--line);border-radius:var(--r);padding:20px;box-shadow:var(--shadow)}
.card.flat{box-shadow:none}.card.soft{background:var(--soft);border-color:transparent;box-shadow:none}
.card h3 .ic,.ic{display:inline-flex;width:36px;height:36px;border-radius:10px;align-items:center;justify-content:center;background:var(--accent-bg);color:var(--accent);margin-bottom:12px}
.ic svg{width:19px;height:19px}
section.band{margin:56px -24px 0;padding:48px 24px;background:var(--ink);color:#e9ebef;border-radius:24px}
section.band h2{color:#fff;margin-top:0}section.band .muted{color:#a7adb9}section.band .card{background:#1c1f26;border-color:#2b2f39;box-shadow:none;color:#e9ebef}
section.band .eyebrow{color:var(--mint)}
/* stats */
.stat{font-size:30px;font-weight:750;letter-spacing:-.02em;font-variant-numeric:tabular-nums;line-height:1.15}
.kpi .label{font-size:13px;color:var(--muted);margin-top:4px}.kpi .delta{font-size:12.5px;font-weight:650;margin-top:8px;display:inline-flex;gap:4px;align-items:center}
.delta.up{color:var(--accent)}.delta.down{color:var(--bad)}
/* tags */
.tag{display:inline-flex;align-items:center;gap:5px;font-size:12px;padding:2px 9px;border-radius:99px;background:var(--accent-bg);color:var(--accent);font-weight:650;white-space:nowrap}
.tag.est,.tag.warn{background:var(--warn-bg);color:var(--warn)}.tag.bad{background:var(--bad-bg);color:var(--bad)}.tag.grey{background:#efefea;color:var(--muted)}.tag.blue{background:var(--blue-bg);color:var(--blue)}
.dot{width:8px;height:8px;border-radius:99px;display:inline-block;background:var(--accent)}
/* forms */
label{display:block;font-weight:620;margin:14px 0 6px;font-size:14px}
input,textarea,select{width:100%;padding:10px 12px;border:1px solid var(--line2);border-radius:10px;font:inherit;font-size:15px;background:#fff;color:var(--ink)}
input:focus,textarea:focus,select:focus{outline:2px solid rgba(11,122,83,.25);border-color:var(--accent)}
input[type=checkbox],input[type=radio]{width:auto;accent-color:var(--accent)}
input[type=range]{padding:0;border:0;accent-color:var(--accent)}
textarea{min-height:110px;font-family:var(--mono);font-size:13px}
.err{color:var(--bad)}.ok{color:var(--accent)}
.finding{border:1px solid var(--line);border-left:4px solid var(--accent);padding:14px 18px;margin:12px 0;background:#fff;border-radius:0 var(--r-sm) var(--r-sm) 0}
.money{font-weight:750;font-size:19px;font-variant-numeric:tabular-nums}
code{background:#efefea;padding:1px 6px;border-radius:5px;font-size:13.5px;font-family:var(--mono)}
pre{background:#14161b;color:#e8eaf0;padding:16px;border-radius:12px;overflow:auto;font-size:13px;line-height:1.55;font-family:var(--mono)}
/* tables */
table{width:100%;border-collapse:collapse;font-size:14px;font-variant-numeric:tabular-nums}
th,td{text-align:left;padding:10px 8px;border-bottom:1px solid var(--line);vertical-align:top}
th{font-weight:650;color:var(--faint);font-size:12px;text-transform:uppercase;letter-spacing:.05em}
tr:last-child td{border-bottom:0}tbody tr:hover,table tr:hover td{background:#fcfcfa}
.table-wrap{overflow-x:auto;-webkit-overflow-scrolling:touch}
/* misc */
.tabs{display:flex;gap:6px;overflow-x:auto;border-bottom:1px solid var(--line);margin:8px 0 18px}
.tabs button{background:none;border:0;padding:10px 12px;font:inherit;color:var(--muted);cursor:pointer;border-bottom:2px solid transparent;white-space:nowrap}
.tabs button.on{color:var(--ink);border-bottom-color:var(--ink);font-weight:650}
.side{display:grid;grid-template-columns:1fr 1fr;gap:10px}.side>div{background:var(--soft);border-radius:10px;padding:12px;font-size:13px;white-space:pre-wrap;max-height:220px;overflow:auto}
.notice{background:var(--warn-bg);border-radius:12px;padding:13px 16px;margin:12px 0;border:1px solid #f1e2b4}
.notice.info{background:var(--blue-bg);border-color:#d5e0fa}.notice.good{background:var(--accent-bg);border-color:#cfe8dc}
.notice.bad{background:var(--bad-bg);border-color:#f3cfc7}
.hero-shot{position:relative;display:block;border-radius:16px;overflow:hidden;border:1px solid var(--line);box-shadow:var(--shadow-lg);background:#fff;text-decoration:none}
.hero-shot img{display:block;width:100%;height:auto;transition:transform .3s}.hero-shot:hover img{transform:scale(1.01)}
.hero-play{position:absolute;right:14px;bottom:14px;display:inline-flex;gap:8px;align-items:center;padding:10px 16px;border-radius:999px;background:var(--ink);color:#fff;font-weight:600;font-size:14px;box-shadow:0 6px 20px rgba(0,0,0,.25)}
@media(max-width:640px){.hero-play{right:10px;bottom:10px;font-size:12.5px;padding:8px 12px}}
.tour{background:linear-gradient(135deg,#fff 0%,var(--accent-bg) 100%)}
.tour-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(165px,1fr));gap:10px;margin-top:10px}
.tour-step{display:flex;gap:10px;align-items:flex-start;padding:12px;border:1px solid var(--line);border-radius:12px;background:#fff;color:var(--ink);text-decoration:none}
.tour-step:hover{border-color:var(--accent)}.tour-step .n{flex:0 0 24px;height:24px;border-radius:50%;background:var(--accent);color:#fff;font-size:12px;font-weight:700;display:grid;place-items:center}
.wf{border-top:1px solid var(--line)}
.wf-row{display:grid;grid-template-columns:minmax(160px,2fr) 3fr 92px;gap:12px;align-items:center;padding:9px 4px;border-bottom:1px solid var(--line);cursor:pointer}
.wf-row:hover{background:#f6f7f3}.wf-row.flagged .wf-name strong{color:var(--bad)}
.wf-bar{position:relative;height:10px;background:#eef0ec;border-radius:6px}
.wf-bar span{position:absolute;top:0;bottom:0;background:var(--accent);border-radius:6px;min-width:3px}.wf-bar span.hot{background:#c2410c}
.wf-cost{text-align:right;font-variant-numeric:tabular-nums}.wf-calls{padding:4px 0 12px}
@media(max-width:640px){.wf-row{grid-template-columns:1fr 84px}.wf-bar{grid-column:1/-1;order:3}}
.hidden{display:none}
details>summary{cursor:pointer}
.faq details{border-bottom:1px solid var(--line);padding:14px 0}.faq summary{font-weight:650;list-style:none;display:flex;justify-content:space-between;gap:12px}
.faq summary::after{content:"+";color:var(--faint);font-weight:400;font-size:20px;line-height:1}.faq details[open] summary::after{content:"–"}
.faq details p{margin:10px 0 0;color:var(--muted)}
.check{list-style:none;padding:0;margin:0}.check li{padding:6px 0 6px 28px;position:relative}
.check li::before{content:"";position:absolute;left:0;top:10px;width:16px;height:16px;border-radius:99px;background:var(--accent-bg) url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 16 16'%3E%3Cpath d='M4.5 8.3l2.2 2.2 4.8-5' fill='none' stroke='%230b7a53' stroke-width='1.8' stroke-linecap='round' stroke-linejoin='round'/%3E%3C/svg%3E") center/16px no-repeat}
.demo-banner{background:var(--ink);color:#fff;font-size:13.5px;text-align:center;padding:8px 16px}.demo-banner a{color:var(--mint);font-weight:650}
/* footer */
footer.site{border-top:1px solid var(--line);margin-top:64px;background:#f5f5f0}
footer.site .in{max-width:1120px;margin:0 auto;padding:36px 24px 28px;display:grid;grid-template-columns:1.4fr repeat(3,1fr);gap:24px;font-size:14px}
footer.site h4{font-size:12px;text-transform:uppercase;letter-spacing:.07em;color:var(--faint);margin:0 0 10px}
footer.site a{display:block;color:var(--muted);text-decoration:none;padding:3px 0}footer.site a:hover{color:var(--ink)}
footer.site .base{max-width:1120px;margin:0 auto;padding:0 24px 28px;font-size:12.5px;color:var(--faint)}
/* app shell (dashboard and console) */
.app{display:grid;grid-template-columns:236px minmax(0,1fr);gap:28px;align-items:start}
.sidenav{position:sticky;top:76px;display:flex;flex-direction:column;gap:2px}
.sidenav .grp{font-size:11.5px;text-transform:uppercase;letter-spacing:.08em;color:var(--faint);font-weight:700;margin:16px 10px 6px}
.sidenav button{display:flex;align-items:center;gap:10px;background:none;border:0;padding:8px 10px;border-radius:9px;font:inherit;font-size:14.5px;color:var(--muted);cursor:pointer;text-align:left;width:100%}
.sidenav button svg{width:17px;height:17px;flex:none;opacity:.8}
.sidenav button:hover{background:var(--soft);color:var(--ink)}.sidenav button.on{background:#fff;color:var(--ink);font-weight:650;box-shadow:var(--shadow);border:1px solid var(--line)}
.page-head{display:flex;justify-content:space-between;align-items:flex-end;gap:12px;flex-wrap:wrap;margin:6px 0 18px}
.page-head h1{font-size:28px;margin:0}
.chart{width:100%;height:auto;display:block}.legend{display:flex;gap:14px;flex-wrap:wrap;font-size:12.5px;color:var(--muted)}.legend i{display:inline-block;width:10px;height:10px;border-radius:3px;margin-right:5px;vertical-align:-1px}
.bars .b{display:grid;grid-template-columns:minmax(90px,38%) 1fr auto;gap:10px;align-items:center;font-size:13.5px;padding:5px 0}
.bars .track{height:8px;background:var(--soft);border-radius:99px;overflow:hidden}.bars .fill{height:8px;background:var(--accent);border-radius:99px}
.steps-list{counter-reset:s;list-style:none;padding:0;margin:0}.steps-list li{display:flex;gap:12px;padding:10px 0;border-bottom:1px solid var(--line)}.steps-list li:last-child{border:0}
.steps-list .n{flex:none;width:26px;height:26px;border-radius:99px;display:flex;align-items:center;justify-content:center;font-size:13px;font-weight:700;background:var(--soft);color:var(--muted)}
.steps-list li.done .n{background:var(--accent);color:#fff}.steps-list li.now .n{background:var(--ink);color:#fff}
@media(max-width:900px){.app{grid-template-columns:minmax(0,1fr);gap:12px}.sidenav{position:static;flex-direction:row;overflow-x:auto;gap:6px;padding-bottom:6px;margin:0 -24px;padding-left:24px;padding-right:24px;-webkit-overflow-scrolling:touch}
.sidenav .grp{display:none}.sidenav button{width:auto;white-space:nowrap;border:1px solid var(--line);background:#fff;padding:7px 12px}.sidenav button svg{display:none}
footer.site .in{grid-template-columns:1fr 1fr}}
@media(max-width:720px){main{padding:14px 18px 64px}header.top .in{padding:10px 18px;flex-wrap:wrap}.menu-toggle{display:block}
header.top nav{display:none;width:100%;flex-direction:column;align-items:stretch;gap:2px;margin:6px 0 4px}header.top nav.open{display:flex}
header.top nav a{padding:10px 8px}header.top nav a.cta{margin:6px 0 0;text-align:center}
.side{grid-template-columns:1fr}section.band{margin:44px -18px 0;border-radius:0;padding:40px 18px}.sidenav{margin:0 -18px;padding-left:18px;padding-right:18px}}`;

/** Small line icons (original, stroke-based). */
const ICONS = {
  chart: '<path d="M4 19V5M4 19h16M8 15l3-4 3 2 5-6"/>',
  cut: '<circle cx="6" cy="7" r="2.5"/><circle cx="6" cy="17" r="2.5"/><path d="M8.2 8.3 20 18M8.2 15.7 20 6"/>',
  shield: '<path d="M12 3l7 3v5c0 4.5-3 8.3-7 10-4-1.7-7-5.5-7-10V6l7-3z"/><path d="M9 12l2 2 4-4"/>',
  bolt: '<path d="M13 3L5 14h6l-1 7 8-11h-6l1-7z"/>',
  receipt: '<path d="M6 3h12v18l-3-2-3 2-3-2-3 2V3z"/><path d="M9 8h6M9 12h6M9 16h3"/>',
  users: '<circle cx="9" cy="8" r="3"/><path d="M3 20c0-3.3 2.7-5 6-5s6 1.7 6 5"/><path d="M16 5.5a3 3 0 010 5.5M18 15c2 .6 3 2.2 3 5"/>',
  check: '<path d="M5 12.5l4.2 4.2L19 7"/>',
  home: '<path d="M4 11l8-7 8 7v9h-5v-6H9v6H4v-9z"/>',
  approve: '<rect x="4" y="4" width="16" height="16" rx="3"/><path d="M8.5 12l2.5 2.5 4.5-5"/>',
  coins: '<ellipse cx="9" cy="7" rx="5" ry="2.5"/><path d="M4 7v4c0 1.4 2.2 2.5 5 2.5s5-1.1 5-2.5V7"/><path d="M10 15.5c.6 1.3 2.6 2.5 5 2.5 2.8 0 5-1.1 5-2.5v-4c0-1.2-1.6-2.2-3.8-2.4"/>',
  sliders: '<path d="M5 6h9M18 6h1M5 12h3M12 12h7M5 18h11M20 18h-1"/><circle cx="16" cy="6" r="2"/><circle cx="10" cy="12" r="2"/><circle cx="18" cy="18" r="2"/>',
  lock: '<rect x="5" y="10" width="14" height="10" rx="2"/><path d="M8 10V7a4 4 0 018 0v3"/>',
  spark: '<path d="M12 3v4M12 17v4M3 12h4M17 12h4M6 6l2.5 2.5M15.5 15.5L18 18M6 18l2.5-2.5M15.5 8.5L18 6"/>',
  key: '<circle cx="8" cy="15" r="4"/><path d="M11 12l9-9M16 7l3 3M14 9l2 2"/>',
  card: '<rect x="3" y="6" width="18" height="13" rx="2"/><path d="M3 10h18M7 15h4"/>',
  plug: '<path d="M9 3v5M15 3v5M6 8h12v3a6 6 0 01-12 0V8zM12 17v4"/>',
  wallet: '<path d="M4 7a2 2 0 012-2h11v4"/><rect x="4" y="7" width="16" height="12" rx="2"/><path d="M16 13h2"/>',
  route: '<circle cx="6" cy="18" r="2.5"/><circle cx="18" cy="6" r="2.5"/><path d="M8.5 18H15a3 3 0 000-6H9a3 3 0 010-6h6.5"/>',
  arrow: '<path d="M5 12h14M13 6l6 6-6 6"/>',
  clock: '<circle cx="12" cy="12" r="8"/><path d="M12 8v4l3 2"/>',
  eye: '<path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z"/><circle cx="12" cy="12" r="3"/>',
  flask: '<path d="M9 3h6M10 3v6l-5 9a2 2 0 001.8 3h10.4a2 2 0 001.8-3l-5-9V3"/><path d="M7.5 15h9"/>',
  undo: '<path d="M9 14L4 9l5-5"/><path d="M4 9h10a6 6 0 010 12h-3"/>'
};
export const icon = (name, size = 20) => `<svg viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name] || ""}</svg>`;

const NAV = [
  ["/", "Product"], ["/audit", "Free audit"], ["/teams", "WasteZero for Teams"], ["/pricing", "Pricing"], ["/docs", "Docs"]
];

const DEFAULT_DESC = "WasteZero shows what your AI costs and what it delivers, cuts the waste without hurting quality, and charges only from the savings it verifies.";

/** Full HTML page with the shared header. `nav` can override the links (dashboards use their own). */
export function layout(title, body, { desc = "", active = "", nav = null, script = "", wide = false, narrow = false, banner = "", head = "" } = {}) {
  const links = nav ?? [...NAV.map(([href, label]) => `<a href="${href}"${active === href ? ' class="on"' : ""}>${label}</a>`),
    `<a class="ghost" href="/demo">Live demo</a>`, `<a class="cta" href="/signin">Sign in</a>`].join("");
  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${escapeHtml(title)}</title><meta name="description" content="${escapeHtml(desc || DEFAULT_DESC)}">
<link rel="icon" href="/brand/favicon.svg" type="image/svg+xml"><link rel="apple-touch-icon" href="/brand/apple-touch-icon.png">
<meta name="theme-color" content="#FAFAF7">
<meta property="og:type" content="website"><meta property="og:site_name" content="WasteZero: AI cost intelligence">
<meta property="og:title" content="${escapeHtml(title)}"><meta property="og:description" content="${escapeHtml(desc || DEFAULT_DESC)}">
<meta property="og:image" content="${publicBase}/brand/og-image-1200x630.png"><meta name="twitter:card" content="summary_large_image">
<style>${STYLE}</style>${head}</head>
<body>${banner}<header class="top"><div class="in"><a class="brand" href="/" aria-label="WasteZero home"><img src="/brand/wastezero-logo.svg" alt="WasteZero" height="28" style="display:block;height:28px;width:auto"></a>
<button class="menu-toggle" type="button" onclick="this.nextElementSibling.classList.toggle('open')" aria-label="Menu">Menu</button><nav>${links}</nav></div></header>
<main${wide ? ' style="max-width:1320px"' : narrow ? ' class="narrow"' : ""}>${body}</main>
<footer class="site"><div class="in">
<div><img src="/brand/wastezero-logo.svg" alt="WasteZero" height="24" style="height:24px;width:auto"><p class="small muted" style="margin-top:10px;max-width:280px">AI cost intelligence: know what your AI costs, what it delivers, and stop paying for waste.</p></div>
<div><h4>Product</h4><a href="/">Overview</a><a href="/teams">WasteZero for Teams</a><a href="/demo">Live demo</a><a href="/audit">Free waste audit</a><a href="/pricing">Pricing</a></div>
<div><h4>Developers</h4><a href="/docs">Docs</a><a href="/docs#deferred">Half-price batch</a><a href="/signup">Create an account</a><a href="/signin">Sign in</a></div>
<div><h4>Company</h4><a href="/contact">Contact</a><a href="/privacy">Privacy</a><a href="/terms">Terms</a></div>
</div><div class="base">© ${new Date().getUTCFullYear()} WasteZero. Prices and savings shown in demos are sample data.</div></footer>
${script ? `<script>${script}</script>` : ""}</body></html>`;
}

export function sendHtml(res, status, html, headers = {}) {
  res.writeHead(status, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", ...headers });
  res.end(html);
}

export const money = (n) => "$" + Number(n || 0).toLocaleString("en-US", { minimumFractionDigits: Math.abs(n) < 100 ? 2 : 0, maximumFractionDigits: Math.abs(n) < 100 ? 2 : 0 });
