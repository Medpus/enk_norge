---
name: ENK Norge
description: Norsk regnskap for enkeltpersonforetak, bygd inn i Frappe Desk
colors:
  primary: "#171717"
  primary-text: "#ffffff"
  surface: "#ffffff"
  subtle-fill: "#f3f3f3"
  border-hairline: "#ededed"
  heading: "#171717"
  text: "#383838"
  text-muted: "#525252"
  danger: "#cc2929"
  success: "#30a66d"
  warn-fill: "#fffcef"
  warn-border: "#f7e9a8"
  chart-income: "#2a78d6"
  chart-expense: "#eb6834"
typography:
  headline:
    fontFamily: "InterVariable, Inter, -apple-system, BlinkMacSystemFont, Segoe UI, sans-serif"
    fontSize: "24px"
    fontWeight: 600
    lineHeight: 1.25
    letterSpacing: "-0.01em"
  figure:
    fontFamily: "InterVariable, Inter, -apple-system, BlinkMacSystemFont, Segoe UI, sans-serif"
    fontSize: "20px"
    fontWeight: 600
    fontFeature: "tnum"
  title:
    fontFamily: "InterVariable, Inter, -apple-system, BlinkMacSystemFont, Segoe UI, sans-serif"
    fontSize: "16px"
    fontWeight: 600
  body:
    fontFamily: "InterVariable, Inter, -apple-system, BlinkMacSystemFont, Segoe UI, sans-serif"
    fontSize: "14px"
    fontWeight: 400
    lineHeight: 1.5
    fontFeature: "tnum"
  label:
    fontFamily: "InterVariable, Inter, -apple-system, BlinkMacSystemFont, Segoe UI, sans-serif"
    fontSize: "13px"
    fontWeight: 400
rounded:
  bar: "4px"
  sm: "8px"
  md: "10px"
spacing:
  xs: "4px"
  sm: "8px"
  md: "16px"
  lg: "24px"
  section: "28px"
  page: "30px"
components:
  button-primary:
    backgroundColor: "{colors.primary}"
    textColor: "{colors.primary-text}"
    rounded: "{rounded.sm}"
    height: "32px"
  button-default:
    backgroundColor: "{colors.subtle-fill}"
    textColor: "{colors.text}"
    rounded: "{rounded.sm}"
    height: "32px"
  button-next-step:
    backgroundColor: "{colors.primary}"
    textColor: "{colors.primary-text}"
    rounded: "{rounded.sm}"
    height: "40px"
    width: "100%"
  page-title:
    textColor: "{colors.heading}"
    typography: "{typography.headline}"
  tab:
    textColor: "{colors.text-muted}"
    padding: "10px 10px 9px"
  tab-selected:
    textColor: "{colors.heading}"
  tab-count:
    backgroundColor: "{colors.subtle-fill}"
    textColor: "{colors.text-muted}"
    padding: "0 6px"
  list-container:
    backgroundColor: "{colors.surface}"
    rounded: "{rounded.md}"
  list-row:
    textColor: "{colors.text}"
    padding: "8px 16px"
    height: "52px"
  list-head:
    backgroundColor: "{colors.subtle-fill}"
    textColor: "{colors.text-muted}"
    typography: "{typography.label}"
    height: "36px"
  stat-row:
    backgroundColor: "{colors.surface}"
    rounded: "{rounded.md}"
    padding: "14px 18px"
  input:
    backgroundColor: "{colors.subtle-fill}"
    textColor: "{colors.text}"
    rounded: "{rounded.sm}"
  note:
    backgroundColor: "{colors.subtle-fill}"
    textColor: "{colors.text}"
    rounded: "{rounded.md}"
    padding: "12px 16px"
  note-warn:
    backgroundColor: "{colors.warn-fill}"
    rounded: "{rounded.md}"
    padding: "12px 16px"
---

# Design System: ENK Norge

## Overview

**Creative North Star: "Regnskapsprogrammet inne i Desk"**

ENK Norge er et norsk regnskapsprogram i samme tradisjon som de etablerte norske regnskapsprogrammene for små foretak: meny til venstre, én liste per bilagstype med faner, ett tydelig neste steg per bilag og fulle sider for registrering. Det er ikke et dashbord med knapperader og dialoger. Alt lever inne i Frappe Desks egen ramme, sidemeny og CSS-variabler, så lyst og mørkt tema følger Desk uten egne temafiler.

