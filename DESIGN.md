---
name: ENK Norge
description: Norsk regnskap for enkeltpersonforetak, med egen flate over Frappe Desk
colors:
  bg: "#f6f3ec"
  surface: "#ffffff"
  surface-2: "#fbfaf6"
  fill: "#f1eee6"
  fill-strong: "#e8e3d8"
  line: "#e6e1d6"
  ink: "#1c2420"
  muted: "#59625d"
  accent: "#1f6b4f"
  accent-hover: "#174f3b"
  on-accent: "#ffffff"
  accent-tint: "#dceee4"
  accent-ink: "#174f3b"
  hero: "#1f6b4f"
  sun: "#f4bf4f"
  sun-tint: "#fcefcb"
  sun-ink: "#6b4600"
  blue-tint: "#e3ecfa"
  blue-ink: "#2756a8"
  danger: "#b42318"
  danger-tint: "#fbe3e0"
  danger-ink: "#8c1c13"
  chart-income: "#1f6b4f"
  chart-expense: "#e0783a"
typography:
  headline:
    fontFamily: "Figtree Variable, Figtree, -apple-system, BlinkMacSystemFont, Segoe UI, sans-serif"
    fontSize: "28px"
    fontWeight: 800
    lineHeight: 1.25
  hero-figure:
    fontFamily: "Figtree Variable"
    fontSize: "38px"
    fontWeight: 800
    fontFeature: "tnum"
  figure:
    fontFamily: "Figtree Variable"
    fontSize: "22px"
    fontWeight: 800
    fontFeature: "tnum"
  section:
    fontFamily: "Figtree Variable"
    fontSize: "18px"
    fontWeight: 800
  body:
    fontFamily: "Figtree Variable"
    fontSize: "14px"
    fontWeight: 420
    lineHeight: 1.5
    fontFeature: "tnum"
  label:
    fontFamily: "Figtree Variable"
    fontSize: "12px"
    fontWeight: 400
rounded:
  pill: "999px"
  control: "12px"
  segment: "14px"
  card: "20px"
  dialog: "24px"
spacing:
  xs: "4px"
  sm: "8px"
  md: "16px"
  lg: "24px"
  block: "16px"
  header: "24px"
  section: "32px"
  page-x: "32px"
  page-x-mobile: "16px"
layout:
  rail: "248px"
  tabbar: "58px + sikker sone"
  content-max: "1080px"
components:
  button-primary:
    backgroundColor: "{colors.accent}"
    textColor: "{colors.on-accent}"
    rounded: "{rounded.control}"
    height: "40px"
  button-default:
    backgroundColor: "{colors.surface}"
    borderColor: "{colors.line}"
    textColor: "{colors.ink}"
    rounded: "{rounded.control}"
    height: "40px"
  chip:
    backgroundColor: "{colors.surface}"
    borderColor: "{colors.line}"
    rounded: "{rounded.pill}"
    height: "38px"
  chip-selected:
    backgroundColor: "{colors.ink}"
    textColor: "{colors.bg}"
    darkBackgroundColor: "#1f3a2e"
    darkTextColor: "#9edbbd"
  segment:
    backgroundColor: "{colors.fill}"
    rounded: "{rounded.segment}"
  segment-selected:
    backgroundColor: "{colors.surface}"
    darkBackgroundColor: "#3a3833"
  input:
    backgroundColor: "{colors.surface-2}"
    borderColor: "{colors.line}"
    rounded: "{rounded.control}"
    height: "44px"
  card:
    backgroundColor: "{colors.surface}"
    borderColor: "{colors.line}"
    rounded: "{rounded.card}"
  hero-card:
    backgroundColor: "{colors.hero}"
    textColor: "#ffffff"
    rounded: "{rounded.card}"
  form-footer:
    backgroundColor: "{colors.surface}"
    rounded: "{rounded.card}"
  dialog:
    backgroundColor: "{colors.surface}"
    rounded: "{rounded.dialog}"
---

# Design System: ENK Norge

## Overview

**Creative North Star: «Vår egen app, med regnskapet under»**

ENK Norge har sin egen flate. Når ENK-siden er åpen, skjules Desks sidemeny, toppmeny og sidehode, og appen tegner sin egen ramme: sidemeny på PC og fanelinje på mobil. ERPNext gjør regnskapsarbeidet under, men brukeren skal ikke måtte forholde seg til Desk i det daglige. «Åpne i ERPNext» finnes som en nødutgang på bilagene.

Uttrykket er varmt og lett å lese: lys sandbakgrunn, hvite kort med store hjørner, kraftig skrift i overskrifter og tall, og en grønn hovedfarge for handlinger. Gult og blått er tonefarger for snarveier og oppgaver. Mørkt tema har de samme rollene med egne verdier.

