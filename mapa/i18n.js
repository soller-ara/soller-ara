'use strict';
const keys = 'mobility language title lead share geoQuestion allow skip search placeholder filters period all active upcoming notices recenter source disclaimer copied geoFail locationName loadFail noNotices updated coverage closure parking works occupation other schedule range official stale shareFail'.split(' ');
const text = {
ca:['Mobilitat','Idioma','Mapa de mobilitat','Talls, reserves d’estacionament, obres i ocupacions de la via pública.','Comparteix el mapa','Vols veure la teva ubicació?','Activa la ubicació','Continua sense ubicació','Cerca un carrer','Carrer, plaça…','Tipus d’avís','Quan','Vigents i pròxims','Actius ara','Pròximament','Avisos al mapa','Centra la meva posició','Font dels avisos:','Aquest mapa és orientatiu. Consulta el llistat oficial i, quan siguis al lloc afectat, consulta els plafons informatius i respecta la senyalització.','Enllaç copiat.','No hem pogut obtenir la ubicació. Si l’has bloquejada, revisa els permisos del navegador.','La teva ubicació','No s’han pogut carregar totes les dades. Consulta el llistat oficial.','No hi ha avisos al mapa per a aquesta selecció.','Darrera comprovació:','Avisos pendents de verificar que no es mostren al mapa:','Direcció prohibida','Estacionament prohibit','Obres','Ocupació de la via','Altres','Horari publicat','Tram','Consulta el llistat oficial','La comprovació pot estar endarrerida. Consulta el llistat oficial.','Pots copiar l’adreça de la barra del navegador.'],
es:['Movilidad','Idioma','Mapa de movilidad','Cortes, reservas de estacionamiento, obras y ocupaciones de la vía pública.','Compartir el mapa','¿Quieres ver tu ubicación?','Activar ubicación','Continuar sin ubicación','Buscar una calle','Calle, plaza…','Tipo de aviso','Cuándo','Vigentes y próximos','Activos ahora','Próximamente','Avisos en el mapa','Centrar mi posición','Fuente de los avisos:','Este mapa es orientativo. Consulta el listado oficial y, cuando estés en el lugar afectado, consulta los paneles informativos y respeta la señalización.','Enlace copiado.','No se ha podido obtener tu ubicación. Si la has bloqueado, revisa los permisos del navegador.','Tu ubicación','No se han podido cargar todos los datos. Consulta el listado oficial.','No hay avisos en el mapa para esta selección.','Última comprobación:','Avisos pendientes de verificar que no se muestran en el mapa:','Dirección prohibida','Estacionamiento prohibido','Obras','Ocupación de la vía','Otros','Horario publicado','Tramo','Consultar el listado oficial','La comprobación puede llevar retraso. Consulta el listado oficial.','Puedes copiar la dirección de la barra del navegador.'],
en:['Mobility','Language','Traffic notices map','Street closures, parking restrictions, roadworks and use of public space.','Share map','Would you like to see your location?','Enable location','Continue without location','Find a street','Street, square…','Notice type','When','Current and upcoming','Active now','Upcoming','Notices on the map','Centre on my location','Notice source:','This map is for guidance. Check the official list and, when on site, check the information boards and follow the signs.','Link copied.','We could not get your location. If you blocked access, check your browser permissions.','Your location','Some data could not be loaded. Check the official list.','No notices on the map for this selection.','Last checked:','Notices awaiting verification and omitted from the map:','No entry','No parking','Roadworks','Public space occupation','Other','Published hours','Section','Check the official list','The latest check may be delayed. Check the official list.','You can copy the address from your browser.'],
de:['Verkehr','Sprache','Verkehrskarte','Sperrungen, Parkverbote, Bauarbeiten und Nutzung öffentlicher Verkehrsflächen.','Karte teilen','Möchtest du deinen Standort sehen?','Standort aktivieren','Ohne Standort fortfahren','Straße suchen','Straße, Platz…','Art des Hinweises','Wann','Aktuell und geplant','Jetzt aktiv','Geplant','Hinweise auf der Karte','Auf meinen Standort zentrieren','Quelle der Hinweise:','Diese Karte dient der Orientierung. Prüfe die offizielle Liste und beachte vor Ort die Informationstafeln und die Beschilderung.','Link kopiert.','Dein Standort konnte nicht ermittelt werden. Prüfe die Berechtigungen deines Browsers.','Dein Standort','Einige Daten konnten nicht geladen werden. Prüfe die offizielle Liste.','Keine Hinweise auf der Karte für diese Auswahl.','Zuletzt geprüft:','Noch nicht geprüfte Hinweise, die nicht auf der Karte angezeigt werden:','Einfahrt verboten','Parkverbot','Bauarbeiten','Nutzung der Verkehrsfläche','Sonstiges','Veröffentlichte Zeiten','Abschnitt','Offizielle Liste öffnen','Die Aktualisierung kann verspätet sein. Prüfe die offizielle Liste.','Du kannst die Adresse aus dem Browser kopieren.'],
fr:['Mobilité','Langue','Carte de mobilité','Routes fermées, restrictions de stationnement, travaux et occupations de la voie publique.','Partager la carte','Souhaitez-vous voir votre position ?','Activer la localisation','Continuer sans localisation','Rechercher une rue','Rue, place…','Type d’avis','Quand','En cours et à venir','Actifs maintenant','À venir','Avis sur la carte','Recentrer sur ma position','Source des avis :','Cette carte est indicative. Consultez la liste officielle et, sur place, consultez les panneaux d’information et respectez la signalisation.','Lien copié.','Impossible de vous localiser. Si vous avez bloqué l’accès, vérifiez les autorisations de votre navigateur.','Votre position','Certaines données n’ont pas pu être chargées. Consultez la liste officielle.','Aucun avis sur la carte pour cette sélection.','Dernière vérification :','Avis en attente de vérification non affichés sur la carte :','Sens interdit','Stationnement interdit','Travaux','Occupation de la voie','Autres','Horaires publiés','Tronçon','Consulter la liste officielle','La vérification peut être en retard. Consultez la liste officielle.','Vous pouvez copier l’adresse depuis le navigateur.']
};
const messages = Object.fromEntries(Object.entries(text).map(([locale, values]) => [locale,Object.fromEntries(keys.map((key,i) => [key,values[i]]))]));