Uttrykket er rolig og tett nok til daglig arbeid. Hvite flater med hårfine skillelinjer, Desks egen skrift, tall i faste kolonnebredder og høyrejustert, og farge bare der den betyr noe: primærhandlingen, valgt tilstand og status. Dekor finnes ikke. Siden er en arbeidsflate der brukeren ser hva som venter, åpner riktig liste, fører på et fullt skjema og bokfører fra bilaget.

Farge er semantisk og sparsom. Primærfargen tilhører handlinger og valgt tilstand. Informasjon, advarsler og status bruker Frappes innebygde indikatorfarger. Kort brukes for separate arbeidsområder, med hårfin ramme, aldri som et dekorativt rutenett eller kort i kort.

**Key Characteristics:**
- Desks ramme, sidemeny, knapper, felt og indikatorer brukes som de er.
- Sideinnhold i en sentrert kolonne på maks 1080px (760px på administrasjonssider).
- Hvite flater, 1px skillelinjer, ingen skygge i hvile.
- Alle tall bruker tabelltall og høyrejusteres i kolonner.
- Én primærknapp per sidehode og per bilag.

## Colors

Fargene eies av Desk. Verdiene i frontmatter er Desks lyse tema; mørkt tema bytter dem automatisk gjennom de samme variablene.

### Primary
- **Desk-svart** (`--primary`, `--btn-primary`): primærknappen i sidehodet («Ny faktura», «Ny»), neste steg i bilaget («Bokfør») og lagreknappen i skjemaets bunnlinje. Også understreken under valgt fane og fokusringen. I mørkt tema blir primærknappen lys grå med mørk tekst.

### Neutral
- **Flate** (`--card-bg` / `--fg-color`): lister, nøkkeltallrad, bilagsark, kort og klebrig bunnlinje. Samme som sidebakgrunnen; flaten skilles ut med ramme, ikke med tone.
- **Dempet fyll** (`--subtle-fg`, fall tilbake til `--control-bg`): tabellhode, hover på rader og oppgaver, antallsbrikke i faner, valgt underfane, progresjonsspor og nøytral merknad.
- **Hårfin linje** (`--border-color`): rammer rundt lister og kort, skille mellom rader og nøkkeltall, fanelinjen.
- **Overskrift** (`--heading-color`): sidetittel, seksjonstitler, nøkkeltall og valgt fane.
- **Tekst** (`--text-color`): brødtekst og celler.
- **Dempet tekst** (`--text-muted`): etiketter, undertekster, bilagsnummer, datoer, hjelpetekst og uvalgte faner.

### Semantiske roller
- **Fare** (`--red-600`): forfalte beløp og datoer, negative tall, feilmeldinger i felt, påkrevd-stjerne og nøkkeltall som krever handling. Feltramme ved feil bruker `--red-500`.
- **Positiv** (`--green-600`): positive avvik og tall i rapporter.
- **Advarsel** (`--yellow-50` fyll, `--yellow-200` ramme): advarselsmerknad i lyst tema. I mørkt tema faller den tilbake til nøytral merknad.
- **Status**: Frappes `indicator-pill` med grå (kladd), oransje (ubetalt), rød (forfalt), grønn (betalt) og blå. Fargene kommer fra Desk og følger temaet.

### Grafer
- **Inntekt** og **kostnad** (`--enk-income`, `--enk-expense`): de eneste fargene appen eier. Brukes bare i graf, forklaring og kostnadsstolper. De er satt per tema og kontrollert for fargesvake.

### Named Rules
**The Desk Owns Color Rule.** Kode refererer alltid til Desk-variabelen (`var(--text-muted)`), aldri til hex-verdien. Hex står bare i denne fila og som siste fallback.

**The Meaning Only Rule.** Farge betyr handling, valgt tilstand, status eller fare. Rød brukes på tallet eller datoen som er forfalt, ikke på hele raden eller kortet.

## Typography

**Body Font:** Desks `--font-stack` (InterVariable, Inter, så systemfontene)

**Character:** Én skriftfamilie i hele appen, arvet fra Desk. Hierarkiet bygges med størrelse og vekt (400, 500, 600), aldri med store bokstaver eller sperring.

### Hierarchy
- **Headline** (600, 24px, 1.25, -0.01em): sidetittel i sidehodet, én per side.
- **Figure** (600, 20px): beløp i nøkkeltallraden.
- **Title** (600, 16px): seksjonstitler («Trenger oppmerksomhet», «Linjer»), korttitler og tom tilstand. 14px for blokkene i bilagets sidekolonne.
- **Body** (400, 14px, 1.5): tekst og celler. Viktige celler (motpart, oppgavetittel, fane) bruker 500; beløp i lister bruker 600. Løpende forklaring holdes under 65ch.
- **Label** (400, 13px, `--text-sm`): feltetiketter over feltet, `dt` i nøkkeltall og opplysninger, tabellhode (500), hjelpetekst og mobilens metalinje. 11px bare for antallsbrikker, aksetekst og valutalinje under beløp.