**Key Characteristics:**
- Eget skall: sidemeny 248px på PC, fanelinje nederst under 768px, og ark for «Ny» og «Mer».
- Lyst, mørkt og automatisk tema, valgt i menyen og lagret per bruker.
- Figtree Variable i hele flaten, med vekt 800 på sidetitler, seksjonstitler og nøkkeltall.
- Kort med 20px hjørner og 1px ramme. Skygge bare på lag som ligger over siden.
- Én primærknapp per sidehode og per bilag. Tall i tabelltall og høyrejustert.

## Implementasjon

- `public/js/enk/shell.js` tegner skallet og setter `body.enk-shell` mens ENK-siden er åpen. Klassen styrer at Desks ramme skjules (`enk_theme.bundle.css`).
- `public/css/enk_theme.bundle.css` har fargene (`--enk-*`) for lyst tema under `body.enk-shell` og for mørkt under `html[data-theme="dark"] body.enk-shell`. Desks egne variabler (`--text-muted`, `--border-color`, `--primary`, `--control-bg` og flere) pekes om til dem, så Desk-kontroller, dialoger og eldre ENK-CSS følger med.
- Knapper og felt i ENK-siden og i Desk-dialoger stiles i samme fil. Reglene er skopet til `body.enk-shell :is(.enk-norge-page, .modal)`.
- Skallets klasser har egne navn (`enk-bar-*`, `enk-shell-sheet-*`), fordi `enk-tab` og `enk-sheet` allerede brukes av filterfaner og bilagsarket.
- Innloggingssiden får uttrykket fra `enk_login.bundle.css` via `web_include_css`. Reglene gjelder bare `body[data-path="login"]`, så utskrift og PDF ikke påvirkes. Mørkt tema følger enhetens innstilling, siden brukeren ikke er kjent før innlogging.
- Skriften ligger i `public/fonts/` (OFL-lisens), og lastes fra appen, ikke fra et nettverk.

## Colors

### Lyst og mørkt tema

| Rolle | Lyst | Mørkt | Bruk |
|---|---|---|---|
| `--enk-bg` | #f6f3ec | #141312 | Sidebakgrunn, sidemeny |
| `--enk-surface` | #ffffff | #1d1c1a | Kort, lister, dialoger, ark |
| `--enk-surface-2` | #fbfaf6 | #191816 | Felt |
| `--enk-fill` | #f1eee6 | #282623 | Segmentspor, antallsbrikker, hover |
| `--enk-line` | #e6e1d6 | #302e2a | Rammer og skillelinjer |
| `--enk-ink` | #1c2420 | #f2efe8 | Overskrifter og tekst |
| `--enk-muted` | #59625d | #aba59b | Etiketter, undertekst, hjelpetekst |
| `--enk-accent` | #1f6b4f | #2e7d5b | Primærknapp med hvit tekst, valgt menypunkt |
| `--enk-accent-tint` / `-ink` | #dceee4 / #174f3b | #1f3a2e / #9edbbd | Valgt menypunkt, grønn tekst, Faktura-snarvei |
| `--enk-chip-on` / `-ink` | #1c2420 / #f6f3ec | #1f3a2e / #9edbbd | Valgt filterpille |
| `--enk-segment-on` | #ffffff | #3a3833 | Valgt segment i underfaner, periodevalg og temavalg |
| `--enk-hero` | #1f6b4f | #1e4434 | Toppkortet på Hjem |
| `--enk-sun` / `-tint` | #f4bf4f / #fcefcb | #f4bf4f / #3a2f17 | MVA-grensen, Kvittering, «Legg ved» |
| `--enk-blue-tint` | #e3ecfa | #1c2638 | Timer-snarvei |
| `--enk-danger` | #b42318 | #ff8f84 | Forfalt, feil, slett |

Mørkt tema er varm grafitt, ikke grønnstikket grått, så det henger sammen med sandfargen i lyst tema. Flatene skilles med lyshet (side, kort, fyll og valgt segment er tydelig forskjellige), ikke bare med rammer. Grønn i mørkt tema er den samme dype grønne med hvit tekst; lysegrønn (`--enk-accent-ink`) brukes bare som tekst. Valgt filterpille er grønn tone i stedet for hvit, så den ikke blir det sterkeste på siden.

### Grafer
Inntekt og kostnad (`--enk-income`, `--enk-expense`) har egne verdier per tema. De brukes bare i graf, forklaring og kostnadsstolper.

### Named Rules
**The Token Rule.** Ny CSS bruker `--enk-*` eller Desk-variablene som er pekt om. Hex står bare i temafila, i innloggingsfila og her.

