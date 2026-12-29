# Pametni ugovori za praćenje izvršavanja predizbornih obećanja

Platforma na kojoj **tri nezavisna nadzorna tijela — mediji, udruge i fakulteti —
glasuju o ispunjenju političkog obećanja**. Za svako obećanje javno je vidljivo tko ga je i
kada dao te u kojem je statusu: `u toku`, `ispunjeno` ili `neispunjeno`.

Status se mijenja isključivo većinom **2 od 3** glasa nadzornih tijela, zapisanom u lancu
blokova. Tekst obećanja je nepromjenjiv nakon unosa, a cijela povijest (tko je glasovao,
što i kada) rekonstruira se iz događaja ugovora.

> Polazište je rad: Švarcmajer, M.; Köhler, M.; Lukić, I., *Smart Contracts for Political
> Transparency: A Blockchain Approach to Campaign Promise Fulfillment Monitoring*,
> 23rd International Symposium INFOTEH-JAHORINA, 2024, DOI 10.1109/INFOTEH60418.2024.10496003.
> Implementacija je napravljena prema opisu zadatka i sažetku rada — detalje treba uskladiti
> s punim tekstom (vidi *Otvorena pitanja* na dnu).

## Sadržaj

```
contracts/PromiseRegistry.sol   pametni ugovor (registar + glasovanje)
test/PromiseRegistry.js         26 testova koji pokrivaju sve tokove
scripts/deploy.js               postavljanje ugovora + zapis u web/deployment.json
scripts/seed.js                 primjeri obećanja i glasova za lokalni razvoj
scripts/build-demo.js           generira web/demo.html (prikaz bez lanca)
web/index.html                  web sučelje (ethers.js, bez build koraka)
```

Preduvjet za sve osim demo prikaza je **Node.js** (LTS) s <https://nodejs.org>. `npm` nije
zaseban program nego dolazi uz Node, pa ako javlja da naredba nije prepoznata, Node nije
instaliran ili terminal nije ponovno otvoren nakon instalacije.

> **Windows / PowerShell.** PowerShell po zadanome ne izvršava `.ps1` skripte, pa `npm`
> prekida s `running scripts is disabled on this system`. Najjednostavnije je svakoj naredbi
> dodati `.cmd` — `npm.cmd install`, `npx.cmd hardhat test` — ili raditi u `cmd.exe`.
> Trajno rješenje je `Set-ExecutionPolicy -Scope CurrentUser -ExecutionPolicy RemoteSigned`,
> ali za ovaj projekt nije nužno.

## Pokretanje

```bash
npm install

npx hardhat test                                   # testovi
npx hardhat node                                   # lokalni čvor, ostaviti otvoren
npx hardhat run scripts/deploy.js --network localhost
npx hardhat run scripts/seed.js   --network localhost
```

`hardhat node` mora raditi u zasebnom prozoru cijelo vrijeme — gašenjem se lanac briše, pa
nakon ponovnog pokretanja treba iznova pokrenuti `deploy.js` i `seed.js`.

Sučelje je statična stranica i treba biti posluženo preko HTTP-a (MetaMask se ne ubacuje u
stranice otvorene kao `file://`):

```bash
npx http-server web -p 8080      # ili: python3 -m http.server 8080 --directory web
```

Otvori <http://localhost:8080>. Stranica sama pročita `web/deployment.json` koji je zapisao
`deploy.js` i iz njega uzme adresu ugovora i RPC adresu.

### Pregled bez novčanika

Bez MetaMaska je moguć pregled registra, ali ne i glasovanje. Ako se otvore polja za
postavke, upiši adresu ugovora iz ispisa `deploy.js` i RPC adresu `http://127.0.0.1:8545`,
pa **Učitaj registar**. Sivi tekst u polju je samo natuknica, ne upisana vrijednost.

### Glasovanje kroz sučelje

1. Instaliraj MetaMask.
2. Dodaj mrežu: RPC `http://127.0.0.1:8545`, Chain ID `31337`, valuta `ETH`.
3. Iz ispisa `npx hardhat node` uvezi privatne ključeve računa **#1 (mediji)**,
   **#2 (udruge)** i **#3 (fakulteti)**; račun **#0** je administrator.
4. Spoji se u sučelju. Nadzornom tijelu se na karticama pojave gumbi za glasovanje,
   administratoru unos obećanja i otvaranje novog kruga.