Object.entries({ca:'Mapa orientatiu',es:'Mapa orientativo',en:'Map for guidance',de:'Karte zur Orientierung',fr:'Carte indicative'}).forEach(([locale,label])=>{messages[locale].guidance=label;});

Object.entries({
ca:['Punt aproximat','Avisos pendents de revisar:'],
es:['Punto aproximado','Avisos pendientes de revisión:'],
en:['Approximate point','Notices pending review:'],
de:['Ungefährer Punkt','Hinweise in Prüfung:'],
fr:['Point approximatif','Avis à vérifier :']
}).forEach(([locale,[approxShort,reviewCount]])=>Object.assign(messages[locale],{approxShort,approximate:approxShort,reviewCount}));

Object.entries({
ca:['Filtra per data','Esborra'],es:['Filtrar por fecha','Borrar'],en:['Filter by date','Clear'],
de:['Nach Datum filtern','Löschen'],fr:['Filtrer par date','Effacer']
}).forEach(([locale,[filterDate,clearDate]])=>Object.assign(messages[locale],{filterDate,clearDate}));

Object.entries({
ca:['Cartografia','Sóller i el Port'],es:['Cartografía','Sóller y el Port'],en:['Map layer','Sóller and the Port'],
de:['Kartenebene','Sóller und der Hafen'],fr:['Fond de carte','Sóller et son port']
}).forEach(([locale,[baseMap,localMap]])=>Object.assign(messages[locale],{baseMap,localMap}));

