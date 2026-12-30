# SpinLab v2 · Tréninkový deník (stolní tenis)

Offline-first progresivní webová aplikace (**PWA**) pro stolní tenis na vozíku s obousměrnou synchronizací do vlastní **Google Tabulky** na Google Disku a s přímým odkazem na **ChatGPT**.

- **Živá aplikace (GitHub Pages):** https://bhulka.github.io/spinlab/
- **Soukromí dat:** Repozitář obsahuje pouze kód aplikace a šablonový katalog cvičení. Odkaz na ChatGPT nepředává data ani klíče. Připojený doplněk může na vyžádání načíst údaje z deníku do konverzace.

## Klíčové funkce
- **Offline provoz v hale (PWA):** instalace na plochu telefonu, stopky s počítadlem pokusů, interaktivní schémata výměn a ilustrace cvičení mimo stůl.
- **Živá synchronizace přes Google Apps Script** ([apps-script/Code.gs](apps-script/Code.gs)) bez nutnosti nastavovat Google Cloud OAuth.
- **Opatrnější poloautomat:** bezchybné nové zápisy z listu `Nové_záznamy` se převezmou automaticky a přesunou do `Archiv_zápisů`; opravy přepisující uložené údaje, pokusy o uzavření problému (`Vyřešený`), duplicity a chyby vždy vyžádají potvrzení s porovnáním před/po.
- **Jednoznačná ID (`P0001`, `TR0001`, `H0001`, `PR0001`)** a podpora více tréninků v jeden den (`Ráno / Dopoledne / Odpoledne / Večer`).
- **Životní cyklus problému (`PRxxxx`):** Zjištění → Upřesnění → Příčina → Doporučené cvičení → Ověření → chronologický `Vývoj` → Stav (`Otevřený / Řeší se / Vyřešený`).
- **Správa v aplikaci:** plná editace herního profilu, dlouhodobých cílů, vlastních témat i cvičení (vč. editoru kroků výměny).

## Dokumentace
- [Návod k nasazení (Google Disk + Apps Script + telefon)](docs/nasazeni_navod.md)
- [Volitelné instrukce pro práci s tabulkou mimo aplikaci](docs/instrukce_gemini_v2.md)
- [Testovací scénář: 20. prosince](docs/test_scenar_20_prosince.md)

## Testy
```bash
node --test tests/reconcile.test.mjs
python sheets/generate_sheets.py
python tests/verify_sheets.py
```