> Ti privatni ključevi su javno poznati i služe isključivo za lokalno testiranje.
> Nikada ih ne koristi na pravoj mreži.

### Prikaz bez lanca i novčanika

```bash
node scripts/build-demo.js
```

Zatim otvori `web/demo.html` dvoklikom — radi s izmišljenim podacima, bez čvora i bez
novčanika, uz izbornik uloge u zaglavlju. Isto se dobije i otvaranjem `web/index.html?demo=1`.

## Pokretanje bez Node.js-a i npm-a (samo preglednik)

**Ugovor — Remix IDE**

1. Otvori <https://remix.ethereum.org>.
2. U `contracts` mapi napravi `PromiseRegistry.sol` i zalijepi sadržaj iz ovog projekta.
3. Kartica *Solidity Compiler*: verzija `0.8.24`, pritisni **Compile**.
4. Kartica *Deploy & Run*:
   - *Environment*: `Remix VM (Cancun)` za vježbu bez novčanika, ili `Injected Provider -
     MetaMask` za javnu testnu mrežu;
   - pokraj **Deploy** upiši tri adrese nadzornih tijela odvojene zarezom (u Remix VM-u uzmi
     ih iz padajućeg popisa *Account*);
   - pritisni **Deploy**.
5. Funkcije se zatim pozivaju izravno iz Remixa, a mijenjanjem računa u *Account* glumiš
   pojedino nadzorno tijelo.

> `recordPromise` prima jedan `tuple`, pa se u Remixu upisuje kao polje u uglatim zagradama:
> `["Stranka A — Ivan Ivić", "200 stanova javnog najma", "Opis ispunjenja", "https://izvor.hr", "0x0000000000000000000000000000000000000000000000000000000000000000", 1760000000, 1790000000]`
> (zadnja dva broja su unix vremena: datum obećanja i rok).

**Sučelje** — `web/demo.html` dvoklikom, bez ičega drugog.

## Model

### Uloge

| Uloga | Tko | Ovlasti |
| --- | --- | --- |
| `admin` | voditelj platforme | imenuje i smjenjuje nadzorna tijela, otvara nove krugove glasovanja, unosi obećanja. **Nema pravo glasa.** |
| `Role.Media` | mediji | jedan glas |
| `Role.Civil` | udruge civilnog društva | jedan glas |
| `Role.Academia` | fakulteti | jedan glas |

Svako mjesto drži točno jedna adresa; ista adresa ne može držati dva mjesta. Zamjenom adrese
staroj se oduzima pravo glasa, a već predani glasovi ostaju zapisani.

### Obećanje

Pri unosu se bilježi: davatelj (`promisor`), naziv, opis onoga što se smatra ispunjenjem,
**datum kada je obećanje dano**, rok ispunjenja, poveznica na izvor i `keccak256` sažetak
cjelovitog zapisa (dokaz da izvanlančani tekst nije mijenjan). Tekst se poslije ne može
mijenjati — mijenja se samo status, i to glasovanjem.

### Glasovanje

- Unosom obećanja automatski se otvara **krug 1**; status je `u toku`.
- Svako tijelo u krugu glasuje jednom: `ispunjeno` ili `neispunjeno`. Glas se ne mijenja.
- Čim dva ista glasa padnu, status se mijenja, krug se zatvara, a treći glas više nije
  potreban. Kod 1:1 odlučuje treći glas.
- Admin može otvoriti **novi krug** nad zatvorenim (npr. mjera proglašena ispunjenom poslije
  je ukinuta). Raniji krugovi ostaju čitljivi.
- Krug može imati rok (`closesAt`). Ako istekne bez većine, `closeExpiredRound` ga zatvara,
  a status ostaje nepromijenjen.

```
          recordPromise
                │
                ▼
        ┌───────────────┐   2 glasa "ispunjeno"    ┌─────────────┐
        │    u toku     │ ───────────────────────► │  ispunjeno  │
        │  (krug N)     │                          └─────────────┘
        └───────────────┘   2 glasa "neispunjeno"  ┌─────────────┐
                │          ───────────────────────►│ neispunjeno │
                │                                  └─────────────┘
                │ istek roka bez većine                   │
                ▼                                         │ openVotingRound
          status ostaje ◄─────────────────────────────────┘  (novi krug)
```

### Javna provjerljivost