**The Meaning Only Rule.** Grønn betyr handling eller valgt tilstand, rød betyr forfalt eller feil, gul betyr noe som mangler. Farge settes på tallet, pillen eller ikonet, ikke på hele kortet.

## Typography

**Font:** Figtree Variable (400 til 800), så systemfontene. Tekst, knapper, piller, felt og plassholdere har ingen sperring, heller ikke i Desk-dialoger og nedtrekk (Frappe sperrer mange av dem med 0.02em). Sidetitler har -0.01em og toppkortets tall -0.02em.

### Hierarchy
- **Headline** (800, 28px): sidetittel, én per side. Hjem bruker hilsen («God kveld») med dato og antall ting som venter under.
- **Hero figure** (800, 38px, 34px på mobil): resultatet i toppkortet på Hjem, i hele kroner.
- **Figure** (800, 22px): nøkkeltall i nøkkeltallraden.
- **Section** (800, 18px): seksjonstitler som «Venter på deg». Dialogtitler bruker samme stil.
- **Form section** (600, 16px): grupper av felt i skjemaer, med forklaring under.
- **Body** (420, 14px, Desks normalvekt): tekst og celler. Viktige celler bruker 600, knapper 700.
- **Label** (400, 12 til 13px): etiketter, tabellhode og hjelpetekst.

### Named Rules
**The Tabular Figures Rule.** Hele siden har `font-variant-numeric: tabular-nums`, og beløp høyrejusteres.

**The Money Rule.** Kroner skrives «36.300,00 kr» med systemets skilletegn, samme som fakturaene og Desk-feltene. Toppkortet bruker hele kroner («36.300 kr»). Negative beløp får ekte minustegn foran.

## Layout

- **PC (768px og bredere):** fast sidemeny til venstre med foretak og MVA-status øverst, Ny-knapp, hovedmeny (Hjem, Salg, Kjøp, Timer, Bank, Rapporter), «Mer» (Produkter, Prosjekter, Kontakter, MVA, Årsoppgjør, Foretak), temavalg og Logg ut nederst. Innholdet står i en sentrert kolonne på maks 1080px med 32px luft.
- **Mobil (under 768px):** fanelinje nederst med Hjem, Salg, en hevet Ny-knapp, Kjøp og Mer. Mer åpner et ark med resten av seksjonene, temavalg og Logg ut. Innholdet har 16px luft.
- **Hjem:** hilsen, toppkort med resultat hittil i år og MVA-grensen, tre snarveier (Kvittering, Timer, Faktura), «Venter på deg» som kort med en handlingspille til høyre, og grafene.
- **Liste:** nøkkeltallrad, filterpiller med antall og søk på én linje, så listen i et kort. På mobil blir radene to linjer.
- **Bilag:** arket til venstre og en sidekolonne med status, neste steg i full bredde, andre handlinger, vedlegg og «Åpne i ERPNext». På mobil kommer status og neste steg over arket.
- **Skjema:** fullside med felt i to kolonner og en flytende bunnlinje med Avbryt og lagre. Bunnlinjen er like bred som skjemaet.

### Hjemskjerm-appen

ENK-flaten brukes også som app lagt til på hjemskjermen. `enk_pwa.bundle.js` legger `viewport-fit=cover` på Desks viewport, så iPhone gir sikker sone (`--enk-safe-bottom`, `--enk-safe-left`, `--enk-safe-right`). Uten den er sonen 0 og fanelinjen havner under hjemlinjen.

- Fanelinjen er 58px over en bunnluft som går 8px ned i hjemlinjens sone, slik iOS' egne faner gjør, og som er minst 6px uten sikker sone. Ny-knappen er 56px og stikker 18px over linjen (`--enk-fab-rise`).
- Ark, dialogføtter og den klebrige skjemafoten holder knappene minst 8px over hjemlinjen. Skjemafoten og meldinger nederst holder seg over Ny-knappen.
- Statuslinjen (`theme-color`) får sidens bakgrunn, ikke innholdet som er rullet opp under den. Ark, bakteppe og dialoger som ligger fast øverst, demper eller farger den. Frappes egen blå brukes ikke.
- Liggende telefon: sidemenyen og innholdet holder seg innenfor kameraøya og hjemlinjen.

### Rytme

Blokkene i sidekolonnen har ingen ytre marg selv. Avstanden settes ett sted (`enk_base.bundle.css`) for direkte barn av `.enk-norge-page` og av innpakninger med `.enk-stack`:

- 24px etter sidehodet (`--enk-space-header`).
- 16px mellom blokker: nøkkeltall, verktøylinje, liste, merknad (`--enk-space-block`).
- 32px før en seksjon med egen overskrift (`.enk-section`, `.enk-block`) og før faresonen (`--enk-space-section`).

