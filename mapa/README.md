# Mapa de mobilitat de Sóller Ara

El mapa és independent de les publicacions i xarxes, i comparteix el desplegament de GitHub Pages. L'actualització consulta la font oficial de dilluns a divendres a les 15:00 (Europe/Madrid); el retràs depèn de GitHub Actions. La segona via és executar manualment el flux **Actualitzar el mapa de mobilitat** des de GitHub Actions. El navegador oculta els avisos acabats, també els caps de setmana. L'horari original es conserva; els intervals es calculen amb l'hora de Mallorca.

## Corregir avisos

Obre /mapa/revisio.html directament. És una pàgina de consulta no indexada i separada del mapa; els avisos pendents són públics i les entrades del formulari són locals. Selecciona un avís, copia el punt o els dos extrems amb latitud i longitud, afegeix aclariments i enganxa el text de correcció al xat de treball.

Les correccions autoritzades es mantenen a corrections.json, amb l'ID de revisió com a clau. Cada entrada pot incloure:
- geometry: llista de coordenades [latitud, longitud]; un punt o tots els vèrtexs d'un tram verificat.
- start i end: data i hora ISO 8601 amb fus horari. Només per a un interval continu verificat.
- types: llista de closure, parking, works, occupation, other.
- hidden: true per retirar un avís concret.

Si canvia la fila original, l'identificador canvia i es revisa de nou. Els portals no cartografiats, els trams amb extrems ambigus i les vigències sense data resolta s'ometen del mapa. Les observacions lliures poden contenir matrícules i altres dades alienes a l'avís: es consulten al web oficial i no es republicen.

Per actualitzar les dades amb una còpia local de l'HTML, executa python3 scripts/update_mobility.py fitxer.html. Cada consulta correcta substitueix la llista anterior sencera: si la Policia retira un avís, deixa d'aparèixer encara que el termini no hagi acabat o tengui una correcció manual. Una taula oficial completa amb capçalera i sense avisos buida el mapa. Si falla la consulta o la taula és incompleta, es conserva la darrera còpia correcta.

## Crèdits

Font d'avisos: [Policia Local de Sóller](https://www.policialocaldesoller.com/OCUPACIOVIAPUBLICA/LlistatOcupacioPublic.php).

Cartografia i directori de carrers: © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright), ODbL. El directori es pot reconstruir amb scripts/build_mobility_catalogue.py, passant extractes XML del nucli de Sóller (2.697,39.759,2.727,39.780) i del Port (2.675,39.784,2.712,39.810). Leaflet es distribueix amb la llicència a vendor/leaflet/LICENSE. © Sóller Ara 2026.
