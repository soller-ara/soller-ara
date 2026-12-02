'use strict';
async function buildLocalBasemap(map) {
  const response=await fetch('cartografia.json.gz',{cache:'no-cache'});
  if(!response.ok) throw new Error('cartografia');
  let bytes=await response.arrayBuffer();
  if(new Uint8Array(bytes,0,2)[0]===31 && new Uint8Array(bytes,0,2)[1]===139){
    const decoded=new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
    bytes=await new Response(decoded).arrayBuffer();
  }
  const data=JSON.parse(new TextDecoder().decode(bytes));
  const attribution='© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> · ODbL';
  const local=L.layerGroup();
  map.createPane('localCartography').style.zIndex='250';
  const canvas=L.canvas({pane:'localCartography'});
  const layer=(key,style,polygon=false)=>L[polygon?'polygon':'polyline'](data.groups[key],
    {renderer:canvas,interactive:false,...style}).addTo(local);
  layer('green',{stroke:false,fillColor:'#c8e5c5',fillOpacity:1},true);
  layer('water',{stroke:false,fillColor:'#aecff0',fillOpacity:1},true);
  layer('square',{stroke:true,weight:1,color:'#d6c7b0',fillColor:'#ede1cc',fillOpacity:1},true);
  layer('building',{stroke:false,fillColor:'#d8cec5',fillOpacity:1},true);
  layer('path',{color:'#b5afa4',weight:1.15,dashArray:'3 3'});
  for(const [key,width,fill] of [['road',3.3,'#fff'],['main',5.2,'#fadb87']]){
    layer(key,{color:'#c8c4ba',weight:width+1.3});
    layer(key,{color:fill,weight:width});
  }
  layer('rail',{color:'#807b77',weight:1.25,dashArray:'4 4'});
  const labels=L.layerGroup().addTo(local);
  const drawLabels=()=>{
    labels.clearLayers();
    const points=[];
    const zoom=map.getZoom();
    const names=[...(zoom>=16?data.namedPlaces:[]),...data.streets];
    for(const [name,coords] of names){
      const p=map.latLngToContainerPoint(coords), size=map.getSize();
      if(p.x<35 || p.y<60 || p.x>size.x-35 || p.y>size.y-30) continue;
      if(points.some(other=>Math.abs(p.x-other.x)<125 && Math.abs(p.y-other.y)<20)) continue;
      points.push(p);
      L.tooltip({permanent:true,direction:'center',interactive:false,className:'street-name'}).setLatLng(coords).setContent(make('span',name)).addTo(labels);
    }
  };
  local.on('add',()=>{map.on('moveend resize',drawLabels);drawLabels();});
  local.on('remove',()=>map.off('moveend resize',drawLabels));
  local.on('add',()=>map.attributionControl.addAttribution(attribution));
  local.on('remove',()=>map.attributionControl.removeAttribution(attribution));
  return local;
}

function setupBasemap(map, online) {
  const toggle=document.getElementById('base-map');
  let local, localRequest, receivedTile=false, tileFailed=false;

  async function switchMap(){
    if(toggle.value==='local'){
      try {
        localRequest ??= buildLocalBasemap(map);
        local=await localRequest;
      } catch {
        localRequest=undefined;
        toggle.value='online';
        return;
      }
      if(toggle.value!=='local') return;
      map.removeLayer(online);
      local.addTo(map);
      map.getContainer().classList.add('local-cartography');
    } else {
      if(local) map.removeLayer(local);
      online.addTo(map);
      map.getContainer().classList.remove('local-cartography');
    }
  }

  online.on('loading',()=>{receivedTile=false;tileFailed=false;});
  online.on('tileload',()=>{receivedTile=true;});
  online.on('tileerror',()=>{tileFailed=true;});
  online.on('load',()=>{
    if(toggle.value==='online' && tileFailed && !receivedTile &&
      !online.getContainer().querySelector('.leaflet-tile-loaded')){
      toggle.value='local';
      switchMap();
    }
  });
  toggle.value='online';
  toggle.addEventListener('change',switchMap);
  document.getElementById('base-map-options').hidden=false;
  online.addTo(map);

  let retryTimer=null;
  return ()=>{
    if(retryTimer!==null||!map.hasLayer(online))return;
    retryTimer=setTimeout(()=>{
      retryTimer=null;
      if(document.hidden||!map.hasLayer(online))return;
      const view=map.getContainer().getBoundingClientRect();
      const tiles=Array.from(online.getContainer()?.querySelectorAll('img.leaflet-tile')||[]).filter(tile=>{
        const rect=tile.getBoundingClientRect();
        return rect.left<view.right&&rect.right>view.left&&rect.top<view.bottom&&rect.bottom>view.top;
      });
      if(!tiles.length||tiles.some(tile=>!tile.classList.contains('leaflet-tile-loaded')))online.redraw();
    },1800);
  };
}
