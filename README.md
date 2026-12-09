# Hive Planner

Szövetségi térképtervező a Salvage Empire-hez. Saját használatra.

## Szerkesztés (csak a saját gépeden)

Dupla klikk a `start.cmd`-re (vagy `node server.js`), majd nyisd meg: http://localhost:5620

- Minden változás automatikusan mentődik a `data/map.json` fájlba.
- **Közzététel** gomb: feltölti a térképet a GitHubra, és a nyilvános oldal frissül.

## Nyilvános oldal (mindenki láthatja, de nem szerkesztheti)

GitHub Pages-en fut. Ott nincs szerver, ezért az oldal automatikusan csak nézet módban nyílik meg:
kereső, játékoslista és mentés képként. A `?p=Név` paraméterrel rögtön az adott játékost mutatja,
pl. `.../hive-planner/?p=Rika`.

## Épületek

| Épület         | Alapterület       | Terület             | Hová kerülhet          |
| -------------- | ----------------- | ------------------- | ---------------------- |
| HQ             | 19 hex (sugár 2)  | igen                | bárhová                |
| Alliance tower | 1 hex             | igen                | bárhová, ha a területe hozzáér a meglévőhöz |
| Drop point     | 7 hex             | –                   | csak lefedett területre |
| Player city    | 7 hex             | –                   | csak lefedett területre |
| Szobor         | 7 hex             | –                   | csak lefedett területre |
| Alliance bánya | 19 hex            | –                   | csak lefedett területre |
| Terep / bánya akadály | festhető   | –                   | ide semmi nem kerülhet |

A számok a Beállítások panelen átírhatók.

## Támogatás

Ha hasznos neked, [támogathatsz itt](https://mazsola739.github.io/mazsola739/support/) 🦄 (GitHub Sponsors).
