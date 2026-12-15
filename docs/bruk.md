# Kom i gang med ENK Norge

Oppsettet og bilagene fylles ut av den som driver foretaket. Eksempeldata hører hjemme på
testsite. Se [verifiseringsstatus](implementering.md) før du tar en ny versjon i bruk.

Alt daglig arbeid skjer på ENK-siden, `/desk/enk-norge`. ERPNext gjør bokføringen i
bakgrunnen, men du trenger ikke åpne ERPNexts egne skjemaer. Hvert bilag har likevel en
liten lenke «Åpne i ERPNext» nederst, for de sjeldne tilfellene der det trengs.

## Foretaksoppsett

Åpne sitet og logg inn med Administrator-kontoen som ble laget da sitet ble opprettet. Står
sitet bak en innloggingsproxy, for eksempel Cloudflare Access, har den og ERPNext hver sin
innlogging.

Ved første innlogging starter ENK-veiviseren. Oppgi din egen bruker, foretaket,
organisasjonsnummer, adresse, bank og datoen regnskapet starter. Bekreft MVA-status og
eventuell dato registreringen gjelder fra. Veiviseren oppretter brukeren med passordet du
velger, og kontoplan og kontoer for foretaket. Logg deretter inn med din egen bruker.

Kontroller tidligere fakturaer og regnskap før du bekrefter historikken. Eksisterende saldoer
blir ikke hentet automatisk fra et annet system.

Bruk ett site per eier. Kunder og leverandører deles mellom alle foretak på samme site, og
regnskapsbrukere ser alle foretak med mindre en administrator begrenser dem med
User Permission på Company.

## Slik er siden bygget opp

ENK-siden har sin egen ramme i stedet for Desks meny. På PC står menyen til venstre: foretaket
og MVA-statusen øverst, knappen «Ny», hovedseksjonene og under «Mer» resten. Nederst velger du
tema (lyst, mørkt eller auto) og logger ut. På mobil står Hjem, Salg, Ny, Kjøp og Mer i en linje
nederst på skjermen. «Mer» åpner et ark med de andre seksjonene, temavalget og Logg ut.

Hver seksjon har en egen adresse under `/desk/enk-norge`, og valgt fane ligger i adressen, så
du kan åpne en liste direkte eller bruke tilbake-knappen i nettleseren. Skjemaer og bilag åpnes
som hele sider, ikke som dialoger. Temaet lagres på brukeren og følger med til andre enheter.

| Seksjon | Hva du gjør der |
|---|---|
| Hjem | Ser hva som venter, resultatet hittil i år, MVA-grensen og inntekter og kostnader per måned. |
| Salg | Fakturaer og tilbud. |
| Kjøp | Kjøp og utgifter. |
| Timer | Fører og fakturerer konsulenttimer. |
| Produkter | Tjenester og varer du selger ofte. |
| Prosjekter | Samler timer og fakturaer per jobb. |
| Kontakter | Kunder og leverandører. |
| Bank | Avstemming, posteringer, bankimport, innskudd og uttak, utbetalinger. |
| Rapporter | Resultat, balanse, hovedbok og reskontro. |
| MVA | MVA-grunnlag og levering. |
| Årsoppgjør | Sjekkliste, årsrapport, utstyr og saldogrupper, SAF-T. |
| Foretak | Opplysninger, kontaktinformasjon og MVA-registrering. |

Søkefeltet i sidehodet finner bilag, kontakter, produkter og prosjekter på tvers av
seksjonene. På mobil er det en søkeknapp. Knappen «Ny» i menyen har de vanlige handlingene:
faktura, kvittering, timer, tilbud, kunde, leverandør og annet bilag. Seksjonene har i tillegg
sin egen «Ny»-knapp.

### Hjem

Øverst står resultatet hittil i år, med inntekter, kostnader og bankkontoen slik den står i
regnskapet. Tallene kan trykkes på og viser bilagene de består av. Er foretaket ikke
MVA-registrert, viser kortet omsetningen siste 12 måneder mot grensen på 50 000 kr.
Snarveiene under lager en kvittering, fører timer eller lager en faktura.

«Venter på deg» er en liste over det som venter: kladder som ikke er bokført, forfalte og
ubetalte fakturaer, kjøp uten kvittering, ufakturerte timer og banklinjer som venter på
avstemming. Hver linje har en knapp som åpner riktig liste.

