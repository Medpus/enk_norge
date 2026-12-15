# Implementering og verifisering

ENK Norge gir norske enkeltpersonforetak en oppstartsveiviser og en daglig flate for
kjøp, fakturaer, betalinger og regnskapskontroll. Brukeren fyller selv ut foretaksopplysninger,
bank og fakturadata. Utviklingen bruker fiktive foretak og bilag.

## Omfang

Løpende bokføring (fakturaer, kjøp, betalinger og bilag) er åpen for 2026 og 2027
(`RULE_YEARS` i `norway_rules.py`). Årsoppgjør, saldoberegning og MVA-melding gjelder bare
inntektsåret 2026. Et nytt år åpnes først når satser og grenser er sjekket, se
[regelgrunnlaget](norske-enk-krav.md#regelår). Betaling av en faktura fra siste åpne år og
periodisering av en avtale som starter det året, kan fortsette året etter.

Appen bruker ERPNexts fakturaer, hovedbok, betalinger og timegrunnlag. Egen kode håndterer
norske avgiftsvalg, dokumentasjon, eiertransaksjoner, saldogrupper og rapportgrunnlag.
Ingen filer i ERPNext eller Frappe endres.

| Arbeidsflyt | Implementasjon og kontroll |
|---|---|
| Oppstart | Veiviser med foretak, adresse, bank, registreringsstatus og regnskapshistorikk. Foretaksdata er konfigurasjon. Eieren får rollene som trengs for kunder og leverandører. |
| Arbeidsflate | ENK-siden er eneste flate for daglig bruk. Den er en Frappe-bundle med egen ramme, sidemeny på PC og fanelinje på mobil, lyst og mørkt tema og tolv seksjoner: Hjem, Salg, Kjøp, Timer, Produkter, Prosjekter, Kontakter, Bank, Rapporter, MVA, Årsoppgjør og Foretak. Seksjonene har egne adresser, lister med faner og antall, hurtigsøk og hele sider for registrering. Bilagsvisningen har bokføring, vedlegg, PDF, betaling, kreditnota og ett tydelig neste steg. Sidemenyen viser bare ENK-sidene, og ERPNexts lagerveileder og versjonsvarsler er slått av. |
| Tilbud | Tilbud i ERPNext Quotation med status utkast, sendt, akseptert, avslått og utløpt, PDF, e-post og omgjøring til fakturakladd. |
| Produkter og prosjekter | Produkter som ikke-lagervarer fyller ut tilbudslinjer. Prosjekter knytter timer og fakturaer til en jobb og viser fakturert og ufakturert beløp. |
| E-post og purring | Faktura, kreditnota, tilbud og purring sendes med PDF fra bilaget, med forhåndsutfylt tekst og logg. Krever standard utgående e-postkonto. Uten konto tilbyr flaten nedlasting av PDF. Purring uten gebyr. |
| Kontantsalg | Betaling med bank, kort eller Vipps velges i fakturaskjemaet og bokføres sammen med fakturaen. Bare NOK. |
| Annet bilag | Fri postering som Journal Entry-kladd med kontovalg fra kontoplanen, begrunnelse, balansekrav og påkrevd vedlegg før bokføring. |
| Rapporter | Resultat og balanse med sammenligning mot i fjor, saldobalanse, hovedbok med bilagslenker, bilagsjournal og kunde- og leverandørreskontro med forfallsalder. CSV-eksporten hindrer formeltolkning av tekst. |
| Kjøp og salg | Bilagsvedlegg, privat betaling, fradragsfordeling, fakturaserie, levering, kreditnota og periodestenging. |
| MVA | Norske satser, registreringsgrense, registreringsovergang, utenlandske tjenester og rapportgrunnlag med kildebilag. |
| Bank | CSV-import med bevart privat kildefil, delbetaling, gebyr, valuta og duplikatvern. Tilknyttede valutaposteringer bokføres og reverseres sammen med betalingen. Bankavstemming med forslag til treff mot bokførte betalinger, avstemming med gebyr, innskudd, uttak og bankgebyr direkte fra banklinjen, ignorering med begrunnelse, angre og saldokontroll mot bankfilen. |
| Eksterne oppgjør | Avstemming av eksisterende fakturaer og kreditnotaer mot nettooppgjør og dokumenterte gebyrer i NOK. |
| Konsulenttimer | Timer føres per kunde og eventuelt prosjekt i ERPNext Timesheet og faktureres samlet med bevart timekobling og vern mot dobbeltfakturering. Timene vises som ufakturert, på fakturakladd eller fakturert, og kan rettes inline. Fakturakladder fra timer kan redigeres og beholder nummeret: kilde-timesheeten kanselleres og erstattes, og kladden fylles på nytt. En kreditnota gjør timene ufakturerte igjen. Timer med ulike priser gir en fritekstlinje per pris. Faktura-PDF-en har timelisten på egne sider etter fakturaen, uten beløp og uten betalingsinformasjon. |
| Abonnement | Dokumentert tjenesteperiode, utsatt inntekt, periodiseringsutkast og full refusjon. Neste periode lages fra forrige bokførte faktura. ERPNexts Subscription brukes ikke i flaten, fordi den lager fakturakladder automatisk. |
| Driftsmidler | Regelmotoren avgjør aktivering. Aktiverte kjøp legges i saldogruppe a eller d fra kjøpet, avskrivning og avgrenset salg/uttak med avstemming av bokført verdi og skattesaldo. |
| Årsoppgjør | Hovedbok fordelt på rapportkoder, skatteavstemming, saldoberegning og grunnlag for beregnet personinntekt. |
| Rapportarkiv | Versjoner av MVA- og årsgrunnlag, avstemming og brukerens innleveringskvittering. MVA-siden dekker ordinær melding og omvendt avgiftsplikt for uregistrerte. |
| SAF-T | Eksport mot Skatteetatens offisielle XSD 1.40 og avstemming mot hovedbok. |

## Testmiljø og bevis

Integrasjonstestene kjører bare på `test.localhost` og tilbakefører databasetransaksjonene.
Nettlesertestene bruker egne sites med fiktive foretak: `onboarding.localhost`, `dev.localhost` og
`fersk.localhost`, som ble satt opp fra tomt med veiviseren.
Testene omfatter blant annet rettigheter mellom foretak, endrede kildebilag, duplikater,
stengte perioder og avstemming mot hovedbok. Rene beregningstester kjører også i CI.

Veiviseren er gjennomført fra tomt site. På desktop og mobil er påkrevde felt,
fullføring og åpning av ENK-siden kontrollert. Avslutningen er kjørt på nytt fra et tomt
`dev.localhost`: `desktop:home_page` ble `enk-norge`, `setup_complete` ble satt, og Frappes
egen bootrutine leverte ENK-siden som startside. Systemspråket ble `nb`. En faktisk faktura-PDF er hentet og
verifisert som PDF. Full backup av testsite er gjenopprettet på isolert site; database,
vedlegg og signert regnskapsutkast er kontrollert etter gjenoppretting.

Arbeidsflaten er gått gjennom i nettleseren 2026-10-01, på PC og mobil, som eierbruker uten
ERPNext-kunnskap. Et nytt `fersk.localhost` ble satt opp med veiviseren. Fakturaen gikk fra ny kunde
via kladd, bokføring og PDF til registrert innbetaling. Et AI-abonnement fra en leverandør i USA ble
ført med kvitteringsbilde fra mobil, bokført og betalt privat. En Mac til 35 000 kr ble aktivert
automatisk og lagt i saldogruppe a med 10 500 kr i avskrivning. Timer ble ført og fakturert samlet.
Abonnementsfakturaen fikk neste periode og inntektsføring. En Stripe-utbetaling med gebyr gjorde
fakturaen betalt. Omvendt avgiftsplikt ble beregnet, postert, beregnet på nytt og markert levert med
kvittering. Overgangen til MVA-registrert ga ordinær MVA-melding. Årsrapporten ble bygget med
skattemessig avskrivning, og fakturaen fra det nye sitet ble hentet som PDF og kontrollert visuelt.

Etter tilbakemeldinger fra bruk i produksjon ble dette lagt til og prøvd i nettleseren
2026-10-02, på PC og mobil, som eierbruker på `fersk.localhost` og `dev.localhost`. Fakturaen
fikk flere linjer, fakturanummer fra 1001 og et norsk oppsett med betalingsinformasjon og
foretaksopplysninger fast nederst, også over flere sider. En faktura på 40 linjer ga tre sider
med bunnteksten på hver. Kladder for salg og kjøp kan redigeres og beholder nummeret, og
redigert forfallsdato lagres. Kortkjøp betales i samme steg som bokføringen, både med egne
penger og fra foretakskontoen. Datoer vises og skrives som dd.mm.åååå, og beløp rundes ikke
av til hele kroner. Hjem viser inntekter og kostnader per måned, kostnader per type,
klikkbare tall, MVA-grensen siste 12 måneder og forfalte fakturaer. Kunder, leverandører og
foretakets kontaktinformasjon kan rettes.

Omleggingen av brukerflaten til sidemeny, lister og hele sider ble prøvd i nettleseren
2026-11-28 på `dev.localhost` som eierbruker, ikke som Administrator. Seksjonene, bilagsvisning
for salg og kjøp, skjemaene for faktura, kjøp og annet bilag, timeredigering, tilbud, produkter,
prosjekter, rapporter, MVA, årsoppgjør og foretak er åpnet og gått gjennom på 1400 og 390
pikslers bredde. Skjermbilder av oversikt, salg og bilag er også tatt i mørkt tema. Kontrollen
omfattet horisontal scroll på mobil og konsollfeil. Ny, redigert og kreditert timefaktura,
kontantsalg, tilbud omgjort til faktura og bankavstemming har egne integrasjonstester som
eierbruker. Rettighetene for e-post og for endring av tilbudsstatus er testet.

Det egne skallet med lyst og mørkt tema ble prøvd 2026-12-14 på et eget dev-site med Frappe
v16.34.0 og ERPNext v16.35.0, samme versjoner som imaget, og fiktive bilag som eierbruker. Alle
seksjonene, underfanene, skjemaene, bilagsvisningen, en bygget årsrapport, panelene for e-post og
betaling, utloggingen, oppstartsflyten og innloggingssiden er åpnet på 1400 og 390 pikslers
bredde. EHF-godkjenningen og MVA-siden for et registrert foretak er ikke sett i ny stil; de
bruker de samme panelene, tabellene og notatene. Kontrollen omfattet
konsollfeil og at skallet og sidetittelen står på hver rute. `tests/browser/shell.spec.mjs`
åpner alle seksjonene via menyen på PC og mobil, sjekker at et Desk-skjema får Desks egen ramme
og at Tilbake gir skallet igjen, prøver Ny-arket med Escape og fokus, og kjører axe i lyst og
mørkt tema. Utlogging og ny innlogging fra skallet er prøvd for hånd.

Avstand, sperring og den nye mørke paletten ble gått gjennom på nytt 2026-12-14 på samme site,
med tette fiktive timer (17 rader med lange tekster og prosjekt). Et måleskript åpnet alle
seksjonene og underfanene i lyst og mørkt tema på 1400, 1100, 768 og 390 pikslers bredde, og
målte avstanden mellom blokkene, sperret tekst og kontrast mot ensfarget bakgrunn. Dialogene for
fakturering av timer, ny kunde, betaling og e-post, Ny- og Mer-arket og bankens nedtrekksmeny ble
målt i mørkt tema. Etter rettingene fant det ingen sperret tekst og ingen tekst under 4,5:1.
Hover-fargen på primærknappen i mørkt tema er regnet ut for seg (6,4:1 med hvit tekst), siden
skriptet bare måler hviletilstanden. Plassholderne i søkefeltene ble målt mot plassen i feltet
på 1400, 768 og 390 piksler, og ingen kuttes. En timefaktura-kladd og et deaktivert produkt ble
lagt inn for å se fanen «På fakturakladd» og statuskolonnen i Produkter.
`shell.spec.mjs` måler nå avstanden mellom blokkene og sperringen på hver seksjon, på PC og mobil.

Hjemskjerm-appen på iPhone ble prøvd 2026-12-15 i Chromium med iPhone 15-mål (393x793, skjermen
minus statuslinjen) og en sikker sone på 34px nederst, siden Chromium ikke har hjemlinje. Fanene,
Ny-knappen, Ny- og Mer-arket, dialogen for ny kunde, skjemafoten på ny faktura og meldinger nederst
ble sett i lyst og mørkt tema, og liggende telefon med 59px på sidene. `shell.spec.mjs` sjekker
`viewport-fit=cover`, statuslinjens farge, også etter at innhold er rullet opp under den, og
avstandene til hjemlinjen på mobil. Testen feilet før rettingen. Det er ikke prøvd på en ekte
iPhone; hvordan iOS farger statuslinjen fra `theme-color` i hjemskjerm-appen er ikke sett med
egne øyne.

Ekte e-postsending er ikke prøvd. Testene erstatter selve utsendingen og e-postkontoen med
mocks, så oppsett av en utgående e-postkonto, SMTP, levering og avvisning hos en mottaker er
uprøvd. Omleggingen
er heller ikke tatt i produksjon.

Daglig fullbackup på serveren og kryptert kopi til en annen maskin er tatt i bruk på en
reell installasjon, og begge kjøringene er prøvd. Se [backup og gjenoppretting](backup.md) for tidspunkt, bevaring og nøkkelbehov.
Gjenoppretting i produksjon er ikke brukt som test.

Sluttkontroll lokalt:

- Samlet suite 2026-11-28: 286 av 286 testtilfeller besto uten hoppede tester, med
  modulene for timer, tilbud, e-post, rapporter, annet bilag, prosjekter, bankavstemming og
  kontantsalg. De enkle flytene kjører som en vanlig eierbruker, ikke som Administrator, så
  manglende roller og rettigheter synes.
- Rene Python-tester uten Frappe: 61 besto, 24 integrasjonstester ble eksplisitt hoppet over.
- `ruff check`, Python-kompilering, JavaScript-syntaks og `git diff --check` besto.
- `bench migrate` på `dev.localhost`, `test.localhost` og `onboarding.localhost` besto.
- PDF-rettelsen har seks egne tester. Samlet kontroll av PDF, bilagsflyt og rettigheter
  besto med 32 av 32 tester, fulgt av ny migrering på dev.
- Browseren kjører med `nb-NO`. Årsrapporten viser korrekte NOK-beløp; den trenger ingen
  innsprøytet locale-fallback.

PDF-nedlastingen er også prøvd via ERPNexts HTTP-endepunkt med en bokført, fiktiv faktura.
Den ga HTTP 200 og én A4-side. Visuell kontroll bekreftet stilfiler, tabell, datoer og
beløpet `kr 1.500,00`. Testen bruker intern ressursadresse slik et site bak en innloggingsproxy trenger.

Saldogrupper er kjørt mot backend i nettleseren: et fiktivt aktivert kjøp på 1 200 kroner
ga en saldogruppe med riktig kildebilag og 360 kroner i avskrivning. Årsrapporten og
avskrivningen opprettet deretter et signert journalutkast på 360 kroner. Skjemaet for
saldogruppe er senere flyttet til egen side og prøvd på nytt med kildebilag.
Driftsmiddelavgang er integrasjonstestet i backend; siden er kontrollert visuelt, men det er
ikke opprettet avgang gjennom nettleseren.

CI kjører ved hver push til `main` de rene testene, kontrollerer wheel-innholdet, bygger og
publiserer imaget og verifiserer alle tre kildecommittene i det nedlastede imaget.

## Produksjon

Versjon 0.1.0 ble tatt i produksjon 2026-09-18 med Frappe 16.34.0 og ERPNext 16.35.0.
Migreringen besto, sitet og API-et svarte, og scheduleren kjørte. PDF-ressursveien bak en
innloggingsproxy ble prøvd der med intern CSS og visuell kontroll. Det ble ikke opprettet
testforetak eller bilag i produksjon; eieren fullfører oppsettet selv etter
[bruksveiledningen](bruk.md).

## Avgrensninger

- Skattemelding og MVA-melding leveres manuelt. Appen gir grunnlag og lagrer kvittering;
  den har ingen verifisert direkteinnsending til Skatteetaten.
- Bankkobling krever egen integrasjon. EHF bygges, valideres og sendes gjennom Recommand.
  Sendingen er prøvd mot Recommands playground 2026-12-14: oppslag, validering, levering,
  gjentatt sending med samme nøkkel (ga samme dokument) og statusoppslag. Ikke prøvd i Peppol. Mottak er ikke laget. Se [EHF](ehf.md). Bankimporten bruker et eget dokumentert
  CSV-format, ikke en norsk banks eksportformat. Import fra bankenes egne
  eksportformater er ikke laget. Bankavstemming skjer i ENK-flaten mot importert CSV, og
  forslagene til treff er ikke prøvd mot virkelige bankfiler.
- Salg gjennom Stripe forutsetter en bokført faktura per salg. Mange små abonnementssalg
  direkte til forbrukere er ikke tilpasset ennå.
- Lønn, varelager, kasseapparatsalg, kjøregodtgjørelse, reiseregning, særnæringer og salg av digitale tjenester til utenlandske
  privatkunder er ikke dekket av første regelsett. Ustøttede bokføringsveier sperres for ENK-foretak.
- Driftsmiddelsalg er begrenset til dokumentert, allerede betalt salg med eksternt
  salgsdokument før MVA-registrering. Salget inngår i kontrollen av registreringsgrensen.
  MVA-pliktig driftsmiddelsalg og unntatt aktivitet krever videre arbeid.
- Oppgjørsgebyrer i den enkle bankflyten forutsetter at gebyret ikke har fradragsberettiget
  MVA. Avgiftspliktig leverandørgebyr føres som eget kjøp med bilag.
- Tolvmånederskontrollen undersøker også tidligere grensepasseringer ved tilbakedatering.
  Inklusjon av samme kalenderdato året før må avklares før regelen utvides til senere år.
- Årsgrunnlaget må gjennomgås sammen med innehaverens øvrige opplysninger. Rapportkodene
  og skatteavstemmingen er underlag, ikke en ferdig innsendt personlig skattemelding.
