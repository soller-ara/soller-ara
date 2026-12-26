// Administrative, read-only editorial inbox. Posts never leave here unless a person opens a draft.
(() => {
  "use strict";
  const zone="Europe/Madrid", dayFmt=new Intl.DateTimeFormat("sv-SE",{timeZone:zone,year:"numeric",month:"2-digit",day:"2-digit"});
  const dayKey=(clock=Date.now())=>dayFmt.format(new Date(clock));
  const valid=s=>typeof s==="string"&&/^\d{4}-\d{2}-\d{2}$/.test(s)&&Number.isFinite(Date.parse(s+"T12:00Z"))&&new Date(s+"T12:00Z").toISOString().slice(0,10)===s;
  function period(mode,selected,now=Date.now()){
    const today=dayKey(now),day=mode==="today"||!valid(selected)?today:selected;
    if(mode!=="week")return {from:day,to:day};
    const d=new Date(day+"T12:00Z"),i=(d.getUTCDay()+6)%7;
    const offset=n=>new Date(d.valueOf()+(n-i)*86400000).toISOString().slice(0,10);
    return {from:offset(0),to:offset(6)};
  }
  function recentConfirmations(entries,now=Date.now()){
    const today=dayKey(now);
    const firstDay=new Date(Date.parse(today+"T12:00Z")-6*86400000).toISOString().slice(0,10);
    return entries.filter(entry=>{
      const stamp=entry.confirmedAt??entry.stamp;
      if(!Number.isFinite(stamp)||stamp>now)return false;
      const day=dayKey(stamp);
      return day>=firstDay;
    });
  }
  const searchText=value=>String(value||"").normalize("NFD").replace(/[\u0300-\u036f]/g,"").toLowerCase().trim();
  function accountMatches(account,query){
    const terms=searchText(query).split(/\s+/).filter(Boolean);
    const text=searchText([account.label,account.handle,"@"+(account.handle||""),account.profile,account.network].join(" "));
    return terms.every(term=>text.includes(term));
  }
  function profile(input){
    let u;try{u=new URL(input.profile);}catch{}
    const bad=()=>{throw Error("Pega el enlace al perfil o a la página, no al grupo ni a una publicación.");};
    if(!u||u.protocol!=="https:"||u.port||u.username||u.password||u.href.length>350)bad();
    const host=u.hostname.replace(/^(www\.|m\.)/,""),p=u.pathname.replace(/^\/|\/$/g,"");
    let network,handle,link,pageId="";
    if(host==="instagram.com"&&/^[\w.]{1,30}$/.test(p)&&!/^(?:p|reels?|stories|explore|direct|accounts|share|tv|about|developer|legal|directory|web)$/i.test(p)){
      network="instagram";handle=p.toLowerCase();link="https://www.instagram.com/"+handle+"/";
    }else if(host==="facebook.com"){
      network="facebook";if(p==="profile.php"&&!/^\d{1,22}$/.test(u.searchParams.get("id")||""))bad();handle=p==="profile.php"?u.searchParams.get("id")||"":/^(?:pages|people)\/[^/]+\/\d{1,22}$/.test(p)?p.split("/").at(-1):p;
      if(!/^[a-zA-Z0-9.\-]{1,90}$/.test(handle)||/(?:\.php$|^(?:groups|group|share|posts|watch|reels?|events|stories|marketplace|gaming|pages|people|login|media|photo|videos|plugins|help))$/i.test(handle))bad();
      handle=handle.toLowerCase();const numeric=/^\d{1,22}$/.test(handle);pageId=String(input.page_id||"").trim();
      if(pageId&&(!/^\d{1,22}$/.test(pageId)||(numeric&&pageId!==handle)))throw Error("Comprueba el ID numérico de la página.");
      pageId=numeric?handle:pageId;link=numeric?"https://www.facebook.com/profile.php?id="+handle:"https://www.facebook.com/"+handle+"/";
    }else bad();
    return {id:network+":"+handle,network,handle,profile:link,page_id:pageId,label:String(input.name||"").trim().slice(0,90)||(network==="instagram"?"@":"")+handle,status:"device"};
  }
  const stateText={device:"Solo consulta manual en este dispositivo.",pending:"Pendiente de primera lectura.",ready:"Lectura automática.",
    credentials:"Solo consulta manual: falta configurar o renovar el acceso de lectura de Meta.",permission:"Solo consulta manual: Meta no ha concedido permiso.",
    unavailable:"Solo consulta manual: Meta no permite identificar o consultar esta cuenta.",limited:"Meta ha limitado las consultas. Se volverá a intentar.",
    temporary:"Lectura interrumpida. El archivo anterior se conserva.",cursor:"Paginación interrumpida. Se volverá a consultar.",
    catching_up:"Leyendo más publicaciones: cobertura parcial.",partial_rows:"Lectura parcial: hay entradas sin enlace o fecha verificables.",incomplete:"Lectura parcial: faltan enlaces o fechas verificables.",busy:"Hay una revisión en curso."};
  function previewUrl(raw,network){
    let u;try{u=new URL(raw);}catch{return "";}
    if(u.protocol!=="https:"||u.username||u.password||u.port)return "";
    if(network==="instagram"&&u.hostname==="www.instagram.com"){
      const m=u.pathname.match(/^\/(?:p|reel|tv)\/([\w-]+)\/?$/);
      return m?"https://www.instagram.com/p/"+m[1]+"/embed/captioned/":"";
    }
    if(network!=="facebook"||u.hostname!=="www.facebook.com")return "";
    const p=u.pathname,query=/^\/(?:story\.php|permalink\.php|photo(?:\.php)?\/?|watch\/?)$/.test(p);
    const path=/^\/(?:[^/]+\/(?:posts|photos|videos)(?:\/[\w.\-]+){1,4}|(?:reel|watch\/live)\/[\w.\-]+)\/?$/.test(p);
    if(!query&&!path)return "";
    const clean=new URL(u.origin+p);
    for(const key of ["story_fbid","id","fbid","v"]){const v=u.searchParams.get(key);if(v&&/^[\w-]{1,180}$/.test(v))clean.searchParams.set(key,v);}
    if(query&&!["story_fbid","fbid","v"].some(key=>clean.searchParams.has(key)))return "";
    const frame=new URL("https://www.facebook.com/plugins/"+(/\/(?:videos|reel|watch)\b/.test(p)?"video.php":"post.php"));
    frame.searchParams.set("href",clean.href);frame.searchParams.set("show_text","true");frame.searchParams.set("width","500");
    return frame.href;
  }
  if(typeof document==="undefined"){globalThis.socialWatchTest={period,dayKey,profile,stateText,previewUrl,recentConfirmations,accountMatches};return;}
  const el=id=>document.getElementById(id), panel=el("social-watch");if(!panel)return;
  const tabs=[...panel.querySelectorAll(".watch-tabs [role=tab]")];
  function selectTab(selected) {
    for (const tab of tabs) {
      const active=tab===selected;
      tab.setAttribute("aria-selected",String(active));
      tab.tabIndex=active?0:-1;
      el(tab.getAttribute("aria-controls")).hidden=!active;
    }
  }
  tabs.forEach((tab,index)=>{
    tab.addEventListener("click",()=>selectTab(tab));
    tab.addEventListener("keydown",event=>{
      let next;
      switch(event.key) {
        case "ArrowLeft": next=(index+tabs.length-1)%tabs.length; break;
        case "ArrowRight": next=(index+1)%tabs.length; break;
        case "Home": next=0; break;
        case "End": next=tabs.length-1; break;
        default: return;
      }
      event.preventDefault();
      selectTab(tabs[next]);
      tabs[next].focus();
    });
  });
  const form=el("watchAddForm"),list=el("watchPosts"),accounts=el("watchAccounts"),date=el("watchDate"),feedback=el("watchFeedback");
  const localKey="sollerAraWatchProfiles.v1",token=()=>sessionStorage.getItem("sollerAraAdminSession")||"";
  const months=new Intl.DateTimeFormat("es-ES",{timeZone:zone,dateStyle:"long"}), time=new Intl.DateTimeFormat("es-ES",{timeZone:zone,dateStyle:"short",timeStyle:"short"});
  const dateLabel=d=>months.format(new Date(d+"T12:00Z"));
  let mode="today",storeMode="loading",entries=[],items=[],next="",generation=0,busy=false,localReadable=true;
  let batch=null, overdueAccounts=null;
  const batchResults=new Map(),checkAll=el("watchCheckAll"),batchProgress=el("watchBatchProgress");
  const preview=el("watchPreviewDialog"),previewMedia=el("watchPreviewMedia"),previewClose=el("watchPreviewClose");
  const pendingMessage=el("watchPendingMessage");
  let pending=[],history=null,pendingGeneration=0;
  const shareGroups=[
    {key:"manual",list:el("watchPendingList"),more:el("watchPendingMore"),limit:20},
    {key:"automatic",list:el("watchAutomaticList"),more:el("watchAutomaticMore"),limit:20},
    {key:"history",list:el("watchHistoryList"),more:el("watchHistoryMore"),limit:20}
  ];
  const marking=new Set();
  let previewKey="";
  function readLocal(){try{const raw=JSON.parse(localStorage.getItem(localKey)||"[]");if(!Array.isArray(raw))throw Error();const result=raw.map(a=>profile({profile:a.profile,name:a.label,page_id:a.page_id}));localReadable=true;return result;}catch{localReadable=false;return [];}}
  function saveLocal(rows){if(!localReadable)throw Error("No se puede leer la lista de este navegador. No se han escrito cambios.");try{localStorage.setItem(localKey,JSON.stringify(rows));}catch{throw Error("El navegador no ha permitido guardar la cuenta.");}}
  const msg=(s,err=false)=>{feedback.textContent=s;feedback.className=err?"message error":"message";};
  const node=(tag,text,cls)=>{const n=document.createElement(tag);if(text!==undefined)n.textContent=text;if(cls)n.className=cls;return n;};
  function button(text,fn){const b=node("button",text,"button-secondary");b.type="button";b.addEventListener("click",fn);return b;}
  function anchor(label,raw,network){const a=node("a",label,"button-link");let u;try{u=new URL(raw);}catch{return null;}
    if(u.protocol!=="https:"||u.hostname!==(network==="instagram"?"www.instagram.com":"www.facebook.com")||u.username||u.password||u.port)return null;
    a.href=u.href;a.target="_blank";a.rel="noopener noreferrer";return a;}
  function closePreview(){if(preview.open)preview.close();previewMedia.replaceChildren();}
  function addPreviewButton(controls,post){
    if(!previewUrl(post.url,post.network))return;
    const show=button("Ver foto o vídeo",()=>openPreview(post));
    show.dataset.watchPreview=post.k;
    controls.append(show);
  }
  function openPreview(post){
    if(!current())return;const src=previewUrl(post.url,post.network),link=anchor("Abrir publicación original",post.url,post.network);if(!src||!link)return;
    previewKey=post.k;previewMedia.replaceChildren();
    el("watchPreviewMeta").textContent=post.label+" · "+time.format(new Date(post.stamp))+" · "+(post.network==="instagram"?"Instagram":"Facebook");
    const target=el("watchPreviewOriginal");target.href=link.href;
    const frame=document.createElement("iframe");frame.title="Publicación original de "+post.label;
    frame.referrerPolicy="no-referrer";frame.allow="encrypted-media; picture-in-picture; fullscreen";frame.allowFullscreen=true;
    frame.setAttribute("sandbox","allow-scripts allow-same-origin allow-popups allow-popups-to-escape-sandbox allow-presentation");
    frame.src=src;previewMedia.append(frame);if(!preview.open)preview.showModal();previewClose.focus({preventScroll:true});
  }
  previewClose.addEventListener("click",closePreview);
  preview.addEventListener("close",()=>{previewMedia.replaceChildren();if(current()){
    const control=[...panel.querySelectorAll("[data-watch-preview]")].find(b=>b.dataset.watchPreview===previewKey);control?.focus({preventScroll:true});
  }previewKey="";});
  function current(){return !el("adminView").hidden&&panel.classList.contains("active")&&Boolean(token());}
  function filters(){const p=period(mode,date.value);date.hidden=false;el("watchDateBox").hidden=mode==="today";
    panel.querySelectorAll("[data-watch-period]").forEach(b=>b.setAttribute("aria-pressed",String(b.dataset.watchPeriod===mode)));
    el("watchPeriodLabel").textContent=(p.from===p.to?dateLabel(p.from):dateLabel(p.from)+" — "+dateLabel(p.to))+" · Fecha original, hora de Mallorca";return p;}
  async function request(params,body){
    const access=token();if(!access)throw Error("La sesión ha caducado.");
    const target=String(window.SOLLER_ARA_ADMIN_API||"").replace(/\/$/,"")+"/api/social-watch"+(params?"?"+new URLSearchParams(params):"");
    const rsp=await fetch(target,{method:body?"POST":"GET",mode:"cors",cache:"no-store",signal:AbortSignal.timeout(20000),headers:{Authorization:"Bearer "+access,...(body?{"Content-Type":"application/json"}:{})},...(body?{body:JSON.stringify(body)}:{})});
    let data;try{data=await rsp.json();}catch{throw Error("Respuesta no válida de Administración.");}
    if(!rsp.ok){const e=Error(data.error||"Error al consultar las cuentas.");e.status=rsp.status;e.device=!body&&(rsp.status===404||(rsp.status===503&&data.code==="watch_storage_setup"));throw e;}return data;
  }
  function renderShareGroup(group,posts,empty) {
    group.list.replaceChildren();
    group.more.hidden=posts.length<=group.limit;
    if (!posts.length) group.list.append(node("p",empty,"hint"));
    for (const post of posts.slice(0,group.limit)) {
      const original=anchor("Abrir original en Instagram",post.url,"instagram");
      if (!original) continue;
      const card=node("article",undefined,"watch-card");
      const previewControls=node("div",undefined,"watch-controls");
      const key=[group.key,post.id,post.platform].join(":");
      addPreviewButton(previewControls,{...post,k:key,network:"instagram"});
      const originalDate=time.format(new Date(post.stamp));
      card.append(node("small",group.key==="history"?originalDate:"Publicación original · "+originalDate),node("h5",post.label),node("p",post.summary),previewControls);
      if (group.key==="history") {
        const label=post.platform==="facebook"?"Facebook":"Instagram · repost";
        const method=post.kind==="manual"?"Marcado manualmente":"Confirmado por Sóller Ara";
        const confirmation=Number.isFinite(post.confirmedAt)?time.format(new Date(post.confirmedAt)):"Fecha de confirmación no registrada";
        card.append(node("p",[label,method,confirmation].join(" · ")));
        group.list.append(card);
        continue;
      }
      if (group.key==="automatic") {
        card.append(node("p","Facebook · a la espera del envío automático"),pendingSince(post.facebookPendingSince));
        group.list.append(card);
        continue;
      }
      if (post.facebook==="manual") {
        const share=new URL("https://www.facebook.com/sharer/sharer.php");
        share.searchParams.set("u",original.href);
        const facebookControls=node("div",undefined,"watch-controls");
        facebookControls.append(anchor("Abrir para compartir en Facebook",share.href,"facebook"),
          markButton(post,"facebook","Marcar Facebook como publicado"));
        const reason=node("small",previewReasons.get(post.id)||"Comprueba si ya la compartiste antes de publicarla manualmente.","hint");
        reason.dataset.previewReason=post.id;
        card.append(node("p","Facebook · pendiente de compartir"),reason,pendingSince(post.facebookPendingSince),facebookControls,
          desktopFacebookShare(original.href));
      }
      if (post.instagram==="manual") {
        const instagramControls=node("div",undefined,"watch-controls");
        instagramControls.append(original,markButton(post,"instagram","Marcar repost como hecho"));
        card.append(node("p","Instagram · pendiente de repost del original"),pendingSince(post.instagramPendingSince),instagramControls);
      }
      group.list.append(card);
    }
  }
  function desktopFacebookShare(originalUrl) {
    const section=node("details",undefined,"watch-facebook-desktop");
    const controls=node("div",undefined,"watch-controls");
    const feedback=node("p","","hint");
    feedback.setAttribute("role","status");
    const manualLink=node("input");
    manualLink.type="url";
    manualLink.value=originalUrl;
    manualLink.readOnly=true;
    manualLink.hidden=true;
    manualLink.setAttribute("aria-label","Enlace original de Instagram");
    const copy=button("Copiar enlace de Instagram",async()=>{
      try {
        await navigator.clipboard.writeText(originalUrl);
        feedback.textContent="Enlace copiado. Pégalo en una publicación nueva de la página.";
      } catch {
        manualLink.hidden=false;
        manualLink.focus();
        manualLink.select();
        feedback.textContent="Pulsa Ctrl+C (o ⌘C en Mac) para copiar el enlace seleccionado.";
      }
    });
    const page=anchor("Abrir Facebook de Sóller Ara",
      "https://www.facebook.com/profile.php?id=1384755221378998","facebook");
    controls.append(copy,page);
    section.append(node("summary","Compartir desde el ordenador"),
      node("p","Copia el enlace y pégalo en una publicación nueva de la página de Sóller Ara.","hint"),
      controls,manualLink,feedback);
    return section;
  }
  // El registro público aporta contexto. El Worker sigue decidiendo cada estado.
  let previewReasons=new Map(),previewChecked=0;
  async function explainManualShares(version){
    try{
      const response=await fetch("../data/social_publish_log.json",{cache:"no-cache",signal:AbortSignal.timeout(8000)});
      if(!response.ok)return;
      const {entries}=await response.json();
      if(version!==pendingGeneration||!current()||!Array.isArray(entries))return;
      const reasons=new Map();
      for(const row of entries){
        if(row.platform!=="facebook"||row.status!=="review_required"||!/vista previa/i.test(row.error||""))continue;
        reasons.set(row.post_id,/code=10\b/.test(row.error)
          ?"Meta no permitió consultar la vista previa. El enlace puede tener imagen."
          :"Facebook no confirmó una imagen en la vista previa. Comprueba el enlace antes de compartir.");
      }
      previewReasons=reasons;previewChecked=Date.now();
      for(const label of panel.querySelectorAll("[data-preview-reason]")){
        const reason=reasons.get(label.dataset.previewReason);
        if(reason)label.textContent=reason;
      }
    }catch{ /* La lista y sus botones funcionan también sin el registro. */ }
  }
  function pendingSince(stamp) {
    const label=Number.isFinite(stamp)?time.format(new Date(stamp)):"fecha no registrada";
    return node("small","Pendiente desde · "+label);
  }
  function renderPending() {
    const manual=pending.filter(post=>post.facebook==="manual"||post.instagram==="manual");
    const automatic=pending.filter(post=>post.facebook==="automatic");
    const recent=history?recentConfirmations(history):[];
    el("watchAutomaticCount").textContent="("+automatic.length+")";
    el("watchHistoryCount").textContent=history?"("+recent.length+")":"";
    renderShareGroup(shareGroups[0],manual,"No hay acciones manuales pendientes.");
    renderShareGroup(shareGroups[1],automatic,"No hay envíos automáticos en espera.");
    renderShareGroup(shareGroups[2],recent,history
      ?"No hay envíos confirmados en los últimos 7 días."
      :"El historial estará disponible al actualizar el servicio de Administración.");
  }
  function markButton(post,platform,label) {
    const key=post.id+":"+platform;
    const control=button(label,async()=>{
      if (!current()||marking.has(key)) return;
      marking.add(key);
      control.disabled=true;
      const access=token();
      try {
        await request(null,{action:"mark_shared",id:post.id,platform});
        if (current()&&token()===access) await loadPending();
      } catch (error) {
        if (current()&&token()===access) pendingMessage.textContent=error.message;
      } finally {
        marking.delete(key);
        control.disabled=false;
      }
    });
    control.disabled=marking.has(key);
    return control;
  }
  async function loadPending() {
    if (!current()) return;
    const version=++pendingGeneration;
    if (!pending.length) pendingMessage.textContent="Consultando los pendientes…";
    try {
      const data=await request({pending:1});
      if (version!==pendingGeneration||!current()) return;
      if (!Array.isArray(data.pending)) throw Error("No se han podido consultar los pendientes.");
      pending=data.pending;
      history=Array.isArray(data.history)?data.history:null;
      const facebook=pending.filter(post=>post.facebook==="manual").length;
      const instagram=pending.filter(post=>post.instagram!=="done").length;
      pendingMessage.textContent=pending.length?"Acciones manuales pendientes: Facebook · "+facebook+". Instagram · "+instagram+".":"No hay publicaciones pendientes.";
      renderPending();
      if(facebook&&Date.now()-previewChecked>60000)void explainManualShares(version);
    } catch (error) {
      if (version===pendingGeneration&&current()) pendingMessage.textContent=error.message;
    }
  }
  el("watchPendingReload").addEventListener("click",loadPending);
  shareGroups.forEach(group=>group.more.addEventListener("click",()=>{group.limit+=20;renderPending();}));
  function renderAccounts(){
    const query=el("watchAccountSearch").value.trim();
    const matching=entries.filter(a=>accountMatches(a,query));
    const status=el("watchAccountSearchStatus");
    status.hidden=!query;
    status.textContent=query?(matching.length?matching.length+" de "+entries.length+" cuentas encontradas.":"No hay cuentas que coincidan con la búsqueda."):"";
    accounts.replaceChildren();for(const a of matching){const card=node("article",undefined,"watch-card"),controls=node("div",undefined,"watch-controls"),link=anchor("Abrir perfil",a.profile,a.network);
      if(link)controls.append(link);
      if(storeMode==="server"){const check=button("Comprobar lectura",()=>act(async()=>{const result=await request(null,{action:"check",id:a.id});return stateText[result.state]||"Revisión solicitada.";}));check.disabled=busy;controls.append(check);}
      const remove=button("Quitar",()=>{if(!window.confirm("¿Quitar "+a.label+" de esta lista y de su archivo de seguimiento? Las publicaciones de Sóller Ara no cambian."))return;
        act(async()=>{if(storeMode==="server")await request(null,{action:"remove",id:a.id});else saveLocal(readLocal().filter(x=>x.id!==a.id));return "Cuenta retirada de esta lista.";});});remove.disabled=busy||!["server","device"].includes(storeMode);controls.append(remove);
      card.append(node("h3",a.label),node("small",a.network==="instagram"?"Instagram":"Facebook"),node("p",stateText[a.status]||"Pendiente de comprobación."),controls);
      if(batchResults.has(a.id))card.append(node("p","Comprobación conjunta: "+batchResults.get(a.id),"hint"));
      if(a.attempted)card.append(node("small","Último intento: "+time.format(new Date(a.attempted))+(a.completed?" · Última lectura: "+time.format(new Date(a.completed)):"")));accounts.append(card);}
  }
  function render(){
    const p=filters(),local=readLocal();
    const overdue=el("watchOverdue");
    overdue.hidden=storeMode!=="server"||overdueAccounts===null||!entries.some(account=>account.network==="instagram");
    overdue.textContent=overdue.hidden?"":overdueAccounts===1
      ?"1 cuenta de Instagram lleva más de una hora de retraso en la revisión."
      :overdueAccounts>1
        ?overdueAccounts+" cuentas de Instagram llevan más de una hora de retraso en la revisión."
        :"Ninguna cuenta de Instagram acumula más de una hora de retraso en la revisión.";
    form.querySelector('[type="submit"]').disabled=busy||!["server","device"].includes(storeMode)||(storeMode==="device"&&!localReadable);
    el("watchMode").textContent=storeMode==="device"?"Lista provisional de este dispositivo. Puedes guardar cuentas y abrir sus perfiles; la lectura automática y la sincronización requieren conectar el archivo privado en Cloudflare.":storeMode==="server"?"Lista privada de Administración, disponible desde tus dispositivos.":storeMode==="error"?"No se ha podido actualizar la lista. No se han cambiado tus cuentas.":"Consultando las cuentas…";
    el("watchImport").hidden=storeMode!=="server"||!local.length;el("watchImport").disabled=busy;
    el("watchCount").textContent="("+entries.length+")";el("watchMore").hidden=!next;el("watchMore").disabled=busy;
    checkAll.hidden=storeMode!=="server";checkAll.disabled=batch?batch.cancelled:busy||!entries.length;
    checkAll.textContent=batch?"Detener comprobación":"Comprobar todas las cuentas";
    el("watchReload").disabled=busy;
    const outside=entries.filter(a=>a.status!=="ready"||!a.earliest||dayKey(a.earliest)>=p.from||!a.completed||dayKey(a.completed)<p.to);
    el("watchCoverage").textContent=storeMode==="loading"?"":storeMode==="error"?"Los datos que ya estaban en pantalla pueden estar desactualizados.":!entries.length?"Guarda tu primera cuenta en «Añadir cuenta».":storeMode==="device"?"Las cuentas de este dispositivo no se han consultado automáticamente.":(items.length?"Publicaciones encontradas. ":"No se han encontrado publicaciones para este periodo. ")+(outside.length?"Hay cuentas pendientes, sin acceso o sin cobertura completa de estas fechas.":"Consulta realizada hasta la última lectura de cada cuenta.");
    list.replaceChildren();for(const p of items){const a=anchor("Abrir publicación original",p.url,p.network);if(!a)continue;
      const card=node("article",undefined,"watch-card"),controls=node("div",undefined,"watch-controls");
      addPreviewButton(controls,p);
      controls.append(a,button("Preparar en Enlaces de redes",()=>{try{window.SOLLER_ARA_WATCH_DRAFT(p.label,p.url);}catch(e){msg(e.message,true);}}));
      card.append(node("small",time.format(new Date(p.stamp))+" · "+(p.network==="instagram"?"Instagram":"Facebook")),node("h3",p.label),node("p",p.brief),controls);list.append(card);}
    renderAccounts();
  }
  async function load(more=false){
    if(!current())return;const version=++generation,p=filters(),cursor=next;
    if(!more){list.replaceChildren();items=[];next="";el("watchMore").hidden=true;}
    try{const data=await request({...p,...(more&&cursor?{before:cursor}:{})});if(version!==generation||!current())return;
      if(!Array.isArray(data.accounts)||!Array.isArray(data.posts))throw Error("Respuesta de seguimiento no válida.");
      overdueAccounts=Number.isSafeInteger(data.overdueInstagramAccounts)?data.overdueInstagramAccounts:null;
      storeMode="server";entries=data.accounts;items=more?[...new Map([...items,...data.posts].map(v=>[v.k,v])).values()]:data.posts;next=data.next||"";
    }catch(e){if(version!==generation||!current())return;if(e.device){storeMode="device";entries=readLocal();items=[];next="";if(!localReadable)msg("No se ha podido leer la lista local.",true);}
      else{storeMode="error";msg(e.message,true);}}
    render();if(!entries.length)el("watchAccountsBox").open=true;
  }
  async function act(fn){if(busy||!current())return;busy=true;batchResults.clear();batchProgress.hidden=true;render();msg("Un momento…");try{const message=await fn();await load();if(current())msg(message);}catch(e){if(current())msg(e.message,true);}finally{busy=false;if(current())render();}}
  async function checkEveryAccount(){
    if(batch){batch.cancelled=true;batchProgress.textContent="Deteniendo la comprobación después de la cuenta en curso…";render();return;}
    if(busy||!current()||storeMode!=="server"||!entries.length)return;
    const run={cancelled:false},targets=entries.map(a=>({id:a.id,label:a.label})),access=token();
    let done=0,ready=0,recent=0,other=0,stopError="";
    batch=run;busy=true;batchResults.clear();batchProgress.hidden=false;msg("");el("watchAccountsBox").open=true;render();
    try{
      for(const a of targets){
        if(run.cancelled||!current()||token()!==access){run.cancelled=true;break;}
        batchProgress.textContent="Comprobando "+(done+1)+" de "+targets.length+": "+a.label+"…";
        try{
          const result=await request(null,{action:"check",id:a.id});
          batchResults.set(a.id,stateText[result.state]||"Revisión solicitada.");
          if(result.state==="ready")ready++;else other++;
        }catch(e){
          batchResults.set(a.id,e.message);
          if(e.status===429)recent++;else other++;
          if(e.status===401||e.status===403){stopError=e.message;run.cancelled=true;}
        }
        done++;
        if(current()&&token()===access){await load();if(storeMode!=="server"){run.cancelled=true;break;}}
      }
      if(token()===access){
        batchProgress.textContent=(run.cancelled?"Comprobación detenida. ":"Comprobación terminada. ")+"Cuentas comprobadas: "+done+" de "+targets.length+". Lectura completa: "+ready+"."+(recent?" Revisadas recientemente: "+recent+".":"")+(other?" Sin lectura completa: "+other+".":"")+" Consulta el detalle en «Añadir cuenta», dentro de «Mis cuentas».";
        if(stopError&&current())msg(stopError,true);
      }
    }finally{batch=null;busy=false;if(current())render();}
  }
  el("watchAccountSearch").addEventListener("input",()=>{
    if(el("watchAccountSearch").value.trim())el("watchAccountsBox").open=true;
    renderAccounts();
  });
  checkAll.addEventListener("click",checkEveryAccount);
  form.addEventListener("submit",e=>{e.preventDefault();act(async()=>{const data={profile:form.elements.profile.value,name:form.elements.name.value,page_id:form.elements.page_id.value},a=profile(data);let existing=false;
    if(storeMode==="server"){existing=(await request(null,{action:"add",...data})).existing;}
    else if(storeMode==="device"){const rows=readLocal();existing=rows.some(x=>x.id===a.id);if(!existing){if(rows.length>=100)throw Error("La lista admite hasta 100 cuentas.");saveLocal([...rows,a]);}}
    else throw Error("Actualiza la lista antes de añadir cuentas.");
    form.reset();el("watchPageIdBox").hidden=true;return existing?"Esa cuenta ya figuraba en la lista.":"Cuenta añadida.";});});
  form.elements.profile.addEventListener("input",()=>{let fb=false;try{fb=/^(?:www\.|m\.)?facebook\.com$/.test(new URL(form.elements.profile.value).hostname);}catch{}el("watchPageIdBox").hidden=!fb;if(!fb)form.elements.page_id.value="";});
  el("watchImport").addEventListener("click",()=>act(async()=>{for(const p of readLocal()){
    await request(null,{action:"add",profile:p.profile,name:p.label,page_id:p.page_id});saveLocal(readLocal().filter(x=>x.id!==p.id));}
    return "Cuentas guardadas en Administración."; }));
  panel.querySelectorAll("[data-watch-period]").forEach(b=>b.addEventListener("click",()=>{if(mode==="today"||b.dataset.watchPeriod==="today")date.value=dayKey();mode=b.dataset.watchPeriod;load();}));
  date.value=dayKey();date.addEventListener("change",()=>{if(valid(date.value)){load();}else msg("Selecciona una fecha válida.",true);});
  el("watchReload").addEventListener("click",()=>{msg("");load();});el("watchMore").addEventListener("click",()=>{if(next)load(true);});
  const visible=()=>{if(current()){load();loadPending();}else{generation++;pendingGeneration++;closePreview();if(batch)batch.cancelled=true;if(el("adminView").hidden){entries=[];items=[];pending=[];history=null;shareGroups.forEach(group=>{group.limit=20;});renderPending();pendingMessage.textContent="";next="";storeMode="loading";batchResults.clear();batchProgress.hidden=true;accounts.replaceChildren();list.replaceChildren();el("watchAccountSearch").value="";el("watchAccountSearchStatus").hidden=true;el("watchAccountSearchStatus").textContent="";msg("");form.reset();}}};
  new MutationObserver(visible).observe(panel,{attributes:true,attributeFilter:["class"]});
  new MutationObserver(visible).observe(el("adminView"),{attributes:true,attributeFilter:["hidden"]});
  const openBookmark=()=>{if(window.location.hash==="#cuentas-que-sigo")document.querySelector('.nav-button[data-view="social-watch"]')?.click();};
  window.addEventListener("hashchange",openBookmark);openBookmark();
  document.addEventListener("visibilitychange",()=>{if(!document.hidden&&current()){load();loadPending();}});
  window.setInterval(()=>{if(!document.hidden&&!busy&&current()){load();loadPending();}},300000);
})();
