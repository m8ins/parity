# Umstellung auf Verträge und Abrechnungsjahre

Erst nach dem Livegang des Redesigns und nur mit Martins ausdrücklichem Okay. Bis dahin gelten `contracts` und `rates`.

## Ablauf

1. Frisches Backup ziehen.
2. Migration `20261222160000_split_model_writes.sql` anwenden. Sie ergänzt nur und ändert für die laufende App nichts.
3. `1_cutover.sql` ausführen. Eine Transaktion: neue Tabellen aus den alten füllen, prüfen, alte Tabellen gegen Änderungen sperren. Bei einem Fehler bleibt alles beim Alten. Die Ausgabe nennt Konditionen, die nie gegolten haben und deshalb fehlen.
4. Die neue App veröffentlichen.

Zwischen Schritt 3 und 4 zeigt die alte App weiter alles an, lehnt aber Änderungen an Preisen, Abschlägen und Zeiträumen ab. Ablesungen gehen durch. Umgekehrt kann die neue App, etwa in einer Vorschau, vor Schritt 3 nichts speichern.

## Zurück

`2_back.sql` ausführen, dann in Vercel die vorige Version wieder live schalten. Was seit der Umstellung eingetragen wurde, bleibt erhalten, mit drei Ausnahmen:

- Einträge mit unbekanntem Preis, Abschlag oder Gasfaktor. Die alte Struktur kennt kein „unbekannt“. Die alte App rechnet dort mit dem vorigen vollständigen Eintrag weiter, auch wenn sich am selben Tag etwas Bekanntes geändert hat. Die Ausgabe listet sie auf und nennt in `applies_instead`, welcher Eintrag stattdessen gilt. Diese Werte von Hand nachtragen.
- Der Jahresverbrauch laut Abrechnung.
- Frühere Fassungen, die seit der Umstellung entstanden sind. Ältere übernimmt `1_cutover.sql` jedes Mal neu.

Die ersten beiden stehen weiter in den neuen Tabellen, bis `1_cutover.sql` erneut läuft und sie überschreibt.

## Geprüft

Lokal mit erfundenen Daten (22.12.2026, PostgreSQL 16):

- Umstellung und Rückweg mit den zwölf Zählern aus `docs/verification/split-model/fixture.sql`: Prognosen vorher und nachher gleich.
- Schreibfunktionen: `docs/verification/split-model/writes.sql`, nach Schritt 3 ausführen. Macht alles rückgängig.
- Die App im Browser gegen die umgestellte Datenbank, danach der Rückweg mit den neuen Einträgen und eine zweite Umstellung.

Mit dem Backup vom 22.12.2026 (PostgreSQL 17, Wegwerf-Datenbank auf dem Mac):

- Umstellung, Rückweg und zweite Umstellung ohne Fehler, keine ausgelassenen Konditionen oder Einträge.
- Prognosen aller sechs Zeiträume bleiben gleich, auch nach dem Rückweg gegen die ursprünglichen Daten. Für einen Gas-Zeitraum gab es keinen Eurobetrag zu vergleichen.
- Nach dem Rückweg haben die Einträge in `rates` neue IDs und ein neues Erstelldatum, sonst sind die alten Tabellen identisch.
- Das Backup enthält keine früheren Fassungen. Deren Übernahme ist nur mit erfundenen Daten geprüft.

Nicht geprüft: das gehostete Projekt.
