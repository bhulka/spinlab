"""Generate SpinLab v2 Google-Sheets-ready workbooks (Pilot + Ostry)."""
from pathlib import Path
from openpyxl import Workbook
from openpyxl.styles import Alignment, Border, Font, PatternFill, Side
from openpyxl.utils import get_column_letter
from openpyxl.worksheet.datavalidation import DataValidation

ROOT = Path(__file__).resolve().parent.parent
OUT_DIR = ROOT / "sheets"

NOW_STR = "2026-12-28 19:30"
CALC_ROWS = 600  # Rows 2..601 scanned for Volná_ID and Statistiky

# Palette matching SpinLab UI
HEADER_FILL = PatternFill("solid", fgColor="13263C")
HEADER_FONT = Font(name="Calibri", size=11, bold=True, color="FFFFFF")
SUB_FILL = PatternFill("solid", fgColor="DEF5ED")
SUB_FONT = Font(name="Calibri", size=11, bold=True, color="005A50")
ZEBRA_FILL = PatternFill("solid", fgColor="F2F7FA")
WHITE_FILL = PatternFill("solid", fgColor="FFFFFF")
ID_FILL = PatternFill("solid", fgColor="E2EEF4")
WARN_FILL = PatternFill("solid", fgColor="FFF0D7")
OPEN_FILL = PatternFill("solid", fgColor="FFEDE1")
DONE_FILL = PatternFill("solid", fgColor="DEF5ED")
BODY_FONT = Font(name="Calibri", size=10, color="13263C")
ID_FONT = Font(name="Calibri", size=10, bold=True, color="13263C")
THIN_SIDE = Side(style="thin", color="D4E0E7")
CELL_BORDER = Border(left=THIN_SIDE, right=THIN_SIDE, top=THIN_SIDE, bottom=THIN_SIDE)

PROFILE_ROWS = [
    ["styl", "Hráč", "Styl a kategorie", "Hra na vozíku, pravák", "Schémata stolu jsou z pohledu praváka.", NOW_STR],
    ["drevo", "Vybavení", "Dřevo", "S&T Unicorn", "", NOW_STR],
    ["fh_potah", "Vybavení", "Forhend (FH)", "Dlouhé čopy • Hellfire X OX", "Běžně na forhendu, při podání lze pálku přetočit.", NOW_STR],
    ["bh_potah", "Vybavení", "Bekhend (BH)", "Hladký potah • Tenergy 05 (1,7 mm)", "Hlavní útočná strana.", NOW_STR],
    ["zasada", "Herní zásady", "Hlavní zásada", "Aktivně tam, kde to jde.", "Využívat aktivní hru trávou i útok bekhendem.", NOW_STR],
    ["pohyb", "Herní zásady", "Pohyb u stolu", "Při krátkém míči nejdřív přijeď, potom se předkloň.", "Levá ruka zůstává při výměně na obruči.", NOW_STR],
    ["bezpecnost", "Mimo stůl", "Bezpečnost cvičení", "Zajisti vozík proti pohybu i převrácení a hlídej stabilní sed.", "Při bolesti cvičení okamžitě přeruš. Počty opakování i pauzy lze upravit.", NOW_STR],
]

GOALS_ROWS = [
    ["C1", "Hlavní", "Zvýšit nebezpečnost útočného bekhendu", "BH2, BH3", "Po prvním útoku být včas připravený na druhý BH.", "Ano", NOW_STR],
    ["C2", "Neurčena", "Přejít z trávy do útoku bekhendem", "PR1", "Po bloku trávou vrátit pálku před tělo a přečíst další míč.", "Ano", NOW_STR],
    ["C3", "Hlavní", "Rozšířit možnosti aktivní hry trávou", "FH3, TA1, TA3", "Na vhodný míč změnit délku, tempo či směr a získat iniciativu.", "Ano", NOW_STR],
    ["C4", "Neurčena", "Získat výhodu při podání a příjmu", "PO2, PI1, PI2, PI3", "Po příjmu omezit možnosti soupeřova útoku.", "Ano", NOW_STR],
    ["C5", "Neurčena", "Zlepšit taktické rozhodování ve výměně", "TA1, TA2, TA4", "Poznat, kdy je čas útočit a kdy vyčkat.", "Ano", NOW_STR],
    ["C6", "Neurčena", "Zvládat koncovky pod tlakem", "ZA1, ZA3", "Před důležitým bodem mít záměr a po chybě se znovu soustředit.", "Ano", NOW_STR],
]

