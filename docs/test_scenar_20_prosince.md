# Testovací scénář: 20. prosince (dva tréninky v jeden den + oprava odpoledního hodnocení)

Tento scénář ověřuje nejdůležitější funkce SpinLab v2 end-to-end:
1. Předpřipravená ID z listu `Volná_ID` (`TR0007`, `TR0008`, `H0012–H0015`, `PR0003`).
2. Dva samostatné 2hodinové tréninky ve stejný den bez falešného poplachu duplicity.
3. Automatické převzetí bezchybných nových záznamů a přesun do `Archiv_zápisů`.
4. Dodatečnou opravu **pouze odpoledního** hodnocení přes Gemini (`Akce = Oprava`), kterou **opatrnější poloautomat** zastaví k potvrzení s porovnáním před/po, aniž by se dotkl dopoledního tréninku.
5. Dlouhodobý životní cyklus problému (`PR0003` — druhý bekhend v síti).

---

## Krok 1: Nahrání pilotního sešitu
1. Nahraj soubor `sheets/SpinLab_v2_Pilot.xlsx` na Google Disk a otevři ho jako **Google Tabulky**.
2. Ověř na listu **`Volná_ID`**, že zobrazuje:
   - `Plán`: `P0002`
   - `Trénink`: `TR0007` (a `Volné_ID_2`: `TR0008`)
   - `Hodnocení`: `H0012` (`H0013`, `H0014`, `H0015`, `H0016`)
   - `Problém`: `PR0003`
3. Připoj Google Apps Script (`apps-script/Code.gs`) podle `docs/nasazeni_navod.md` a spáruj aplikaci SpinLab PWA.

---

## Krok 2: Hlasový zápis obou tréninků ze 20. prosince (Gemini)
Řekni hlasovému trenérovi Gemini (s připojeným `SpinLab_v2_Pilot` a instrukcemi z `docs/instrukce_gemini_v2.md`):

> *„Zapiš mi prosím dva samostatné dvouhodinové tréninky z 20. prosince 2026.*
> *Dopoledne jsme hráli techniku u stolu, 120 minut, půlku pro sparinga, bez zápasů. Trénovali jsme dva bekhendy za sebou (BH3) při cvičení — šlo to dobře, známka 4, a přechod z trávy na bekhend (PR1) při cvičení — známka 3.*
> *Odpoledne jsme měli druhý dvouhodinový trénink, 120 minut, pro sparinga 40 %, a na konci jsme hráli zápasy. Při cvičení šel druhý bekhend (BH3) za 4, ale v zápase v závěrečném setu to bylo za 3, i když jsem se k míči dostával včas, druhý bekhend mi často končil v síti — zapiš to prosím i jako nový problém, příčinu zatím neznám.“*

### Očekávané řádky v `Nové_záznamy`
- `Nový | Trénink | TR0007 | | 2026-12-20 | Dopoledne | 120 | 50% | Ne | ...`
- `Nový | Hodnocení | H0012 | TR0007 | 2026-12-20 | | | | | BH3 | Cvičení | 4 | ...`
- `Nový | Hodnocení | H0013 | TR0007 | 2026-12-20 | | | | | PR1 | Cvičení | 3 | ...`
- `Nový | Trénink | TR0008 | | 2026-12-20 | Odpoledne | 120 | 40% | Ano | ...`
- `Nový | Hodnocení | H0014 | TR0008 | 2026-12-20 | | | | | BH3 | Cvičení | 4 | ...`
- `Nový | Hodnocení | H0015 | TR0008 | 2026-12-20 | | | | | BH3 | Zápas | 3 | ...`
- `Nový | Problém | PR0003 | TR0008 | 2026-12-20 | | | | | BH3 | Zápas | | T1-02, T3-02 | Druhý BH v zápase končí v síti | K míči se dostávám včas | Zatím neznámá | Sledovat druhý BH v závěrečném setu | Otevřený`

### Očekávaná reakce aplikace SpinLab (Synchronizovat)
- Všech 7 bezchybných nových řádků se **převezme automaticky** (žádný falešný poplach na duplicitu 20. 12., protože `Část_dne` rozlišuje `Dopoledne` a `Odpoledne`).
- Aplikace zobrazí souhrn převzatých položek a přesune všech 7 řádků z `Nové_záznamy` do `Archiv_zápisů`.
- Na listu `Volná_ID` naskočí `TR0009`, `H0016`, `PR0004`.

---

## Krok 3: Dodatečná oprava POUZE odpoledního hodnocení (Gemini)
Řekni Gemini:

> *„Ještě k tomu 20. prosinci — u toho odpoledního tréninku mi prosím oprav známku ze zápasu u dvou bekhendů za sebou ze 3 na 2, přece jen mi ten druhý bekhend padal do sítě moc často. Dopolední trénink nech beze změny.“*

### Očekávaný řádek v `Nové_záznamy`
- `Oprava | Hodnocení | H0015 | TR0008 | 2026-12-20 | | | | | BH3 | Zápas | 2 | | Druhý BH padal v zápase do sítě příliš často.`

### Očekávaná reakce aplikace SpinLab (Opatrnější poloautomat)
- Aplikace detekuje `Akce = Oprava` přepisující uloženou hodnotu (`Známka: 3 → 2` na `H0015` u `TR0008`).
- Zobrazí odznak **Ke kontrole (1)** s přesným porovnáním před/po a jasnou identifikací `20. 12. 2026 · Odpoledne (TR0008)`.
- Po tvém potvrzení:
  - `H0015` v `TR0008` (Odpoledne) se změní na známku **2**.
  - `H0012` v `TR0007` (Dopoledne) zůstane beze změny (**4**).
  - Řádek se přesune do `Archiv_zápisů` se statusem `Převzato po kontrole`.

---

## Krok 4: Test ochrany uzavření problému
Řekni Gemini (nebo vlož simulaci v aplikaci):

> *„Dnes při cvičení šly dva bekhendy za 5, označ prosím problém PR0003 jako vyřešený.“*

### Očekávaná reakce
- Správný Gemini by tě měl sám upozornit, že dobré hodnocení při cvičení nestačí a je potřeba ověření v zápase.
- I kdyby ale přesto zapsal `Oprava | Problém | PR0003 | ... | Vyřešený`, aplikace **nikdy problém automaticky neuzavře** — vždy zastaví ke tvému ručnímu potvrzení.
