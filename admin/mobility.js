"use strict";
window.SollerMobility = function(api) {
  const el = id => document.getElementById(id);
  const form = el("mobilityEditor"), picker = el("mobilityNotice");
  if (!form || !picker) return () => {};
  const field = name => form.elements.namedItem(name);
  const listStatus = el("mobilityListStatus"), saveStatus = el("mobilitySaveStatus");
  const save = el("mobilitySave"), reload = el("mobilityReload"), check = el("mobilityCheck");
  const publish=el("mobilityPublish"), discard=el("mobilityDiscard");
  const storageKey="soller-ara-mobility-queue-v1";
  let data, rows=[], ready=false, busy=false, state={pending:[],flight:null};
  try { const saved=JSON.parse(localStorage.getItem(storageKey)||"null"); if(saved && Array.isArray(saved.pending)) state=saved; } catch {}
  let timer;
  const refreshMap=el("mobilityRefreshMap"), refreshStatus=el("mobilityRefreshStatus");
  let dirty=false;
  form.addEventListener("input",()=>{dirty=true;queueView();});
  function persist(){try{localStorage.setItem(storageKey,JSON.stringify(state));}catch{saveStatus.textContent="No se ha podido guardar la cola en este dispositivo.";} }
  function queueView(){
    const flight=state.flight;
    el("mobilityQueue").textContent=state.pending.length+" pendientes"+(flight?" · "+flight.changes.length+" en publicación":"");
    el("mobilityPending").replaceChildren(...state.pending.map(change=>{
      const li=document.createElement("li");li.textContent=(change.label||change.notice_id)+" · "+change.action;return li;
    }));
    refreshMap.disabled=!ready||busy||!!flight;
    if(flight?.refresh) refreshStatus.textContent=flight.run?"Actualización del mapa en curso…":"Actualización enviada; pendiente de referencia.";
    publish.disabled=busy||!!flight||!state.pending.length;
    discard.disabled=!state.pending.some(c=>c.notice_id===picker.value);
    el("mobilityUrgent").disabled=busy||!!flight||discard.disabled;
    const force=el("mobilityForce"), row=rows.find(r=>r.id===picker.value);
    force.textContent=data?.corrections?.[picker.value]?.forced?"Desactivar publicación forzada":"Forzar publicación";
    force.disabled=busy||!!flight||!row||dirty||!discard.disabled||row.state==="hidden";
    el("mobilityRecover").hidden=!flight||!!flight.run||busy;
    check.hidden=!flight?.run;
    save.disabled=!picker.value;
  }
  function retryLater(){clearTimeout(timer); if(state.flight?.run) timer=setTimeout(verify,10000);}

  const search = s => s.normalize("NFD").replace(/\p{Diacritic}/gu,"").toLowerCase();
  function pick() {
    dirty=false;
    const row = rows.find(r=>r.id===picker.value);
    const correction = row && data.corrections[row.id];
    el("mobilityDetails").textContent = row ? [row.stateLabel,row.withoutExpiry?"Sin fecha de caducidad":"",...(row.errors||[])].filter(Boolean).join(" · ") : "";
    el("mobilityOfficial").textContent = row ? [["Carrer",row.street],["Des de",row.from_],["Fins",row.to],["Tipus",row.sourceType||row.types?.join(", ")],["Observacions",row.sourceObservations ?? "Pendiente de nueva importación"],["Data inici",row.date],["Horari",row.hours],["Temps durada",row.duration]].map(([k,v])=>k+": "+(v||"—")).join("\n") : "";
    for (const key of ["geometry","title","description","observations","notice_type","start","start_time","end","end_time"]) field(key).value = "";
    const geometry = correction?.geometry || (!row?.approximate && row?.geometry);
    field("geometry").placeholder = geometry ? geometry.map(p=>p.join(", ")).join("; ") : "latitud,longitud; latitud,longitud";
    field("title").placeholder = correction?.title || row?.street || "";
    field("description").placeholder = correction?.description || "";
    field("observations").placeholder = row?.observations || "";
    const queued=state.pending.filter(c=>c.notice_id===picker.value).at(-1);
    field("action").value=["editar","ocultar","restaurar"].includes(queued?.action)?queued.action:"editar";
    el("mobilityFields").hidden=field("action").value!=="editar";
    if(queued?.action==="editar") {for(const k of ["geometry","title","description","observations","notice_type"]) field(k).value=queued[k]||""; for(const k of ["start","end"]){const v=queued[k];if(v&&v!=="sin-fecha"){field(k).value=v.slice(0,10);field(k+"_time").value=v.includes("T")?v.slice(11,16):"";}}}
    queueView();
  }
  function showRows() {
    const labels = {
      confirmed:"Publicado · ubicación confirmada",
      approximate:"Publicado · ubicación por revisar",
      unpublished:"Sin publicar · por revisar",
      expired:"Finalizado · fuera del mapa",
      forced:"Publicado manualmente · por verificar",
      hidden:"Oculto"
    };
    const published = new Map(data.notices.map(r=>[r.id,r]));
    const all = new Map(data.notices.map(r=>[r.id,r]));
    for (const row of data.review) all.set(row.id,{ ...all.get(row.id), ...row });
    for (const [id,c] of Object.entries(data.corrections)) {
      if (c.hidden && !all.has(id)) all.set(id,{id, street:c.title || "Aviso oculto ("+id+")"});
    }
    const now = Date.now();
    const entries = [...all.values()].map(row=>{
      const notice = published.get(row.id);
      const expired = notice?.intervals?.length && notice.intervals.every(([,end])=>end!==null && Date.parse(end)<=now);
      const state = data.corrections[row.id]?.hidden ? "hidden" :
        expired ? "expired" : notice ? (notice.forced ? "forced" : notice.approximate ? "approximate" : "confirmed") : "unpublished";
      const withoutExpiry = Boolean(notice && state!=="hidden" &&
        (notice.uncertainTiming || notice.intervals?.some(([,end])=>end===null)));
      return { ...row, state, stateLabel:labels[state], withoutExpiry };
    });
    const counts = {confirmed:0,approximate:0,unpublished:0,expired:0,hidden:0,forced:0};
    for(const row of entries) counts[row.state]++;
    listStatus.textContent = [
      counts.confirmed+" publicados con ubicación confirmada",
      counts.approximate+" publicados con ubicación por revisar",
      counts.unpublished+" sin publicar, por revisar",
      counts.expired ? counts.expired+" finalizados" : "",
      counts.hidden ? counts.hidden+" ocultos" : "",
      counts.forced ? counts.forced+" publicados manualmente" : "",
      entries.filter(row=>row.withoutExpiry).length+" publicados sin fecha de caducidad"
    ].filter(Boolean).join(" · ");
    const filter = el("mobilityFilter").value, q = search(el("mobilityQuery").value.trim());
    const selected = picker.value;
    rows = entries.filter(row=>search(row.street+" "+row.id).includes(q) &&
      (filter==="all" || (filter==="without-expiry" ? row.withoutExpiry : filter===row.state)));
    rows.sort((a,b)=>a.street.localeCompare(b.street,"ca") || (a.date||"").localeCompare(b.date||""));
    picker.replaceChildren(new Option(rows.length?"Selecciona un aviso":"No hay avisos en esta categoría",""),...rows.map(row=>
      new Option(row.street+(row.date?" · "+row.date:"")+" · "+row.stateLabel,row.id)));
    if (rows.some(r=>r.id===selected)) picker.value=selected;
    pick();
  }
  async function load() {
    if (reload.disabled) return;
    reload.disabled = true;
    listStatus.textContent = "Cargando avisos…";
    try {
      data = await api("/api/mobility");
      ready = true;
      form.hidden = false;
      showRows();
    } catch (error) {
      listStatus.textContent = error.message==="Ruta no encontrada." ? "El editor aún no está activo en producción." : error.message;
    } finally { reload.disabled = false; }
  }
  async function verify(){
    const flight=state.flight;
    if(!flight?.run||check.disabled)return;
    check.disabled=true;
    try{
      const result=await api("/api/mobility?run="+encodeURIComponent(flight.run));
      const status=flight.refresh?refreshStatus:saveStatus;
      if(result.status!=="completed"){status.textContent="Publicación en cola o en proceso. Puedes seguir editando.";return;}
      if(result.conclusion!=="success"){
        state.pending=[...flight.changes,...state.pending];
        status.textContent=flight.refresh?"No se confirmó la actualización del mapa. Puedes reintentarlo.":"No se confirmó la publicación. Revisa los cambios pendientes antes de reenviar.";
      } else status.textContent=flight.refresh?"Mapa actualizado y publicado.":"Publicación confirmada.";
      state.flight=null;persist();queueView();if(!dirty)await load();
    }catch(error){(flight.refresh?refreshStatus:saveStatus).textContent=error.message;}
    finally{check.disabled=false;queueView();retryLater();}
  }
  async function dispatch(changes, individual=false){
    if(busy||state.flight||!changes.length)return;
    if(individual&&changes[0].observations){individual=false;}
    busy=true;
    // Reserve the snapshot before making a request; edits made while waiting remain separate.
    state.pending=state.pending.filter(c=>!changes.includes(c));
    state.flight={changes,run:null};persist();queueView();
    saveStatus.textContent="Enviando cambios…";
    try{
      const payload=changes.map(({label,...body})=>body);
      const result=await api("/api/mobility",{method:"POST",body:JSON.stringify(individual?payload[0]:{action:"lote",changes:payload})});
      state.flight.run=result.run||null;
      saveStatus.textContent=result.run?"Publicación en proceso. Puedes seguir editando.":"Envío aceptado sin referencia. Comprueba la lista antes de continuar.";
      persist();
    }catch(error){
      state.pending=[...changes,...state.pending];state.flight=null;persist();
      saveStatus.textContent=error.message+" · Los cambios siguen pendientes.";
    }finally{busy=false;queueView();retryLater();}
  }
  refreshMap.addEventListener("click",async()=>{
    if(!ready||busy||state.flight)return;
    busy=true;state.flight={changes:[],run:null,refresh:true};persist();queueView();
    refreshStatus.textContent="Solicitando actualización del listado oficial…";
    try{
      const result=await api("/api/mobility",{method:"POST",body:JSON.stringify({action:"actualizar"})});
      state.flight.run=result.run||null;
      persist();
      refreshStatus.textContent=result.run?"Actualización en curso. Puedes seguir editando.":"Solicitud aceptada sin referencia. Comprueba el mapa antes de reintentar.";
    }catch(error){state.flight=null;persist();refreshStatus.textContent=error.message;}
    finally{busy=false;queueView();retryLater();}
  });
  publish.addEventListener("click",()=>dispatch(state.pending.slice(0,20)));
  el("mobilityForce").addEventListener("click",()=>{
    const row=rows.find(r=>r.id===picker.value); if(!row||el("mobilityForce").disabled)return;
    const undo=!!data.corrections[row.id]?.forced;
    if(!confirm(undo?"¿Volver a la validación normal?":"¿Publicar los datos existentes de "+row.street+"? Si falta la ubicación, solo aparecerá en el listado; si falta la vigencia, se indicará que no está confirmada."))return;
    const change={notice_id:row.id,action:undo?"desforzar":"forzar",label:row.street};
    dispatch([change],true);
  });
  el("mobilityUrgent").addEventListener("click",()=>{const c=state.pending.find(c=>c.notice_id===picker.value);if(c)dispatch([c],true);});
  el("mobilityRecover").addEventListener("click",()=>{if(state.flight&&!state.flight.run&&confirm("Comprueba primero si el envío anterior se ha publicado. ¿Recuperar los cambios como pendientes?")){state.pending=[...state.flight.changes,...state.pending];state.flight=null;persist();queueView();}});
  discard.addEventListener("click",()=>{state.pending=state.pending.filter(c=>c.notice_id!==picker.value);persist();pick();});
  picker.addEventListener("change",pick);
  el("mobilityFilter").addEventListener("change",showRows);
  el("mobilityQuery").addEventListener("input",showRows);
  field("action").addEventListener("change",()=>{el("mobilityFields").hidden=field("action").value!=="editar";});
  reload.addEventListener("click",load);
  check.addEventListener("click",verify);
  form.addEventListener("submit",async e=>{
    e.preventDefault();
    const id=picker.value, action=field("action").value;
    if (!id) return;
    const body={ notice_id:id, action };
    if (action==="editar") {
      for(const key of ["geometry","title","description","observations","notice_type"]){
        const value=field(key).value.trim();
        if(value) body[key]=value.replace(/\s*\n\s*/g,"");
      }
      for (const [key,label] of [["start","inicio"],["end","fin"]]){
        const date=field(key).value, time=field(key+"_time").value;
        if(time && !date){
          saveStatus.textContent="Si indicas la hora de "+label+", rellena también su fecha.";
          return;
        }
        if(date) body[key]=date+(time?"T"+time:"");
      }
      if(Object.keys(body).length===2){
        saveStatus.textContent="No has rellenado ningún campo. Añade, por ejemplo, unas coordenadas, un título o una fecha de inicio.";
        return;
      }
      if(body.end && !body.start){
        saveStatus.textContent="Para fijar una fecha de fin, rellena también la fecha de inicio.";
        return;
      }
      if(body.start && body.end && (body.end.includes("T")
        ? body.end<=(body.start.includes("T")?body.start:body.start+"T00:00")
        : body.end<body.start.slice(0,10))){
        saveStatus.textContent="La fecha de fin debe ser posterior a la de inicio.";
        return;
      }
      // The deployed Worker forwards date edits as a pair; use an explicit value for an open end.
      if(body.start && !body.end) body.end="sin-fecha";
    }
    body.label=rows.find(r=>r.id===id)?.street||id;
    const previous=state.pending.findIndex(c=>c.notice_id===id);
    if(previous>=0)state.pending.splice(previous,1,body);else state.pending.push(body);
    dirty=false;persist();queueView();saveStatus.textContent="Cambio guardado en pendientes. Puedes editar otro aviso.";
  });
  return ()=>{if (!ready) {load();retryLater();}};
};
