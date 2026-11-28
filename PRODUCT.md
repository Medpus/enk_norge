# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

Eiere av norske enkeltpersonforetak som bruker ERPNext til daglig bokføring. De skal kunne starte
oppsettet selv, uten at foretakets personlige opplysninger er en del av kildekoden.

## Product Purpose

ENK Norge gir ERPNext et norsk, enklere inngangspunkt for oppsett og daglig arbeid. Suksess er at
brukeren kan opprette og kontrollere sitt eget foretak før fakturaer og kjøp føres.

## Positioning

Flaten samler norske ENK-avklaringer rundt ERPNexts eksisterende hovedbok og dokumenter, framfor å
bygge et parallelt regnskap.

## Operating Context

Brukeren arbeider i Frappe Desk på skrivebord og mobil, i lyst og mørkt tema. Oppstarten ber om
foretaksidentitet, adresse, telefon, bankkonto, første bokføringsdato, MVA-status og bekreftelse på
historikk. Tidligere regnskap krever avklart inngående balanse og første fakturanummer.

Daglig arbeid skjer på ENK-siden `/desk/enk-norge`, en app med sidemeny, lister med faner,
hurtigsøk og hele sider for registrering, i stedet for dialoger. Menyen har seksjonene
Oversikt, Salg, Kjøp, Timer, Produkter, Prosjekter, Kontakter, Bank, Rapporter, MVA,
Årsoppgjør og Foretak. Benchmarken for oppbygging og brukervennlighet er norske
regnskapsprogrammer som Fiken og Tripletex.

Appen sender ingenting til det offentlige. Skattemelding og MVA-melding leveres manuelt, og
bankutskrifter importeres som CSV. E-post fra bilaget krever en utgående e-postkonto på sitet.

## Capabilities and Constraints

`enk_norge.setup.list_companies()` lister foretak og oppsettsstatus. `create_company(data)`
oppretter foretaket med data fra oppstartsflaten.

Salg, kjøp, tilbud, timer og annet bilag opprettes som kladder i ERPNext og vises i ENK-sidens
egen bilagsvisning med vedlegg, kontroll og bokføring. Fakturakladder, også de som er laget fra
timer, kan redigeres og beholder nummeret. Bilaget har ett tydelig neste steg, og faktura,
kreditnota, purring og tilbud kan sendes på e-post med PDF.

Oversikten samler det som venter, nøkkeltall og MVA-grensen. Timer føres per kunde og
prosjekt og faktureres samlet. Produkter fyller ut tilbud og fakturalinjer. Kontantsalg
betales ved bokføring. Bank leser inn CSV, foreslår treff mellom banklinjer og bokførte
bilag, og fører innskudd, uttak og oppgjør fra Stripe e.l. Rapporter viser resultat, balanse,
saldobalanse, hovedbok, bilagsjournal og reskontro. MVA-siden, årsoppgjøret med sjekkliste,
saldogrupper og SAF-T, og foretaksopplysningene har egne seksjoner.

Frontenden er en Frappe-bundle under `enk_norge/public/js/enk/`, med rutetabellen i `core.js`.
Brukeren skal ikke trenge ERPNexts skjemaer. Foretaksdata er alltid konfigurasjon per Company og
blir aldri hardkodet.

## Evidence on Hand

Produktplanen ligger i `docs/enk-produktplan.md`. Fiktive, isolerte testflyter er dokumentert i
[implementering.md](docs/implementering.md).

## Product Principles

- La brukerens egne opplysninger bli fylt inn av brukeren, én gang per foretak.
- Vær tydelig på hva oppsettet oppretter og hva som fortsatt må avklares.
- Bruk ERPNexts dokumenter og kjente Desk-mønstre når de dekker oppgaven.
- Vis bare tall, rapporter og handlinger når deres datagrunnlag finnes.

## Accessibility & Inclusion

Oppsettet skal fungere med tastatur, ha tydelige etiketter og feilbeskjeder, og tilpasse seg
smale skjermer uten å skjule nødvendig informasjon.
