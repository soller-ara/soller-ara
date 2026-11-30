# Mapa de mobilitat de Sóller Ara

El mapa és independent de les publicacions i xarxes, i comparteix el desplegament de GitHub Pages. L'actualització consulta la font oficial de dilluns a divendres a les 15:00 (Europe/Madrid); el retràs depèn de GitHub Actions. La segona via és executar manualment el flux **Actualitzar el mapa de mobilitat** des de GitHub Actions. El navegador oculta els avisos acabats, també els caps de setmana. L'horari original es conserva; els intervals es calculen amb l'hora de Mallorca.

## Corregir avisos

El web públic només permet consultar. La llista de revisió és a review.json al repositori; com que el repositori és públic, es pot llegir. A Administració → Mapa de movilidad, copia l’ID de l’avís i obre «Editar una señal». Només la sessió del compte propietari de GitHub pot executar-hi canvis. No es despleguen cap formulari de revisió ni fitxers de correcció a GitHub Pages.

Les correccions autoritzades es mantenen a corrections.json, amb l'ID de revisió com a clau. Cada entrada pot incloure:
- geometry: llista de coordenades [latitud, longitud]; un punt o tots els vèrtexs d'un tram verificat.
- start i end: data ISO 8601, amb hora opcional, per a un interval continu verificat. Sense hora de fi, el darrer dia s’inclou sencer; end és null si no hi ha data de fi. L’avís només es manté mentre consti al llistat oficial.
- types: llista de closure, parking, works, occupation, other.
- title i description: textos públics redactats per Administració.
- hidden: true per retirar un avís concret.

Si canvia la fila original, l'identificador canvia i es revisa de nou. Si es confirma el carrer i la vigència, però no el tram, es mostra un punt aproximat al centre del carrer i l’avís queda pendent de corregir. Quan el carrer o les dates no són clars, l’avís queda fora del mapa. Les observacions lliures poden contenir matrícules i altres dades alienes a l'avís: es consulten al web oficial i no es republicen.

Quan la font indica explícitament «fi d’obres» o «final d’obres» i l’horari és clar, l’avís es pot publicar sense data de fi. Es respecta l’horari diari de la font i es retira l’avís quan desapareix del llistat oficial. Una durada buida o ambigua encara requereix revisió.

Si les dates són clares però la font no indica l’horari, es publica la vigència per dies i es mostra «Horari no indicat». Un horari escrit que no es pot interpretar es deixa en revisió.

Per actualitzar les dades amb una còpia local de l'HTML, executa python3 scripts/update_mobility.py fitxer.html. Cada consulta correcta substitueix la llista anterior sencera: si la Policia retira un avís, deixa d'aparèixer encara que el termini no hagi acabat o tengui una correcció manual. Una taula oficial completa amb capçalera i sense avisos buida el mapa. Si falla la consulta o la taula és incompleta, es conserva la darrera còpia correcta.

## Crèdits

Font d'avisos: [Policia Local de Sóller](https://www.policialocaldesoller.com/OCUPACIOVIAPUBLICA/LlistatOcupacioPublic.php).

Cartografia i directori de carrers: © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright), ODbL. El directori es pot reconstruir amb scripts/build_mobility_catalogue.py, passant extractes XML del nucli de Sóller (2.697,39.759,2.727,39.780) i del Port (2.675,39.784,2.712,39.810). Leaflet es distribueix amb la llicència a vendor/leaflet/LICENSE. © Sóller Ara 2026.

El mapa obre amb la capa general d’OpenStreetMap. Si la capa no es pot carregar, s’utilitza la cartografia local de Sóller i el Port, també disponible al selector de la informació del mapa. Les dades vectorials locals es distribueixen a cartografia.json.gz sota ODbL.
