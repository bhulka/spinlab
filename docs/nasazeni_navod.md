# Návod k nasazení SpinLab v2 (Google Disk + GitHub Pages)

## Část A: Google Tabulka a Apps Script (cca 5 minut)

1. **Nahraj sešit na Google Disk:**
   - Pokud chceš jet rovnou naostro bez dvojího nastavování, nahraj [SpinLab_v2_Ostry.xlsx](../sheets/SpinLab_v2_Ostry.xlsx) (nebo pro pískoviště s modelovou historií `SpinLab_v2_Pilot.xlsx`).
   - Soubor na Google Disku otevři a zvol **Soubor → Uložit jako Tabulky Google** (důležité: Apps Script vyžaduje nativní formát Google Tabulek, nikoli surové `.xlsx`).
2. **Vlož Apps Script:**
   - V Google Tabulce otevři **Rozšíření → Apps Script**.
   - Smaž výchozí obsah `Code.gs` a vlož celý obsah souboru `apps-script/Code.gs` (včetně `/** @OnlyCurrentDoc */` na prvním řádku — to omezí přístup Googlu pouze na tuto jedinou tabulku).
   - Klikni na ikonu uložení (**Ctrl+S**).
3. **Vygeneruj tajný klíč:**
   - V horní liště Apps Script editoru vyber funkci `inicializujSpinLab` a klikni na **Spustit**.
   - Při prvním spuštění povol oprávnění ke svému Google účtu (*Rozšířené → Přejít na projekt*).
   - Zkopíruj vygenerovaný tajný klíč z protokolu spuštění (kdykoli ho najdeš také přímo v Google Tabulce v horním menu **SpinLab → Zobrazit tajný klíč**).
4. **Nasaď jako Webovou aplikaci:**
   - V Apps Script editoru klikni vpravo nahoře na **Nasadit → Nové nasazení**.
   - Typ: **Webová aplikace**.
   - Popis: `SpinLab API v2`.
   - Spustit jako: **Já**.
   - Kdo má přístup: **Kdokoli** *(přístup je chráněn tvým 40znakovým tajným klíčem — bez něj API žádná data nevrátí ani neuloží)*.
   - Klikni na **Nasadit** a zkopíruj výslednou **URL webové aplikace** (`https://script.google.com/macros/s/.../exec`).

---

## Část B: Nasazení PWA na GitHub Pages (cca 3 minuty)

1. Vytvoř nový repozitář na GitHubu (např. `spinlab`).
2. Nahraj obsah složky projektu (minimálně `index.html`, `manifest.webmanifest`, `sw.js`, `css/`, `js/`, `assets/`).
3. V repozitáři na GitHubu otevři **Settings → Pages**:
   - **Source:** `Deploy from a branch`
   - **Branch:** `main` / `/ (root)` → **Save**.
4. Po cca minutě poběží aplikace na `https://<tvoje-jmeno>.github.io/spinlab/`.

---

## Část C: Spárování telefonu a instalace PWA

1. Otevři adresu své aplikace na PC (nebo rovnou v telefonu).
2. Klikni vpravo nahoře na **Nastavení (ozubené kolečko) → Synchronizace s Google Tabulkou**.
3. Vlož **URL webové aplikace** a **Tajný klíč** → klikni na **Ověřit a uložit** → **Synchronizovat nyní**.
4. Pro snadné nastavení na druhém zařízení (telefon ↔ PC) použij v Nastavení tlačítko **Zkopírovat párovací odkaz** (pošleš si ho bezpečně do telefonu a jedno kliknutí vyplní URL i klíč a vyčistí adresu).
5. V prohlížeči na telefonu (Chrome / Safari) zvol **Přidat na plochu / Nainstalovat aplikaci** — SpinLab se pak otevírá jako plnohodnotná mobilní aplikace a funguje i offline v hale.

---

## Část D – Rozhovor v ChatGPT

Zelený mikrofon otevře ChatGPT. Na Androidu v Chromu upřednostní nainstalovanou aplikaci, jinak je k dispozici web. V ChatGPT klepni na ikonu zvukových vln a požádej o načtení deníku přes doplněk SpinLab. Odkaz nezapíná mikrofon a nepřenáší obsah deníku ani přihlašovací údaje.

Pro čtení deníku je potřeba samostatně připojený doplněk SpinLab. Neodeslané místní změny nejdřív synchronizuj. Po dokončení synchronizace může obnova přehledu několik minut trvat. Návrhy z rozhovoru se do deníku samy neukládají.

Pokud aktualizuješ pouze mobilní aplikaci, ponech běžící Apps Script, jeho nasazení a klíče beze změny. Při aktualizaci skriptu nejprve zálohuj aktuální verzi a zkontroluj případné vlastní změny. Úplný soubor `apps-script/Code.gs` už obsahuje hlasové čtení. **Nepřidávej druhou kopii SpinLabHlas.gs.** Pokud bylo rozšíření původně samostatné, v projektu smí zůstat jen jedna definice. Aktualizuj stávající nasazení na novou verzi se stejnou adresou.

Pro první zapnutí obnov tabulku a jako vlastník zvol **SpinLab → Zapnout hlas a zobrazit klíč**. Klíč z dialogu v tabulce patří jen na soukromou stránku doplňku. Klíč pro synchronizaci telefonu je samostatný. Při opětovném zapnutí se stávající hlasový klíč zachová. Funkce `spinlabHlasVypnout` zruší hlasový klíč, spouštěč a uložený hlasový přehled.