CATALOG_ROWS = [
    ["BH1", "Bekhend", "Kontr a blok BH", "Držel jsem rytmus nebo blokoval topspin.", "Vracel jsem míč do domluveného místa?", "Ano"],
    ["BH2", "Bekhend", "Topspin BH", "Útočil jsem po dlouhém pinku nebo proti bloku.", "Přizpůsobil jsem švih rotaci míče?", "Ano"],
    ["BH3", "Bekhend", "Dva bekhendy za sebou", "Po prvním útoku jsem hrál další bekhend.", "Byl jsem včas připravený na druhý míč?", "Ano"],
    ["FH1", "Forhend s trávou", "Blok trávou", "Vracel jsem topspin forhendovým blokem.", "Udržel jsem blok nízko i při rychlém topspinu?", "Ano"],
    ["FH2", "Forhend s trávou", "Pink trávou", "Střídal jsem krátký a dlouhý pink.", "Dokázal jsem zkrátit míč za síť?", "Ano"],
    ["FH3", "Forhend s trávou", "Aktivní hra trávou", "Hrál jsem aktivně do řezu i do prázdného míče.", "Kdy se mi podařilo soupeře zatlačit?", "Ano"],
    ["PR1", "Přechody FH a BH", "Z trávy na bekhend", "Po bloku trávou jsem přecházel do útoku BH.", "Stihl jsem po bloku vrátit pálku před tělo?", "Ano"],
    ["PR2", "Přechody FH a BH", "Z bekhendu na trávu", "Po bekhendu jsem přecházel na široký FH.", "Stihl jsem po útoku přejít do bloku?", "Ano"],
    ["PR3", "Přechody FH a BH", "Míč na tělo", "Rozhodoval jsem se mezi FH a BH při míči na tělo.", "Po kterém úderu jsem lépe stihl další míč?", "Ano"],
    ["PO1", "Podání", "Provedení podání", "Měnil jsem délku, rotaci, směr nebo potah.", "Odpovídal dopad míče mému záměru?", "Ano"],
    ["PO2", "Podání", "Podání a třetí míč", "Připravoval jsem si útok vlastním podáním.", "Stihl jsem po podání přetočit pálku zpět?", "Ano"],
    ["PI1", "Příjem podání", "Příjem krátkého podání", "Vracel jsem krátké podání do FH nebo BH.", "Mohl soupeř po mém příjmu hned zaútočit?", "Ano"],
    ["PI2", "Příjem podání", "Příjem dlouhého podání", "Rozhodoval jsem se, kdy dlouhý servis napadnout.", "Poznal jsem včas, že míč půjde za stůl?", "Ano"],
    ["PI3", "Příjem podání", "Příjem a čtvrtý míč", "Po příjmu jsem navazoval na soupeřův třetí míč.", "Čekal jsem správně, kam soupeř zahraje?", "Ano"],
    ["TA1", "Taktika a rozhodování", "Čtení rotace", "Rozlišoval jsem řezaný a prázdný míč.", "Poznal jsem rotaci i u pomalého míče?", "Ano"],
    ["TA2", "Taktika a rozhodování", "Umístění míče", "Volil jsem délku a cíl podle polohy soupeře.", "Kdy zabral míč do lokte a kdy do rohu?", "Ano"],
    ["TA3", "Taktika a rozhodování", "Opakovaná hra do FH", "Sparing mi opakovaně hrál do trávy.", "Čím se mi podařilo změnit průběh výměny?", "Ano"],
    ["TA4", "Taktika a rozhodování", "Volba okamžiku k útoku", "Rozhodoval jsem se mezi útokem a bezpečným vrácením.", "Kterou šanci jsem využil a kterou přehlédl?", "Ano"],
    ["ZA1", "Zápasová praxe a psychika", "Koncovky", "Hrál jsem od stavu 9:9, 10:8 nebo 8:10.", "Měl jsem před důležitým bodem jasný plán?", "Ano"],
    ["ZA2", "Zápasová praxe a psychika", "Herní záměr v zápase", "Zkoušel jsem v zápase konkrétní kombinaci.", "Kdy se mi ji podařilo použít ve hře o body?", "Ano"],
    ["ZA3", "Zápasová praxe a psychika", "Reakce na chybu", "Po ztraceném bodu jsem se soustředil na další.", "Byla chyba ve volbě úderu, nebo v provedení?", "Ano"],
    ["SI1", "Síla a výbušnost", "Rychlost a návrat BH", "Cvičil jsem rychlý švih a návrat s pálkou.", "Dařilo se mi vracet pálku bez prodlevy?", "Ano"],
    ["SI2", "Síla a výbušnost", "Síla úderové paže", "Cvičil jsem bekhend a triceps s gumou.", "Udržel jsem při švihu stejnou dráhu pohybu?", "Ano"],
    ["KO1", "Kompenzace a stabilita", "Pohyblivost", "Rozhýbal jsem horní část těla nebo se protáhl.", "Který pohyb mi připadal nejméně volný?", "Ano"],
    ["KO2", "Kompenzace a stabilita", "Ramena a lopatky", "Cvičil jsem veslování nebo zevní rotaci ramene.", "Udržel jsem trup v klidu po celou sérii?", "Ano"],
    ["KO3", "Kompenzace a stabilita", "Stabilita trupu", "Cvičil jsem rotaci hrudníku nebo Pallof press.", "Udržel jsem při cviku stabilní sed?", "Ano"],
    ["KO4", "Kompenzace a stabilita", "Předloktí a zápěstí", "Otáčel jsem předloktí nebo spouštěl činku.", "Udržel jsem při otáčení předloktí rovné zápěstí?", "Ano"],
]

PLAN_NAMES = {
    "T1": "Technika a výbušnost",
    "T2": "Taktika a rozhodování",
    "T3": "Zápasová praxe",
    "A": "Síla a výbušnost bekhendu",
    "B": "Kompenzace a stabilita",
}