En visning som legger innholdet i en egen innpakning, gir den `.enk-stack`, og sidehodets innpakning `.enk-header-slot`. Inne i skjemaer kommer luften fra rutenettet: 16px mellom feltrader og 20px mellom kolonner, 32px mellom skjemaseksjoner og 24px mellom seksjoner i en dialog. Felt i et rutenett har ingen marg nederst. `tests/browser/shell.spec.mjs` måler at avstandene mellom blokkene er 16, 24 eller 32px og at ingen tekst er sperret.

## Elevation & Depth

Flatt i hvile. Kort har ramme og ingen skygge.

- **Lag over siden** (`--enk-pop`, `0 12px 32px rgba(28, 36, 32, 0.16)`): Ny- og Mer-arket, dialoger, nedtrekk og skjemaets bunnlinje.
- **Valgt segment** (`0 1px 2px rgba(28, 36, 32, 0.08)`): valgt underfane i segmentvalget.

## Shapes

Kort, lister, nøkkeltall, tomtilstand og bunnlinjen har 20px hjørner. Dialoger og ark har 24px, og ark på mobil er bare avrundet øverst. Knapper og felt har 12px. Segmentvalget har 14px spor og 10px segmenter. Filterpiller, antallsbrikker, handlingspiller og statusetiketter er piller. Rammer er alltid 1px.

## Components

### Buttons
- **Primary:** grønn med hvit tekst i begge tema, 40px, 700. Én per sidehode og én per bilag. Ved siden av felt er den 44px, like høy som feltet.
- **Default:** hvit flate med 1px ramme, så den synes både på sidebakgrunnen og på hvite kort.
- **Danger:** rød tone med mørk rød tekst.
- **Fjern linje:** 40px bred og 44px høy ikonknapp uten ramme, rød tone ved hover.
- **Mindre:** `.btn-sm` er 36px og `.btn-xs` 30px. Fanelinjen, arkene og radene i listene er
  minst 44px høye.

### Filterpiller og underfaner
- **Filterpiller** (`tabs()` i `components.js`): pille med ramme og antallsbrikke. Valgt pille er fylt med `--enk-chip-on`. Stripen ruller vannrett og tones ut i kanten, og har 3px luft til fokusringen som trekkes inn igjen med negativ marg, så pillene står i flukt med kortene. På PC står søket alltid på samme linje.
- **Underfaner** (`sub_nav()`), som Fakturaer / Tilbud / Faste fakturaer, og periodevalget i Rapporter: segmentvalg i et fylt spor der valgt segment er løftet (`--enk-segment-on`). På mobil ruller periodene vannrett, og den valgte rulles fram.
- **Radhandlinger** som Rediger og Slett er rolige tekstknapper. Slett blir rød først ved hover.

### Inputs / Fields
44px, svakt nedsenket fyll (`--enk-surface-2`), 1px ramme og 12px hjørner. Fokus gir grønn ramme og 3px grønn ring. Etikett over feltet, påkrevd-stjerne i rødt, hjelpetekst under. Datoer er tekstfelt i norsk format. Søkefelt har lupe.

### Dialogs
Desks dialoger får kortstilen: ingen skillelinjer i hode og fot, tittel 18px/800, 24px hjørner. På mobil kommer de nedenfra som ark. Første felt står 24px under tittelen.

### Task List
Hvert punkt i «Venter på deg» er et kort med tittel, forklaring og en handlingspille («Bokfør», «Legg ved», «Se over»). Pillen har tone etter hva som haster.

### Form Footer
Flytende kort som klistrer seg 16px over bunnen, med merknad til venstre og Avbryt pluss lagre til høyre. På mobil står det 8px over Ny-knappen i fanelinjen.

## Do's and Don'ts

### Do:
- **Do** bruk `--enk-*`-variablene og de omdirigerte Desk-variablene, så begge temaer virker.
- **Do** test nye flater i lyst og mørkt tema, på PC og mobil.
- **Do** gi skallets elementer egne klassenavn og sjekk at et nytt klassenavn ikke finnes fra før.
- **Do** høyrejuster beløp og bruk tabelltall.

### Don't:
- **Don't** gi en blokk i sidekolonnen egen ytre marg. Rytmen settes ett sted (se Rytme).
- **Don't** vis Desks ramme inne i ENK-flaten. Nye ruter skal gå via `app.go()` og bli i skallet.
- **Don't** legg skygge på kort som ligger i siden, eller kort inne i kort.
- **Don't** bruk Bootstrap-navn som `label` og `table` som egne klasser.
- **Don't** registrer bilag i dialoger; registrering skjer på fulle sider. Korte oppgaver (ny kunde, merk som betalt) kan være dialoger.
