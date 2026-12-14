# EHF

Fra 2027-01-01 skal bokføringspliktige sende e-faktura til bokføringspliktige kunder som kan
motta den, det vil si kunder som er registrert i ELMA/Peppol. Godkjente formater er EHF
Fakturering og Peppol BIS Billing 3.0 eller nyere (bokføringsforskriften § 5-2-9). Plikten til å
motta e-faktura kommer 2030-01-01.
[Skatteetaten: Plikt til å sende e-faktura](https://www.skatteetaten.no/bedrift-og-organisasjon/starte-og-drive/rutiner-regnskap-og-kassasystem/pliktig-efaktura/)

## Slik lages EHF-en

`einvoice.py` leser en Sales Invoice og lager en fakturamodell. `ehf.py` kontrollerer modellen
og bygger UBL-XML etter Peppol BIS Billing 3.0. Kreditnota blir `CreditNote` med referanse til
fakturaen den krediterer. Fakturaens PDF legges ved i XML-en.

Selgeren leses fra fakturaens snapshot når den er bokført, og fra ENK-innstillingene når den er
en kladd. En kladd har allerede sitt endelige nummer, så kontrollen av kladden gjelder den
EHF-en som sendes etter bokføring.

- Foretak uten MVA-registrering bruker avgiftskategori `O` uten MVA-nummer, med grunnen
  «Selger er ikke registrert i Merverdiavgiftsregisteret».
- MVA-registrerte foretak bruker kategori `S` med `NO<orgnr>MVA` og én delsum per sats.
  Fritak bruker `E` med grunnen fra fakturaen.
- Kundens referanse (`po_no`, «Deres ref.») er påkrevd. Kreditnotaen arver den fra fakturaen.
- Kunden identifiseres med organisasjonsnummeret (`0192:<orgnr>`) fra kundens `tax_id`.
- Betaling er bankoverføring til foretakets kontonummer. KID sendes ikke. Fakturanummeret legges
  ikke i `PaymentID`, fordi mottakere kan lese feltet som KID.
- Enheter oversettes til UN/ECE-koder i `ehf.UNIT_CODES`. Andre enheter stopper EHF-en.
- Utenlandske kunder, annen valuta enn NOK og eksport av tjenester stoppes foreløpig.

`ehf.check` regner summene på nytt og stopper når de ikke stemmer med bilaget. Deretter
validerer `ehf_rules.py` XML-en mot UBL 2.1-skjemaet, EN 16931 (CEN 1.3.17) og Peppol BIS
Billing 3.1.0, som er påbudt fra 2027-02-22. Advarselen NO-R-002 om «Foretaksregisteret» vises
ikke, fordi den gjelder AS, ASA og filialer og ikke ENK.

`einvoice.ehf_check(name)` gir `errors` og `warnings` for en kladd eller faktura.

## Reglene

Reglene ligger ikke i repoet, fordi Peppols regelfiler ikke har en lisens som tillater
videredistribusjon. De hentes fra kildene i `ehf_rules.ARTIFACTS`, med låst versjon og sjekksum,
og lagres under `sites/<site>/private/enk_ehf_rules`. `bench migrate` henter dem. Mislykkes det,
logges feilen, og kontrollen svarer med feil til reglene er på plass. En faktura som ikke er
validert, skal ikke sendes.

Peppol-reglene er i Schematron og kompileres med ISO Schematron-skjelettet (MIT) og Saxon
(`saxonche`), fordi de krever XSLT 2.0.

Ny regelversjon: oppdater URL, commit og sjekksum i `ARTIFACTS`, sett `PEPPOL_VERSION`, og
kjør `test_ehf` og `test_einvoice`.

## Sending gjennom Recommand

`peppol.py` sender gjennom [Recommand](https://recommand.eu), et Peppol-aksesspunkt med et
API som tar imot ferdig UBL-XML. Gratisplanen har 25 dokumenter i måneden, sendte og mottatte
til sammen, og €0,30 per dokument utover det.

Oppsett:

1. Opprett konto hos Recommand og registrer foretaket med organisasjonsnummer, bare for sending.
   Recommand verifiserer foretaket før det kan sende i produksjon.
2. Lag en API-nøkkel. Legg inn nøkkel og hemmelighet under «EHF via Recommand» i ENK Settings.
   Selskaps-ID-en kan stå tom: appen finner den hos Recommand fra organisasjonsnummeret og lagrer
   den. Hemmeligheten lagres som passordfelt og hører aldri hjemme i Git.
3. Prøv først med et testteam (playground) i Recommand, som ikke sender til Peppol.

Flyten for én faktura:

- Bare bokførte fakturaer i NOK sendes. Kunden slås opp i Peppol-katalogen, og EHF-en med PDF
  valideres før sending.
- XML-en lagres som privat fil på fakturaen, og status settes til `Sending` og committes før
  kallet. Kallet har en idempotensnøkkel avledet av site, fakturanummer og forsøksnummer.
- Svaret gir `Pending`, `Delivered` eller `Failed`. Tidsavbrudd, 409, 500 og andre uklare svar
  gir `Unknown`.
- `retry_ehf` leter først etter fakturaen blant sendte dokumenter hos Recommand og sender ellers
  samme fil med samme nøkkel. Recommand gjentar da det første svaret i stedet for å sende på nytt.
- Bare `Failed` kan sendes på nytt, med ny nøkkel. `give_up_ehf` gjør `Unknown` om til `Failed`
  når brukeren har kontrollert at fakturaen ikke kom fram.
- `poll_pending` henter leveringsstatus hvert kvarter. Produksjonen står bak en innloggingsproxy
  og kan ikke ta imot webhooks.

Det sendes aldri e-post som reserve. En feil skal synes på fakturaen og på oversikten.

`enk_peppol_base_url` i site-konfigurasjonen overstyrer adressen til Recommand. Den brukes bare
til lokal klikktest mot en falsk tjeneste, aldri i produksjon. `test_peppol` erstatter
`peppol._request` med en falsk Recommand.

## Ikke laget ennå

- Mottak av EHF (påkrevd fra 2030-01-01).
