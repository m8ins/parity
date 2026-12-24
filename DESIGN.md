---
name: Parity
description: Ruhige App, mutiges Äußeres. Eine große Zahl, der Rest tritt zurück.
colors:
  brand: "oklch(88% 0.16 92)"
  ink: "oklch(20.5% 0 0)"
  muted: "oklch(52% 0 0)"
  line: "oklch(92.5% 0 0)"
  tray: "oklch(95.5% 0 0)"
  background: "oklch(98.5% 0 0)"
  surface: "oklch(100% 0 0)"
  negative: "oklch(55% 0.16 40)"
  positive: "oklch(55% 0.16 260)"
typography:
  figure:
    fontFamily: "Hanken Grotesk, system-ui, sans-serif"
    fontSize: "clamp(2.1685rem, 1.8960rem + 1.2111vw, 2.9860rem)"
    fontWeight: 500
    lineHeight: 1.1
    letterSpacing: "-0.035em"
  title:
    fontFamily: "Hanken Grotesk, system-ui, sans-serif"
    fontSize: "clamp(1.4258rem, 1.3251rem + 0.4477vw, 1.7280rem)"
    fontWeight: 500
    lineHeight: 1.25
    letterSpacing: "-0.02em"
  body:
    fontFamily: "Hanken Grotesk, system-ui, sans-serif"
    fontSize: "clamp(0.9375rem, 0.9167rem + 0.0926vw, 1.0000rem)"
    fontWeight: 400
    lineHeight: 1.45
    letterSpacing: "-0.005em"
  caption:
    fontFamily: "Hanken Grotesk, system-ui, sans-serif"
    fontSize: "clamp(0.8152rem, 0.8092rem + 0.0268vw, 0.8333rem)"
    fontWeight: 400
    lineHeight: 1.3
rounded:
  control: "8px"
  card: "12px"
  tray: "16px"
components:
  button-primary:
    backgroundColor: "{colors.ink}"
    textColor: "{colors.background}"
    rounded: "{rounded.control}"
  card:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.ink}"
    rounded: "{rounded.card}"
---

# Design System: Parity