### Named Rules
**The Tabular Figures Rule.** Hele siden har `font-variant-numeric: tabular-nums`. Beløp høyrejusteres i tabeller, totaler og beløpsfelt, så kronene står under hverandre.

**The No Kicker Rule.** Ingen overlinje, stikktittel eller versaletikett over overskrifter. Sidetittelen står alene, med eventuell undertekst under.

## Layout

Desk eier sidemenyen (workspace sidebar med Oversikt, Salg, Kjøp, Timer, Produkter, Prosjekter, Kontakter, Bank, Rapporter, MVA, Årsoppgjør, Foretak) og brødsmulelinjen. Appen tegner bare innholdet til høyre.

- **Sidekolonne:** sentrert, maks 1080px, med `--padding-xl` (30px) rundt. Administrasjonssider er smalere (760px). Under 768px blir paddingen `--padding-md` (15px).
- **Sidehode:** tittel og undertekst til venstre; hurtigsøk (220px) og primærhandling til høyre på samme linje. Tilbake-lenke over tittelen på bilag og skjemaer. 20px ned til innholdet.
- **Seksjonsrytme:** 28px mellom seksjoner, 10px fra seksjonstittel til innhold, 16px mellom tett beslektede blokker. Avstandene går i trinnene 4, 8, 12, 16, 20, 24 og 28.
- **Liste:** sammendrag (utestående, forfalt) i nøkkeltallrad, så faner med antall og søk på én verktøylinje, så listen i ramme.
- **Bilag:** to kolonner, arket til venstre og en 320px sidekolonne med status, neste steg, andre handlinger, vedlegg og bunnlinje. På mobil flyttes status og neste steg over arket.
- **Skjema:** fullside, felt i to kolonner, seksjoner med tittel, sammenleggbare seksjoner for sjeldne valg, og klebrig bunnlinje med Avbryt og lagre.
- **Oversikt:** oppgaveliste, nøkkeltallrad, MVA-grense, så graf (1.6fr) og kostnader per type (1fr) side om side.
- **Mobil (under 768px):** listerader blir to linjer (motpart og beløp øverst, bilagsinfo og status under), nøkkeltall går i to kolonner, fakturalinjer stables med etikett over hvert tall, og hurtigsøket blir en ikonknapp som åpner feltet over sidehodet.

## Elevation & Depth

Flatt i hvile. Dybde kommer fra hårfine rammer og dempet fyll, ikke skygge. Skygge brukes bare på lag som legger seg over innholdet, og på valgt segment i en segmentkontroll.

### Shadow Vocabulary
- **Nedtrekk** (`box-shadow: 0 8px 24px rgba(0, 0, 0, 0.14)`): resultatlisten under hurtigsøket.
- **Verktøytips** (`box-shadow: 0 4px 12px rgba(0, 0, 0, 0.12)`): tallboblen over grafen.
- **Valgt segment** (`box-shadow: 0 1px 2px rgba(0, 0, 0, 0.12)`): valgt knapp i segmentkontrollen i rapportene.

### Named Rules
**The Flat Surface Rule.** Lister, kort, nøkkeltall og bilagsark har ramme og ingen skygge. Skygge betyr at noe ligger over siden.

## Shapes

Mykt avrundede rektangler fra Desk. Store flater (lister, kort, nøkkeltall, merknader, tom tilstand) bruker `--border-radius-md` (10px). Mindre ting som knapper, felt, underfaner, hover-flater og verktøytips bruker `--border-radius-sm` (8px). Progresjons- og kostnadsstolper har 4px. Antallsbrikker og statusetiketter er piller. Rammer er alltid 1px. Lister klipper innholdet til rammen, så hover-fyll følger hjørnene.

## Components

### Buttons
- **Shape:** Desks knapper, avrundet (8px), minst 32px høye i sidehodet.
- **Primary:** Desk-svart med hvit tekst. Én per sidehode og én per bilag (neste steg). I bilaget fyller neste steg hele sidekolonnen og er 40px høy.
- **Default:** dempet grå fyll. Brukes for sekundære handlinger, «Legg til linje», hurtigvalg for forfall («14 dager») og Avbryt.
- **Ny-meny:** primærknapp med nedtrekkspil når én knapp åpner flere typer (faktura, kjøp, timer, kunde, leverandør).
- **Faretekst:** slett er en dempet knapp med rød tekst i bilagets bunnlinje, eller en dempet tekstknapp på rader, så ikke hver rad roper med rødt.

