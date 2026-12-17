'use strict';
const $ = id => document.getElementById(id);
const mapURL = document.querySelector('link[rel=canonical]').href;
const policeURL = $('police').href;
const options = {
  closure:['⛔','#b5273a'], parking:['','#bb252c'], works:['⚒','#9d510a'],
  occupation:['◩','#7540a4'], other:['!','#455968']
};
const parkingSign = '<svg class="parking-sign" viewBox="0 0 32 32" aria-hidden="true"><circle cx="16" cy="16" r="13.5" fill="#1756a0" stroke="#d62430" stroke-width="4.5"/><path d="M7 7l18 18" stroke="#d62430" stroke-width="4.5"/></svg>';
const sign = (key, glyph) => key==='parking' ? parkingSign : glyph;
const CA = 'ca', TOWNS = [[39.759,2.684],[39.805,2.731]];
const getPref = k => { try { return localStorage.getItem(k); } catch { return null; } };
const putPref = (k,v) => { try { localStorage.setItem(k,v); } catch {} };
let lang = getPref('soller-mobility-language') || CA;
if (!Object.hasOwn(messages,lang)) lang = CA;
const t = k => messages[lang][k];
const make = (tag,value) => {const node=document.createElement(tag);if(value!=null) node.textContent=value;return node;};
const normalize = value => value.toLowerCase().normalize('NFD').replace(/\p{Diacritic}/gu,'').replace(/[^a-z0-9]+/g,' ').trim();
const streetKey = value => normalize(value).replace(/^(carrer|calle|c|avinguda|av|placa|pl) +(?:(?:de la|de l|d|de|des|del) +)?/,'');
const madridDay = new Intl.DateTimeFormat('en-GB',{timeZone:'Europe/Madrid',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
function localParts(value) {
  const p=Object.fromEntries(madridDay.formatToParts(new Date(value)).map(({type,value})=>[type,Number(value)]));
  return [Date.UTC(p.year,p.month-1,p.day),p.hour,p.minute];
}
function lateCheck(last,now) {
  if(!Number.isFinite(last)) return false;
  const [today,hour]=localParts(now);
  const [checkedDay,checkedHour]=localParts(last);
  const oneDay=86400000;
  let expected=today-(hour<16?oneDay:0);
  while([0,6].includes(new Date(expected).getUTCDay())) expected-=oneDay;
  return checkedDay<expected || (checkedDay===expected && checkedHour<15);
}
const format = value => new Intl.DateTimeFormat(lang,{dateStyle:'medium',timeStyle:'short',timeZone:'Europe/Madrid'}).format(new Date(value));
const formatDay = value => new Intl.DateTimeFormat(lang,{dateStyle:'medium',timeZone:'Europe/Madrid'}).format(new Date(value));
const matches = new Set(Object.keys(options));
const initialMapUrl = new URL(window.location.href);
const initialTypes = (initialMapUrl.searchParams.get('types') || '').split(',').filter(type => Object.hasOwn(options,type));
if(initialMapUrl.searchParams.has('types')) { matches.clear(); initialTypes.forEach(type => matches.add(type)); }
const initialQuery=(initialMapUrl.searchParams.get('q')||'').slice(0,100);
const initialPeriod=['all','active','upcoming'].includes(initialMapUrl.searchParams.get('period'))?initialMapUrl.searchParams.get('period'):'all';
const initialDate=/^\d{4}-\d{2}-\d{2}$/.test(initialMapUrl.searchParams.get('date')||'')?initialMapUrl.searchParams.get('date'):'';
$('query').value=initialQuery;
$('period').value=initialPeriod;
$('notice-date').value=initialDate;
let dataset = null, streetIndex = [], displayed = '', personal = null, loadError = false, note = '';
let map, pins, pointer, personLayer, retryBasemap;
function fitOverview() {
  map.fitBounds(TOWNS,{paddingTopLeft:[44,95],paddingBottomRight:[44,65],maxZoom:14,animate:false});
}
try {
  map = L.map('map',{zoomControl:false});
  fitOverview();
  L.control.zoom({position:'bottomright'}).addTo(map);
  const tileLayer = L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png',{
    attribution:'© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
    maxZoom:19
  });
  retryBasemap=setupBasemap(map,tileLayer);
  pins=L.layerGroup().addTo(map);
  pointer=L.layerGroup().addTo(map);
  personLayer=L.layerGroup().addTo(map);
} catch {
  loadError = true;
}
let messageTimer;
function setMessage(key) {
  clearTimeout(messageTimer);
  note=key;
  $('message').textContent=key?t(key):'';
  if(key==='mapRefreshed')messageTimer=setTimeout(()=>setMessage(''),3500);
}
function state(item,now) {
  if(item.uncertainTiming) return 'unverified';
  if(item.dailyWindow){
    const [lo,hi]=item.dailyWindow;
    const [,hour,minute]=localParts(now);
    const time=hour*60+minute;
    return Date.parse(item.intervals[0][0])<=now && lo<=time && time<hi ? 'active' : 'upcoming';
  }
  if(item.intervals.some(([a,b])=>Date.parse(a)<=now && (b===null || now<Date.parse(b)))) return 'active';
  return item.intervals.some(([a])=>Date.parse(a)>now) ? 'upcoming' : null;
}
function details(item, status, interactive=true) {
  const content=make('div');
  content.append(make('strong',item.title||item.street),make('p',item.types.map(t).join(' · ')+' — '+t(status)));
  if(item.title) content.append(make('p',item.street));
  if(item.observations) content.append(make('p',t('observations')+': '+item.observations));
  if(item.description) content.append(make('p',item.description));
  if(item.duration) content.append(make('p',t('duration')+': '+item.duration));
  if(item.approximate){
    const precision=make('p',t('approximate'));precision.className='approx-label';content.append(precision);
  }
  const tramo=[item.from_,item.to].filter(Boolean);
  if(tramo.length) content.append(make('p',t('range')+': '+[...new Set(tramo)].join(' → ')));
  if(item.forced){const warning=make('p',t('forcedNotice'));warning.className='approx-label';content.append(warning);}
  if(item.unlocated) content.append(make('p',t('unknownLocation')));
  if(item.uncertainTiming) content.append(make('p',t('unverified')+' · '+t('sourceDate')+': '+(item.date||'—')));
  if(item.intervals.length){
  const from=item.intervals[0][0], to=item.intervals.at(-1)[1];
  const startLabel=item.dateOnlyStart ? formatDay(from) : format(from);
  const endLabel=to===null ? t('noEndDate') : item.dateOnlyEnd ? formatDay(Date.parse(to)-1) : format(to);
  const missingHours=['','no indicat','no indicado','sense horari','sin horario','no consta'].includes(normalize(item.hours));
  content.append(make('p',startLabel+' – '+endLabel+(item.estimatedEnd?' ('+t('estimatedEnd')+')':'')));
  }
  const rawHours=['','no indicat','no indicado','sense horari','sin horario','no consta'].includes(normalize(item.hours||''));
  content.append(make('p',rawHours?t('noHours'):t('schedule')+': '+item.hours));
  if(interactive){const link=make('a',t('official'));link.href=policeURL;content.append(link);}
  return content;
}
function addNotice(item,status) {
  const li=make('li'), button=make('button'), label=make('small',item.types.map(t).join(' · ')+' • '+t(status));
  if(item.approximate) label.append(' · '+t('approxShort'));
  button.type='button';button.append(make('span',item.title||item.street),label);li.append(button);$('results').append(li);
  if(item.unlocated||!item.geometry?.length){
    label.append(' · '+t('unknownLocation'));
    button.addEventListener('click',()=>{const existing=li.querySelector('.unlocated-details');if(existing){existing.remove();return;}const info=details(item,status);info.className='unlocated-details';li.append(info);});
    return;
  }
  if (!map) return;
  const type=item.types[0], [glyph,color]=options[type];
  const coords=item.geometry, pos=coords[Math.floor(coords.length/2)];
  const icon=L.divIcon({className:'notice-icon'+(item.approximate?' is-approximate':''),html:'<div class="pin pin-'+type+'" style="--symbol:'+color+'"><span aria-hidden="true">'+sign(type,glyph)+'</span></div>',iconSize:[36,40],iconAnchor:[18,34],popupAnchor:[0,-27]});
  const marker=L.marker(pos,{icon,alt:item.street+' · '+item.types.map(t).join(' · ')}).addTo(pins);
  marker.bindPopup(()=>{
    const content=details(item,status);
    const closeButton=make('button',t('closeNotice'));
    closeButton.type='button';
    closeButton.className='secondary notice-popup-close';
    closeButton.addEventListener('click',()=>{
      marker.closePopup();
      marker.getElement()?.focus({preventScroll:true});
    });
    content.append(closeButton);
    return content;
  },{className:'notice-popup'});
  const hoverCard=L.popup({
    className:'notice-hover',closeButton:false,closeOnClick:false,closeOnEscapeKey:false,
    autoPan:false,autoClose:false,minWidth:160,maxWidth:240,offset:[0,-30]
  }).setLatLng(pos).setContent(details(item,status,false));
  const closeHover=()=>hoverCard.remove();
  const arm = layer => layer
    .on('mouseover',()=>{if(!marker.isPopupOpen()) hoverCard.addTo(map);})
    .on('mouseout',closeHover)
    .on('click',()=>{closeHover();marker.openPopup();});
  arm(marker);
  marker.on('popupopen remove',closeHover);
  marker.getElement()?.setAttribute('aria-label',item.street+' · '+item.types.map(t).join(' · '));
  if(coords.length>1) arm(L.polyline(coords,{color,weight:7,opacity:.82,dashArray:status==='upcoming'?'9 8':null}).addTo(pins));
  button.addEventListener('click',()=>{
    document.querySelector('.notice-card').open=false;
    if(coords.length>1) map.fitBounds(L.latLngBounds(coords),{maxZoom:18,padding:[36,36]});
    else map.setView(pos,18);
    marker.openPopup();
  });
}
function syncMapUrl() {
  const url=new URL(mapURL);
  const query=$('query').value.trim(), date=$('notice-date').value, period=$('period').value;
  const allTypes=matches.size===Object.keys(options).length;
  if(query) url.searchParams.set('q',query); else url.searchParams.delete('q');
  if(date) url.searchParams.set('date',date); else url.searchParams.delete('date');
  if(period!=='all') url.searchParams.set('period',period); else url.searchParams.delete('period');
  if(!allTypes) url.searchParams.set('types',[...matches].sort().join(',')); else url.searchParams.delete('types');
  history.replaceState(null,'',url.toString());
}
function render(force=false) {
  syncMapUrl();
  const now=Date.now(), period=$('period').value, query=streetKey($('query').value);
  const date=$('notice-date').value;
  const selectedDay=date ? Date.parse(date+'T00:00:00Z') : null;
  $('clear-date').hidden=!date;
  const visible=(dataset?.items||[]).flatMap(item=>{
    const status=state(item,now);
    if(!status || (period!=='all' && status!==period) || !item.types.some(tag=>matches.has(tag)) || !streetKey(item.street).includes(query) && !streetKey(item.matchedStreet||'').includes(query)) return [];
    if(selectedDay!==null && (item.uncertainTiming || !item.intervals.some(([start,end])=>
      localParts(Date.parse(start))[0]<=selectedDay && (end===null || selectedDay<=localParts(Date.parse(end)-1)[0])))) return [];
    return [[item,status]];
  }).sort((a,b)=>a[1].localeCompare(b[1])||a[0].street.localeCompare(b[0].street,'ca'));
  const key=JSON.stringify(visible.map(([item,status])=>[item.id,status]));
  if(force||key!==displayed) {
    displayed=key;
    $('results').replaceChildren();
    pins?.clearLayers();
    visible.forEach(([item,status])=>addNotice(item,status));
    $('notice-count').textContent=String(visible.length);
    $('summary').textContent=visible.length?String(visible.length):t('noNotices');
  }
  $('updated').textContent=dataset?.checkedAt?t('updated')+' '+format(dataset.checkedAt):'';
  const last=Date.parse(dataset?.checkedAt);
  if(lateCheck(last,now)) $('updated').append(' · '+t('stale'));
  $('coverage').textContent=dataset?.pending?t('reviewCount')+' '+dataset.pending:'';
}
function renderFilters() {
  $('filters').replaceChildren(...Object.entries(options).map(([key,[glyph,color]])=>{
    const button=make('button');button.className='filter';button.type='button';
    button.setAttribute('aria-pressed',matches.has(key));
    const symbol=make('span',glyph);symbol.className='glyph';symbol.style.setProperty('--symbol',color);symbol.setAttribute('aria-hidden','true');
    if(key==='parking') symbol.innerHTML=parkingSign;
    button.append(symbol,t(key));
    button.addEventListener('click',()=>{
      if(matches.has(key)) matches.delete(key); else matches.add(key);
      button.setAttribute('aria-pressed',matches.has(key)); render();
    });
    return button;
  }));
}
function renderLanguage() {
  document.documentElement.lang=lang;
  document.title=t('title')+' · Sóller Ara';
  document.querySelectorAll('[data-t]').forEach(el=>{el.textContent=t(el.dataset.t);});
  $('query').placeholder=t('search');
  document.querySelectorAll('[data-a]').forEach(el=>el.title=t(el.dataset.a));
  if (personal) personLayer.eachLayer(l=>{if(l.getTooltip()) l.setTooltipContent(t('locationName'));});
  renderFilters();setMessage(note || (loadError?'loadFail':''));
  render(true);
}
function streetLookup(selectFirst=false) {
  const q=streetKey($('query').value);
  const choices=q.length>=2?streetIndex.filter(([name])=>streetKey(name).includes(q)).sort((a,b)=>Number(streetKey(b[0]).startsWith(q))-Number(streetKey(a[0]).startsWith(q))).slice(0,8):[];
  function choose([name,coords]) {
    $('query').value=name;
    $('suggestions').hidden=true;render();
    if(!map) return;
    pointer.clearLayers();
    const label=make('span',name);
    L.circleMarker(coords,{radius:8,color:'#105441',weight:3,fillColor:'#fff',fillOpacity:1}).addTo(pointer).bindTooltip(label).openTooltip();
    map.setView(coords,17);
  }
  $('suggestions').hidden=!choices.length;
  $('suggestions').replaceChildren(...choices.map(entry=>{
    const li=make('li'),button=make('button',entry[0]);button.type='button';li.append(button);
    button.addEventListener('click',()=>choose(entry));
    return li;
  }));
  if(selectFirst && choices.length) choose(choices[0]);
}
$('query').addEventListener('input',()=>{streetLookup();render();});
$('query').addEventListener('keydown',event=>{
  if(event.key==='Enter') {event.preventDefault();streetLookup(true);}
  if(event.key==='Escape') $('suggestions').hidden=true;
});
$('period').addEventListener('change',()=>render());
$('notice-date').addEventListener('input',()=>render());
$('clear-date').addEventListener('click',()=>{
  $('notice-date').value='';
  $('notice-date').focus();
  render();
});
$('lang').value=lang;
$('lang').addEventListener('change',()=>{lang=$('lang').value;putPref('soller-mobility-language',lang);renderLanguage();});
$('share').addEventListener('click',async()=>{
  try {
    const shareUrl=location.href;
    if(navigator.share) {await navigator.share({title:document.title,url:shareUrl});return;}
    await navigator.clipboard.writeText(shareUrl);setMessage('copied');
  } catch(error) {if(error.name!=='AbortError')setMessage('shareFail');}
});
const welcome = $('welcome');
const locationKey='soller-mobility-location-choice-v2';
let locating=false;
function showWelcome(){
  if(!welcome.open) welcome.showModal();
}
function dismissWelcome(choice){
  if(welcome.open) welcome.close();
  if(choice) putPref(locationKey,choice);
}
function locate(interactive=true) {
  if(locating)return;
  dismissWelcome(interactive?'allow':null);
  if(!map||!navigator.geolocation){setMessage('geoFail');return;}
  const button=$('enable');
  locating=true;button.disabled=true;
  function failed(){
    locating=false;button.disabled=false;
    setMessage('geoFail');
    if(!interactive&&!document.hidden)showWelcome();
  }
  try{
    navigator.geolocation.getCurrentPosition(({coords})=>{
      locating=false;button.disabled=false;
      personal=[coords.latitude,coords.longitude];
      personLayer.clearLayers();
      L.circle(personal,{radius:coords.accuracy,weight:1,color:'#0878bc',fillOpacity:.12,interactive:false}).addTo(personLayer);
      L.circleMarker(personal,{radius:8,color:'white',weight:3,fillColor:'#0878bc',fillOpacity:1}).addTo(personLayer).bindTooltip(t('locationName'));
      $('recenter').hidden=false;button.hidden=true;
      if(interactive){
        setMessage('');
        if(!document.hidden)map.setView(personal,16);
      }
    },failed,{timeout:12000,maximumAge:30000});
  }catch{failed();}
}
$('allow').addEventListener('click',()=>locate());
$('enable').addEventListener('click',()=>locate());
$('skip').addEventListener('click',()=>dismissWelcome('skip'));
welcome.addEventListener('cancel',event=>{event.preventDefault();dismissWelcome('skip');});
$('recenter').addEventListener('click',()=>{if(personal)map.setView(personal,Math.max(16,map.getZoom()));});
async function restoreLocation(){
  const choice=getPref(locationKey);
  if(choice==='skip')return;
  if(choice==='allow'&&map&&navigator.geolocation){
    // Only resume silently when the browser confirms an existing permission.
    // Safari and other browsers may not implement the permissions query.
    try{
      const permission=await navigator.permissions?.query({name:'geolocation'});
      if(permission?.state==='granted'){locate(false);return;}
    }catch{}
  }
  showWelcome();
}
async function getJSON(path,manual=false) {
  const response=await fetch(manual?path+'?refresh='+Date.now():path,{cache:manual?'no-store':'no-cache'});
  if(!response.ok) throw new Error(path);
  return response.json();
}
let refreshing=null;
function refresh(initial=false,manual=false){
  if(refreshing)return refreshing;
  refreshing=(async()=>{
    const paths=initial?['notices.json','street-index.json']:['notices.json'];
    const results=await Promise.allSettled(paths.map(path=>getJSON(path,manual)));
    let noticesChanged=false;
    if(results[0].status==='fulfilled'){
      const next=results[0].value;
      noticesChanged=JSON.stringify(next?.items)!==JSON.stringify(dataset?.items);
      dataset=next;
    }
    if(results[1]?.status==='fulfilled') streetIndex=results[1].value;
    const ok=results.every(r=>r.status==='fulfilled');
    if(!ok){loadError=true;setMessage('loadFail');}
    else if(note==='loadFail'&&map){loadError=false;setMessage('');}
    render(noticesChanged);
    return ok;
  })().finally(()=>{refreshing=null;});
  return refreshing;
}
function resizeMap(){
  if(map&&!document.hidden)map.invalidateSize({animate:false,debounceMoveend:true});
}
let viewportRecoveryPending=false;
function recoverMapViewport(){
  if(!map||document.hidden||viewportRecoveryPending)return;
  viewportRecoveryPending=true;
  // Give Safari time to apply the foreground viewport before measuring the map.
  requestAnimationFrame(()=>requestAnimationFrame(()=>{
    viewportRecoveryPending=false;
    if(document.hidden)return;
    resizeMap();
    if(!map.getBounds().intersects(TOWNS))fitOverview();
    retryBasemap?.();
  }));
}
function resetOverview(){
  $('period').value='all';
  $('query').value='';
  $('notice-date').value='';
  streetLookup();
  document.querySelector('.notice-card').open=false;
  Object.keys(options).forEach(key=>matches.add(key));
  renderFilters();
  pointer?.clearLayers();
  if(map){
    map.closePopup();
    resizeMap();
    fitOverview();
    recoverMapViewport();
  }
  render();
}
$('refresh-map').addEventListener('click',async()=>{
  const button=$('refresh-map');
  if(button.disabled)return;
  button.disabled=true;button.setAttribute('aria-busy','true');setMessage('refreshingMap');
  try{
    resetOverview();
    if(refreshing)await refreshing;
    const ok=await refresh(true,true);
    if(ok)setMessage('mapRefreshed');
    else setMessage('refreshMapFail');
  }catch{setMessage('refreshMapFail');}
  finally{button.disabled=false;button.removeAttribute('aria-busy');}
});
renderLanguage();
restoreLocation();
refresh(true);
setInterval(()=>render(),15000);
setInterval(()=>{if(!document.hidden)refresh();},5*60*1000);
if(map&&typeof ResizeObserver==='function')new ResizeObserver(resizeMap).observe(map.getContainer());
function resumeMap(){
  if(document.hidden)return;
  recoverMapViewport();
  render();
  refresh();
}
document.addEventListener('visibilitychange',resumeMap);
window.addEventListener('pageshow',event=>{if(event.persisted)resumeMap();});
window.addEventListener('focus',recoverMapViewport);
window.addEventListener('online',()=>{if(!document.hidden)retryBasemap?.();});
