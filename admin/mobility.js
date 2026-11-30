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
    el("mobilityDetails").textContent = row ? [row.date,row.hours,row.duration,...(row.errors||[])].filter(Boolean).join(" · ") : "";
    for (const key of ["geometry","title","description","notice_type","start","end"]) field(key).value = "";
    const correction = row && data.corrections[row.id];
    const geometry = correction?.geometry || (!row?.approximate && row?.geometry);
    field("geometry").placeholder = geometry ? geometry.map(p=>p.join(", ")).join("; ") : "latitud,longitud; latitud,longitud";
    field("title").placeholder = correction?.title || row?.street || "";
    field("description").placeholder = correction?.description || "";
    save.disabled = !row || busy;
  }
  function showRows() {
    const published = new Set(data.notices.map(r=>r.id));
    const needsReview = new Set(data.review.map(r=>r.id));
    const all = new Map([...data.notices,...data.review].map(r=>[r.id,r]));
    for (const [id,c] of Object.entries(data.corrections)) {
      if (c.hidden && !all.has(id)) all.set(id,{id, street:c.title || "Aviso oculto ("+id+")"});
    }
    const filter = el("mobilityFilter").value, q = search(el("mobilityQuery").value.trim());
    const selected = picker.value;
    rows = [...all.values()].filter(row=>search(row.street+" "+row.id).includes(q) &&
      (filter==="all" || (filter==="published" && published.has(row.id)) ||
      (filter==="review" && needsReview.has(row.id)) || (filter==="hidden" && data.corrections[row.id]?.hidden)));
    rows.sort((a,b)=>a.street.localeCompare(b.street,"ca") || (a.date||"").localeCompare(b.date||""));
    picker.replaceChildren(new Option("Selecciona un aviso",""),...rows.map(row=>
      new Option(row.street+(row.date?" · "+row.date:"")+(data.corrections[row.id]?.hidden?" · Oculto":needsReview.has(row.id)?" · Por revisar":""),row.id)));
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
      listStatus.textContent = data.notices.length+" publicados · "+data.review.length+" pendientes de revisión";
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
      for(const key of ["geometry","title","description","notice_type","start","end"]){
        const value=field(key).value.trim();
        if(value) body[key]=value.replace(/\s*\n\s*/g,"");
      }
      if(Object.keys(body).length===2 || Boolean(body.start)!==Boolean(body.end)){
        saveStatus.textContent="Indica un cambio y, si modificas la vigencia, completa inicio y fin.";
        return;
      }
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
