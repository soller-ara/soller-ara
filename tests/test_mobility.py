import html
import sys
import unittest
from datetime import datetime, timezone
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'scripts'))
from update_mobility import HEAD, apply_manual_correction, apply_manual_batch, convert, timing
import json

def sheet(*rows):
    return '<table>'+''.join('<tr>'+''.join('<td>'+html.escape(c)+'</td>' for c in row)+'</tr>' for row in (HEAD,*rows))+'</table>'

class MobilityTests(unittest.TestCase):
    def setUp(self):
        self.row = ('Carrer Gregal','7','7','RESERVA_ESTACIONAMENT.png','','2026-11-30','Tot el dia','Fins dia 09/12/2026')
        self.centres = {'gregal': ('Carrer Gregal',[39.76,2.71])}
        self.catalogue = {'nodes':{},'addresses':{}}
        self.now = datetime(2026,11,30,12,tzinfo=timezone.utc)

    def convert(self, source, overrides=None):
        return convert(source,self.catalogue,overrides or {},self.now,self.centres)

    def test_approximate_only_for_recognized_street_and_valid_dates(self):
        items, review = self.convert(sheet(self.row))
        self.assertEqual(items[0]['geometry'], [[39.76,2.71]])
        self.assertTrue(items[0]['approximate'])
        self.assertTrue(review[0]['publishedApproximately'])
        self.assertFalse(self.convert(sheet(self.row[:-1]+("Inici de temporada",)))[0])
        self.assertFalse(self.convert(sheet(('Carrer Desconegut',)+self.row[1:]))[0])

    def test_manual_update_and_source_cancellation(self):
        source = sheet(self.row)
        key = self.convert(source)[0][0]['id']
        values = dict(MOBILITY_ACTION='editar',MOBILITY_ID=key,MOBILITY_GEOMETRY='39.77,2.71',
                      MOBILITY_TITLE='Reserva temporal',MOBILITY_DESCRIPTION='Espai per al camió',
                      MOBILITY_TYPE='parking',MOBILITY_START='2026-11-30T10:00',MOBILITY_END='2026-12-02T10:00')
        corrections = {}
        self.assertTrue(apply_manual_correction(source,corrections,values))
        items, review = self.convert(source,corrections)
        self.assertEqual(items[0]['title'],'Reserva temporal')
        self.assertEqual(items[0]['description'],'Espai per al camió')
        self.assertEqual(items[0]['intervals'][0][1],'2026-12-02T10:00:00+01:00')
        self.assertFalse(items[0]['approximate'])
        self.assertFalse(review)
        self.assertEqual(self.convert(sheet(),corrections),([],[]))
        with self.assertRaises(ValueError):
            apply_manual_correction(sheet(),corrections,values)

    def test_observations_and_atomic_batch(self):
        row = self.row[:4]+('Reserva per mudança',)+self.row[5:]
        source = sheet(row)
        key = self.convert(source)[0][0]['id']
        self.assertEqual(self.convert(source)[0][0]['observations'],'Reserva per mudança')
        corrections = {}
        apply_manual_batch(source,corrections,json.dumps([{'notice_id':key,'action':'editar','observations':'Accés limitat'}]))
        item=self.convert(source,corrections)[0][0]
        self.assertEqual(item['sourceObservations'],'Reserva per mudança')
        self.assertEqual(item['observations'],'Accés limitat')
        original=dict(corrections)
        with self.assertRaises(ValueError):
            apply_manual_batch(source,corrections,json.dumps([{'notice_id':key,'action':'ocultar'},{'notice_id':'0000000000000000','action':'editar','title':'Error'}]))
        self.assertEqual(corrections,original)

    def test_invalid_coordinates_leave_existing_correction_intact(self):
        source = sheet(self.row)
        key = self.convert(source)[0][0]['id']
        original = {key: {'title':'Reserva'}}
        with self.assertRaises(ValueError):
            apply_manual_correction(source,original,dict(MOBILITY_ACTION='editar',MOBILITY_ID=key,MOBILITY_GEOMETRY='0,0'))
        self.assertEqual(original,{key:{'title':'Reserva'}})

    def test_manual_open_end_stays_visible_only_while_listed(self):
        roadworks = self.row[:3]+('OBRES.png',)+self.row[4:-1]+("fi d'obres",)
        source = sheet(roadworks)
        key = self.convert(source)[1][0]['id']
        corrections = {}
        values = dict(MOBILITY_ACTION='editar',MOBILITY_ID=key,MOBILITY_TYPE='works',
                      MOBILITY_GEOMETRY='39.77,2.71',MOBILITY_START='2026-11-30T10:00')
        for end in ('', 'sin-fecha'):
            with self.subTest(end=end):
                apply_manual_correction(source,corrections,dict(values,MOBILITY_END=end))
                self.assertIsNone(corrections[key]['end'])
                items, review = self.convert(source,corrections)
                self.assertEqual(items[0]['intervals'],[['2026-11-30T10:00:00+01:00',None]])
                self.assertEqual(review,[])
        apply_manual_correction(source,corrections,dict(MOBILITY_ACTION='editar',MOBILITY_ID=key,MOBILITY_TITLE='Obres'))
        self.assertIsNone(self.convert(source,corrections)[0][0]['intervals'][0][1])
        self.assertEqual(self.convert(sheet(),corrections),([],[]))
        apply_manual_correction(source,corrections,dict(values,MOBILITY_END='2026-11-30T11:00'))
        self.assertEqual(self.convert(source,corrections),([],[]))

    def test_source_open_end_without_guessing_missing_information(self):
        for duration in ("fi d'obres", "final d'obres", "FINAL OBRES"):
            with self.subTest(duration=duration):
                row = self.row[:-1]+(duration,)
                items, review = self.convert(sheet(row))
                self.assertIsNone(items[0]['intervals'][0][1])
                self.assertTrue(review[0]['publishedApproximately'])
                self.assertNotIn('dailyWindow',items[0])
        timed = self.row[:-2]+('DE 7 A 17 HORES',"FINAL D'OBRES")
        items, _ = self.convert(sheet(timed))
        self.assertEqual(items[0]['intervals'],[['2026-11-30T07:00+01:00',None]])
        self.assertEqual(items[0]['dailyWindow'],[420,1020])
        for hours, duration in [('Tot el dia',''),('Segons obres',"fi d'obres")]:
            self.assertFalse(self.convert(sheet(self.row[:-2]+(hours,duration)))[0])
        self.assertFalse(self.convert(sheet(timed[:4]+('Forma intermitent',)+timed[5:]))[0])

    def test_half_month_duration_and_manual_corrections(self):
        for start, finish in [('2026-11-02','2026-12-17T00:00+01:00'),('2026-11-16','2026-12-31T00:00+01:00')]:
            row = self.row[:5]+(start,'tot el dia','1 1/2 mesos')
            source = sheet(row)
            items, _ = self.convert(source)
            self.assertEqual(items[0]['intervals'][-1][1],finish)
            self.assertTrue(items[0]['estimatedEnd'])
            key = items[0]['id']
            corrections = {}
            apply_manual_correction(source,corrections,dict(MOBILITY_ACTION='editar',MOBILITY_ID=key,MOBILITY_GEOMETRY='39.77,2.71',MOBILITY_TYPE='occupation'))
            item = self.convert(source,corrections)[0][0]
            self.assertEqual(item['types'],['occupation'])
            self.assertFalse(item['approximate'])
            self.assertEqual(self.convert(sheet(),corrections),([],[]))
            apply_manual_correction(source,corrections,dict(MOBILITY_ACTION='editar',MOBILITY_ID=key,MOBILITY_START=start,MOBILITY_END='2026-12-05'))
            self.assertNotIn('estimatedEnd',self.convert(source,corrections)[0][0])

    def test_force_preserves_unknowns_and_source_removal(self):
        row = ('Carrer Desconegut',)+self.row[1:-1]+('120',)
        source = sheet(row)
        key = self.convert(source)[1][0]['id']
        corrections = {}
        apply_manual_correction(source,corrections,dict(MOBILITY_ACTION='forzar',MOBILITY_ID=key))
        item = self.convert(source,corrections)[0][0]
        self.assertTrue(item['forced'] and item['unlocated'] and item['uncertainTiming'])
        self.assertIsNone(item['geometry'])
        self.assertEqual(item['intervals'],[])
        self.assertEqual(item['duration'],'120')
        self.assertEqual(self.convert(sheet(),corrections),([],[]))
        apply_manual_correction(source,corrections,dict(MOBILITY_ACTION='desforzar',MOBILITY_ID=key))
        self.assertFalse(self.convert(source,corrections)[0])

    def test_numeric_duration_confirmed_by_official_observations(self):
        row = self.row[:4]+('Renovació Registre 6136 A PARTIR DE DIA 4 DE JUNY DE 2026 120 DIES MÉS','2026-10-03','24H','120')
        source = sheet(row)
        item = self.convert(source)[0][0]
        self.assertEqual(item['duration'],'120')
        self.assertEqual(item['sourceObservations'],row[4])
        self.assertEqual(item['intervals'],[['2026-10-03T00:00+02:00','2027-01-31T00:00+01:00']])
        self.assertTrue(item['estimatedEnd'])
        ambiguous = row[:4]+('Renovació Registre 6136',)+row[5:]
        self.assertFalse(self.convert(sheet(ambiguous))[0])
        self.assertEqual(self.convert(sheet()),([],[]))

    def test_time_formats_found_in_source(self):
        self.assertEqual(timing('2026-11-26','12 del 26 a 12 del 28','48 hores')[0][1],'2026-11-28T12:00+01:00')
        self.assertEqual(timing('2026-09-28','tot el dia',"fins l’11 de desembre")[0][1],'2026-12-12T00:00+01:00')
        self.assertEqual(timing('2026-11-27','11H A 12H','1 DEMATÍ')[0][1],'2026-11-27T12:00+01:00')

    def test_official_notice_with_dates_but_no_hours(self):
        for hours in ('','-','Sense horari'):
            row = self.row[:-2]+(hours,self.row[-1])
            items, _ = self.convert(sheet(row))
            item = items[0]
            self.assertEqual(item['intervals'],[['2026-11-30T00:00+01:00','2026-12-10T00:00+01:00']])
            self.assertTrue(item['dateOnlyStart'] and item['dateOnlyEnd'])
        self.assertFalse(self.convert(sheet(self.row[:-2]+('','')))[0])
        self.assertFalse(self.convert(sheet(self.row[:-2]+('Segons obres',self.row[-1])))[0])

    def test_manual_dates_without_hours_persist_in_next_import(self):
        source = sheet(self.row)
        key = self.convert(source)[0][0]['id']
        values = dict(MOBILITY_ACTION='editar',MOBILITY_ID=key,MOBILITY_GEOMETRY='39.77,2.71',
                      MOBILITY_START='2026-11-30',MOBILITY_END='2026-11-30')
        corrections = {}
        apply_manual_correction(source,corrections,values)
        item = self.convert(source,corrections)[0][0]
        self.assertEqual(item['intervals'],[['2026-11-30T00:00:00+01:00','2026-12-01T00:00:00+01:00']])
        self.assertTrue(item['dateOnlyStart'] and item['dateOnlyEnd'])
        self.assertFalse(item['approximate'])
        updated = sheet(self.row[:-1]+('1 mes',))
        self.assertTrue(self.convert(updated,corrections)[0][0]['approximate'])
        self.assertEqual(self.convert(sheet(),corrections),([],[]))
        apply_manual_correction(source,corrections,dict(values,MOBILITY_START='2026-11-30T08:00',MOBILITY_END='2026-11-30'))
        item = self.convert(source,corrections)[0][0]
        self.assertNotIn('dateOnlyStart',item)
        self.assertTrue(item['dateOnlyEnd'])
        apply_manual_correction(source,corrections,dict(values,MOBILITY_END='sin-fecha'))
        item = self.convert(source,corrections)[0][0]
        self.assertTrue(item['dateOnlyStart'])
        self.assertIsNone(item['intervals'][0][1])

if __name__ == '__main__':
    unittest.main()