Diagrammet viser inntekter og kostnader per måned, og listen under viser kostnadene per type.
Et trykk på en måned eller en type åpner bilagene.

### Lister

Salg og Kjøp er lister med faner og antall. Salg har Alle, Kladder, Ubetalt, Forfalt, Betalt
og Kreditnotaer. Kjøp har Alle, Kladder, Ubetalt, Betalt, Kreditnotaer og Mangler kvittering.
Øverst står utestående og forfalt beløp. Du kan søke på nummer, kunde eller leverandør. Hele
raden er en lenke til bilaget. Tomme lister forklarer hva siden er for.

### Kontakter

Kontakter viser kunder og leverandører. En kontakt har organisasjonsnummer, e-post for
faktura, fakturaadresse og land. Detaljsiden viser utestående og bilagene til kontakten.
Endringer gjelder nye bilag. Bokførte fakturaer beholder opplysningene de ble sendt med.
Foretakets egen adresse, telefon og e-post retter du under Foretak.

### Produkter

Et produkt er en tjeneste eller vare med navn, pris uten MVA og enhet. Velger du produktet på
en faktura- eller tilbudslinje, fylles beskrivelse og pris inn, og du kan endre dem på linjen.
Linjen husker produktet, så salget kan rapporteres per produkt. «Faktureres» er enten ved behov
eller hver måned. Et produkt som faktureres hver måned, for eksempel drift, har pris per måned
og slår på «Gjenta hver måned» når du velger det på en faktura. Endrer du prisen på et slikt
produkt, spør appen om de aktive faste fakturaene skal få den nye prisen fra neste kladd. Produkter
du ikke bruker mer, kan deaktiveres. De vises da ikke i nye tilbud.

### Prosjekter

Et prosjekt har en kunde og et navn. Timer og fakturaer kan knyttes til prosjektet.
Prosjektsiden viser timer, fakturert og ufakturert beløp, og fakturaene. Et prosjekt med timer
eller fakturaer kan ikke slettes eller få ny kunde, men det kan avsluttes og åpnes igjen.

## Kladd og bokføring

Alt du registrerer blir først en kladd. Åpne kladden, kontroller beløpet og trykk «Bokfør».
Siden ber deg bekrefte før bokføring, og viser hva som mangler hvis bilaget ikke kan
bokføres, for eksempel en kvittering.

«Rediger kladd» åpner skjemaet med opplysningene fylt inn, og kladden beholder nummeret.
Det gjelder også fakturakladder som er laget fra timer: du kan endre dato, forfall, tekst,
referanse og timene, og fakturanummeret står fast. Kladder som ikke er laget i ENK-flaten, for
eksempel fra abonnement eller import, kan ikke redigeres. Slett dem og lag dem på nytt fra
kilden.

En slettet fakturakladd etterlater et hull i fakturanumrene, så rediger heller enn å slette.
Et bokført bilag kan ikke endres eller slettes. Feil retter du med kreditnota.

## Bilaget

Bilaget vises som dokumentet ser ut, med linjer og summer. Til høyre står status og ett
tydelig neste steg som primærknapp, for eksempel «Bokfør», «Send på e-post» eller «Merk som
betalt». Andre handlinger ligger under «Flere handlinger». Betalinger, vedlegg og
e-postlogg står på samme side. På mobil kommer neste steg øverst.

## Faktura

Velg «Ny faktura» i Salg. Velg kunden, eller lag en ny med «Ny kunde». En ny kunde trenger navn
og fakturaadresse, og bedrifter kan få organisasjonsnummer og e-post. Fakturaadressen hentes
automatisk når kunden er valgt.

Legg inn én linje per vare eller tjeneste: beskrivelse, antall og pris. «Legg til linje» gir
flere linjer, for eksempel en linje per modul. Summen vises mens du skriver. En linje kan
lagres som produkt for senere bruk.

Har kunden bedt om en referanse, for eksempel et bestillingsnummer, skriver du den i «Kundens
referanse». Den står på fakturaen som «Deres ref.».

Prisen er uten MVA. Er foretaket ikke MVA-registrert, er prisen det kunden betaler, og
fakturaen nevner ikke MVA. Er foretaket registrert, legges 25 % MVA til, og fakturaen viser
grunnlag, MVA og organisasjonsnummer med «MVA».

