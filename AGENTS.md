# enk_norge: driftsmanual for agenter

Gjenbrukbar norsk ERPNext-tilpasning for enkeltpersonforetak. Konsulenttjenester og SaaS er de
første brukstilfellene. Les denne fila først.

Finnes `AGENTS.local.md` i rotmappa, les den også. Den er gitignorert og beskriver den lokale
maskinen og eierens egen drift. Det som står der, skal aldri inn i versjonerte filer.

## Grunnregelen, som aldri brytes

**Dette er en Frappe-app ved siden av ERPNext. Det er ikke en fork.**

Skal vi gripe inn i ERPNexts logikk, gjøres det gjennom Frappes hooks i `enk_norge/hooks.py`
(`doc_events`, `override_doctype_class`, `override_whitelisted_methods`). Vi redigerer
**aldri** filer under `apps/erpnext/` eller `apps/frappe/`.

Grunnen: så lenge vi holder oss til vår egen app, kan vi oppgradere ERPNext ved å endre versjon
i `apps.json` og kildepinnene i bygge-workflowen, bygge, teste og kjøre `bench migrate`.
Bygge-workflowen verifiserer de faktiske kildecommittene for Frappe og ERPNext.
Det krever versjonskontroll og verifisering. Patcher noen ERPNext-kode direkte, arver vi
vedlikeholdsbyrden til et prosjekt på hundretusenvis av linjer, og da er hele arkitekturvalget
bortkastet.

Ser du deg selv i ferd med å redigere i `apps/erpnext/`: stopp, og finn hooken i stedet.

## Utviklingsmiljø

Dev-miljøet er MariaDB, Redis og en frappe-bench i containere, med Docker eller rootless Podman.
Skriptene ligger i appen:

```bash
bash scripts/dev-setup.sh   # én gang, og ved behov; idempotent
bash scripts/dev.sh start   # daglig
```

Oppsettet lager `~/frappe-dev/` og kloner appen til
`~/frappe-dev/development/frappe-bench/apps/enk_norge`. Den klonen er arbeidskopien benchen
bruker. Før kodeendringer: sjekk `git status` der og bevar ucommittert arbeid. Ikke kopier,
reset eller overskriv endringer automatisk.

URL-en er normalt `http://dev.localhost:8000` (Administrator / admin). Er porten opptatt, sett
`ENK_DEV_HTTP_PORT` i `~/frappe-dev/.env`. `dev.sh start` og `dev.sh status` skriver faktisk
port. Tjenesten skal bare lytte på localhost.

Daglige kommandoer: `start`, `stop`, `status`, `logs`, `shell`, `bench <args>`, `migrate`,
`console` og `fixtures`. Se [docs/utvikling.md](docs/utvikling.md) for rutinen og
kontrollkommandoene.

Produksjonsdatabaser røres aldri fra dev-miljøet.

