
# Apify Actor: bioladen-haendler-extractor

Dieser Actor durchsucht die bioladen.de-Händlersuche automatisiert, indem er (wie von dir vorgeschlagen) alle deutschen PLZ (5-stellig) mit einem Radius von 50 km eingibt, Ergebnisse einsammelt, dedupliziert und als Datenset exportiert (CSV/XLSX in Apify downloadbar).

## Schnellstart (Apify Console)
1. Lade die `bioladen_apify_actor.zip` in Apify hoch (Menu: **Actors → New → From .zip**).
2. Klicke **Build**.
3. Starte einen **Run** mit Input (Beispiel unten).
4. Nach Abschluss: In **Dataset** auf **Export** → **CSV** oder **XLSX** klicken.

### Beispiel-Input (JSON)
```json
{
  "startZip": 1000,
  "endZip": 99999,
  "radiusKm": 50,
  "zipStep": 1,
  "maxEmptyRunsInRow": 200,
  "delayMsBetweenZips": 800
}
```

> Tipp: Du kannst auch gezielt `zipList` übergeben:
```json
{
  "zipList": [10115, 50667, 20095, 80331],
  "radiusKm": 50
}
```

## Output-Schema
Jeder Händler-Datensatz enthält:
- name
- typ
- strasse
- plz
- ort
- bundesland
- telefon
- email
- webseite
- oeffnungszeiten_raw
- latitude
- longitude
- quelle_url
- geparst_am

## Hinweise
- Da wir hier nicht live testen konnten, sind die Selektoren **defensiv** implementiert und evtl. minimal anzupassen. Falls die Suche anders aufgebaut ist, passe im `runZipSearch()` die Selektoren für PLZ-Feld, Radius und Button an.
- Apify exportiert Datasets als CSV/XLSX direkt im UI. Du kannst die Datei dann herunterladen und weiterverwenden.
- Bitte beachte die Nutzungsbedingungen von bioladen.de. Wenn die Seite API-Calls nutzt, ließe sich der Actor auch auf API-Abrufe umstellen (schneller & robuster).

## Dedup
Deduplizierung per Schlüssel `(name, strasse, plz)`.

## Performance
- `delayMsBetweenZips` steuert die Höflichkeit/Latenz. Erhöhe bei Bedarf.
- `maxEmptyRunsInRow` beendet den Lauf, wenn lange keine Ergebnisse kommen.