Fakturaene nummereres fortløpende fra 1001. Har sitet flere foretak, får hvert foretak et eget
prefiks. Seksjonen «MVA og utenlandsk kunde» trenger du bare for kunder i utlandet, unntatt
omsetning eller abonnement.

Når pengene kommer inn, trykker du «Merk som betalt» og oppgir datoen. Har kunden bare betalt
en del, endrer du beløpet. Fakturaen står da som ikke betalt til resten er kommet inn.
Betalingen registreres og bokføres med en gang, og står inne i fakturaen. Bankavstemmingen kan
også registrere betalingen (se Bank).

Ved feil på en bokført faktura lager «Lag kreditnota» en kladd som viser til originalen.
En erstatningsfaktura får eget nummer.

For en kunde i utlandet kan fakturaen stå i valuta. Oppgi valuta, kurs til NOK, kurskilde
og kursdato. Valutasalg krever avgiftsbehandlingen «Tjeneste til utenlandsk bedrift».

### E-post og purring

Fra en bokført faktura sender «Send på e-post» fakturaen som PDF. Mottaker er kundens
e-postadresse, og emne og tekst er ferdig utfylt, men du kan endre dem. Kreditnotaer sendes
på samme måte. Bilaget viser at og når e-posten er sendt, og tilbyr «Send på nytt».

Er en faktura forfalt, har bilaget «Send purring». Purringen er en e-post med PDF og forfalt
beløp. Appen legger ikke til purregebyr.

### EHF

Kunder som er registrert i Peppol, får fakturaen som EHF. Bilaget sjekker kunden mot
Peppol-katalogen og kontrollerer EHF-en mens fakturaen er en kladd. Feil, for eksempel manglende
«Deres ref.», vises før du bokfører, fordi en bokført faktura ikke kan rettes. Ny faktura og
timefaktura foreslår kundens referanse fra forrige faktura.

En kladd som er kontrollert uten feil, får «Bokfør og send EHF», som bokfører og sender i samme
klikk etter at du har sett panelet. Etter bokføring er «Send EHF» hovedknappen. Panelet viser mottaker, Peppol-adresse, beløp og
forfall, og «Forhåndsvis PDF» viser PDF-en som følger med. Ingenting sendes før du trykker
«Send EHF». Bilaget viser deretter status: venter på kvittering, levert eller feilet. Statusen
hentes hvert kvarter, eller med «Oppdater status». Den sendte XML-en lagres som privat vedlegg.

