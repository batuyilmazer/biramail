/**
 * The console's design system, one stylesheet for the panel, the login page and the OAuth
 * consent page. Rules the pages follow:
 *
 * - One primary button per view: the page's main action, in the page header.
 * - Everything else is secondary (outlined) or ghost; repeated row actions are icon buttons.
 * - Destructive actions are red outlines in a danger zone and turn solid red only in the
 *   confirmation dialog. Actions that interrupt mail (pause) are amber.
 * - Search and filters sit together at the left of a list's toolbar and apply at once.
 * - Spacing uses a 4 px scale; text has four sizes (title, section, body, small).
 */
export const PANEL_CSS = `
:root{
  color-scheme:light;
  --bg:#f7f7f8;--card:#fff;--raised:#f3f4f6;--line:#e4e6ea;--line-strong:#8b919b;
  --fg:#1b1f26;--muted:#5d6470;
  --brand:#a74723;--brand-hover:#8f3b1b;--accent:#a74723;--soft:#f9eee8;
  --ok:#1f6f45;--warn:#8a5209;--err:#b3261e;--info:#2f5fa8;
  --shadow:0 1px 2px #1b1f2610;--pop:0 16px 60px #1b1f2638;
  --sans:Inter,-apple-system,BlinkMacSystemFont,"Segoe UI",system-ui,sans-serif;
  --mono:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;
  font:14px/1.5 var(--sans)
}
@media(prefers-color-scheme:dark){:root{
  color-scheme:dark;
  --bg:#0f1115;--card:#16191f;--raised:#1f232b;--line:#282d36;--line-strong:#6d7683;
  --fg:#e9ebee;--muted:#a1a9b5;
  --brand-hover:#bd5530;--accent:#f0a27b;--soft:#33241d;
  --ok:#7fd6a3;--warn:#f2bd72;--err:#ff9a92;--info:#9dbef5;
  --shadow:none;--pop:0 16px 60px #000a
}}
*{box-sizing:border-box}
[hidden]{display:none!important}
body{margin:0;background:var(--bg);color:var(--fg);overflow-wrap:anywhere}
h1,h2,h3,p,dl,dd,ol,ul,figure{margin:0}
h1{font-size:22px;line-height:1.25;font-weight:680;letter-spacing:-.02em}
h2{font-size:15px;line-height:1.35;font-weight:650}
h3{font-size:13px;font-weight:650}
h1:focus{outline:none}
a{color:var(--accent);text-underline-offset:3px}
code,.mono,pre{font-family:var(--mono);font-size:12.5px}
pre{margin:0;white-space:pre-wrap;word-break:break-word}
small,.small{font-size:12.5px}
.muted{color:var(--muted)}.ok{color:var(--ok)}.error{color:var(--err)}
.row{display:flex;gap:8px;flex-wrap:wrap;align-items:center}
.stack{display:grid;gap:16px;grid-template-columns:minmax(0,1fr)}
.nowrap{white-space:nowrap}
.sr{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap}
svg{flex:none;display:block}
:focus-visible{outline:2px solid var(--accent);outline-offset:2px}

/* shell */
.shell{display:grid;grid-template-columns:240px minmax(0,1fr)}
aside{position:sticky;top:0;height:100dvh;display:flex;flex-direction:column;background:var(--card);border-right:1px solid var(--line)}
.brand{display:flex;align-items:center;gap:10px;padding:16px 18px 12px;font-size:17px;font-weight:700;letter-spacing:-.03em}
.brand b{display:grid;place-items:center;width:28px;height:28px;border-radius:7px;background:var(--brand);color:#fff}
#switch{padding:0 12px}
#nav{flex:1;min-height:0;overflow-y:auto;padding:4px 12px 16px;scrollbar-width:thin}
#nav h3{margin:16px 10px 4px;color:var(--muted);font-size:11.5px;font-weight:600}
#nav a,.switch-menu a{display:flex;align-items:center;gap:10px;min-height:32px;padding:5px 10px;border-radius:7px;color:var(--fg);text-decoration:none;font-size:13.5px}
#nav a svg{color:var(--muted)}
#nav a:hover,.switch-menu a:hover{background:var(--raised)}
#nav [aria-current]{background:var(--soft);color:var(--accent);font-weight:620}
#nav [aria-current] svg{color:inherit}
.user{display:flex;align-items:center;gap:10px;padding:10px 12px 10px 18px;border-top:1px solid var(--line);font-size:13px}
.user span{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.avatar{display:inline-grid;place-items:center;flex:none;width:28px;height:28px;border-radius:7px;background:var(--soft);color:var(--accent);font-size:11.5px;font-weight:650}
.app-switcher{position:relative}
.switch-trigger{display:flex;align-items:center;gap:10px;width:100%;padding:7px 9px;border:1px solid var(--line);border-radius:8px;background:var(--bg);color:var(--fg);font:600 13.5px/1.4 var(--sans);text-align:left;cursor:pointer}
.switch-trigger:hover{border-color:var(--line-strong)}
.switch-name{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.switch-menu{position:absolute;top:calc(100% + 4px);inset-inline:0;z-index:5;padding:5px;background:var(--card);border:1px solid var(--line);border-radius:9px;box-shadow:var(--pop)}
.switch-options{max-height:min(260px,45dvh);overflow:auto}
.switch-menu [aria-current]{font-weight:620}
.switch-menu .manage-apps{margin-top:5px;border-top:1px solid var(--line);border-radius:0 0 7px 7px;padding-top:9px}
.top{position:sticky;top:0;z-index:4;display:flex;align-items:center;gap:12px;height:48px;padding:0 32px;background:var(--bg);border-bottom:1px solid var(--line);font-size:13px}
#crumb{display:flex;align-items:center;gap:8px;min-width:0;overflow:hidden;white-space:nowrap}
#crumb>*{overflow:hidden;text-overflow:ellipsis;flex-shrink:1}
#crumb>*+*::before{content:'/';margin-right:8px;color:var(--muted);font-weight:400}
#crumb a{color:var(--muted);text-decoration:none}#crumb a:hover{color:var(--fg)}
#crumb strong{font-weight:600}
#menu,#closeMenu{display:none}
main{display:grid;gap:20px;grid-template-columns:minmax(0,1fr);align-content:start;max-width:1160px;margin:0 auto;padding:28px 32px 72px;transition:opacity .12s .12s}
main[aria-busy=true]{opacity:.45;pointer-events:none}

/* page header */
.page-head{display:flex;justify-content:space-between;align-items:flex-start;gap:16px 24px;flex-wrap:wrap}
.page-head>div:first-child{display:grid;gap:4px;min-width:0;flex:1 1 380px}
.page-head p{color:var(--muted);max-width:68ch}
.page-head .title{display:flex;align-items:center;gap:10px;flex-wrap:wrap}
.actions{display:flex;gap:8px;flex-wrap:wrap;align-items:center}
.back{display:inline-flex;align-items:center;gap:6px;width:max-content;color:var(--muted);text-decoration:none;font-size:13px}
.back:hover{color:var(--fg)}
.section-head{display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap}
.section-head p{color:var(--muted);font-size:13px;margin-top:2px;max-width:75ch}

/* buttons */
.btn,.login button,.login .button{display:inline-flex;align-items:center;justify-content:center;gap:7px;min-height:36px;padding:7px 14px;border:1px solid var(--line-strong);border-radius:8px;background:var(--card);color:var(--fg);font:600 13.5px/1.3 var(--sans);text-decoration:none;cursor:pointer;white-space:nowrap}
.btn:hover{background:var(--raised)}
.btn.primary,.login button,.login .button{background:var(--brand);border-color:var(--brand);color:#fff}
.btn.primary:hover,.login button:hover{background:var(--brand-hover);border-color:var(--brand-hover)}
.btn.danger{color:var(--err);border-color:var(--err)}
.btn.danger:hover{background:color-mix(in srgb,var(--err) 10%,var(--card))}
.btn.warn{color:var(--warn);border-color:var(--warn)}
.btn.warn:hover{background:color-mix(in srgb,var(--warn) 10%,var(--card))}
.btn.danger-solid{background:#b3261e;border-color:#b3261e;color:#fff}.btn.danger-solid:hover{background:#951f18}
.btn.ghost{border-color:transparent;background:none;color:var(--muted)}.btn.ghost:hover{background:var(--raised);color:var(--fg)}
.btn.small{min-height:30px;padding:4px 10px;font-size:13px}
.btn:disabled,.login button:disabled{opacity:.5;cursor:not-allowed}
.icon-btn{display:inline-grid;place-items:center;flex:none;width:30px;height:30px;padding:0;border:0;border-radius:7px;background:none;color:var(--muted);cursor:pointer}
.icon-btn:hover{background:var(--raised);color:var(--fg)}
.icon-btn.danger:hover{color:var(--err);background:color-mix(in srgb,var(--err) 12%,transparent)}
.icon-btn.done{color:var(--ok)}
.icon-btn:disabled{opacity:.4;cursor:not-allowed}
.link,.login button.link{background:none;border:0;padding:0;min-height:0;color:var(--accent);font:inherit;text-decoration:underline;text-underline-offset:3px;cursor:pointer}
.login button.link{color:var(--muted);padding:0 8px}.login button.link:hover{background:none;color:var(--fg)}

/* fields */
label,.field{display:grid;gap:6px;align-content:start;min-width:0;font-size:13px;font-weight:600}
.field small,label small{color:var(--muted);font-weight:400}
input,select,textarea{width:100%;min-width:0;min-height:36px;padding:7px 11px;border:1px solid var(--line-strong);border-radius:8px;background:var(--card);color:var(--fg);font:400 14px/1.45 var(--sans)}
textarea{resize:vertical}textarea.mono{font:13px/1.55 var(--mono)}
input::placeholder,textarea::placeholder{color:var(--muted);opacity:1}
input:disabled,select:disabled,textarea:disabled{opacity:.6}
input[type=checkbox],input[type=radio]{width:16px;height:16px;min-height:0;margin:0;flex:none;accent-color:var(--brand)}
input[type=file]{padding:6px}
select:not([multiple]){appearance:none;padding-right:32px;background-image:linear-gradient(45deg,transparent 50%,currentColor 50%),linear-gradient(135deg,currentColor 50%,transparent 50%);background-position:calc(100% - 17px) center,calc(100% - 12px) center;background-size:5px 5px;background-repeat:no-repeat}
@media(forced-colors:active){select:not([multiple]){appearance:auto;background-image:none}}
.check{display:flex;align-items:flex-start;gap:9px;font-weight:500;cursor:pointer}
.check input{margin-top:2px}.check small{display:block}
.fields{display:grid;gap:16px;grid-template-columns:repeat(auto-fit,minmax(min(100%,240px),1fr))}
.fields .wide{grid-column:1/-1}
.affix{display:flex;align-items:stretch}
.affix>:first-child{border-radius:8px 0 0 8px}
.affix>:last-child{display:flex;align-items:center;flex:0 1 auto;border:1px solid var(--line-strong);border-left:0;border-radius:0 8px 8px 0;background-color:var(--raised);color:var(--muted);font-weight:500}
.affix>span:last-child{padding:0 12px}
.affix>select:last-child{width:auto;max-width:55%;color:var(--fg)}
input[type=checkbox].switch{appearance:none;width:36px;height:20px;padding:3px;border:0;border-radius:12px;background:var(--line-strong);cursor:pointer;transition:background .15s}
input[type=checkbox].switch::before{content:'';display:block;width:14px;height:14px;border-radius:50%;background:#fff;transition:transform .15s}
input[type=checkbox].switch:checked{background:var(--brand)}
input[type=checkbox].switch:checked::before{transform:translateX(16px)}
input[type=checkbox].switch:disabled{opacity:.45;cursor:not-allowed}

/* cards */
.card{padding:20px;background:var(--card);border:1px solid var(--line);border-radius:12px;box-shadow:var(--shadow)}
.card.stack>.section-head+*{margin-top:0}
.card.flush{padding:0;overflow:hidden}
.card.flush>.section-head{padding:14px 20px;border-bottom:1px solid var(--line)}
.cols{display:grid;gap:20px;grid-template-columns:minmax(0,1.5fr) minmax(0,1fr);align-items:start}
.tiles{display:grid;gap:14px;grid-template-columns:repeat(auto-fill,minmax(min(100%,270px),1fr))}
.tile{display:grid;gap:12px;color:inherit;text-decoration:none}
.tile:hover{border-color:var(--line-strong)}
.tile .row{justify-content:space-between}
.tile strong{display:block;font-size:15px}
.settings{display:flex;flex-direction:column;padding:0}
.settings>.section-head{padding:16px 20px}
.setting{display:flex;align-items:center;justify-content:space-between;gap:12px 24px;padding:13px 20px;border-top:1px solid var(--line);font-size:14px;font-weight:400}
.setting>span:first-child{display:grid;gap:1px;min-width:0;flex:1}
.setting b{font-weight:600;font-size:13.5px}
.setting small{color:var(--muted);font-weight:400}
.setting>input:not([type=checkbox]),.setting>select{width:min(240px,45%)}
.setting>.unit{display:flex;align-items:center;gap:8px;width:min(240px,45%);color:var(--muted);font-size:13px}
label.setting:has(.switch){cursor:pointer}
.groups{display:grid;gap:20px;grid-template-columns:minmax(0,1fr)}
.groups .settings>.section-head p{margin-top:1px}
.danger-zone{border-color:color-mix(in srgb,var(--err) 45%,var(--line))}
.danger-zone>.section-head h2{color:var(--err)}
.savebar{position:sticky;bottom:16px;z-index:3;display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;padding:10px 12px 10px 18px;background:var(--card);border:1px solid var(--line-strong);border-radius:12px;box-shadow:var(--pop);font-weight:600;font-size:13.5px}

/* numbers */
.metrics{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(50%,150px),1fr));gap:1px;padding:0;overflow:hidden;background:var(--line)}
.metric{display:grid;gap:2px;align-content:start;padding:15px 20px;background:var(--card);color:inherit;text-decoration:none}
a.metric:hover{background:var(--raised)}
.metric .k{color:var(--muted);font-size:13px}
.metric .v{font-size:21px;font-weight:660;letter-spacing:-.02em;font-variant-numeric:tabular-nums}
.metric.lead .v{font-size:30px;line-height:1.2}
.metric small{color:var(--muted)}
.meter{display:grid;gap:8px}
.meter p{display:flex;justify-content:space-between;gap:12px;flex-wrap:wrap;font-size:13.5px}
.meter strong{font-variant-numeric:tabular-nums}
progress{appearance:none;display:block;width:100%;height:6px;border:0;border-radius:6px;overflow:hidden;background:var(--line)}
progress::-webkit-progress-bar{background:var(--line)}
progress::-webkit-progress-value{background:var(--accent);border-radius:6px}
progress::-moz-progress-bar{background:var(--accent)}
progress.high::-webkit-progress-value{background:var(--err)}progress.high::-moz-progress-bar{background:var(--err)}

/* status */
.badge{display:inline-flex;align-items:center;gap:6px;padding:2px 8px;border-radius:6px;font-size:12.5px;font-weight:600;line-height:1.5;white-space:nowrap;color:var(--muted);background:color-mix(in srgb,currentColor 11%,transparent)}
.badge::before{content:'';width:6px;height:6px;border-radius:50%;background:currentColor}
.badge.ok{color:var(--ok)}.badge.warn{color:var(--warn)}.badge.err{color:var(--err)}.badge.info{color:var(--info)}
.tag{display:inline-block;padding:1px 7px;border:1px solid var(--line);border-radius:6px;background:var(--raised);font-size:12.5px}
.tags{display:flex;flex-wrap:wrap;gap:4px}
.callout{display:flex;align-items:center;gap:12px 14px;flex-wrap:wrap;padding:13px 16px;border:1px solid var(--line);border-left:3px solid var(--info);border-radius:10px;background:var(--card)}
.callout>svg{color:var(--info)}
.callout>div{flex:1 1 260px;min-width:0}
.callout strong{display:block}
.callout p,.callout>div>small{color:var(--muted);font-size:13px}
.callout.warn{border-left-color:var(--warn)}.callout.warn>svg{color:var(--warn)}
.callout.err{border-left-color:var(--err)}.callout.err>svg{color:var(--err)}
.empty{display:grid;justify-items:center;gap:6px;padding:44px 24px;text-align:center}
.empty>svg{color:var(--muted);margin-bottom:6px}
.empty p{max-width:52ch;color:var(--muted)}
.empty .actions{margin-top:10px;justify-content:center}
.empty.compact{padding:26px 20px}

/* lists */
.list{padding:0;overflow:hidden}
.toolbar{display:flex;align-items:center;gap:8px;flex-wrap:wrap;padding:12px 14px;border-bottom:1px solid var(--line)}
.toolbar .count{margin-left:auto;padding-right:6px;color:var(--muted);font-size:13px;white-space:nowrap}
.search{position:relative;flex:0 1 270px;display:block}
.search svg{position:absolute;left:10px;top:50%;transform:translateY(-50%);color:var(--muted);pointer-events:none}
.search input{padding-left:34px}
.filter{display:flex;align-items:center;gap:0;border:1px solid var(--line-strong);border-radius:8px;padding-left:11px;font-weight:400;color:var(--muted);white-space:nowrap}
.filter select{width:auto;max-width:210px;min-height:34px;border:0;background-color:transparent;font-weight:600;padding-left:6px}
.filter select option{background:var(--card);color:var(--fg)}
.filter input{border:0;min-height:34px;width:auto;background:none}
.seg{display:inline-flex;gap:2px;padding:3px;border-radius:9px;background:var(--raised);max-width:100%;overflow-x:auto}
.seg button{min-height:30px;padding:4px 11px;border:0;border-radius:7px;background:none;color:var(--muted);font:600 13px/1.3 var(--sans);white-space:nowrap;cursor:pointer}
.seg button:hover{color:var(--fg)}
.seg [aria-pressed=true]{background:var(--card);color:var(--fg);box-shadow:0 1px 3px #0003}
.chips{display:flex;flex-wrap:wrap;gap:6px}
.chip{display:inline-flex;align-items:center;gap:6px;min-height:30px;padding:3px 11px;border:1px solid var(--line-strong);border-radius:99px;background:none;color:var(--fg);font:500 13px/1.3 var(--sans);cursor:pointer}
.chip:hover{background:var(--raised)}
.chip[aria-pressed=true]{background:var(--soft);border-color:var(--accent);color:var(--accent);font-weight:620}
.scroll{overflow-x:auto}
table{width:100%;border-collapse:collapse;overflow-wrap:normal}
th,td{padding:11px 14px;text-align:left;vertical-align:middle;border-bottom:1px solid var(--line);font-size:13.5px}
th:first-child,td:first-child{padding-left:20px}th:last-child,td:last-child{padding-right:16px}
tbody tr:last-child>td{border-bottom:0}
th{padding-block:8px;color:var(--muted);font-size:12.5px;font-weight:600;white-space:nowrap}
td.top,tr.top>td{vertical-align:top}
.num{text-align:right;font-variant-numeric:tabular-nums}
td.end{width:1%;white-space:nowrap}td.end>div{display:flex;justify-content:flex-end;align-items:center;gap:2px}
tr.click{cursor:pointer}tr.click:hover>td{background:color-mix(in srgb,var(--raised) 60%,transparent)}
.main-cell{display:grid;gap:1px;min-width:0}
.main-cell>a,.main-cell>strong{width:max-content;max-width:100%;color:var(--fg);font-weight:600;text-decoration:none}
tr.click:hover .main-cell>a{color:var(--accent)}
.main-cell small{color:var(--muted)}
.clip{display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:36ch}
.break{overflow-wrap:anywhere}
.list-foot{display:flex;justify-content:center;padding:12px;border-top:1px solid var(--line)}
.copyable{display:inline-flex;align-items:center;gap:4px;max-width:100%}
.dns td{vertical-align:top}
.dns td:nth-child(1){width:70px;font-weight:650}
.dns .copyable{display:flex;align-items:flex-start}
.dns .copyable code{padding-top:5px;min-width:0;overflow-wrap:anywhere}
.dns td:not(:has(.copyable)){padding-top:16px}
.dns .clamp{display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;padding-bottom:0}

/* log rows */
.log td{vertical-align:baseline}
.log .fields-line{color:var(--muted)}
.log .fields-line b{font-weight:500;color:var(--fg)}
.kv{display:grid;grid-template-columns:max-content minmax(0,1fr);gap:6px 18px;font-size:13px}
.kv dt{color:var(--muted)}.kv dd{overflow-wrap:anywhere}
.detail>td{background:var(--bg);padding:14px 20px}
.expander{transition:transform .12s}.expander[aria-expanded=true]{transform:rotate(90deg)}
.live{display:inline-flex;align-items:center;gap:7px}
.live::before{content:'';width:8px;height:8px;border-radius:50%;background:var(--line-strong)}
.live[aria-pressed=true]{border-color:var(--ok);color:var(--ok)}
.live[aria-pressed=true]::before{background:var(--ok);animation:pulse 1.4s infinite}
@keyframes pulse{50%{opacity:.3}}

/* tabs, steps, code */
.tabs{display:flex;gap:22px;border-bottom:1px solid var(--line);overflow-x:auto;scrollbar-width:none}
.tabs a{padding:8px 0 10px;border-bottom:2px solid transparent;margin-bottom:-1px;color:var(--muted);font-weight:600;font-size:13.5px;text-decoration:none;white-space:nowrap}
.tabs a:hover{color:var(--fg)}.tabs a:focus-visible{outline-offset:-2px}
.tabs [aria-current]{color:var(--fg);border-color:var(--accent)}
.steps{display:flex;gap:8px 22px;flex-wrap:wrap;padding:0;list-style:none;counter-reset:s;font-size:13.5px}
.steps li{display:flex;align-items:center;gap:8px;color:var(--muted);counter-increment:s}
.steps li::before{content:counter(s)}
.steps li::before,.step-no{display:grid;place-items:center;flex:none;width:22px;height:22px;border:1px solid var(--line-strong);border-radius:50%;font-size:12px;font-weight:650}
.steps .active{color:var(--fg);font-weight:650}.steps .active::before{background:var(--brand);border-color:var(--brand);color:#fff}
.steps .done{color:var(--fg)}.steps .done::before{content:'✓';color:var(--ok);border-color:var(--ok)}
.step-no{color:var(--muted)}.step-no.done{color:var(--ok);border-color:var(--ok)}
.todo{list-style:none;padding:0}
.todo li{display:flex;align-items:center;gap:14px;padding:13px 20px;border-top:1px solid var(--line)}
.todo li:first-child{border-top:0}
.todo div{flex:1;min-width:0}.todo strong{display:block;font-size:13.5px}.todo small{color:var(--muted)}
.todo .done strong{font-weight:500;color:var(--muted)}
.code{border:1px solid var(--line);border-radius:10px;overflow:hidden;background:var(--bg)}
.code>div:first-child{display:flex;align-items:center;justify-content:space-between;gap:8px;min-height:38px;padding:3px 5px 3px 14px;border-bottom:1px solid var(--line);font-size:13px;font-weight:600}
.code pre{padding:12px 14px;max-height:340px;overflow:auto}
.code .seg{background:none;padding:0;margin-left:-8px}.code .seg [aria-pressed=true]{background:var(--raised);box-shadow:none}
.secret{border-color:var(--warn)}
.id{color:var(--muted)}

/* composer */
.composer{display:grid;gap:20px;grid-template-columns:minmax(0,1.15fr) minmax(0,1fr);align-items:start}
.composer>.side{position:sticky;top:68px}
.numbered{display:flex;gap:12px;align-items:center}
.insert{display:flex;flex-wrap:wrap;gap:6px;align-items:center;font-size:12.5px;color:var(--muted)}
.insert button{font-family:var(--mono);font-size:12px;min-height:26px;padding:2px 8px;border-radius:6px}
.mail-head{display:grid;gap:2px;padding:14px 18px;border-bottom:1px solid var(--line)}
.mail-frame{display:block;width:100%;height:560px;border:0;background:#fff}
.preview-foot{padding:10px 18px;border-top:1px solid var(--line);font-size:13px}
.condition{display:grid;gap:8px;grid-template-columns:minmax(0,1.2fr) minmax(0,1.2fr) minmax(0,1.2fr) 30px;align-items:center;padding:8px 0}
.condition+.condition{border-top:1px solid var(--line)}
.condition .with-prop{display:grid;gap:6px}
.choice{display:flex;gap:10px;align-items:flex-start;padding:12px 14px;border:1px solid var(--line-strong);border-radius:10px;font-weight:600;cursor:pointer}
.choice:has(:checked){border-color:var(--accent);background:var(--soft)}
.choice input[type=radio]{margin-top:2px}.choice>span{display:grid;gap:2px;flex:1}
.choice input[type=datetime-local]{margin-top:8px}

/* dialogs */
dialog{width:min(480px,calc(100vw - 24px));max-height:calc(100dvh - 40px);padding:0;border:1px solid var(--line);border-radius:14px;background:var(--card);color:var(--fg);box-shadow:var(--pop)}
dialog.wide{width:min(720px,calc(100vw - 24px))}
dialog::backdrop{background:#0b0d1180}
.dlg-head{position:sticky;top:0;z-index:1;display:flex;align-items:flex-start;justify-content:space-between;gap:12px;padding:18px 14px 12px 22px;background:var(--card)}
.dlg-head h2{font-size:17px;padding-top:2px}
.dlg-body{display:grid;gap:16px;grid-template-columns:minmax(0,1fr);padding:4px 22px 20px}
.dlg-foot{position:sticky;bottom:0;display:flex;justify-content:flex-end;gap:8px;flex-wrap:wrap;padding:14px 22px;background:var(--card);border-top:1px solid var(--line)}
.dlg-foot .left{margin-right:auto}
#toast{position:fixed;inset:auto 20px 20px auto;margin:0;z-index:9;max-width:min(460px,calc(100vw - 40px));padding:11px 16px;border:0;border-radius:9px;background:#22303a;color:#fff;font-weight:550;font-size:13.5px;box-shadow:var(--pop)}
#toast.err{background:#8f1f18}

/* login and consent pages */
.login{display:grid;place-items:center;min-height:100dvh;padding:24px 16px}
.login-col{display:grid;gap:16px;width:min(400px,100%)}
.login-col>h1{display:flex;align-items:center;gap:10px;justify-content:center;margin-bottom:6px}
.login-card{display:grid;gap:14px}
.login-card p{font-size:13.5px}
details.card{padding:0}
details.card>summary{padding:14px 20px;font-weight:600;font-size:13.5px}
details.card>form{padding:4px 20px 20px}
summary{cursor:pointer}
.login-card:not(:has(option[value^="mailbox:"]:checked)) .mailbox-send{display:none}

/* page details */
pre{font-weight:400}
.affix>select:last-child{flex:none}
.cols.even,.two{grid-template-columns:repeat(2,minmax(0,1fr))}
.two{display:grid;gap:20px;align-items:start}
.narrow{max-width:560px}
.center{display:flex;justify-content:center;padding:0 20px 24px}
.more{margin-top:12px}
.open-cell{width:1%;padding-right:0}.open-cell+td{padding-left:6px}
.event{font-weight:550}
.clip.wide{max-width:min(58vw,640px)}
.log td:nth-child(-n+5){white-space:nowrap}
.how{display:grid;gap:10px;padding-left:20px}
.mail-text{font:14px/1.6 var(--sans);max-width:78ch}
.more-dns{border-top:1px solid var(--line)}.more-dns>summary{border-top:0}
.plain-link{width:max-content;max-width:100%;padding:0;border:0;background:none;color:var(--fg);font:600 13.5px/1.5 var(--sans);text-align:left;overflow-wrap:anywhere;cursor:pointer}
.plain-link:hover{color:var(--accent)}
.kv.spread{grid-template-columns:minmax(0,1fr) max-content;gap:9px 18px}.kv.spread dd{font-weight:600;font-variant-numeric:tabular-nums}
.picker{display:grid;gap:10px;margin:0;padding:0;border:0;min-width:0}
.picker legend{padding:0 0 8px;font-size:13px;font-weight:600}
.condition.two{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1.4fr) 30px;gap:8px}
.reach{font-size:13.5px}.reach strong{font-size:15px}
.wizard-foot{display:flex;justify-content:flex-end;gap:8px}.wizard-foot>:first-child{margin-right:auto}
.brand svg{width:16px;height:16px}
.login .brand{justify-content:center;font-size:20px;padding:0 0 8px}
.login-more{padding:0}.login-more details+details{border-top:1px solid var(--line)}
.login-more summary{padding:13px 20px;font-weight:600;font-size:13.5px}
.login-more form{padding:4px 20px 20px}

.setting>.unit{white-space:nowrap}
.affix>span:last-child{flex:none}
.reach{display:flex;align-items:center;gap:8px}
.dns td:nth-child(2){width:30%;min-width:210px}
@media(min-width:1081px){.groups{display:block;columns:2;column-gap:20px}.groups>*{break-inside:avoid;margin-bottom:20px}}
main>div:empty{display:none}
.open-cell+td:has(>.main-cell){min-width:210px}.open-cell~td .clip{max-width:30ch}.log td .clip.wide{max-width:min(58vw,640px)}
.log .event{display:block;white-space:normal;min-width:220px;overflow-wrap:anywhere}
.dns td:nth-child(3){min-width:220px}

@media(max-width:1080px){.cols.even,.two{grid-template-columns:minmax(0,1fr)}}
@media(max-width:1080px){.cols,.composer{grid-template-columns:minmax(0,1fr)}.composer>.side{position:static}}
@media(max-width:760px){
  .shell{display:block}.shell>aside{display:none}
  #drawer{width:min(300px,90vw);height:100dvh;max-height:none;margin:0;border:0;border-radius:0}
  #drawer aside{height:100dvh}
  #menu,#closeMenu{display:inline-grid}
  .brand{padding-right:10px}#closeMenu{margin-left:auto}
  .top{padding:0 12px;height:52px}
  #crumb>:not(:nth-last-child(-n+2)),#crumb>:nth-last-child(2)::before{display:none}
  main{padding:20px 14px 72px;gap:16px}
  .btn,.icon-btn,#nav a,.seg button,.chip{min-height:44px}.icon-btn{width:44px}
  input:not([type=checkbox],[type=radio]),select,textarea{font-size:16px;min-height:44px}
  .search{flex:1 1 100%}.filter{flex:1 1 auto}.filter select{flex:1;max-width:none}
  .setting{padding-inline:16px}
  .setting:has(>.btn){flex-wrap:wrap}
  .card{padding:16px}.card.flush,.card.list,.settings,.metrics{padding:0}
  .metric{padding:13px 16px}
  .condition{grid-template-columns:minmax(0,1fr) 44px}.condition>*{grid-column:1}.condition>.icon-btn{grid-column:2;grid-row:1}
  .page-head .actions{width:100%}
  .metric:last-child:nth-child(odd){grid-column:1/-1}
  /* A row becomes a small block: its name first, then the other values with their labels. */
  thead{display:none}
  table,tbody{display:block}
  tr:not([hidden]){display:flex;flex-wrap:wrap;align-items:center;gap:6px 14px;padding:12px 16px;border-bottom:1px solid var(--line)}
  tbody tr:last-child{border-bottom:0}
  tbody td,tbody td:first-child,tbody td:last-child{display:flex;align-items:center;gap:6px;width:auto;min-width:0;padding:0;border:0;text-align:left}
  td[data-label]:not(:first-child,.open-cell+td)::before{content:attr(data-label);color:var(--muted);font-size:12.5px;white-space:nowrap}
  td:has(>.badge:only-child)::before{display:none}
  tbody td:has(>.main-cell){flex:1 1 calc(100% - 104px);min-width:0}
  .open-cell+td:has(>.main-cell){flex-basis:calc(100% - 160px)}
  td.end{order:1;margin-left:auto}td.end~td{order:2}
  td:not(:first-child,.end,.open-cell+td):not(:has(>.main-cell)){order:2}
  .clip,.open-cell~td .clip,.log td .clip.wide{max-width:72vw;white-space:normal}
  .log .event{min-width:0}
  .log .open-cell+td{flex:0 1 auto}.log td:has(>.main-cell){order:3;flex-basis:100%}
  .log td[data-label]::before{display:none}
  .dns tr:not([hidden]){display:grid;grid-template-columns:44px minmax(0,1fr)}
  .dns tr>td,.dns td:not(:has(.copyable)){align-items:flex-start;padding:0;min-width:0}.dns tr>td:first-child{padding-top:4px}
  .dns td:nth-child(n+3){grid-column:2}.dns td::before{display:none}
  .detail>td{flex:1}
}
@media(prefers-reduced-motion:reduce){*{transition:none!important;animation:none!important}}
`