PLANS_ROWS = [
    # ID_bloku, Plán, Název_plánu, Pořadí, Cvičení, Kód_tématu, Priorita, Minuty, Rozsah, Pauza, Zadání, Schéma_JSON, Vlastní, Aktivní
    ["T1-01", "T1", PLAN_NAMES["T1"], 1, "Rozehrání", "", "", 10, "", "", "Kontr BH, topspin BH, blok i pink trávou. Nakonec střídej FH a BH.", "", "Ne", "Ano"],
    ["T1-02", "T1", PLAN_NAMES["T1"], 2, "Dvakrát BH", "BH3", 2, 15, "", "", "Zahraj rychlé BH jednotlivě, pak ve dvojicích se změnou směru.", "", "Ne", "Ano"],
    ["T1-03", "T1", PLAN_NAMES["T1"], 3, "Přechod FH–BH", "PR1", 1, 20, "", "", "Po bloku čti rotaci a vybírej mezi otevřením, útokem a kontrem.", "", "Ne", "Ano"],
    ["T1-04", "T1", PLAN_NAMES["T1"], 4, "Míč na tělo", "PR3", 3, 15, "", "", "Najdi vlastní hranici mezi BH a FH i při vyšší rychlosti.", "", "Ne", "Ano"],
    ["T1-05", "T1", PLAN_NAMES["T1"], 5, "Aktivní FH", "FH3", "", 10, "", "", "Pět minut proti spodní rotaci, pět proti prázdnému míči.", "", "Ne", "Ano"],
    ["T1-06", "T1", PLAN_NAMES["T1"], 6, "Servis a 3. míč", "PO2", "", 5, "", "", "Podej hladkým z FH, přetoč zpět a zahraj třetí míč do lokte.", "", "Ne", "Ano"],
    ["T1-07", "T1", PLAN_NAMES["T1"], 7, "Příjem a 4. míč", "PI3", "", 5, "", "", "Sparing podává krátce či dlouze do FH. Po příjmu čekej útok.", "", "Ne", "Ano"],
    ["T1-08", "T1", PLAN_NAMES["T1"], 8, "Koncovky", "ZA1", "", 10, "", "", "Hrajte od 7:7 a od 9:9. Střídejte, kdo zahájí podáním.", "", "Ne", "Ano"],
    ["T2-01", "T2", PLAN_NAMES["T2"], 1, "Rozehrání", "", "", 10, "", "", "Kontr BH, topspin proti bloku, FH proti horní i spodní rotaci.", "", "Ne", "Ano"],
    ["T2-02", "T2", PLAN_NAMES["T2"], 2, "Útočný BH", "BH2", "", 5, "", "", "Otevři proti dlouhému pinku a po bloku zrychli druhým BH.", "", "Ne", "Ano"],
    ["T2-03", "T2", PLAN_NAMES["T2"], 3, "Přechod FH–BH", "PR1", "", 10, "", "", "Po FH bloku čekej pink, nadzvednutí, další topspin i návrat do FH.", "", "Ne", "Ano"],
    ["T2-04", "T2", PLAN_NAMES["T2"], 4, "Míč na tělo", "PR3", "", 10, "", "", "Střídejte široký FH, tělo a BH. Po úderu vrať pálku před tělo.", "", "Ne", "Ano"],
    ["T2-05", "T2", PLAN_NAMES["T2"], 5, "Aktivní FH", "TA1", 3, 10, "", "", "Rozliš spodní rotaci a prázdný míč. Měň umístění.", "", "Ne", "Ano"],
    ["T2-06", "T2", PLAN_NAMES["T2"], 6, "Servis a 3. míč", "PO2", 2, 15, "", "", "Jednou podej krátce se spodní rotací, jindy rychle do lokte.", "", "Ne", "Ano"],
    ["T2-07", "T2", PLAN_NAMES["T2"], 7, "Příjem a 4. míč", "PI3", 1, 15, "", "", "Sparing volí délku a rotaci. Zkus mu ztížit první útok.", "", "Ne", "Ano"],
    ["T2-08", "T2", PLAN_NAMES["T2"], 8, "Koncovky", "ZA1", "", 15, "", "", "Hrajte od 7:7 a 9:9. Před bodem si vyber podání nebo příjem.", "", "Ne", "Ano"],
    ["T3-01", "T3", PLAN_NAMES["T3"], 1, "Rozehrání", "", "", 10, "", "", "Kontr BH, BH topspin, blok trávou a střídání FH a BH.", "", "Ne", "Ano"],
    ["T3-02", "T3", PLAN_NAMES["T3"], 2, "Dvakrát BH", "BH3", "", 5, "", "", "Otevři proti spodní rotaci. Po bloku přidej druhý útok.", "", "Ne", "Ano"],
    ["T3-03", "T3", PLAN_NAMES["T3"], 3, "Přechod FH–BH", "PR1", "", 5, "", "", "Blokuj trávou. Další míč do BH zahraj podle rotace.", "", "Ne", "Ano"],
    ["T3-04", "T3", PLAN_NAMES["T3"], 4, "Míč na tělo", "PR3", "", 5, "", "", "Sparing mění směr z rohu na tělo. Rozhodni se včas.", "", "Ne", "Ano"],
    ["T3-05", "T3", PLAN_NAMES["T3"], 5, "Aktivní FH", "FH3", "", 5, "", "", "Na řezaný i prázdný míč měň délku a směr.", "", "Ne", "Ano"],
    ["T3-06", "T3", PLAN_NAMES["T3"], 6, "Servis a 3. míč", "PO2", "", 5, "", "", "Vyber dvě oblíbená podání. Po každém dohraj třetí míč.", "", "Ne", "Ano"],
    ["T3-07", "T3", PLAN_NAMES["T3"], 7, "Příjem a 4. míč", "PI3", "", 5, "", "", "Sparing zkouší podáním připravit útok. Vrať i jeho třetí míč.", "", "Ne", "Ano"],
    ["T3-08", "T3", PLAN_NAMES["T3"], 8, "Tlak do FH", "TA3", 3, 10, "", "", "5 min začínej třemi míči do mého FH. Dalších 5 min můžeš přejít na tělo nebo do BH. Trávou měním délku, tempo a cíl.", "", "Ne", "Ano"],
    ["T3-09", "T3", PLAN_NAMES["T3"], 9, "Zápas", "", 2, 30, "", "", "Hrajte bez omezení. Mezi sety zhodnoť taktiku.", "", "Ne", "Ano"],
    ["T3-10", "T3", PLAN_NAMES["T3"], 10, "Koncovky", "ZA1", 1, 10, "", "", "Střídejte vedení, ztrátu a vyrovnaný stav.", "", "Ne", "Ano"],
    ["A-01", "A", PLAN_NAMES["A"], 1, "Rozhýbání ramen, loktů a zápěstí", "KO1", "", "", "5 min", "", "Začni pomalu. Rozhýbej ramena, lokty a zápěstí.", "", "Ne", "Ano"],
    ["A-02", "A", PLAN_NAMES["A"], 2, "Rychlé BH s pálkou", "SI1", "", "", "4 × 4", "75 s", "Bez gumy, konec série při ztrátě rychlosti.", "", "Ne", "Ano"],
    ["A-03", "A", PLAN_NAMES["A"], 3, "BH s kontrolovaným návratem", "SI1", "", "", "3 × 4", "75 s", "Přechod mezi trávou a hladkým potahem.", "", "Ne", "Ano"],
    ["A-04", "A", PLAN_NAMES["A"], 4, "BH s lehkou gumou", "SI2", "", "", "3 × 6", "90 s", "Bez pálky, návrat za 2 s.", "", "Ne", "Ano"],
    ["A-05", "A", PLAN_NAMES["A"], 5, "Triceps s gumou", "SI2", "", "", "2 × 10", "60 s", "Loket u těla.", "", "Ne", "Ano"],
    ["A-06", "A", PLAN_NAMES["A"], 6, "Rotace hrudníku", "KO3", "", "", "2 × 6 na stranu", "45 s", "Jen při stabilním sedu.", "", "Ne", "Ano"],
    ["A-07", "A", PLAN_NAMES["A"], 7, "Veslování", "KO2", "", "", "3 × 10", "60 s", "Přítah ke spodním žebrům bez záklonu.", "", "Ne", "Ano"],
    ["B-01", "B", PLAN_NAMES["B"], 1, "Mobilita hrudníku a ramen", "KO1", "", "", "4 min", "", "Pomalá rotace hrudníku. Pánev drž v klidu.", "", "Ne", "Ano"],
    ["B-02", "B", PLAN_NAMES["B"], 2, "Veslování", "KO2", "", "", "3 × 12", "45–60 s", "Přitáhni gumu ke spodním žebrům bez záklonu.", "", "Ne", "Ano"],
    ["B-03", "B", PLAN_NAMES["B"], 3, "Zevní rotace ramene", "KO2", "", "", "3 × 12 na ruku", "45–60 s", "Loket u těla, otoč předloktí ven.", "", "Ne", "Ano"],
    ["B-04", "B", PLAN_NAMES["B"], 4, "Vysunutí lopatky", "KO2", "", "", "2 × 12 na ruku", "45–60 s", "Krátký pohyb vpřed bez předklonu.", "", "Ne", "Ano"],
    ["B-05", "B", PLAN_NAMES["B"], 5, "Pallof press", "KO3", "", "", "2 × 8 na stranu", "45–60 s", "Tah z boku, výdrž 2–3 s bez rotace trupu.", "", "Ne", "Ano"],
    ["B-06", "B", PLAN_NAMES["B"], 6, "Pronace a supinace předloktí", "KO4", "", "", "2 × 8 na každý směr", "45–60 s", "Podepřené předloktí, zápěstí rovně.", "", "Ne", "Ano"],
    ["B-07", "B", PLAN_NAMES["B"], 7, "Excentrické spouštění činky", "KO4", "", "", "2 × 10", "45–60 s", "Dolů 3–4 s, nahoru s pomocí druhé ruky.", "", "Ne", "Ano"],
    ["B-08", "B", PLAN_NAMES["B"], 8, "Protažení prsních svalů", "KO1", "", "", "2 × 25 s na stranu", "45–60 s", "Otoč se od opřené paže. Vydrž bez pružení.", "", "Ne", "Ano"],
]

# Pilot historical data migrated cleanly to v2 IDs (P0001, TR0001..TR0006, H0001..H0011, PR0001..PR0002)
# Leaves TR0007 + TR0008, H0012+, PR0003 ready for the Dec 20 two-session test!
PILOT_PRIPRAVA = [
    [
        "P0001", "2026-12-29", "Odpoledne", "Naplánovaný", "Aktivní FH bez zásobníku",
        "T1-05", 10, "FH3", "PR0002",
        "Začni do FH spodním míčem. Po mém zatlačení trávou volná dohra. Další pokus začíná novou výměnou. Po pěti minutách začínej prázdným míčem.",
        "Gemini", "", NOW_STR,
    ],
]

