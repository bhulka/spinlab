# Návod k nasazení SpinLab v2 (Google Disk + GitHub Pages)

## Část A: Google Tabulka a Apps Script (cca 5 minut)

1. **Nahraj sešit na Google Disk:**
   - Pokud chceš jet rovnou naostro bez dvojího nastavování, nahraj [SpinLab_v2_Ostry.xlsx](../sheets/SpinLab_v2_Ostry.xlsx) (nebo pro pískoviště s modelovou historií `SpinLab_v2_Pilot.xlsx`).
   - Soubor na Google Disku otevři a zvol **Soubor → Uložit jako Tabulky Google** (důležité: Apps Script a Gemini vyžadují nativní formát Google Tabulek, nikoli surové `.xlsx`).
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

## Část D: Aktivace hlasového trenéra přímo ve SpinLabu (doporučeno)

Hlasový trenér přímo v aplikaci (tlačítko mikrofonu v horní liště) vždy dostává přesný profil, cíle, otevřené problémy, statistiky, katalog 41 cvičení i volná ID přímo ze SpinLabu — nevymýšlí si kódy ani historii.

1. **Získej bezplatný Gemini API klíč:**
   - Otevři [Google AI Studio (API keys)](https://aistudio.google.com/apikey), přihlas se svým Google účtem a klikni na **Create API key**.
2. **Ulož klíč bezpečně do Google Tabulky:**
   - V Google Tabulce aktualizuj `apps-script/Code.gs` a v Apps Script editoru publikuj novou verzi (**Nasadit → Spravovat nasazení → tužka → Nová verze → Nasadit**).
   - Obnov stránku Google Tabulky, klikni na horní menu **SpinLab → Nastavit Gemini API klíč (hlasový trenér)** a vlož svůj klíč.
   - Při prvním volání z aplikace tě Apps Script může požádat o potvrzení jednoho nového oprávnění (`Připojení k externí službě` pro `generativelanguage.googleapis.com`); přístup k Google Disku/Tabulkám zůstává nadále přísně omezen jen na tuto jednu tabulku (`@OnlyCurrentDoc`).
3. **Používání v aplikaci:**
   - Klikni na ikonu **mikrofonu** v horní liště (nebo na **Hlasový trenér** na stránce Dnes).
   - Stiskni **Nahrát hlas** (po domluvení znovu klepni pro odeslání — Gemini rozumí mluvené češtině včetně stolnětenisových pojmů), nebo použij **Diktovat** / textové pole.
   - Každý navržený zápis nejdříve vidíš v náhledu a po kliknutí na **Převzít do SpinLabu** projde opatrnějším poloautomatem.

> *(Alternativa bez API klíče: v Google Tabulce zůstává jako první list `Instrukce_Gemini`, takže při otevření tabulky v aplikaci Gemini stále funguje i zápis do `Nové_záznamy` a ruční synchronizace.)*
