export const CLASSIC_CSS = `
:root{--bg:#f8f9fb;--fg:#252a32;--card:#fff;--muted:#626977;--line:#e7e8eb;--accent:#a74723;--soft:#f9eee8;--hover:#f5f6f7;--control:#858b95;--ok:#237047;--warn:#87530d;--err:#a63a35;font-family:-apple-system,BlinkMacSystemFont,Inter,system-ui,sans-serif}
@media(prefers-color-scheme:dark){:root{color-scheme:dark;--bg:#111418;--fg:#e5e7eb;--card:#181c22;--muted:#abb3bf;--line:#2a2f37;--accent:#f0a27b;--soft:#34251f;--hover:#242a32;--ok:#87dba9;--err:#ff9992;--warn:#f7c077}}
body{overflow-wrap:anywhere}
main a{color:var(--accent);text-underline-offset:3px}
main h1[tabindex="-1"]:focus{outline:none}
main h1+span.muted{display:block;margin-top:7px;font-size:13px}
#crumb strong{color:var(--fg)}
#nav .app-switcher{position:relative;margin-bottom:15px}
#nav .switch-trigger{display:flex;align-items:center;gap:10px;width:100%;padding:9px;border:1px solid var(--line);border-radius:8px;background:var(--card);color:var(--fg);font-size:13px;text-align:left}
#nav .switch-trigger:hover,#nav .switch-trigger[aria-expanded="true"]{background:var(--hover)}
#nav .switch-name{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
#nav .switch-trigger[aria-expanded="true"] svg{transform:rotate(180deg)}
#nav .switch-menu{position:absolute;top:calc(100% + 5px);inset-inline:0;z-index:3;padding:5px;background:var(--card);border:1px solid var(--line);border-radius:9px;box-shadow:0 8px 24px #0003}
#nav .switch-menu h3{margin:7px 8px 6px;text-transform:none;letter-spacing:normal;font-size:11px}
#nav .switch-options{max-height:min(240px,40dvh);overflow:auto}
#nav .switch-options a{padding:7px;gap:8px}
#nav .switch-options .avatar{width:26px;height:26px;font-size:11px}
#nav .switch-options [aria-current]{background:var(--soft);color:var(--accent);font-weight:650}
#nav .switch-menu .manage-apps{margin-top:5px;border-top:1px solid var(--line);padding:10px 7px 6px;border-radius:0 0 6px 6px;font-size:12px}
.shell .avatar{background:#efe9f9;color:#654299}
.kpis.grid{grid-template-columns:repeat(auto-fit,minmax(min(100%,220px),1fr))}
.kpis .stat{padding:19px}
.kpis .stat .k,.card-title,.meter p,.tools{display:flex;justify-content:space-between;align-items:center;gap:8px}
.kpis .v{margin:12px 0 5px;font-weight:700}
.kpis small,.quick small,.meter small{display:block;color:var(--muted);font-size:11px;font-weight:400}
.card.quick{padding:0}
.quick h2,.card-title{padding:18px 20px;margin:0}
.card.quick a{border-top:1px solid var(--line);border-radius:0;padding:15px 18px;font-size:13px;font-weight:600}
.quick a:after{content:'›';margin-left:auto;color:var(--muted);font-size:18px}
.quick svg{box-sizing:content-box;padding:9px;background:var(--hover);color:var(--muted);border-radius:8px;flex:none}
.quick small{margin-top:3px}
.card.usage{padding:0}
.card-title h2{margin:0}
.card-title a{font-size:12px;text-decoration:none;font-weight:600;border:1px solid var(--line);padding:6px 10px;border-radius:7px;color:var(--fg)}
.card-title a:hover{background:var(--hover)}
.meter{padding:20px;border-top:1px solid var(--line);font-size:13px}
.meter p{margin:0;flex-wrap:wrap}
.meter progress{appearance:none;height:7px;margin:12px 0;border:0;border-radius:7px;overflow:hidden;background:var(--line)}
progress::-webkit-progress-bar{background:var(--line)}
progress::-webkit-progress-value{background:var(--accent)}
.info{padding:14px 15px;background:color-mix(in srgb,#6886bd 8%,var(--card));border:1px solid var(--line);font-size:12px;border-radius:8px;margin-bottom:20px}
.info:before{content:'ⓘ';margin-right:10px}
.tools{padding:14px 17px;background:var(--card);border:1px solid var(--line);border-radius:10px 10px 0 0;flex-wrap:wrap}
.tools+.scroll{border-top:0;border-radius:0 0 10px 10px}
.tools input{width:min(100%,260px);font-size:13px}
input::placeholder,textarea::placeholder{color:var(--muted);opacity:1}
@media(max-width:720px){.kpis.grid{grid-template-columns:repeat(2,minmax(0,1fr))}.kpis .stat{padding:13px}.kpis svg{display:none}.kpis .stat:only-child,.kpis .stat:last-child:nth-child(odd){grid-column:1/-1}}

progress{display:block;width:100%;accent-color:var(--accent);margin:0 0 18px}
.settings{margin-bottom:15px}
.settings label{flex-direction:row;align-items:center;justify-content:space-between;gap:12px;padding:14px 0;border-top:1px solid var(--line);color:var(--fg);font-size:13px}
.settings input{width:min(180px,50%)}
.settings input[type=checkbox]{appearance:none;cursor:pointer;flex:none;width:35px;height:20px;border:0;padding:3px;border-radius:12px;background:var(--control)}
.settings input[type=checkbox]:checked{background:#a74723}
.settings input[type=checkbox]:before{content:'';display:block;background:white;border-radius:50%;width:14px;height:14px}
.settings input[type=checkbox]:checked:before{margin-left:auto}
#nav svg{flex:none}

.shell{display:grid;grid-template-columns:232px minmax(0,1fr)}
aside{height:100dvh;position:sticky;top:0;background:var(--card);border-right:1px solid var(--line);overflow:auto;padding:24px 14px 16px;display:flex;flex-direction:column}
.brand{font-size:19px;font-weight:720;letter-spacing:-.9px;margin-bottom:28px}
.brand b,.avatar{display:inline-grid;place-items:center;width:32px;height:32px;background:var(--soft);color:var(--accent);border-radius:8px;flex:none}
.brand b{background:#a74723;color:white}
#nav{display:block;font-size:13px}
#nav h3{font-size:10px;text-transform:uppercase;letter-spacing:.045em;color:var(--muted);margin:19px 11px 6px}
#nav a,.quick a{display:flex;align-items:center;gap:10px;padding:9px 11px;border-radius:6px;color:var(--fg);text-decoration:none}
#nav a:hover,.quick a:hover,tr.click:hover{background:var(--hover)}
#nav > [aria-current]{background:var(--soft);color:var(--accent);font-weight:650}
aside details{padding:9px;border:1px solid var(--line);border-radius:8px}
aside details{margin-top:16px;font-size:12px}summary{cursor:pointer}
header{height:60px;padding:0 32px;font-size:12px;gap:12px}
#crumb{display:flex;align-items:center;gap:9px;overflow:auto;white-space:nowrap}
#crumb a{color:var(--muted);text-decoration:none}
main{max-width:1180px;padding:34px 38px 60px}
h1{font-size:27px;font-weight:680;line-height:1.2;letter-spacing:-.85px;margin:0 0 18px}
h2{font-size:15px}.card h2{margin-top:0}
.heading{justify-content:space-between;margin-bottom:27px}.heading h1{margin:0}
.grid,.tiles,.split{display:grid;gap:15px;margin-bottom:22px}
.tiles{grid-template-columns:repeat(3,minmax(0,1fr))}
.split{grid-template-columns:minmax(0,1.4fr) minmax(0,1fr)}
.tiles a{color:inherit;text-decoration:none;display:grid;gap:10px;font-size:13px}
.tiles strong{font-size:16px}.tiles a:hover{border-color:var(--accent)}
.stat .v{font-size:26px;letter-spacing:-.6px}
.card,.scroll,dialog{border-radius:10px;box-shadow:0 1px 2px #252a3210;background:var(--card);border:1px solid var(--line)}
.card{padding:20px}.card+.card{margin-top:15px}.grid .card,.tiles .card,.split .card{margin:0}
.scroll{overflow:auto;margin-bottom:15px}table{border:none;overflow-wrap:normal}
th,td{padding:15px 17px;font-size:13px}td:first-child{font-weight:600}
th{background:var(--bg);padding-block:12px;font-size:11px;text-transform:none;letter-spacing:normal}
.badge{font:600 11px/1.45 system-ui;padding:4px 7px;border:0;border-radius:5px;white-space:nowrap;background:color-mix(in srgb,currentColor 9%,var(--card))}
.badge:before{content:'●';font-size:8px;margin-right:5px}
label{font-size:12px;font-weight:600;gap:6px}
input,select,textarea,button,.primary{max-width:100%;padding:10px;border-radius:7px;border-color:var(--control)}
label,fieldset,.row>*{min-width:0;max-width:100%}
button,.primary{background:#a74723;color:white;font-size:12px;font-weight:650;border:0;padding:10px 15px;text-decoration:none}
button.secondary{border:1px solid var(--control)}button.danger{background:#a63a35}
button:disabled{opacity:.65;cursor:not-allowed}
form[data-busy] button:disabled{cursor:wait}
main select:not([multiple]),dialog form select:not([multiple]){
  -webkit-appearance:none;appearance:none;min-height:40px;padding-right:34px;
  background-image:linear-gradient(45deg,transparent 50%,currentColor 50%),linear-gradient(135deg,currentColor 50%,transparent 50%);
  background-position:calc(100% - 16px) center,calc(100% - 11px) center;
  background-size:5px 5px;background-repeat:no-repeat
}
@media(forced-colors:active){main select:not([multiple]),dialog form select:not([multiple]){appearance:auto;background-image:none}}
#crumb>*{flex:none}
#crumb>*+*::before{content:'/';display:inline-block;margin-right:9px;color:var(--muted);font-weight:400}
#crumb a:focus-visible{outline-offset:-2px}
#crumb a,#crumb strong{padding-block:6px}
:focus-visible{outline:2px solid var(--accent);outline-offset:2px}
dialog{width:min(460px,94vw);color:var(--fg);padding:23px;border-radius:13px;box-shadow:0 14px 70px #0003}
dialog::backdrop{background:#222a3666}dialog h2{font-size:19px;margin-top:0}
dialog form.filters{display:grid;gap:14px;grid-template-columns:minmax(0,1fr)}
#toast{background:#263a31;color:white;bottom:25px;right:25px;padding:13px 17px;max-width:85vw;z-index:5}
.login-col{max-width:100vw}
#menu,#closeMenu{display:none}
@media(max-width:1000px){main{padding:27px 25px}.tiles{grid-template-columns:repeat(2,minmax(0,1fr))}.split{grid-template-columns:100%}}
@media(max-width:720px){
#crumb>:not(:nth-last-child(-n+2)),#crumb>:nth-last-child(2)::before{display:none}
#crumb{min-width:0}
#crumb strong{white-space:nowrap}
#menu{flex:none;min-width:44px}
main button,dialog button,.primary,#menu,#nav a,main select:not([multiple]),dialog form select:not([multiple]),input:not([type=checkbox],[type=radio]){min-height:44px}
main input:not([type=checkbox],[type=radio]),main select,textarea,dialog form input,dialog form select,.tools input,.login input{font-size:16px}
dialog form label:has(input[type=checkbox]){min-height:36px;align-items:center}
.shell{display:block}aside{display:none}#drawer aside{display:flex}#drawer{margin:0;padding:0;width:min(290px,92vw);max-height:100dvh;border-radius:0}#menu,#closeMenu{display:block}header{height:52px;padding:0 15px}main{padding:22px 15px}h1{font-size:23px}.tiles{grid-template-columns:100%}.grid{grid-template-columns:repeat(2,minmax(0,1fr))}.stat:last-child:nth-child(odd){grid-column:1/-1}.card{padding:14px}}
`