PILOT_TRENINKY = [
    ["TR0001", "2026-12-04", "Odpoledne", "T1", "", "Technika a výbušnost", 90, 0.50, "Ano", "", "Střídali jsme se po několika minutách.", "[]", "[]", "Pilot", NOW_STR],
    ["TR0002", "2026-12-08", "Večer", "B", "", "Kompenzace a stabilita", 25, "", "", "", "Kompenzace a stabilita mimo stůl.", "[]", "[]", "Pilot", NOW_STR],
    ["TR0003", "2026-12-12", "Dopoledne", "T2", "", "Taktika a rozhodování", 120, 0.50, "Ne", "", "Příjem podání a návaznost čtvrtým míčem.", "[]", "[]", "Pilot", NOW_STR],
    ["TR0004", "2026-12-12", "Odpoledne", "T3", "", "Zápasová praxe", 80, 0.25, "Ano", "", "Koncovky a střídání směru do forhendu.", "[]", "[]", "Pilot", NOW_STR],
    ["TR0005", "2026-12-15", "Ráno", "A", "", "Síla a výbušnost bekhendu", 28, "", "", "", "Výbušnost bekhendu mimo stůl.", "[]", "[]", "Pilot", NOW_STR],
    ["TR0006", "2026-12-18", "Odpoledne", "T3", "", "Zápasová praxe", 100, 0.50, "Ano", "", "Po rozehrání jsme střídali role. Závěr patřil zápasům.", "[]", "[]", "Pilot", NOW_STR],
]

PILOT_HODNOCENI = [
    # ID, ID_tréninku, Datum, Kód_tématu, Téma (formula), Situace, Známka, Podání_délka, Můj_potah, Způsob_příjmu, Pozorování, Zdroj, Upraveno
    ["H0001", "TR0001", "2026-12-04", "BH3", None, "Cvičení", 4, "", "", "", "Druhý bekhend do lokte byl jistější.", "Pilot", NOW_STR],
    ["H0002", "TR0001", "2026-12-04", "PR1", None, "Cvičení", 3, "", "", "", "Po bloku občas zůstala pálka na straně.", "Pilot", NOW_STR],
    ["H0003", "TR0002", "2026-12-08", "KO2", None, "Cvičení", "", "", "", "", "Veslování a zevní rotace.", "Pilot", NOW_STR],
    ["H0004", "TR0003", "2026-12-12", "PI1", None, "Cvičení", 2, "Krátké", "Tráva", "Pasivní", "Krátký příjem jsem často zvedal.", "Pilot", NOW_STR],
    ["H0005", "TR0003", "2026-12-12", "PI3", None, "Cvičení", 4, "", "", "", "Lépe jsem odhadoval, kam přijde útok.", "Pilot", NOW_STR],
    ["H0006", "TR0004", "2026-12-12", "ZA1", None, "Zápas", 3, "", "", "", "Za stavu 9:9 mi pomohl předem vybraný servis.", "Pilot", NOW_STR],
    ["H0007", "TR0004", "2026-12-12", "TA3", None, "Zápas", 2, "", "", "", "Soupeř mě dlouho držel ve forhendu.", "Pilot", NOW_STR],
    ["H0008", "TR0005", "2026-12-15", "SI1", None, "Cvičení", "", "", "", "", "Rychlý švih s pálkou.", "Pilot", NOW_STR],
    ["H0009", "TR0006", "2026-12-18", "FH3", None, "Cvičení", 4, "", "", "", "Proti řezu fungoval dlouhý míč do lokte.", "Pilot", NOW_STR],
    ["H0010", "TR0006", "2026-12-18", "TA3", None, "Cvičení", 4, "", "", "", "Při pravidelné hře se dařilo měnit délku.", "Pilot", NOW_STR],
    ["H0011", "TR0006", "2026-12-18", "TA3", None, "Zápas", 2, "", "", "", "Druhý blok trávou byl často vysoký.", "Pilot", NOW_STR],
]

PILOT_PROBLEMY = [
    # ID, První_trénink, Datum_vzniku, Kód_tématu, Situace, Stav, Zjištění, Upřesnění, Příčina, Doporučené_cvičení, Ověření, Vývoj, Poslední_změna, Zdroj
    [
        "PR0001", "TR0003", "2026-12-12", "PI1", "Cvičení", "Otevřený",
        "Krátký příjem trávou létá vysoko.",
        "Projevuje se hlavně u pomalejších podání bez výrazné rotace.",
        "Zatím neznámá",
        "T1-07, T2-07",
        "Sledovat v zápase, zda soupeř po mém krátkém příjmu okamžitě útočí.",
        "2026-12-12 (TR0003): Krátký příjem jsem často zvedal, soupeř snadno útočil.",
        NOW_STR, "Pilot",
    ],
    [
        "PR0002", "TR0006", "2026-12-18", "TA3", "Zápas", "Řeší se",
        "V zápase druhý blok trávou stoupá a soupeř znovu útočí.",
        "Při pravidelném cvičení délku měním dobře (4/5), v zápase pod tlakem druhý míč zvedám (2/5).",
        "Zatím neznámá",
        "T3-08, T1-05",
        "Zůstává i druhý blok trávou nízko při hře na body?",
        "2026-12-12 (TR0004): Soupeř mě dlouho držel ve FH.\n2026-12-18 (TR0006): Při cvičení 4/5, ale v zápase druhý blok stoupal (2/5).",
        NOW_STR, "Pilot",
    ],
]


def style_table(ws, headers, rows, widths, id_col=1, freeze="A2"):
    ws.freeze_panes = freeze
    ws.views.sheetView[0].showGridLines = True
    ws.append(headers)
    for col_idx in range(1, len(headers) + 1):
        c = ws.cell(row=1, column=col_idx)
        c.fill = HEADER_FILL
        c.font = HEADER_FONT
        c.alignment = Alignment(horizontal="left", vertical="center", wrap_text=True)
        c.border = CELL_BORDER
    ws.row_dimensions[1].height = 26

    for r_i, row in enumerate(rows, start=2):
        ws.append(row)
        fill = ZEBRA_FILL if r_i % 2 == 0 else WHITE_FILL
        for c_i in range(1, len(headers) + 1):
            cell = ws.cell(row=r_i, column=c_i)
            cell.border = CELL_BORDER
            cell.alignment = Alignment(horizontal="left", vertical="top", wrap_text=True)
            if c_i == id_col:
                cell.fill = ID_FILL
                cell.font = ID_FONT
            else:
                cell.fill = fill
                cell.font = BODY_FONT

    for i, w in enumerate(widths, start=1):
        ws.column_dimensions[get_column_letter(i)].width = w


def add_validation(ws, col_letter, formula_str, end_row=500):
    dv = DataValidation(type="list", formula1=f'"{formula_str}"', allow_blank=True)
    dv.errorStyle = "warning"
    ws.add_data_validation(dv)
    dv.add(f"{col_letter}2:{col_letter}{end_row}")