Sve bitno izlazi kao događaj: `PromiseRecorded`, `VotingRoundOpened`, `VoteCast`,
`StatusChanged`, `VotingRoundClosed`, `MonitorChanged`, `AdminTransferred`. Tko god ima
pristup čvoru može neovisno rekonstruirati potpunu povijest svakog obećanja — upravo ono što
centralizirana platforma za praćenje ne može dokazati.

## Sučelje

`web/index.html` je jedna datoteka bez build koraka (ethers.js v6 s CDN-a). Oblikovano je
kao javni upisnik, a ne kao nadzorna ploča: tipografija službenog glasnika (Instrument Serif
za naslove, IBM Plex Sans i Mono za podatke), redci odvojeni tankim linijama umjesto
plutajućih kartica, brojke s tabularnim znamenkama.

Svaki redak nosi redni broj zapisa i broj kruga, davatelja i datum obećanja, traku roka s
udjelom proteklog vremena (prekoračeni rok prikazan je crvenom šrafurom), pečat statusa i
tablicu glasova triju tijela — ispunjeno, neispunjeno ili neglasovano (šrafirana ćelija).
Spojenom nadzornom tijelu pojavljuju se gumbi za glasovanje, administratoru otvaranje novog
kruga i unos obećanja.

Sučelje prati sustavnu temu (svijetla i tamna), poštuje `prefers-reduced-motion` i ima
stilove za ispis — stranica se može ispisati kao zapisnik, bez kontrola.

## Objava na javnu testnu mrežu

```bash
export RPC_URL=https://sepolia.infura.io/v3/...
export PRIVATE_KEY=0x...
export MONITOR_MEDIA=0x... MONITOR_CIVIL=0x... MONITOR_ACADEMIA=0x...
npx hardhat run scripts/deploy.js --network sepolia
```

Na Windowsu se varijable postavljaju sa `set RPC_URL=...` (cmd), odnosno
`$env:RPC_URL = "..."` (PowerShell).

## Česti problemi

| Simptom | Uzrok i rješenje |
| --- | --- |
| `npm : File ... npm.ps1 cannot be loaded` | PowerShell ne izvršava skripte. Koristi `npm.cmd` / `npx.cmd` ili `cmd.exe`. |
| `npm` nije prepoznat | Node.js nije instaliran ili terminal nije ponovno otvoren nakon instalacije. |
| `Error HH502: Couldn't download compiler` | Nema pristupa `binaries.soliditylang.org`. Pokreni s `HARDHAT_LOCAL_SOLC=1`, čime se koristi `solc` iz `node_modules`. |
| Sučelje prazno, piše „Nema veze s lancem" | Nema novčanika ni RPC adrese. Upiši adresu ugovora i `http://127.0.0.1:8545`, pa **Učitaj registar**. |
| Gumb „Nema novčanika" | MetaMask nije instaliran. Pregled radi, glasovanje ne. |
| Sučelje pokazuje stara obećanja | Čita stariji ugovor. Osvježi s Ctrl+F5 i provjeri adresu iz zadnjeg `deploy.js`. |
| Umjesto č i ć čudni znakovi u terminalu | Windows kodna stranica. Pokreni `chcp 65001` prije naredbe. |
| `45 vulnerabilities` nakon `npm install` | Odnosi se na razvojne ovisnosti, ne na ugovor. **Ne pokreći** `npm audit fix --force` — razbija Hardhat. |

## Otvorena pitanja za usklađivanje s radom

Ovo su odluke donesene bez punog teksta rada; nakon uvida u PDF lako ih je promijeniti:

1. **Tko unosi obećanja** — sada admin i sva tri nadzorna tijela. Alternativa: samo admin,
   ili sama politička strana koja obećanje daje.
2. **Revizija odluke** — dopušteni su novi krugovi glasovanja. Ako rad predviđa konačnost
   odluke, izbaciti `openVotingRound`.
3. **Rok glasovanja** — sada neobavezan po krugu. Rad možda predviđa fiksni rok vezan uz
   `deadline` obećanja.
4. **Status „u toku"** — ovdje je početni status. Rad možda razlikuje „zaprimljeno" od
   „u provedbi".
5. **Kvorum** — 2 od 3. Ako rad traži jednoglasnost ili ponderirane glasove, mijenja se
   konstanta `QUORUM` i brojanje u `castVote`.
6. **Identitet tijela** — sada jedna adresa po mjestu. Rad možda predviđa više članova
   unutar jednog tijela s internim glasovanjem.

## Licenca

MIT.