'use strict';
const byId=id=>document.getElementById(id);
let selected;
function place(value) {
  if (!value.trim()) return '';
  const match=value.trim().match(/^(-?\d+(?:\.\d+)?)[,\s]+(-?\d+(?:\.\d+)?)$/);
  if (!match) throw new Error('Escriu les coordenades com a latitud, longitud, amb punt decimal.');
  const lat=Number(match[1]), lon=Number(match[2]);
  if(lat<39.735||lat>39.831||lon<2.645||lon>2.775) throw new Error('El punt cau fora de la zona de Sóller. Revisa les coordenades.');
  return lat+', '+lon;
}
byId('review-form').addEventListener('submit',event=>{
  event.preventDefault();
  byId('output').hidden=true;
  if (!selected) return;
  try {
    const one=place(byId('first').value), two=place(byId('second').value), detail=byId('details').value.trim();
    if(two&&!one) throw new Error('Introdueix també el primer extrem.');
    if(!one&&!two&&!detail) throw new Error('Indica una ubicació o un aclariment.');
    byId('review-text').value=[
      'Correcció · Mapa de mobilitat de Sóller Ara',
      'ID: '+selected.id, 'Avís: '+selected.street+' · '+selected.date,
      'Tram original: '+selected.from_+' → '+selected.to,
      one&&'Primer punt: '+one, two&&'Segon extrem: '+two, detail&&'Aclariment: '+detail
    ].filter(Boolean).join('\n');
    byId('output').hidden=false;
    byId('review-message').textContent='Text preparat per copiar.';
  } catch(err) { byId('review-message').textContent=err.message; }
});
byId('copy').addEventListener('click',async()=>{
  try{await navigator.clipboard.writeText(byId('review-text').value);byId('review-message').textContent='Text copiat. Enganxa’l al xat.';}
  catch{byId('review-text').select();byId('review-message').textContent='El text està seleccionat; copia’l manualment.';}
});
fetch('review.json',{cache:'no-cache'}).then(res=>{
  if(!res.ok) throw new Error();
  return res.json();
}).then(items=>{
  byId('review-status').textContent=items.length?items.length+' avisos pendents de revisar.':'No hi ha avisos pendents.';
  for(const row of items){
    const li=document.createElement('li'), button=document.createElement('button');
    button.className='secondary';
    button.textContent=row.street+' · '+row.date+' · '+row.errors.join(' / ');
    button.addEventListener('click',()=>{
      selected=row;byId('selected').hidden=false;byId('review-form').reset();byId('output').hidden=true;byId('review-message').textContent='';
      byId('selected-title').textContent=row.street+' · '+row.date;
      byId('selected-details').textContent=[row.from_+' → '+row.to,row.hours,row.duration,...row.errors].join(' · ');
      byId('selected-title').focus();
    });
    li.append(button);byId('reviews').append(li);
  }
}).catch(()=>{byId('review-status').textContent='No s’ha pogut carregar la llista de revisió.';});
