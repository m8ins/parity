# Vertrag und Abrechnungsjahr trennen: Prüfung

22.12.2026. Nur mit zwölf erfundenen Zählern in einer lokalen Wegwerf-Datenbank (PostgreSQL 16) geprüft, nicht mit echten Daten und nicht im gehosteten Projekt.

Die Migration `20261222000001_split_contract_and_billing_year.sql` legt fünf Tabellen neben `contracts` und `rates` an. Die alten Tabellen bleiben maßgeblich. `refill_split_model()` baut die neuen Tabellen vollständig neu auf und liefert die Konditionen, die nie gegolten haben und deshalb fehlen. Clients dürfen die neuen Tabellen nur lesen.

## Ablauf

1. Alle früheren Migrationen auf eine leere Datenbank anwenden, dann `fixture.sql`, dann die neue Migration.
2. `psql -At -f export.sql > ~/parity-backup/export.json`
3. `PARITY_EXPORT=~/parity-backup/export.json npx vitest run docs/verification/split-model`

Der Export enthält Haushaltsdaten und gehört nicht ins Repository. Ohne `PARITY_EXPORT` wird der Vergleich übersprungen.

## Ergebnis

- Prognosen für alle 21 Zeiträume stimmen zu jedem Wochenstichtag mit der alten Struktur überein.
- `contracts` und `rates` sind vor und nach der Migration identisch (Prüfsumme).
- Ein zweiter Aufbau ergibt dieselben Verträge und Preise mit denselben IDs.
- Ein fremdes Konto sieht nichts, `anon` hat keinen Zugriff. Angemeldete Konten können weder schreiben noch `refill_split_model()` aufrufen.
- Überlappende Zeiträume brechen den Aufbau ab, die bisherigen Inhalte bleiben erhalten.
