"use strict";
window.SollerMobility = function(api) {
  const el = id => document.getElementById(id);
  const form = el("mobilityEditor"), picker = el("mobilityNotice");
  if (!form || !picker) return () => {};
  const field = name => form.elements.namedItem(name);
  const listStatus = el("mobilityListStatus"), saveStatus = el("mobilitySaveStatus");
  const save = el("mobilitySave"), reload = el("mobilityReload"), check = el("mobilityCheck");
  let data, rows = [], ready = false, run = null, busy = false;
  const search = s => s.normalize("NFD").replace(/\p{Diacritic}/gu,"").toLowerCase();
  function pick() {
    const row = rows.find(r=>r.id===picker.value);
    const correction = row && data.corrections[row.id];
    el("mobilityDetails").textContent = row ? [row.stateLabel,correction?.end===null?"Sin fecha de fin":"",row.date,row.hours,row.duration,...(row.errors||[])].filter(Boolean).join(" · ") : "";
    for (const key of ["geometry","title","description","notice_type","start","start_time","end","end_time"]) field(key).value = "";
    const geometry = correction?.geometry || (!row?.approximate && row?.geometry);
    field("geometry").placeholder = geometry ? geometry.map(p=>p.join(", ")).join("; ") : "latitud,longitud; latitud,longitud";
    field("title").placeholder = correction?.title || row?.street || "";
    field("description").placeholder = correction?.description || "";
    save.disabled = !row || busy;
  }
  function showRows() {
    const labels = {
      confirmed:"Publicado · ubicación confirmada",
      approximate:"Publicado · ubicación por revisar",
      unpublished:"Sin publicar · por revisar",
      expired:"Finalizado · fuera del mapa",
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
        expired ? "expired" : notice ? (notice.approximate ? "approximate" : "confirmed") : "unpublished";
      return { ...row, state, stateLabel:labels[state] };
    });
    const counts = {confirmed:0,approximate:0,unpublished:0,expired:0,hidden:0};
    for(const row of entries) counts[row.state]++;
    listStatus.textContent = [
      counts.confirmed+" publicados con ubicación confirmada",
      counts.approximate+" publicados con ubicación por revisar",
      counts.unpublished+" sin publicar, por revisar",
      counts.expired ? counts.expired+" finalizados" : "",
      counts.hidden ? counts.hidden+" ocultos" : ""
    ].filter(Boolean).join(" · ");
    const filter = el("mobilityFilter").value, q = search(el("mobilityQuery").value.trim());
    const selected = picker.value;
    rows = entries.filter(row=>search(row.street+" "+row.id).includes(q) &&
      (filter==="all" || filter===row.state));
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
  async function verify() {
    if (!run) return;
    check.disabled = true;
    try {
      const result = await api("/api/mobility?run="+encodeURIComponent(run));
      if (result.status!=="completed") {
        saveStatus.textContent = "El cambio está en cola o en proceso.";
        return;
      }
      run = null;
      busy = false;
      check.hidden = true;
      save.disabled = !picker.value;
      if (result.conclusion==="success") {
        saveStatus.textContent = "Cambio publicado.";
        await load();
      } else {
        saveStatus.textContent = "No se confirmó la publicación. Comprueba la lista antes de volver a guardar.";
      }
    } catch (error) { saveStatus.textContent = error.message; }
    finally { check.disabled = false; }
  }
  picker.addEventListener("change",pick);
  el("mobilityFilter").addEventListener("change",showRows);
  el("mobilityQuery").addEventListener("input",showRows);
  field("action").addEventListener("change",()=>{el("mobilityFields").hidden=field("action").value!=="editar";});
  reload.addEventListener("click",load);
  check.addEventListener("click",verify);
  form.addEventListener("submit",async e=>{
    e.preventDefault();
    const id=picker.value, action=field("action").value;
    if (!id || busy) return;
    const body={ notice_id:id, action };
    if (action==="editar") {
      for(const key of ["geometry","title","description","notice_type"]){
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
    busy=true; save.disabled=true; saveStatus.textContent="Enviando el cambio…";
    try {
      const result=await api("/api/mobility",{method:"POST",body:JSON.stringify(body)});
      run=result.run;
      saveStatus.textContent=run ? "Cambio en cola. Pulsa «Comprobar publicación» para ver el resultado." :
        "Cambio en cola. Actualiza la lista en unos minutos para comprobarlo.";
      check.hidden=!run;
      if (run) setTimeout(()=>{if(run===result.run && !check.disabled) verify();},5000);
    } catch (error) { saveStatus.textContent=error.message; }
    finally { if(!run){busy=false;save.disabled=!picker.value;} }
  });
  return ()=>{if (!ready) load();};
};