INSTRUKCE_ROWS = [
    ["1. ZLATÁ PRAVIDLA", "Pravidlo", "Detail", "Poznámka"],
    ["Kam zapisovat", "Zapisuj VÝHRADNĚ do listu Nové_záznamy", "Vždy přidávej nové řádky až na konec za poslední neprázdný řádek.", "Ostatní listy jsou JEN KE ČTENÍ. List Archiv_zápisů ignoruj."],
    ["Jednoznačná ID", "Nikdy ID nevymýšlej ani nepočítej z hlavy", "Pro každý Nový záznam vezmi první volné ID z listu Volná_ID (Pxxxx, TRxxxx, Hxxxx, PRxxxx).", "Při více záznamech téhož typu v jednom rozhovoru pokračuj Volné_ID_2, Volné_ID_3…"],
    ["Více tréninků v jeden den", "Vždy vyplň Část_dne a přesné ID_vazby", "Každý trénink má vlastní řádek Trénink s Ráno / Dopoledne / Odpoledne / Večer.", "Každé Hodnocení i Problém propoj na přesné ID_vazby = TRxxxx."],
    ["Dodatečné opravy", "Použij Akce = Oprava a původní ID", "Najdi existující ID v Tréninky / Hodnocení / Problémy a přidej řádek na konec Nové_záznamy.", "Vyplň jen měněná pole — prázdná pole nikdy nesmažou uložená data."],
    ["Ověření po zápisu", "Zapsaný řádek vždy znovu přečti", "Potvrď hráči přesná zapsaná ID a rozlišuj „zapsáno ke zpracování v Nové_záznamy“ od „převzato do deníku“.", "Do historie se řádky převezmou po synchronizaci v aplikaci SpinLab."],
    ["2. HRÁČ A PROBLÉMY", "Pravidlo", "Detail", "Poznámka"],
    ["Profil a priority", "Vždy čti listy Profil a Cíle", "Hráč na vozíku (pravák), S&T Unicorn, FH dlouhé čopy Hellfire X OX, BH Tenergy 05 (1,7 mm).", "Před návrhem tréninku čti Cíle, Problémy, Statistiky, Tréninky, Plány a Katalog."],
    ["Pravidlo pro trávu (FH)", "Po zatlačení trávou nevynucuj další rotaci", "Po aktivním zatlačení dlouhými čopy nelze předpokládat stejnou rotaci u dalšího míče.", "Návrh pro aktivní FH končí zatlačením trávou nebo volnou dohrou."],
    ["Bezpečnost mimo stůl", "Zajištěný vozík a stabilní sed", "Při bolesti cvičení okamžitě přerušit; počty opakování i pauzy lze upravit.", "Platí pro sestavy A a B."],
    ["Životní cyklus problému", "Nejdřív ověř existující PRxxxx", "Pokud stejný otevřený problém už existuje v listu Problémy, aktualizuj ho přes Akce = Oprava.", "Příčinu bez potvrzení hráče nehádej — zapiš „Zatím neznámá“."],
    ["Uzavření problému", "Nikdy neuzavírej jen za známku ve cvičení", "Stav Vyřešený navrhni jen po výslovném potvrzení hráče, že se zlepšení ověřilo v zápase.", "Aplikace SpinLab si uzavření vždy nechá ručně potvrdit."],
    ["Styl rozhovoru", "Max. 1 otázka najednou", "Mluv česky a stručně. Neznámé údaje nech prázdné, nikdy nehádej.", "Pokud v aktuálním rozhraní nelze zapsat, vypiš řádky A–S oddělené tabulátorem."],
    ["3. SLOUPCE Nové_záznamy", "Název sloupce", "Pravidlo vyplnění", "Povolené hodnoty / příklad"],
    ["A", "Akce", "Nový záznam nebo úprava existujícího", "Nový / Oprava"],
    ["B", "Typ", "Druh záznamu", "Plán / Trénink / Hodnocení / Problém"],
    ["C", "ID", "U Nový z Volná_ID; u Oprava původní existující ID", "P0001 / TR0007 / H0015 / PR0003"],
    ["D", "ID_vazby", "Hodnocení a Problém → TRxxxx; Plán → volitelně PRxxxx; Trénink → volitelně Pxxxx", "TR0008"],
    ["E", "Datum", "Datum tréninku nebo plánu", "YYYY-MM-DD (např. 2026-12-20)"],
    ["F", "Část_dne", "Vyplňuj vždy u Trénink a Plán", "Ráno / Dopoledne / Odpoledne / Večer"],
    ["G", "Minuty", "Celková délka v minutách (celé číslo; u tréninku jen na řádku Trénink)", "90 nebo 120"],
    ["H", "Pro_sparinga", "Podíl času pro sparinga z celkové délky (volitelné)", "50%"],
    ["I", "Zápasy", "Zda se hrálo na body (jen u Trénink)", "Ano / Ne"],
    ["J", "Kód_tématu", "Kód z listu Katalog (pokud chybí, nech prázdné a slova dej do Poznámka)", "BH3, FH3, PR1, TA3…"],
    ["K", "Situace", "Pro cvičení a zápas vždy piš samostatné řádky Hodnocení!", "Cvičení / Zápas"],
    ["L", "Známka", "1 velmi slabé, 2 slabé, 3 průměrné, 4 dobré, 5 velmi dobré (volitelné)", "1 až 5"],
    ["M", "ID_bloků", "U Plán ID bloků z Plány; u Problém doporučená cvičení", "T1-05 nebo T1-02, T3-02"],
    ["N", "Poznámka", "Plán: zadání pro sparinga; Trénink: souhrn; Hodnocení: pozorování; Problém: Zjištění / Vývoj", "Krátký věcný text"],
    ["O", "Upřesnění", "Jen pro Problém: co přesně víme", "K míči se dostávám včas"],
    ["P", "Příčina", "Jen pro Problém: nehádat bez potvrzení hráče", "Zatím neznámá"],
    ["Q", "Ověření", "Jen pro Problém: jak zlepšení ověříme v zápase", "Sledovat 2. BH v závěrečném setu"],
    ["R", "Stav_problému", "Jen pro Problém", "Otevřený / Řeší se / Vyřešený"],
    ["S", "Stav_zpracování", "VŽDY NECH PRÁZDNÉ (používá jen aplikace)", "(prázdné)"],
    ["4. VZOROVÉ ŘÁDKY", "Typ operace", "Příklad hodnot (sloupce A → R)", "Kdy použít"],
    ["Nový trénink", "Akce=Nový, Typ=Trénink", "Nový | Trénink | TR0008 | | 2026-12-20 | Odpoledne | 120 | 40% | Ano | | | | | Odpolední trénink se závěrečným setem", "Po odehraném tréninku"],
    ["Nové hodnocení", "Akce=Nový, Typ=Hodnocení", "Nový | Hodnocení | H0015 | TR0008 | 2026-12-20 | | | | | BH3 | Zápas | 3 | | Druhý BH v zápase občas v síti", "Samostatně pro Cvičení i Zápas"],
    ["Nový problém", "Akce=Nový, Typ=Problém", "Nový | Problém | PR0003 | TR0008 | 2026-12-20 | | | | | BH3 | Zápas | | T1-02, T3-02 | Druhý BH v zápase končí v síti | K míči se dostávám včas | Zatím neznámá | Sledovat v setu | Otevřený", "Dlouhodobý problém ze zápasu"],
    ["Oprava známky", "Akce=Oprava, Typ=Hodnocení", "Oprava | Hodnocení | H0015 | TR0008 | 2026-12-20 | | | | | BH3 | Zápas | 2 | | Oprava po rozhovoru — příliš mnoho chyb do sítě", "Dodatečná úprava staršího záznamu"],
    ["Návrh tréninku", "Akce=Nový, Typ=Plán", "Nový | Plán | P0002 | PR0003 | 2026-12-30 | Odpoledne | 15 | | | BH3 | | | T1-02 | Rychlý první a druhý BH po bloku se změnou směru", "Plán na příští trénink"],
]