export const CLASSIC_JS = `
const side=document.querySelector('aside'), drawer=document.querySelector('#drawer')
document.querySelector('#menu').onclick=()=>{drawer.append(side);drawer.showModal()}
document.querySelector('#closeMenu').onclick=()=>drawer.close()
drawer.onclose=()=>{closeAppSwitcher();document.body.prepend(side);if(!drawer.open&&document.activeElement===document.body)document.querySelector('#menu').focus()}
drawer.addEventListener('click',e=>{if(e.target.closest('a'))drawer.close()})
matchMedia('(max-width:720px)').onchange=()=>drawer.close()
function avatar(name){return h('span',{class:'avatar','aria-hidden':'true'},(name.match(/[A-ZÇĞİÖŞÜ]/g)?.length>1?name.match(/[A-ZÇĞİÖŞÜ]/g).join(''):name).slice(0,2).toUpperCase())}
function modal(title,content){
  const trigger=document.activeElement
  const box=h('dialog',{'aria-label':title,onclose:()=>{
    box.remove()
    if(document.activeElement===document.body){
      const fallback=$main.querySelector('.heading button')||$main.querySelector('h1')
      const target=trigger!==document.body&&trigger?.isConnected?trigger:fallback
      target?.focus()
    }
  }},h('h2',{},title),content,
    h('button',{class:'secondary',onclick:()=>box.close()},t('Close')))
  document.body.append(box)
  box.showModal()
}
function createPanel(title,label,form,...rows){
  const search=h('input',{type:'search',placeholder:t('Search'),'aria-label':t('Search')})
  const count=h('small',{class:'muted','aria-live':'polite'})
  const list=rows.find(x=>x.tagName==='TABLE')
  if(list){
    const status=list.querySelector('[data-status]')?h('select',{'aria-label':t('Status')},
      h('option',{value:''},t('Status')+' · '+t('All')),
      ...['active','revoked'].map(value=>h('option',{value},t(value)))):null
    const clear=h('button',{class:'secondary',type:'button',onclick:()=>{
      search.value=''
      if(status)status.value=''
      filter()
      search.focus()
    }},t('Clear filters'))
    function filter(){
      const query=search.value.trim().toLocaleLowerCase(LANG)
      let n=0
      for(const row of list.tBodies[0].rows){
        row.hidden=Boolean(status?.value&&status.value!==row.dataset.status)||
          !Array.from(row.cells).some(cell=>cell.textContent.toLocaleLowerCase(LANG).includes(query))
        if(!row.hidden)n++
      }
      clear.hidden=!search.value&&!status?.value
      count.textContent=n?t('Records')+' · '+n:t('No matching results')
    }
    search.oninput=filter
    if(status)status.onchange=filter
    filter()
    rows.splice(rows.indexOf(list),0,h('div',{class:'tools'},search,status,clear,count))
  }
  return [h('div',{class:'heading row'},h('h1',{},title),h('button',{onclick:()=>modal(label,form)},'+ '+label)),
    ...rows]
}
function overviewCards(a,usage,links,recent){
  const number=n=>n.toLocaleString(LANG)
  const limit=(n,format=number)=>n==null?t('unlimited'):format(n)
  const kpi=(key,label,value,note)=>h('div',{class:'card stat'},
    h('div',{class:'k'},t(label),icon(key)),h('div',{class:'v'},number(value)),h('small',{},note))
  const meter=(label,n,max,format=number)=>h('div',{class:'meter'},
    h('p',{},t(label),h('strong',{},format(n)+' / '+limit(max,format))),
    max>0&&h('progress',{'aria-label':t(label),value:Math.min(n,max),max}),
    max>0&&h('small',{},t('Remaining')+' · '+format(Math.max(0,max-n))))
  const hints={accounts:'Create and manage mailboxes',domains:'Domains and DNS records',keys:'Keys and permissions',webhooks:'Event notifications'}
  const quick=key=>h('a',{href:links.get(key).hash},icon(key),h('span',{},links.get(key).textContent,h('small',{},t(hints[key]))))
  const title=(label,key)=>h('div',{class:'card-title'},h('h2',{},t(label)),h('a',{href:links.get(key).hash},links.get(key).textContent))
  return [
    h('div',{class:'grid kpis'},
      kpi('outbound','Delivered (24h)',usage.delivered,t('Recipients')),
      a.features.mailboxes&&kpi('accounts','Accounts',usage.accounts,t('Max accounts')+' · '+limit(a.max_accounts)),
      kpi('keys','Active API keys',usage.active_keys,t('App access'))),
    h('div',{class:'split'},
      h('div',{class:'card quick'},h('h2',{},t('Manage app')),Object.keys(hints).filter(k=>links.has(k)).map(quick)),
      h('div',{class:'card usage'},title('Usage','settings'),meter('Daily send limit',usage.sent,a.daily_send_limit),
        a.features.mailboxes&&meter('Storage',usage.used_bytes,a.max_storage_bytes,fmtBytes))),
    h('div',{class:'card usage'},title('Recent activity','logs'),recent?.events.length?logTable(recent.events):h('div',{class:'meter muted'},recent?t('No records'):t('Unavailable')))
  ]
}
function icon(key){
  const paths={
    apps:'M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z',
    chevron:'M6 9l6 6 6-6',
    check:'M5 12l4 4L19 6',
    accounts:'M16 21v-2a5 5 0 0 0-5-5H7a5 5 0 0 0-5 5v2 M13 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0 M17 4q6 3 0 7 M18 14q4 1 4 7',
    keys:'M14 13a6 6 0 1 0-3-3L3 18v3h4v-3h3z M17 7h.1',
    outbound:'M2 10l20-8-8 20-3-9z M11 13L22 2',
    domains:'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0 M2 12h20 M12 2q-9 10 0 20 9-10 0-20',
    settings:'M3 7h5m4 0h9M3 17h9m4 0h5 M8 4h4v6H8z M12 14h4v6h-4z',
    suppressions:'M12 2l9 4v6q0 6-9 10-9-4-9-10V6z M8 12h8',
    webhooks:'M8 6l-6 6 6 6 M16 6l6 6-6 6 M14 4l-4 16',
    addresses:'M2 5h20v14H2z M2 5l10 8L22 5',
    logs:'M4 5h16M4 12h16M4 19h16',
    '':'M3 11l9-8 9 8v10h-7v-7h-4v7H3z'
  }
  const svg=document.createElementNS('http://www.w3.org/2000/svg','svg')
  const path=document.createElementNS(svg.namespaceURI,'path')
  for(const [k,v] of Object.entries({viewBox:'0 0 24 24',width:17,height:17,fill:'none',stroke:'currentColor','stroke-width':1.7,'stroke-linejoin':'round','stroke-linecap':'round','aria-hidden':true}))svg.setAttribute(k,v)
  path.setAttribute('d',paths[key]||paths.logs)
  svg.append(path)
  return svg
}
function closeAppSwitcher(restoreFocus=false){
  const trigger=side.querySelector('.switch-trigger[aria-expanded="true"]')
  if(!trigger)return
  trigger.setAttribute('aria-expanded','false')
  side.querySelector('#app-switch-menu').hidden=true
  if(restoreFocus)trigger.focus()
}
function dismissAppSwitcherOutside(e){
  if(!e.target.closest('.app-switcher'))closeAppSwitcher()
}
document.addEventListener('click',dismissAppSwitcherOutside)
document.addEventListener('focusin',dismissAppSwitcherOutside)
function appSwitcher(a){
  const menu=h('div',{id:'app-switch-menu',class:'switch-menu',hidden:true},
    h('h3',{},t('Apps')),
    h('div',{class:'switch-options'},appsCache.map(app=>h('a',{
      href:'#/apps/'+app.id,'aria-current':app.id===a.id?'true':null
    },avatar(app.id===a.id?a.name:app.name),h('span',{class:'switch-name'},app.id===a.id?a.name:app.name),app.id===a.id&&icon('check')))),
    h('a',{href:'#/apps',class:'manage-apps'},icon('apps'),t('Manage all apps')))
  const trigger=h('button',{type:'button',class:'switch-trigger','aria-label':t('Switch app')+' · '+a.name,
    'aria-expanded':'false','aria-controls':menu.id,onclick:()=>{
      menu.hidden=!menu.hidden
      trigger.setAttribute('aria-expanded',String(!menu.hidden))
      if(!menu.hidden){
        trigger.focus()
        menu.querySelector('[aria-current]').scrollIntoView({block:'nearest'})
      }
    }},avatar(a.name),h('span',{class:'switch-name'},a.name),icon('chevron'))
  menu.addEventListener('click',e=>{if(e.target.closest('a'))closeAppSwitcher(true)})
  return h('div',{class:'app-switcher',onkeydown:e=>{
    if(e.key==='Escape'&&!menu.hidden){e.preventDefault();e.stopPropagation();closeAppSwitcher(true)}
  }},trigger,menu)
}
function navigation(a,parts,params){
  const nav=document.querySelector('#nav'), crumb=document.querySelector('#crumb')
  nav.replaceChildren()
  const root=a?'#/apps/'+a.id:'#'
  const section=a?parts[2]||'':parts[0]||''
  const current=['templates','broadcasts'].includes(section)?'audience':section
  const tab=current!==section?section:params.get('tab')||AUDIENCE_TABS.find(x=>a?.features[x[2]]!==false)?.[0]
  const links=new Map()
  function group(name,items){
    const visible=items.filter(Boolean)
    if(!visible.length)return
    if(name)nav.append(h('h3',{},t(name)))
    for(const [key,label,url] of visible){
      const href=url||root+(key?'/'+key:a?'':'/')
      const active=key===current && (!key.startsWith('audience')||href.endsWith('='+ tab))
      const link=h('a',{href,'aria-current':active?'page':null},icon(key),t(label))
      nav.append(link)
      if(!links.has(key)||active)links.set(key,link)
      if(active)links.set(section,link)
    }
  }
  if(a){
    nav.append(appSwitcher(a))
    group('',[['','Overview']])
    const on=f=>a.features[f]!==false
    group('Email',[on('mailboxes')&&['accounts','Accounts'],['domains','Domains'],a.base_domain_access&&a.base_domain&&a.base_domain!==a.mail_domain&&['addresses','Sender addresses']])
    const tabs=AUDIENCE_TABS.filter(x=>on(x[2])).map(([key,label])=>['audience',label,root+'/audience?tab='+key])
    group('Developer',[['keys','API keys'],on('webhooks')&&['webhooks','Webhooks'],...tabs.filter(x=>x[1]==='Templates')])
    group('Campaigns',tabs.filter(x=>x[1]!=='Templates'))
    group('Monitoring',[isAdmin()&&['outbound','Outbound'],isAdmin()&&['suppressions','Suppression list'],['logs','Logs']])
    group('Management',[['settings','Settings']])
  }else{
    group('General',[['apps','Apps'],isAdmin()&&['','Overview']])
    if(isAdmin())group('Email',[['accounts','Accounts'],['outbound','Outbound queue'],['suppressions','Suppression list'],['warmup','IP warm-up']])
    group('Monitoring',[['logs','Logs'],isAdmin()&&['reports','Reports']])
    if(isAdmin())group('Management',[['passes','Developer invites']])
  }
  group('',[['mcp','MCP','#/mcp']])
  document.querySelector('aside summary').textContent=isAdmin()?t('Administrator'):ME.pass.email||t('Developer')
  const active=nav.querySelector(':scope > [aria-current]')
  const trail=[[t('Apps'),'#/apps']]
  if(a)trail.push([a.name,root])
  if(a&&!current)trail.push([t('Overview'),root])
  if(current && (a||current!=='apps')||!a&&!current)trail.push([active?.textContent||t(current==='setup'?'New app':'Details'),active?.hash])
  crumb.replaceChildren(...trail.map(([name,href],i)=>i===trail.length-1?h('strong',{},name):h('a',{href},name)))
  if(active)side.scrollTop=Math.max(0,active.offsetTop+active.offsetHeight-side.clientHeight+16)
  return links
}
`