### Tabs
- **Style:** tekstfaner på en hårfin linje, 500 vekt, dempet tekst. Valgt fane får overskriftsfarge og 2px understrek i primærfargen. Hver fane har en antallsbrikke.
- **Behavior:** `role="tablist"`, tastatur, valgt fane i URL (`?fane=ubetalt`). Fanestripen ruller vannrett, og kanten tones ut med en maske der det finnes flere faner utenfor bildet.
- **Underfaner:** egne ruter (Fakturaer, Tilbud) vises som små knapper der valgt får dempet fyll.

### Lists
- **Container:** flate med 1px ramme og 10px hjørner.
- **Hode:** dempet fyll, 13px etiketter, 36px høyt.
- **Rad:** minst 52px, 1px skille mellom rader, hele raden er én lenke med hover-fyll og fokusring innenfor raden. Bilagsnummer og datoer dempet, motpart 500, beløp 600 og høyrejustert, status til høyre.
- **States:** skjelett under lasting, tom tilstand som forklarer og tilbyr handlingen, feiltilstand med «Prøv igjen».

### Status Labels
Frappes `indicator-pill` med prikk og farge etter status (kladd, ubetalt, forfalt, betalt, kreditnota, bokført, kansellert). Teksten er kort og står alltid sammen med fargen.

### Stat Row
Nøkkeltall i én rolig rad: én ramme rundt alle, loddrette skillelinjer mellom, etikett over beløpet. Et nøkkeltall kan være lenke med hover-fyll. Forfalte beløp er røde. To kolonner på mobil.

### Task List
«Trenger oppmerksomhet» på Oversikt: en rammet liste der hver rad er én oppgave med tittel (500), forklaring (dempet) og pil til høyre. Hele raden er klikkbar. Haster oppgaven, blir tittelen rød.

### Inputs / Fields
- **Style:** Desks felt med dempet grå fyll og 8px hjørner. Etikett i 13px dempet tekst over feltet, påkrevd-stjerne i rødt, hjelpetekst under.
- **Beløp:** høyrejustert. **Dato:** tekstfelt i norsk format (dd.mm.åååå), ikke datovelger.
- **Error:** rød ramme og rød melding under feltet.
- **Link-felt:** Frappes kontroll, med «+ Ny» i listen for kunde og leverandør.

### Form Footer
Klebrig bunnlinje i skjemaer: flate med hårfin linje over, merknad til venstre og Avbryt pluss lagre til høyre. Felt som får fokus rulles fri av linjen.

### Notes
Forklaring eller advarsel i en rolig flate: dempet fyll, 1px ramme, 10px hjørner, valgfri fet første linje. Advarsel får gul tone i lyst tema. Ingen farget venstrekant.

### Chart
Egen SVG-graf for inntekter og kostnader per måned: hårfine rutenettlinjer, 11px aksetekst, søyler i inntekts- og kostnadsfargen, klikkbar måned med hover-fyll og fokusring, verktøytips med tall, og «Vis som tabell» under.

## Do's and Don'ts

### Do:
- **Do** bruk Desks variabler for all farge, ramme og radius, så begge temaer virker uten egen kode.
- **Do** gi hver side ett sidehode med tittel (24px/600), kort undertekst ved behov og én primærhandling til høyre.
- **Do** høyrejuster beløp og bruk tabelltall overalt.
- **Do** la hele listeraden eller oppgaveraden være én lenke med hover-fyll og synlig fokus.
- **Do** gi hvert bilag ett tydelig neste steg i full bredde i sidekolonnen.
- **Do** sørg for at valgt fane og fokusring er synlige i både lyst og mørkt tema.
- **Do** bruk to-linjers rader i stedet for vannrett rulling av tabeller på mobil.

### Don't:
- **Don't** legg kicker, overlinje eller versaletikett over overskrifter.
- **Don't** bruk farget venstrekant på kort eller merknader.
- **Don't** bruk dekorative gradienter. Masken som toner ut kanten på rullbare fanestriper er funksjon og hører til systemet.
- **Don't** legg kort inne i kort eller sett skygge på flater som ligger i siden.
- **Don't** innfør egne farger utenfor Desks palett; de eneste unntakene er inntekts- og kostnadsfargen i grafer.
- **Don't** bruk Bootstrap-navn som `label` og `table` som egne klasser; Desks CSS stiler dem.
- **Don't** registrer bilag i dialoger; registrering skjer på fulle sider.