def build_workbook(out_path: Path, include_pilot: bool):
    wb = Workbook()
    # Remove default sheet
    wb.remove(wb.active)

    # 0. Instrukce_Gemini (FIRST sheet so Gemini Live reads all rules automatically!)
    ws_inst = wb.create_sheet("Instrukce_Gemini")
    style_table(
        ws_inst,
        [
            "SpinLab v2 · Instrukce pro hlasového trenéra Gemini",
            "Před každou akcí přečti tento list a list Volná_ID",
            "Zapisuj pouze na konec listu Nové_záznamy (sloupce A–R)",
            "Ostatní listy jsou pouze ke čtení",
        ],
        INSTRUKCE_ROWS,
        [24, 34, 58, 44],
        id_col=1,
    )
    for r_i, row in enumerate(INSTRUKCE_ROWS, start=2):
        if str(row[0]).startswith(("1.", "2.", "3.", "4.")):
            for c_i in range(1, 5):
                ws_inst.cell(row=r_i, column=c_i).fill = SUB_FILL
                ws_inst.cell(row=r_i, column=c_i).font = SUB_FONT

    # 1. Profil
    ws_prof = wb.create_sheet("Profil")
    style_table(
        ws_prof,
        ["Klíč", "Kategorie", "Položka", "Hodnota", "Poznámka", "Upraveno"],
        PROFILE_ROWS,
        [14, 16, 22, 42, 46, 18],
    )

    # 2. Cíle
    ws_cile = wb.create_sheet("Cíle")
    style_table(
        ws_cile,
        ["ID", "Priorita", "Dlouhodobý_cíl", "Související_kódy", "Ukazatel_pokroku", "Aktivní", "Upraveno"],
        GOALS_ROWS,
        [8, 13, 38, 22, 48, 10, 18],
    )
    add_validation(ws_cile, "B", "Hlavní,Vedlejší,Neurčena")
    add_validation(ws_cile, "F", "Ano,Ne")

    # 3. Katalog
    ws_kat = wb.create_sheet("Katalog")
    style_table(
        ws_kat,
        ["Kód", "Oblast", "Téma", "Kdy_vybrat", "Otázka_k_hodnocení", "Aktivní"],
        CATALOG_ROWS,
        [10, 26, 28, 44, 46, 10],
    )
    add_validation(ws_kat, "F", "Ano,Ne")

    # 4. Plány (šablony + vlastní bloky)
    ws_pl = wb.create_sheet("Plány")
    style_table(
        ws_pl,
        [
            "ID_bloku", "Plán", "Název_plánu", "Pořadí", "Cvičení",
            "Kód_tématu", "Priorita", "Minuty", "Rozsah", "Pauza",
            "Zadání", "Schéma_JSON", "Vlastní", "Aktivní",
        ],
        PLANS_ROWS,
        [12, 10, 26, 8, 26, 12, 10, 9, 18, 12, 54, 18, 10, 10],
    )
    add_validation(ws_pl, "M", "Ano,Ne")
    add_validation(ws_pl, "N", "Ano,Ne")

    # 5. Příprava (fronta P0001)
    ws_prip = wb.create_sheet("Příprava")
    prip_rows = PILOT_PRIPRAVA if include_pilot else []
    style_table(
        ws_prip,
        [
            "ID", "Datum", "Část_dne", "Stav", "Název",
            "ID_bloků", "Minuty", "Kód_tématu", "Vazba_problém",
            "Zadání_sparing", "Zdroj", "ID_tréninku", "Upraveno",
        ],
        prip_rows,
        [10, 13, 13, 14, 28, 18, 9, 12, 14, 56, 11, 13, 18],
    )
    add_validation(ws_prip, "C", "Ráno,Dopoledne,Odpoledne,Večer")
    add_validation(ws_prip, "D", "Naplánovaný,Odehraný,Zrušený")

    # 6. Tréninky (TR0001)
    ws_tr = wb.create_sheet("Tréninky")
    tr_rows = PILOT_TRENINKY if include_pilot else []
    style_table(
        ws_tr,
        [
            "ID", "Datum", "Část_dne", "Plán", "ID_přípravy",
            "Název", "Minuty", "Pro_sparinga", "Zápasy", "Sparing",
            "Poznámka", "Odehrané_bloky_JSON", "Pokusy_JSON", "Zdroj", "Upraveno",
        ],
        tr_rows,
        [10, 13, 13, 10, 12, 26, 9, 13, 10, 16, 46, 18, 16, 11, 18],
    )
    for r_i in range(2, len(tr_rows) + 2):
        ws_tr.cell(row=r_i, column=8).number_format = "0%"
    add_validation(ws_tr, "C", "Ráno,Dopoledne,Odpoledne,Večer")
    add_validation(ws_tr, "I", "Ano,Ne")

    # 7. Hodnocení (H0001)
    ws_hod = wb.create_sheet("Hodnocení")
    hod_rows = []
    if include_pilot:
        for idx, row in enumerate(PILOT_HODNOCENI, start=2):
            copy_row = list(row)
            copy_row[4] = f'=IF(D{idx}="","",IFERROR(VLOOKUP(D{idx},\'Katalog\'!$A$2:$C$200,3,FALSE),D{idx}))'
            hod_rows.append(copy_row)
    style_table(
        ws_hod,
        [
            "ID", "ID_tréninku", "Datum", "Kód_tématu", "Téma",
            "Situace", "Známka", "Podání_délka", "Můj_potah",
            "Způsob_příjmu", "Pozorování", "Zdroj", "Upraveno",
        ],
        hod_rows,
        [10, 13, 13, 12, 26, 12, 9, 13, 12, 14, 48, 11, 18],
    )
    for r_i in range(2, len(hod_rows) + 2):
        if ws_hod.cell(row=r_i, column=6).value == "Zápas":
            ws_hod.cell(row=r_i, column=6).fill = WARN_FILL
    add_validation(ws_hod, "F", "Cvičení,Zápas")
    add_validation(ws_hod, "G", "1,2,3,4,5")
    add_validation(ws_hod, "H", "Krátké,Dlouhé")
    add_validation(ws_hod, "I", "Tráva,Hladký")
    add_validation(ws_hod, "J", "Pasivní,Aktivní,Útočný")

    # 8. Problémy (PR0001)
    ws_pr = wb.create_sheet("Problémy")
    pr_rows = PILOT_PROBLEMY if include_pilot else []
    style_table(
        ws_pr,
        [
            "ID", "První_trénink", "Datum_vzniku", "Kód_tématu", "Situace",
            "Stav", "Zjištění", "Upřesnění", "Příčina",
            "Doporučené_cvičení", "Ověření", "Vývoj", "Poslední_změna", "Zdroj",
        ],
        pr_rows,
        [10, 14, 14, 12, 11, 13, 36, 36, 24, 20, 38, 48, 18, 11],
    )
    for r_i in range(2, len(pr_rows) + 2):
        st = ws_pr.cell(row=r_i, column=6).value
        if st == "Otevřený":
            ws_pr.cell(row=r_i, column=6).fill = OPEN_FILL
        elif st == "Řeší se":
            ws_pr.cell(row=r_i, column=6).fill = WARN_FILL
        elif st == "Vyřešený":
            ws_pr.cell(row=r_i, column=6).fill = DONE_FILL
    add_validation(ws_pr, "E", "Cvičení,Zápas")
    add_validation(ws_pr, "F", "Otevřený,Řeší se,Vyřešený")

    # 9. Statistiky (auto-calculated live formulas + refreshed by app)
    ws_st = wb.create_sheet("Statistiky")
    end_r = CALC_ROWS + 1
    summary_rows = [
        ["Celkem tréninků", f"=COUNTA('Tréninky'!A2:A{end_r})", "Počet absolvovaných tréninkových jednotek"],
        ["Celkem minut", f"=SUM('Tréninky'!G2:G{end_r})", "Součet délek všech zapsaných tréninků"],
        ["Tréninky se zápasy", f"=COUNTIF('Tréninky'!I2:I{end_r},\"Ano\")", "Počet jednotek obsahujících hru na body"],
        ["Otevřené problémy", f"=COUNTIF('Problémy'!F2:F{end_r},\"Otevřený\")+COUNTIF('Problémy'!F2:F{end_r},\"Řeší se\")", "Problémy ve stavu Otevřený nebo Řeší se"],
        ["Naplánované tréninky", f"=COUNTIF('Příprava'!D2:D{end_r},\"Naplánovaný\")", "Aktivní návrhy v listu Příprava"],
        ["Čeká v Nové_záznamy", f"=COUNTA('Nové_záznamy'!B2:B{end_r})", "Nezpracované řádky od Gemini"],
    ]
    style_table(ws_st, ["Metrika", "Hodnota", "Poznámka"], summary_rows, [26, 14, 48], id_col=1)
    # Blank spacer row 8, then topic statistics table starting at row 9
    topic_headers = [
        "Kód_tématu", "Téma", "Oblast", "Počet_hodnocení",
        "Průměr_cvičení", "Průměr_zápas", "Otevřené_problémy",
    ]
    for col_idx, h in enumerate(topic_headers, start=1):
        c = ws_st.cell(row=9, column=col_idx, value=h)
        c.fill = HEADER_FILL
        c.font = HEADER_FONT
        c.alignment = Alignment(horizontal="left", vertical="center", wrap_text=True)
        c.border = CELL_BORDER
    ws_st.row_dimensions[9].height = 24

    for idx, cat in enumerate(CATALOG_ROWS, start=10):
        code = cat[0]
        row_vals = [
            code,
            cat[2],
            cat[1],
            f"=COUNTIF('Hodnocení'!$D$2:$D${end_r},A{idx})",
            f'=IFERROR(ROUND(AVERAGEIFS(\'Hodnocení\'!$G$2:$G${end_r},\'Hodnocení\'!$D$2:$D${end_r},A{idx},\'Hodnocení\'!$F$2:$F${end_r},"Cvičení"),2),"")',
            f'=IFERROR(ROUND(AVERAGEIFS(\'Hodnocení\'!$G$2:$G${end_r},\'Hodnocení\'!$D$2:$D${end_r},A{idx},\'Hodnocení\'!$F$2:$F${end_r},"Zápas"),2),"")',
            f'=COUNTIFS(\'Problémy\'!$D$2:$D${end_r},A{idx},\'Problémy\'!$F$2:$F${end_r},"Otevřený")+COUNTIFS(\'Problémy\'!$D$2:$D${end_r},A{idx},\'Problémy\'!$F$2:$F${end_r},"Řeší se")',
        ]
        fill = ZEBRA_FILL if idx % 2 == 0 else WHITE_FILL
        for c_i, val in enumerate(row_vals, start=1):
            cell = ws_st.cell(row=idx, column=c_i, value=val)
            cell.border = CELL_BORDER
            cell.fill = ID_FILL if c_i == 1 else fill
            cell.font = ID_FONT if c_i == 1 else BODY_FONT
            cell.alignment = Alignment(horizontal="left", vertical="center")
    for col_i, w in enumerate([26, 26, 28, 17, 16, 16, 19], start=1):
        ws_st.column_dimensions[get_column_letter(col_i)].width = w

    # 10. Volná_ID (pre-prepared ID pool for Gemini)
    ws_id = wb.create_sheet("Volná_ID")
    id_rows = [
        [
            "Plán", "P",
            f"=MAX('_ID_Výpočet'!A2:A{end_r},'_ID_Výpočet'!E2:E{end_r},'_ID_Výpočet'!I2:I{end_r})",
            '="P"&TEXT($C2+1,"0000")', '="P"&TEXT($C2+2,"0000")', '="P"&TEXT($C2+3,"0000")',
            '="P"&TEXT($C2+4,"0000")', '="P"&TEXT($C2+5,"0000")',
            "Připravovaný trénink (list Příprava)",
        ],
        [
            "Trénink", "TR",
            f"=MAX('_ID_Výpočet'!B2:B{end_r},'_ID_Výpočet'!F2:F{end_r},'_ID_Výpočet'!J2:J{end_r})",
            '="TR"&TEXT($C3+1,"0000")', '="TR"&TEXT($C3+2,"0000")', '="TR"&TEXT($C3+3,"0000")',
            '="TR"&TEXT($C3+4,"0000")', '="TR"&TEXT($C3+5,"0000")',
            "Absolvovaný trénink (list Tréninky)",
        ],
        [
            "Hodnocení", "H",
            f"=MAX('_ID_Výpočet'!C2:C{end_r},'_ID_Výpočet'!G2:G{end_r},'_ID_Výpočet'!K2:K{end_r})",
            '="H"&TEXT($C4+1,"0000")', '="H"&TEXT($C4+2,"0000")', '="H"&TEXT($C4+3,"0000")',
            '="H"&TEXT($C4+4,"0000")', '="H"&TEXT($C4+5,"0000")',
            "Hodnocení tématu (list Hodnocení)",
        ],
        [
            "Problém", "PR",
            f"=MAX('_ID_Výpočet'!D2:D{end_r},'_ID_Výpočet'!H2:H{end_r},'_ID_Výpočet'!L2:L{end_r})",
            '="PR"&TEXT($C5+1,"0000")', '="PR"&TEXT($C5+2,"0000")', '="PR"&TEXT($C5+3,"0000")',
            '="PR"&TEXT($C5+4,"0000")', '="PR"&TEXT($C5+5,"0000")',
            "Zaznamenaný problém (list Problémy)",
        ],
    ]
    style_table(
        ws_id,
        [
            "Typ_záznamu", "Prefix", "Poslední_číslo",
            "Volné_ID_1", "Volné_ID_2", "Volné_ID_3", "Volné_ID_4", "Volné_ID_5",
            "Význam",
        ],
        id_rows,
        [15, 9, 15, 13, 13, 13, 13, 13, 38],
        id_col=4,
    )
    for r_i in range(2, 6):
        ws_id.cell(row=r_i, column=4).fill = SUB_FILL
        ws_id.cell(row=r_i, column=4).font = SUB_FONT
    ws_id.cell(row=7, column=1, value="Pravidlo pro Gemini:").font = ID_FONT
    ws_id.cell(
        row=7, column=2,
        value="Pro každý NOVÝ záznam vezmi první volné ID z Volné_ID_1 (při více záznamech téhož typu v jednom rozhovoru pokračuj Volné_ID_2, Volné_ID_3…). Pro OPRAVU použij existující ID z cílového listu a nastav Akce = Oprava.",
    ).font = BODY_FONT

    # 11. Nové_záznamy (ONLY sheet Gemini writes to!)
    ws_new = wb.create_sheet("Nové_záznamy")
    new_headers = [
        "Akce", "Typ", "ID", "ID_vazby", "Datum", "Část_dne",
        "Minuty", "Pro_sparinga", "Zápasy", "Kód_tématu", "Situace", "Známka",
        "ID_bloků", "Poznámka",
        "Upřesnění", "Příčina", "Ověření", "Stav_problému",
        "Stav_zpracování",
    ]
    style_table(
        ws_new,
        new_headers,
        [],
        [10, 12, 11, 11, 13, 13, 9, 13, 9, 12, 11, 9, 18, 44, 32, 24, 34, 15, 16],
        id_col=3,
    )
    add_validation(ws_new, "A", "Nový,Oprava")
    add_validation(ws_new, "B", "Plán,Trénink,Hodnocení,Problém")
    add_validation(ws_new, "F", "Ráno,Dopoledne,Odpoledne,Večer")
    add_validation(ws_new, "I", "Ano,Ne")
    add_validation(ws_new, "K", "Cvičení,Zápas")
    add_validation(ws_new, "L", "1,2,3,4,5")
    add_validation(ws_new, "R", "Otevřený,Řeší se,Vyřešený")
    add_validation(ws_new, "S", "Ke kontrole")

    # 12. Archiv_zápisů
    ws_arch = wb.create_sheet("Archiv_zápisů")
    arch_headers = new_headers[:-1] + ["Výsledek", "Důvod", "Zpracováno_kdy"]
    style_table(
        ws_arch,
        arch_headers,
        [],
        [10, 12, 11, 11, 13, 13, 9, 13, 9, 12, 11, 9, 18, 44, 32, 24, 34, 15, 22, 34, 18],
        id_col=3,
    )

    # 13. _ID_Výpočet (hidden pure-scalar helper sheet for 100% Excel + Google Sheets compatibility)
    ws_calc = wb.create_sheet("_ID_Výpočet")
    ws_calc.append([
        "P_prip", "TR_tren", "H_hod", "PR_prob",
        "P_nove", "TR_nove", "H_nove", "PR_nove",
        "P_arch", "TR_arch", "H_arch", "PR_arch",
    ])
    for r in range(2, CALC_ROWS + 2):
        ws_calc.append([
            f'=IFERROR(IF(AND(LEFT(\'Příprava\'!A{r},1)="P",LEFT(\'Příprava\'!A{r},2)<>"PR"),VALUE(MID(\'Příprava\'!A{r},2,4)),0),0)',
            f'=IFERROR(IF(LEFT(\'Tréninky\'!A{r},2)="TR",VALUE(MID(\'Tréninky\'!A{r},3,4)),0),0)',
            f'=IFERROR(IF(LEFT(\'Hodnocení\'!A{r},1)="H",VALUE(MID(\'Hodnocení\'!A{r},2,4)),0),0)',
            f'=IFERROR(IF(LEFT(\'Problémy\'!A{r},2)="PR",VALUE(MID(\'Problémy\'!A{r},3,4)),0),0)',
            f'=IFERROR(IF(AND(LEFT(\'Nové_záznamy\'!C{r},1)="P",LEFT(\'Nové_záznamy\'!C{r},2)<>"PR"),VALUE(MID(\'Nové_záznamy\'!C{r},2,4)),0),0)',
            f'=IFERROR(IF(LEFT(\'Nové_záznamy\'!C{r},2)="TR",VALUE(MID(\'Nové_záznamy\'!C{r},3,4)),0),0)',
            f'=IFERROR(IF(LEFT(\'Nové_záznamy\'!C{r},1)="H",VALUE(MID(\'Nové_záznamy\'!C{r},2,4)),0),0)',
            f'=IFERROR(IF(LEFT(\'Nové_záznamy\'!C{r},2)="PR",VALUE(MID(\'Nové_záznamy\'!C{r},3,4)),0),0)',
            f'=IFERROR(IF(AND(LEFT(\'Archiv_zápisů\'!C{r},1)="P",LEFT(\'Archiv_zápisů\'!C{r},2)<>"PR"),VALUE(MID(\'Archiv_zápisů\'!C{r},2,4)),0),0)',
            f'=IFERROR(IF(LEFT(\'Archiv_zápisů\'!C{r},2)="TR",VALUE(MID(\'Archiv_zápisů\'!C{r},3,4)),0),0)',
            f'=IFERROR(IF(LEFT(\'Archiv_zápisů\'!C{r},1)="H",VALUE(MID(\'Archiv_zápisů\'!C{r},2,4)),0),0)',
            f'=IFERROR(IF(LEFT(\'Archiv_zápisů\'!C{r},2)="PR",VALUE(MID(\'Archiv_zápisů\'!C{r},3,4)),0),0)',
        ])
    ws_calc.sheet_state = "hidden"

    out_path.parent.mkdir(parents=True, exist_ok=True)
    wb.save(out_path)
    print(f"Generated {out_path.relative_to(ROOT)} ({out_path.stat().st_size:,} bytes, sheets={len(wb.sheetnames)})")


def main():
    build_workbook(OUT_DIR / "SpinLab_v2_Pilot.xlsx", include_pilot=True)
    build_workbook(OUT_DIR / "SpinLab_v2_Ostry.xlsx", include_pilot=False)


if __name__ == "__main__":
    main()