> **Stand 22.12.2026:** Dieses Dokument ist die Vorgabe für alle neue Arbeit. Auf dem Branch `redesign` ist es umgesetzt, mit den Werten in `src/app/foundation.tokens.css`. Welche Verhaltensregeln weiter gelten, steht in [`docs/design-bestand.md`](docs/design-bestand.md).
>
> Visuelle Fassung: [Parity Brand Guidelines](https://claude.ai/artifact/PKta2mgQrakFfwkASDGMAc)

## Overview

**„Am Ende lieber was zurück.“** Parity warnt früh, wenn der Abschlag nicht reicht. Kommt am Ende etwas zurück, umso besser. Eine Nachzahlung ist schlimmer als eine Erstattung, und genau so behandelt die App beides: Sie warnt vor der einen und drängt bei der anderen nicht zum Senken des Abschlags.

- **Außen laut, innen ruhig.** Gelb ist nur das App-Icon. Es steht auf dem Homescreen und über dem Login, alles andere ist neutral.
- **Ein Ding ist groß.** Die große Zahl ist der Saldo, eine pro Zähler. Alles andere tritt zurück.
- **Wenig Text.** Was sich aus Zahl und Wort ergibt, wird nicht erklärt.

## Colors

Farben werden in OKLCH definiert. Gelb, Orange und Blau haben dasselbe Chroma (0,16), Orange und Blau auch dieselbe Helligkeit (55 %). Neue Farben halten sich an dieses Raster. Neutrale Töne haben Chroma 0.

| Rolle | Wert | Verwendung |
| --- | --- | --- |
| Gelb | `oklch(88% 0.16 92)` | Nur im App-Icon, immer mit Schwarz. Der Login zeigt das Icon, aber keine gelbe Fläche. Hex für Icon-Dateien: `#fdd343` |
| Schwarz | `oklch(20.5% 0 0)` | Text, Hauptbutton |
| Grau | `oklch(52% 0 0)` | Nebensächliches |
| Sockel | `oklch(95.5% 0 0)` | Unter der Prognose, auf der Übersicht und auf der Zählerseite |
| Linie | `oklch(92.5% 0 0)` | Trennt und umrandet |
| Grund | `oklch(98.5% 0 0)` | Hintergrund |
| Weiß | `oklch(100% 0 0)` | Cards, Eingaben und Top Bar |
| Orange | `oklch(55% 0.16 40)` | Es reicht nicht: Betrag der Nachzahlung oder Fehler |
| Blau | `oklch(55% 0.16 260)` | Es kommt was zurück: Betrag der Erstattung. Auch Fokusrahmen |

- Gelb kommt in der App nicht vor, sonst konkurriert es mit Orange und Blau.
- Farbe steht nie allein. Das Wort „Nachzahlung“ oder „Erstattung“ ist immer dabei.
- Kontrast auf dem Grund: Orange 5,0:1, Blau 4,7:1, Grau 5,3:1. Schwarz auf Gelb 12,4:1.

## Typography

**Hanken Grotesk** in zwei Schnitten: 400 und 500. Hervorgehoben wird mit Größe oder Grau, nicht mit Fett.

| Rolle | Größe | Schnitt | Laufweite |
| --- | --- | --- | --- |
| Große Zahl | 35 bis 48 px | 500 | -0,035em |
| Titel | 23 bis 28 px | 500 | -0,02em |
| Text | 15 bis 16 px | 400 | -0,005em |
| Diagramm, Achsen | 13 px | 400 | 0 |

- Alle Zahlen mit `font-variant-numeric: tabular-nums`, damit Stände sauber untereinanderstehen.
- Texteingaben sind mindestens 16 px groß, sonst zoomt Safari auf dem iPhone hinein.

## Layout

Schrift und Abstände sind fluid nach [Utopia](https://utopia.fyi), von 360 bis 1440 px Breite.

- **Schrift:** Basis 15 auf 16 px, Faktor 1,15 auf 1,2.
- **Abstände:** Basis 15 auf 16 px, mal 0,25 / 0,5 / 0,75 / 1 / 1,5 / 2 / 3 / 4 / 6 (`3xs` bis `3xl`).
- **Wachstum** entsteht über Abstandspaare. `l-2xl` wächst zum Beispiel von 30 auf 64 px, während der Text fast gleich bleibt.

Eine feste Top Bar enthält die Wortmarke (führt zur Übersicht), „Ablesen“ und den Account. Sie ist weiß wie die Cards, mit feiner Linie darunter und ohne Schatten. Es gibt keine Sidebar. Zurück ist ein Link direkt über dem Seitentitel.

## Elevation & Depth

Feine Linien ordnen, nicht Flächen oder Schatten. Eingaben bekommen eine flache Card: weiß, 1 px Linie, dazu höchstens `0 1px 2px rgb(0 0 0 / .05)`. Keine plastischen Knöpfe.

Nur die Prognose liegt erhaben auf einem grauen Sockel, als Zähler-Card auf der Übersicht und als Hauptblock der Zählerseite (`oklch(95.5% 0 0)`, ringsum 4 px, Radius 16 px). Statt der Linie hat die weiße Card eine zarte Kante mit weichem Schatten (`--sys-shadow-raised`). Oben im Weiß steht, was voraussichtlich passiert, unten auf dem Sockel, was du selbst steuerst: der Abschlag. Auf dem Sockel steht sonst nichts außer dem nächsten Schritt zur Abrechnung. Pro Zähler gibt es einen Sockel. Alles andere liegt flach, sonst wirkt alles gleich wichtig.

Bewegung ist kurz und zeigt, was passiert. Aufklappen dauert 220 ms. Bei `prefers-reduced-motion` entfällt sie.

## Shapes

- 12 px Radius für Cards, 16 px für den Sockel darunter und die flache Card daneben, 8 px für alles zum Antippen.
- Klickbares ist mindestens 44 px hoch.

### Zeichen

Zwei gleich große Balken, Kosten und Abschläge. Das Verhältnis ist 18 breit, 6 hoch, 3 Abstand, mit eckigen Kanten.

- Schwarz auf Gelb. Ringsum bleibt mindestens ein Viertel der Zeichenbreite frei.
- In der Top Bar steht nur das Wort „Parity“.
- Nicht: Weiß auf Gelb, Gelb auf Blau, klein neben Text (wirkt wie ein Menü).

## Components

- **Hauptbutton:** schwarz mit hellem Text, höchstens einer pro Screen.
- **Zähler-Card:** Name und Enddatum, Saldo als große Zahl mit Wort, darunter auf dem Sockel der Abschlag. Reicht er, steht dort nur „reicht“. Reicht er nicht, steht daneben der Abschlag, mit dem das Jahr auf ±0 endet („115 € empfohlen“).
- **Zählerseite:** links die Prognose mit Diagramm, darunter auf dem Sockel der Abschlag mit − und +. Rechts Ablesungen, Abrechnungen und Vertrag in einer flachen weißen Card, getrennt durch Linien. Ohne Diagramm und mobil steht diese Card unter der Prognose.
- **Login:** App-Icon (64 px), Titel, ein Feld, ein Button, ohne Top Bar. Der Code per E-Mail ist der Standard, das Passwort ein leiser Link darunter.
- **Saldo:** nur die große Zahl ist farbig, das Wort daneben bleibt schwarz. „Ausgeglichen“ und Zustände ohne Prognose sind neutral.
- **Diagramm:** die Kosten als Kurve, gemessen durchgezogen, geschätzt gepunktet. Die Abschläge sind eine feine waagerechte Linie („Abschläge decken 936 €“). Endet die Kurve darunter, kommt Geld zurück. Beschriftet wird direkt an den Linien.
- **Ablesen:** eine Liste aller Zähler. Der angetippte klappt auf, zugeklappte sagen „Stand eintragen“. Gespeichert wird einmal am Ende, der Button nennt die Anzahl („1 von 4 Ständen speichern“).

Dialoge, Fokus, Fehlerzustände und Speichern folgen den Verhaltensregeln in [`docs/design-bestand.md`](docs/design-bestand.md).

## Voice

Erst die Zahl, dann was sie heißt, dann was hilft.

| Situation | So klingt Parity | So nicht |
| --- | --- | --- |
| Nachzahlung | 147 € Nachzahlung, voraussichtlich am 30. April. | Achtung! Dir droht eine hohe Nachzahlung. |
| Erstattung | 219 € zurück, voraussichtlich am 30. April. | Du hast 219 € zu viel gezahlt. |
| Tippfehler | Kleiner als der letzte Stand. Zahlendreher? | Ungültige Eingabe. |
| Noch leer | Nach zwei Ablesungen siehst du hier, ob dein Abschlag reicht. | Keine Daten vorhanden. |

- Du, kurze Sätze, keine Ausrufezeichen. Kein Alarm, keine Belehrung.
- Geschätztes heißt „voraussichtlich“. Parity verspricht keine Ersparnis.
- Die Wörter der Rechnung verwenden: Abschlag, Zählerstand, Arbeitspreis.

## Do's and Don'ts

Do:
- Vor jedem neuen Element fragen, ob die große Zahl es schon sagt.
- Werte aus diesem Dokument über semantische Tokens verwenden, nicht direkt in Komponenten.

Don't:
- Gelb, Orange oder Blau als Dekoration einsetzen.
- Mehr als eine große Zahl pro Zähler zeigen.
- Eine Erstattung als Fehler darstellen.

## Offen

- **Dunkles Design:** nicht entworfen, es gilt nur Hell.
- **Löschen und Speichererfolg:** haben noch keine eigene Farbregel.