Object.entries({
ca:'Sense data de fi',es:'Sin fecha de fin',en:'No end date',
de:'Kein Enddatum',fr:'Sans date de fin'
}).forEach(([locale,label])=>{messages[locale].noEndDate=label;});

Object.entries({
ca:'Horari no indicat',es:'Horario no indicado',en:'Hours not specified',
de:'Keine Uhrzeiten angegeben',fr:'Horaires non précisés'
}).forEach(([locale,label])=>{messages[locale].noHours=label;});

Object.entries({ca:['Observacions','Durada oficial'],es:['Observaciones','Duración oficial'],en:['Observations','Official duration'],de:['Bemerkungen','Offizielle Dauer'],fr:['Observations','Durée officielle']}).forEach(([locale,[observations,duration]])=>Object.assign(messages[locale],{observations,duration}));

Object.entries({ca:'fi estimada',es:'fin estimado',en:'estimated end',de:'geschätztes Ende',fr:'fin estimée'}).forEach(([locale,label])=>{messages[locale].estimatedEnd=label;});

Object.entries({ca:['Vigència no confirmada','Avís publicat manualment. Consulta el llistat oficial.','Ubicació no confirmada','Data del llistat'],es:['Vigencia no confirmada','Aviso publicado manualmente. Consulta el listado oficial.','Ubicación no confirmada','Fecha del listado'],en:['Validity unconfirmed','Manually published notice. Check the official list.','Location unconfirmed','Source date'],de:['Gültigkeit unbestätigt','Manuell veröffentlichter Hinweis. Offizielle Liste prüfen.','Standort unbestätigt','Datum der Liste'],fr:['Validité non confirmée','Avis publié manuellement. Consultez la liste officielle.','Emplacement non confirmé','Date du registre']}).forEach(([locale,[unverified,forcedNotice,unknownLocation,sourceDate]])=>Object.assign(messages[locale],{unverified,forcedNotice,unknownLocation,sourceDate}));

Object.entries({
ca:['Consulta els avisos de mobilitat prop de la teva posició. També pots utilitzar el mapa sense compartir-la.','Compartir la ubicació és opcional.'],
es:['Consulta los avisos de movilidad cerca de tu posición. También puedes utilizar el mapa sin compartirla.','Compartir la ubicación es opcional.'],
en:['Check traffic notices near your position. You can also use the map without sharing it.','Sharing your location is optional.'],
de:['Sieh dir Verkehrshinweise in deiner Nähe an. Du kannst die Karte auch ohne Standortfreigabe nutzen.','Die Standortfreigabe ist freiwillig.'],
fr:['Consultez les avis de mobilité à proximité. Vous pouvez aussi utiliser la carte sans partager votre position.','Le partage de votre position est facultatif.']
}).forEach(([locale,[geoDescription,geoOptional]])=>Object.assign(messages[locale],{geoDescription,geoOptional}));

Object.entries({
ca:['Actualitza el mapa','Actualitzant el mapa…','Mapa actualitzat.','No s’ha pogut actualitzar el mapa. Es conserven les darreres dades disponibles.'],
es:['Actualizar mapa','Actualizando el mapa…','Mapa actualizado.','No se ha podido actualizar el mapa. Se conservan los últimos datos disponibles.'],
en:['Refresh map','Refreshing map…','Map refreshed.','Could not refresh the map. The last available data are retained.'],
de:['Karte aktualisieren','Karte wird aktualisiert…','Karte aktualisiert.','Die Karte konnte nicht aktualisiert werden. Die letzten verfügbaren Daten bleiben erhalten.'],
fr:['Actualiser la carte','Actualisation de la carte…','Carte actualisée.','Impossible d’actualiser la carte. Les dernières données disponibles sont conservées.']
}).forEach(([locale,[refreshMap,refreshingMap,mapRefreshed,refreshMapFail]])=>Object.assign(messages[locale],{refreshMap,refreshingMap,mapRefreshed,refreshMapFail}));