Kjør `bash scripts/verify.sh` fra arbeidskopien for regnskapstestene og Playwright på et
disponibelt testsite. Se [lokal verifisering](docs/utvikling.md#lokal-verifisering).

## Arbeidsflyten

```
les instruks og sjekk status  →  rediger i egen arbeidskopi  →  bash scripts/verify.sh
   →  commit + push til aktiv gren  →  CI sjekker grenen
```

`bench migrate` i dev **før** deploy er ikke valgfritt. Det er der en ERPNext-oppgradering som
brekker appen vår skal avsløres, ikke i produksjon.

### Frontend

ENK-siden er en Frappe-bundle: `enk_norge/public/js/enk_norge.bundle.js` importerer
ES-modulene under `public/js/enk/`, og stilene ligger i `public/css/*.bundle.css`. Rutetabellen
(`SECTIONS`) står i `public/js/enk/core.js`, og menyen i `workspace_sidebar/enk_norge.json` må ha
samme etiketter og `vis`-verdier. Endringer her krever `bench build --app enk_norge`
(eller `bench watch`). `public/dist/` er gitignorert, så bundlen bygges i imaget og
committes aldri.

### Tilpasninger som lages ved å klikke

Custom fields, print formats, workflows og kontoplan-maler settes ofte opp i grensesnittet. De
finnes da **bare i dev-databasen** og forsvinner ved gjenoppbygging. Riktig løkke:

1. Klikk det på plass i dev-sitet.
2. Legg doctypen inn under `fixtures` i `enk_norge/hooks.py`, med filtre når bare et avgrenset
   utvalg skal eksporteres.
3. Kjør `bash scripts/dev.sh fixtures`. De skrives som JSON inn i appen.
4. Commit dem. Nå følger de med imaget og legges inn av `bench migrate` i produksjon.

### Migrasjoner

Endringer som må kjøres mot eksisterende data hører i `enk_norge/patches.txt` + `patches/`.
`bench migrate` kjører dem. Beregninger og valideringer skal ligge i **testbar kode** her, ikke
i vurderinger en språkmodell gjør der og da. Det er hele poenget med at dette er et program og
ikke en samtale.

## Deploy

CI bygger `ghcr.io/<eier>/erpnext-enk:v16-<sha>` ved push til `main`. Før deploy migreres det
vanlige dev-sitet som beskrevet i utviklingsveiledningen. Utrulling er et bevisst
steg: backup, bytt image, installer manglende apper, `bench migrate`, verifiser. Se
[deploy-veiledningen](docs/deploy.md).

**Produksjonsstacken skal ikke ha automatisk image-oppdatering** (for eksempel Watchtower).
Et nytt image må alltid følges av `bench migrate`. Ikke legg det på «for konsistens» med andre
tjenester.

## Feller som allerede har bitt oss

- `sites/apps.txt` mangler ofte avsluttende linjeskift. Et naivt `>>` gir `erpnextenk_norge`.
- `bench get-app` på en mappe som alt finnes i `apps/` spør om å overskrive og avbryter. Appen
  klones derfor på **verten**, og registreres med `pip install -e` + en linje i `apps.txt`.
- `bench get-app` kaller remoten `upstream` og klemmer historikken med `--depth 1`. Vi kloner
  selv for å få en normal `origin`.
- Rootless Podman bruker `userns_mode: keep-id:uid=1000,gid=1000` for å gi containerprosessen
  riktig uid og gid på host-filer. `:z` er en separat SELinux-merking for mounts og trengs bare
  der SELinux er på.
- En `~/.ssh`-mount inn i bench-containeren hjelper ikke: containeren kjører som uid 1000 og får
  ikke lest nøkler som eies av en annen bruker. Git-operasjoner gjøres fra verten.
- `bench new-site` skrur **av** scheduleren. I produksjon må den skrus på igjen.
- `developer_mode` må være på i dev, ellers havner nye DocTypes bare i databasen og ikke som
  filer i appen.
- Førstegangsoppsettet må avsluttes med Frappes `disable_future_access()` og en gyldig
  `desktop:home_page`. Bare å sette `setup_complete` etterlater veiviseren som startside
  og kan gi en omlastingsløkke på `/desk`. Test ny innlogging etter oppsett, også som vanlig bruker.
- Test ENK-flyter som en vanlig eierbruker med `OWNER_ROLES`, ikke som Administrator. Kunder krever
  Sales User og leverandører Purchase Master Manager. `frappe.get_list` på barnetabeller som
  Purchase Taxes and Charges feiler for vanlige brukere; les radene fra det lastede bilaget.
- Et site laget med ENK-veiviseren har ikke ERPNexts eksempeldata. Varegruppetreet kan være tomt,
  og standardgrupper som «Services» mangler. Opprett eller finn roten før du lager en vare.
- En `frappe.ui.Dialog` krasjer når en sammenleggbar seksjon (`collapsible: 1`) inneholder et
  påkrevd felt. Gi feltet standardverdi og valider i koden i stedet.
- Beløp fra API-et er tekst med punktum. Gjør dem til `Number` før de blir standardverdi i et
  valutafelt, ellers leser det norske formatet punktum som tusenskille og 12000.0 blir 120 000.
- ERPNexts Subscription lager fakturakladder automatisk hver natt. Kladdene mangler ENK-feltene og
  blokkerer periodens ENK-faktura. Abonnement videreføres derfor fra forrige bokførte faktura.
- En funksjon som kalles fra grensesnittet må være hvitelistet. Sjekk alle `method:`-kall mot
  `frappe.whitelisted` etter endringer; inntektsføring av abonnement manglet dette lenge uten at
  noen test merket det.
- Frappes datovelger kan låse hele siden i en løkke mellom velgeren og feltet. Det skjedde i
  produksjon, men lot seg ikke gjenskape lokalt etter første rettelse. Faktura- og kjøpsskjemaet
  bruker derfor et tekstfelt for dato via `with_defaults` og `use_native_dates`. Nettleserens
  `<input type="date">` ble forkastet fordi den viser datoen i nettleserens språk, for eksempel
  amerikansk måned/dag.
- Systemets datoformat leses fra standardverdien `date_format`, ikke bare fra System Settings.
  Setter du feltet med `set_single_value`, må du også kjøre `frappe.db.set_default`.
- Når en ERPNext-fakturakladd endres, må `payment_schedule` tømmes. Ellers tar ERPNext
  forfallsdatoen fra den gamle betalingsplanen og ignorerer den nye.
- Desk ruller i en indre container, ikke i dokumentet. Playwrights `fullPage` gir derfor bare
  viewporten. Mål eller scroll containeren, eller gjør viewporten høy nok.
- `frappe.ui.set_theme('Dark')` gir ikke mørkt tema i Desk. Bytt tema som brukeren, med
  `frappe.core.doctype.user.user.switch_theme`.
- Frappes `textarea.form-control` får høyde 120px og slår egne høyderegler. Sett høyden på nytt
  med en selektor som også har `.form-control` (se `.enk-line-desc.form-control`).
- En kreditnota frigjør timene i ERPNext (`sales_invoice` nullstilles), men timesheeten kan ikke
  kanselleres så lenge en bokført faktura peker på den. Timer som er frigjort på den måten må
  faktureres på nytt eller føres på nytt, ikke flyttes mellom timesheets.
- Timefakturaer med ulike priser får fritekstlinjer uten vare. ERPNext tillater ikke samme vare på
  flere linjer, så `billing.py` lager én linje per pris.
- Fakturamalen kjører inne i Frappes utskrifts-CSS, som har Bootstrap. Klassenavn som `label`
  og `table` får da Bootstraps stil. Bruk egne navn som `lbl` og `val` i malen.
- En innloggingsproxy foran sitet, for eksempel Cloudflare Access, sperrer også serverens egne
  CSS-kall under PDF-generering. ENK-fakturaens nedlasting bruker site-innstillingen
  `enk_pdf_asset_origin` for interne statiske ressurser. Se deploy-veiledningen. Ikke sett
  offentlig `host_name` til en intern URL.

- En regel med selektoren `.print-format` i en utskriftsmal leses av Frappe som PDF-marg, men
  gjelder også som vanlig CSS på elementet. En stor `margin-bottom` gir da en tom side til slutt
  når siste side er nesten full. Malene nuller den med `div.print-format`, som Frappe ikke leser.
  Marger gjelder hele PDF-en, så timelisten rendres som egen del (`printing._render_pdf`).

- Frappe sletter vedleggene etter selve dokumentet. En `on_trash`-hook på File kan derfor ikke
  laste forelderen med `frappe.get_doc`; les den med `frappe.db.get_value` og tål at den er borte.

- ERPNext avviser fakturaer som ikke ligger i et regnskapsår. Det lokale test.localhost har
  ERPNexts «_Test Fiscal Year» for alle år og skjuler slike feil; det ferske sitet i
  `scripts/verify.sh` har bare året fra oppsettet. Kode som lager bilag frem i tid må opprette
  eller kreve året selv (se `setup.ensure_fiscal_year`).
- All bokføring datert i et år utenfor `RULE_YEARS` i `norway_rules.py` stoppes, også vanlige
  fakturaer. Et nytt år må gjennomgås og åpnes før 1. januar (se regelgrunnlaget, «Regelår»).
- En salgsfaktura kan ikke bokføres før fakturadatoen (`validation.validate_transaction`). Tester
  som bokfører salg datert etter dagens dato, må patche `enk_norge.validation.today`.
- Et Link-felt som peker på en fakturakladd, gjør at Frappe nekter å slette kladden
  (`LinkExistsError`). ENK Recurring Invoice lagrer derfor `last_invoice` og `start_invoice` som
  Data.
  2027 var sperret til 2026-12-15 uten at noen test merket det, fordi testene bruker 2026-datoer.

- Desk sender dokumentet som JSON når det lagres, med datoer som tekst. `get_doc_before_save()`
  har datoobjekter. Sammenlign derfor med `cstr` i valideringer som stopper endringer, ellers ser
  hver lagring fra Desk ut som en endring (vernet i ENK Settings stoppet slik alle lagringer).

- ENK-siden har eget skall (`shell.js`) som skjuler Desks ramme mens `body.enk-shell` er satt.
  Nyere Frappe 16 (prøvd med 16.65) har egen ruting for moduler, og der ble
  `/desk/enk-norge/bank` til Bank-listen i stedet for ENK-siden. Dev-oppsettet uten `--verify`
  henter siste `version-16`, så slike feil kan dukke opp lokalt før pinnene endres.
  `tests/browser/shell.spec.mjs` åpner alle seksjonene og fanger det.
- Frappe bytter inn et Desk-skjema først når metadata er lastet, etter ruteendringen. Skallet
  følger derfor `page-change` på `document`. Med bare `frappe.router.on("change")` ble
  `body.enk-shell` stående på skjemaet bak «Åpne i ERPNext», uten Desks meny.
- Frappes `handle_escape_key` tar fokus bort fra aktivt element. Egne ark og menyer må stoppe
  Escape-hendelsen selv og sette fokus tilbake på knappen som åpnet dem.
- Skallets klasser heter `enk-bar-*` og `enk-shell-sheet-*` fordi `enk-tab` og `enk-sheet`
  allerede er filterfaner og bilagsark. Søk etter et klassenavn før du tar det i bruk.
- Desk har en tom `<header>` i `.main-section`. Med skallets egen ramme gir den to
  banner-landemerker, som axe avviser. Temaet skjuler den.
- Avstanden mellom blokkene på ENK-siden settes av én regel for direkte barn av
  `.enk-norge-page` og `.enk-stack` (16, 24 eller 32 px). En visning som pakker innholdet i en
  egen beholder, gir den klassen `enk-stack`, og en beholder rundt overskriften `enk-header-slot`.
  Egne marger på blokkene bryter rytmen, og `shell.spec.mjs` måler den.
- Frappe setter `letter-spacing: 0.02em` på `.frappe-control`, skjemafelt, dialoger og
  nedtrekksmenyer. Felt arver ikke fra `body`, så temaet nuller det eksplisitt.
- Et linjeskift-element i en flex-rad (`flex-basis: 100%; height: 0`) gir dobbel `row-gap`, og
  negativ marg hjelper ikke. Hurtigføringen på Timer bruker derfor `margin-top` per felt.
- Den negative margen på `.enk-tabs` slår gjennom en vanlig blokkbeholder. Beholderen trenger
  `display: flow-root`, slik `.enk-tabs-gap` har.
- Desks `desk.html` har ikke `viewport-fit=cover`. Uten den er `env(safe-area-inset-*)` 0 på
  iPhone, og i hjemskjerm-appen havner fanelinjen under hjemlinjen. `enk_pwa.bundle.js` (app- og
  web-include) legger den på og setter `theme-color`, som ellers er Frappes blå i statuslinjen.
  Bruk `--enk-safe-*` i CSS, så testene kan late som de har en hjemlinje.
- Frappe gjør dialogfoten klebrig nederst på skjermen. Sikker sone må derfor ligge i foten, ikke i
  `.modal-content`. Escape lukker ikke en Frappe-dialog når et felt har fokus; bruk lukkeknappen
  i tester.
- Python-skript som starter Frappe direkte (`frappe.init`) må kjøres fra `sites/`. Frappe skriver
  logger til `../logs` relativt til arbeidsmappa og stopper med `FileNotFoundError` ellers.

## Agenter

`agent/enk.mjs` og `agent/SKILL.md` lar en ekstern LLM-agent bruke ENK-metodene over REST med
API-nøkkel. Skriptet slipper bare gjennom `enk_norge.*` og opplasting av bilag. Det er et mykt
vern: brukeren har eierrollene og kan nå mer via Frappes generelle API. Nye eller endrede
hvitelistede metoder må inn i tabellen i `enk.mjs` og beskrives i `SKILL.md`. Noen moduler
(`vat`, `deferrals`, `settlement`, `year_end`) hvitelister via `_wl(...)` nederst i fila, ikke med
dekoratør; søk etter begge når tabellen oppdateres.

## Konvensjoner

- **Norsk** i dokumentasjon, commit-meldinger og kommentarer. Kode, DocType-navn og felt på
  engelsk der Frappe forventer det.
- Datoer absolutte (YYYY-MM-DD).
- Varige lærdommer om denne appen dokumenteres her. Maskin-, vert- og driftsdetaljer for en
  bestemt installasjon hører ikke hjemme i repoet; de står i `AGENTS.local.md` eller i eierens
  egne driftsnotater.
- Bruk fiktive navn, organisasjonsnumre, kontonumre og kontaktopplysninger i tester og
  eksempler, aldri ekte foretaksdata.

## Norske regnskapsfunksjoner

Les [regelgrunnlaget](docs/norske-enk-krav.md) og [utviklingsplanen](docs/enk-produktplan.md)
før regnskapsarbeid. Krav og lokal ERPNext-kode er undersøkt 2026-09-17.
Implementasjonen utvikles og prøves med fiktive bilag. Se
[implementering og verifisering](docs/implementering.md) for bevis og gjenstående arbeid;
kode i repoet betyr ikke at funksjonen er verifisert i produksjon.

Gjenbruk ERPNexts fakturaer, betalinger og hovedbok. Norsk kontoplan, MVA-regler,
eiertransaksjoner, saldogrupper og rapportmapping hører i denne appen. Avklar lisens for
kontoplan/kodelister før kopiering. SAF-T, kontrollspor, fakturanummerering og arkiv skal
inngå før ordinær bokføring tas i bruk; SAF-T er ikke en valgfri sluttfase.

Skattemelding, MVA-melding og SAF-T er forskjellige leveranser. Ikke lov direkte innsending
uten en verifisert integrasjon. Regler, satser og skjema må knyttes til riktig inntektsår.
Bruk fiktive bilag og separat testsite, test eksakte terskler og avstem eksport mot hovedbok.
Virksomhetstype og registreringsstatus må avklares før automatiske skatteregler velges.
Foretaksnavn, organisasjonsnummer, eier, bank og avgiftsstatus skal være konfigurasjon per
foretak, aldri hardkodet. Gjenbruk også ERPNexts prosjekt-, time- og
abonnementsfunksjoner der de dekker behovet. Støtte for andre bransjer skal være eksplisitt;
en generell ENK-modul betyr ikke at alle særregler allerede er dekket.