Er det uklart om en sending kom fram, tilbyr bilaget «Prøv igjen». Den sjekker først om
fakturaen er mottatt og sender ellers samme forsendelse, så kunden ikke kan få den to ganger.
Feilede og uavklarte sendinger står under «Venter på deg» på Hjem. Oppsettet står
i [EHF](ehf.md#sending-gjennom-recommand).

E-post krever en standard utgående e-postkonto på sitet. Finnes ingen, sier panelet fra, og
du kan i stedet laste ned PDF-en og sende den selv.

### Kontantsalg

Er salget betalt med en gang, velger du «Betalt med bank», «Betalt med kort» eller «Betalt
med Vipps» under Betaling i fakturaskjemaet. Betalingen bokføres sammen med fakturaen. Det
gjelder bare salg i NOK. I andre valutaer velger du «Ikke betalt ennå» og registrerer
betalingen etterpå.

## Tilbud

Tilbud ligger under Salg, ved siden av fakturaene. Et tilbud har kunde, linjer, «Gyldig til»
og en tekst om leveransen. Fanene er Alle, Utkast, Sendt, Akseptert, Avslått og Utløpt.

Et tilbud er et utkast til du har sendt det. Du sender det på e-post med PDF, eller laster ned
PDF-en og merker det som sendt selv. Når kunden svarer, merker du tilbudet som akseptert eller
avslått. Et avslått tilbud kan åpnes på nytt. «Gjør om til faktura» lager en fakturakladd med
linjene fra tilbudet. Kladden må kontrolleres og bokføres som andre fakturaer. E-post krever
utgående e-postkonto, som for fakturaer.

## Timer

Øverst i Timer fører du dato, kunde, antall timer, timepris og hva du jobbet med, eventuelt
med et prosjekt. Skjemaet blir stående åpent, så du kan føre flere linjer etter hverandre.
Prisen foreslås fra forrige time for kunden.

Timene ligger i tre faner:

- Ufakturert: timene samles per kunde med delsum og knappen «Fakturer».
- På fakturakladd: timer på en kladd som ikke er bokført.
- Fakturert: timer på bokførte fakturaer, med lenke til fakturaen.

Du kan rette dato, beskrivelse, timer og pris på en rad, og fjerne timer du har ført feil.
Ligger timen på en fakturakladd, oppdateres kladden, og den beholder nummeret. Fakturerte
timer kan ikke endres. Retter du fakturaen med kreditnota, blir timene ufakturerte igjen, og
du kan fakturere dem på nytt eller føre nye timer.

«Fakturer» ber om fakturadato, forfall og teksten som skal stå på fakturaen, og lager en
kladd. Har timene samme pris, blir det én linje med timepris. Har de ulike priser, får
fakturaen en linje per pris. Kontroller kladden og bokfør fra bilaget.

Under «Produkter og andre linjer» kan du legge til produkter og fritekstlinjer på samme faktura.
De har samme MVA som timene, og de står igjen når du endrer timene. Du kan også endre dem når du
redigerer kladden.

Faktura-PDF-en til en timefaktura har timelisten på egne sider etter fakturaen. Timelistesidene
har ikke betalingsinformasjonen nederst, så en lang timeliste får plass på færre sider. Siden har
tittelen «Timeliste»,
en linje med fakturanummer og periode, og en tabell med dato, beskrivelse, prosjekt (når noen
timer har det) og timer, med sum timer. Timepris vises bare når fakturaen har flere priser.
Listen har ingen beløp. Siden følger med i nedlastingen og i e-posten, og vises også på
kladden. Produkter og fritekstlinjer står bare på første side. Kreditnotaer får ingen timeliste.

## Abonnement

Kryss av for «Abonnement eller forskudd for en periode» når du lager fakturaen. Oppgi
tjenestestart og tjenesteslutt, og last opp avtalen eller ordrebekreftelsen. Fakturadatoen må
være før eller på tjenestestart. Inntekten fordeles over perioden.

På en bokført abonnementsfaktura lager «Lag faktura for neste periode» en kladd med samme
kunde, pris og periodelengde. Avtalen kopieres med. Knappen lager bare én kladd per faktura.
«Registrer opptjent inntekt» lager posteringen for den delen av perioden som er opptjent.

ERPNexts egne abonnementer brukes ikke. De lager fakturakladder automatisk, og de kan ikke
bokføres i et ENK-regnskap.

## Faste fakturaer

En fast faktura går ut hver måned med samme kunde og linjer, for eksempel drift. Du starter den
i «Ny faktura»: kryss av for «Send denne fakturaen hver måned» under «Gjenta hver måned», eller
velg et produkt som faktureres hver måned. Fakturaen du lager blir første måned. Neste måned
lages på samme dag i måneden (høyst den 28.). En faktura som allerede er sendt, gjøres om med
«Gjør til fast faktura»; da starter den faste fakturaen måneden etter. Flytter du fakturadatoen
på første kladd til en annen måned, flytter første måned og månedsteksten seg med. Sletter du
første kladd, slettes den faste fakturaen også. Begge deler gjelder til neste måned er laget.

«Fakturaen gjelder» er enten måneden fakturadatoen er i (forskudd) eller forrige måned
(etterskudd). Fakturadatoen ligger dermed i måneden tjenesten gjelder ved forskudd, og i måneden
etter ved etterskudd. Ved forskudd havner inntekten i riktig måned og riktig år uten egne
periodiseringsbilag. Ved etterskudd kommer desember på fakturaen i januar; det må tas med i
årsoppgjøret som opptjent, ikke fakturert inntekt.

Under Salg → Faste fakturaer endrer du navn, kunde, kundens referanse, linjer, betalingsfrist,
dag i måneden, første og siste måned. Skriv `{periode}` i en linje for å få med måneden, for
eksempel «Drift {periode}». Fakturaen får teksten «<navn>, <måned år>». Mangler den faste
fakturaen kundens referanse, tar den referansen du skriver på en av fakturaene den har laget,
også etter bokføring. Listen viser faste
inntekter per måned, og hver fast faktura viser fakturaene den har laget, med status. «Ikke sendt»
betyr at fakturaen er bokført, men verken sendt på e-post eller som EHF fra appen.

Hver natt lages kladdene for perioder som har kommet. Kladden bokføres og sendes aldri av seg
selv. Den står under kladder på Hjem, og bilaget sier hvilken fast faktura den kommer fra.
Du kan endre den som en vanlig kladd. Er kunden i Peppol, er «Bokfør og send EHF» hovedknappen.

Hver måned lages én gang. Sletter du kladden, kommer den ikke tilbake; bruk «Lag kladd nå» på den
faste fakturaen hvis du vil ha den igjen for neste periode. «Lag kladd nå» lager neste periode,
høyst en måned fram. Ved forskudd får kladden fakturadato i måneden den gjelder, for eksempel
1. januar når den lages i desember. En faktura kan ikke bokføres før fakturadatoen, så den kladden
venter til 1. januar. Etterskudd kan lages når måneden er over. «Sett på pause»
stopper nye kladder, og «Siste måned» avslutter den faste fakturaen. Endringer gjelder kladder som
lages etterpå. Har jobben stått, tas manglende måneder igjen ved neste kjøring.

## Kjøp og utgifter

Velg «Nytt kjøp» i Kjøp. Velg leverandøren, eller lag en ny med «Ny leverandør». Landet
avgjør om kjøpet er en tjeneste fra utlandet, for eksempel et AI-abonnement fra USA.

Skriv hva som er kjøpt og hva det skal brukes til, totalbeløpet på kvitteringen, datoen og
kvitterings- eller fakturanummeret. Nummeret stopper dobbeltregistrering.

Type kjøp:

- Programvare og abonnementer, for eksempel AI-tjenester og nettjenester.
- Utstyr, for eksempel PC, Mac eller telefon. Oppgi hvor lenge du regner med å bruke det.
  Utstyr til 30 000 kr eller mer som varer minst tre år, aktiveres og avskrives automatisk.
  Billigere utstyr kostnadsføres med en gang.
- Annen driftskostnad.
- Bank- og betalingsgebyr.

MVA-sats og fradrag vises bare når foretaket er MVA-registrert. Et uregistrert foretak får
ikke MVA-fradrag.

Brukes kjøpet også privat, åpner du «Brukes også privat» og oppgir hvor mye som gjelder
næringen. Resten føres som privat uttak. Skattemessig fradrag er normalt 100 % av
næringsdelen. Settes det lavere, må du begrunne det.

Valutafeltene vises bare for leverandører i utlandet. Oppgi kurs til NOK, kurskilde og kursdato
fra kvitteringen eller kontoutskriften.

Kjøpet blir en kladd. Trykk «Legg ved kvittering». På mobil kan du ta bilde direkte. Først
når kvitteringen er lagt ved, kan kjøpet bokføres. Fanen «Mangler kvittering» i Kjøp viser
kjøp uten vedlegg.

Velg også hvordan kjøpet ble betalt: «Med egne penger», «Fra foretakskontoen» eller «Ikke
betalt ennå» for en faktura med forfall. Ved de to første registreres betalingen automatisk
på kvitteringsdatoen når du bokfører kjøpet, og listen viser bare kjøpet, for eksempel med
status «Betalt privat». Betalingen står inne i kjøpet. Betaling ved bokføring krever beløp i
NOK, altså beløpet fra kontoutskriften.

Et ENK kan ikke skylde eieren penger. Det du betaler privat, føres som innskudd i foretaket
på kontoen «Innskudd og private utlegg», som er egenkapital. Kostnaden gir fradrag som vanlig,
og foretakets bankkonto i regnskapet blir urørt.

Er kjøpet «Ikke betalt ennå», trykker du «Merk som betalt» på det bokførte kjøpet når det er
betalt, og velger om det ble betalt fra foretakskontoen eller med egne penger.

Betaling i utenlandsk valuta registreres med «Registrer betaling i valuta». Der oppgir du også
beløpet i NOK fra kontoutskriften og kursen, og bokfører betalingen etterpå.

## Annet bilag

«Annet bilag» er en fri postering for det som ikke hører hjemme som faktura, kjøp eller
betaling, for eksempel å rette en feil i regnskapet. Du finner det under «Ny» i
menyen. Oppgi dato, beskrivelse og begrunnelse, og fordel beløpet på kontoer fra den
norske kontoplanen. Debet og kredit må være like store. Dokumentasjon må legges ved før
bilaget kan bokføres. Bilaget er en kladd til du bokfører det.

## Utstyr og avskrivning

Et aktivert kjøp får knappen «Legg i saldogruppe» etter bokføring. Velg gruppe a for
kontormaskiner, PC, Mac og telefon, eller d for maskiner, inventar og verktøy. Du ser årets
skattemessige avskrivning med en gang. Appen oppretter årets saldogruppe ved første kjøp.

Under Årsoppgjør, «Utstyr og saldogrupper», lager «Lag avskrivning» posteringen for bokført
avskrivning ut fra årsrapportens kontrollgrunnlag. «Salg eller uttak av utstyr» gjelder
allerede betalt, dokumentert salg eller uttak før MVA-registrering.

## Bank

Banksiden har et sammendrag og tre faner. Sammendraget viser bankkontoen i regnskapet, en
saldokontroll mot bankfilen og antall linjer som venter.

Avstem: hver linje fra bankfilen står her til den er bokført eller ignorert. Linjen får et
forslag, for eksempel en faktura som er betalt, markert som sikkert treff, sannsynlig eller
usikkert. Bekreft forslaget, eller velg hva linjen er:

- en betaling som allerede er bokført
- betaling av en faktura eller et kjøp, også når det er et gebyr mellom fakturabeløpet og det
  som kom inn
- innskudd fra deg privat, tilbakebetaling av innskudd, uttak til deg privat eller bankgebyr
- et nytt kjøp eller en utgift
- ignorert, med en begrunnelse

Avstemt: linjene som er bokført eller ignorert, og tidligere importer. En avstemming kan
angres. En betaling som ble laget fra avstemmingen kanselleres da, og fakturaen står som
ubetalt igjen.

Posteringer: betalinger og posteringer på bankkontoen i regnskapet, med markering for om de er
knyttet til en banklinje. Et trykk åpner bilaget.

### Import

«Importer bankutskrift» leser inn en CSV-fil. Filen bruker UTF-8, komma som skilletegn og
kolonnene `transaction_id,date,amount,currency,description`. Dato skrives `YYYY-MM-DD`, beløp
har punktum som desimaltegn, og kontoen er i NOK. Inn er positivt beløp, ut er negativt.
Hver transaksjon må ha en stabil, unik ID fra kilden. En valgfri kolonne `balance` med saldo
etter linjen gir saldokontrollen i sammendraget. Siden har en eksempelfil å laste ned.

Importen bokfører ingenting selv. Hver linje blir en banklinje som venter på avstemming, og
originalfilen bevares som privat vedlegg. Samme fil kan ikke importeres to ganger. Importerer
du en overlappende fil, gjenbrukes linjer med kjent ID. Har en linje med samme ID fått nytt
innhold, må du avklare hvorfor før du går videre. Formatet er ikke en norsk banks eget
eksportformat, og appen har ingen bankkobling. Filen må lastes ned fra nettbanken.

### Innskudd og uttak

«Innskudd eller uttak» fører penger du setter inn i foretaket eller tar ut til privat bruk.
Begge deler endrer egenkapitalen. Ingen av dem påvirker skatten, som beregnes av overskuddet.
Oppgi beløp, dato, forklaring og teksten fra kontoutskriften. Fra avstemmingen kan du også
føre det direkte fra banklinjen.

### Utbetaling fra Stripe e.l.

Bruk dette når Stripe, Vipps eller en lignende tjeneste har betalt ut penger for fakturaer du
har bokført, og foretaket selger selv til kundene. Last opp rapporten for utbetalingen,
oppgi utbetalings-ID, legg til fakturaene og eventuelle kreditnotaer med beløpene som inngår,
og oppgi gebyret og beløpet som ble utbetalt. Fakturaene minus refusjoner og gebyr må bli det
samme som utbetalingen. Utbetalingen må være i NOK.

Gebyret gjelder gebyr uten MVA. Får du faktura med MVA for tjenesten, føres den som eget kjøp.

## Rapporter

Rapporter har åtte faner: Resultat, Salg, Balanse, Saldobalanse, Hovedbok, Bilagsjournal,
Kundereskontro og Leverandørreskontro. Salg viser bokført salg uten MVA per kunde, per produkt og
per fast faktura, med kreditnotaer trukket fra. Velg perioden: denne måneden, forrige måned, kvartal,
i år eller egendefinert. Resultat og balanse kan sammenlignes med i fjor. I hovedboken går du
fra en konto til bilagene bak tallene. Reskontroene viser åpne poster fordelt på forfallsalder.
Rapportene kan skrives ut, og tabellene kan lastes ned som CSV.

Rapportene leser hovedboken. De er ingen innlevering til det offentlige.

## MVA

Velg «MVA» i menyen. Siden tilpasser seg foretakets status.

Er foretaket ikke registrert, gjelder siden omvendt avgiftsplikt for kjøp av tjenester fra
utlandet. Kjøper du slike tjenester for mer enn 2 000 kr i et kvartal, skal du levere melding
og betale MVA av dem. Velg kvartalet og trykk «Beregn». Står det «Må rettes», lager du
posteringen med «Lag postering», bokfører den og beregner på nytt.

Er foretaket registrert, beregner siden den ordinære MVA-meldingen for hver tomånedstermin.

Når siden viser «Klar til levering», fører du beløpene inn hos Skatteetaten. Appen sender
ikke meldingen selv. Last deretter opp kvitteringen med «Last opp kvittering og marker
levert».

Passerer omsetningen grensen for MVA-registrering, viser Hjem et varsel. Når
Skatteetaten har registrert foretaket, oppgir du datoen under Foretak. En etablert
registrering kan ikke endres her etter at det er bokført bilag.

## Årsoppgjør

Siden åpner med en sjekkliste over det du gjør gjennom året, i rekkefølge. Hvert punkt viser
status og lenker til riktig sted. Under Årsoppgjør finner du også Årsrapport, Utstyr og
saldogrupper og SAF-T.

Velg «Lag årsrapport» for å bygge kontrollgrunnlaget. Fyll bare inn dokumenterte tall for
personinntekt, kapitalposter, renter og skjerming. Kapitalavkastningsgrunnlag kan være null
når dokumentasjonen viser null. Dersom grunnlaget er større enn null, må du angi dokumentert
skjermingsbeløp eller skjermingsrente; appen antar aldri en rente.

Resultatet viser hovedboken fordelt på rapportkoder, skatteavstemmingen med skattemessig
avskrivning og beregnet personinntekt. Før tallene inn i skattemeldingen og
næringsspesifikasjonen hos Skatteetaten, og last opp kvitteringen for å markere årsoppgjøret
som levert. En korrigert rapport lager ny revisjon; et levert grunnlag og kvitteringen blir
stående.

SAF-T er et regnskapsuttrekk til kontroll, og erstatter ikke skattemelding eller MVA-melding.

## Foretak

Foretak viser opplysningene som ble satt ved oppsettet og ikke kan endres her, blant annet
organisasjonsnummer, bank og datoen regnskapet starter. Adresse, telefon og e-post kan
rettes. De står på nye fakturaer, mens bokførte fakturaer beholder opplysningene de ble
utstedt med. Her registrerer du også at foretaket er blitt MVA-registrert, med datoen fra
registreringsbeviset.

## Det som gjøres manuelt

Appen sender ingenting til det offentlige og har ingen bankkobling.

- Skattemelding og næringsspesifikasjon leveres hos Skatteetaten. Appen lager grunnlaget og
  lagrer kvitteringen.
- MVA-melding leveres i Altinn. Appen beregner beløpene og lagrer kvitteringen.
- Bankutskriften lastes ned som CSV fra nettbanken og importeres.
- EHF sendes bare til kunder i Peppol. Mottak av EHF er ikke laget.
- Kjøregodtgjørelse og reiseregning har ingen egen flyt.

Fakturaer, kjøp og betalinger kan føres i 2026 og 2027. Årsoppgjør og MVA-melding er foreløpig
knyttet til inntektsåret 2026. Åpne begrensninger og
tester står i [implementeringsstatusen](implementering.md).