Object.entries({ca:'Tanca',es:'Cerrar',en:'Close',de:'Schließen',fr:'Fermer'}).forEach(([locale,label])=>{messages[locale].closeNotice=label;});

const installMessages = {
  ca: {
    installMap:'Instal·la el mapa', installHome:'Afegeix a l’inici',
    installTitle:'Instal·lació opcional',
    installIos:'Obre aquest mapa a Safari. Toca «Compartir» (si cal, obre primer el menú «…»), tria «Afegeix a la pantalla d’inici» i confirma amb «Afegeix».',
    installAndroid:'Obre el menú de Chrome (⋮) i toca «Instal·la l’aplicació».',
    installBrowser:'Obre el menú del navegador i tria «Instal·la l’aplicació» o «Instal·la el lloc com a aplicació».',
    installContinue:'També pots continuar fent servir el mapa al navegador.',
    installClose:'Tanca', installIosHint:'Safari · Compartir → Afegeix a la pantalla d’inici'
  },
  es: {
    installMap:'Instalar el mapa', installHome:'Añadir al inicio',
    installTitle:'Instalación opcional',
    installIos:'Abre este mapa en Safari. Pulsa «Compartir» (si hace falta, abre primero el menú «…»), elige «Añadir a pantalla de inicio» y confirma con «Añadir».',
    installAndroid:'Abre el menú de Chrome (⋮) y toca «Instalar aplicación».',
    installBrowser:'Abre el menú del navegador y elige «Instalar aplicación» o «Instalar sitio como aplicación».',
    installContinue:'También puedes seguir usando el mapa en el navegador.',
    installClose:'Cerrar', installIosHint:'Safari · Compartir → Añadir a pantalla de inicio'
  },
  en: {
    installMap:'Install map', installHome:'Add to Home Screen',
    installTitle:'Optional installation',
    installIos:'Open this map in Safari. Tap Share (open the “…” menu if needed), select “Add to Home Screen”, then tap “Add”.',
    installAndroid:'Open the Chrome menu (⋮) and tap “Install app”.',
    installBrowser:'Open your browser menu and choose “Install app” or “Install this site as an app”.',
    installContinue:'You can also keep using the map in your browser.',
    installClose:'Close', installIosHint:'Safari · Share → Add to Home Screen'
  },
  de: {
    installMap:'Karte installieren', installHome:'Zum Home-Bildschirm',
    installTitle:'Optionale Installation',
    installIos:'Öffne diese Karte in Safari. Tippe auf „Teilen“ (ggf. im Menü „…“), dann auf „Zum Home-Bildschirm“ und „Hinzufügen“.',
    installAndroid:'Öffne das Chrome-Menü (⋮) und tippe auf „App installieren“.',
    installBrowser:'Öffne das Browsermenü und wähle „App installieren“ oder „Website als App installieren“.',
    installContinue:'Du kannst die Karte auch weiterhin im Browser nutzen.',
    installClose:'Schließen', installIosHint:'Safari · Teilen → Zum Home-Bildschirm'
  },
  fr: {
    installMap:'Installer la carte', installHome:'Ajouter à l’écran d’accueil',
    installTitle:'Installation facultative',
    installIos:'Ouvrez cette carte dans Safari. Touchez « Partager » (dans le menu « … » si nécessaire), puis « Sur l’écran d’accueil » et « Ajouter ».',
    installAndroid:'Ouvrez le menu Chrome (⋮), puis touchez « Installer l’application ».',
    installBrowser:'Ouvrez le menu du navigateur et choisissez « Installer l’application » ou « Installer le site comme application ».',
    installContinue:'Vous pouvez aussi continuer à utiliser la carte dans le navigateur.',
    installClose:'Fermer', installIosHint:'Safari · Partager → Sur l’écran d’accueil'
  }
};
Object.entries(installMessages).forEach(([locale,values])=>Object.assign(messages[locale],values));

