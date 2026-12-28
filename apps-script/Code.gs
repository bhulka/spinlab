/**
 * @OnlyCurrentDoc
 *
 * SpinLab v2 — Google Apps Script Web App API
 *
 * Vlož tento kód do Google Tabulky přes Rozšíření -> Apps Script.
 * Anotace @OnlyCurrentDoc omezuje oprávnění skriptu VÝHRADNĚ na tuto jednu tabulku.
 * Po uložení spusť jednou funkci `inicializujSpinLab` (nebo klikni na menu
 * "SpinLab -> Zobrazit tajný klíč") a poté skript nasaď jako Webovou aplikaci:
 *   - Spustit jako: Já
 *   - Kdo má přístup: Kdokoli (chráněno tajným klíčem v POST těle)
 */

const API_VERSION = 2;
const PROP_TOKEN = 'SPINLAB_SECRET_TOKEN';
const PROP_REV = 'SPINLAB_REVISION';
const PROP_HASH_COUNT = 'SPINLAB_HASH_CHUNKS';
const PROP_HASH_PREFIX = 'SPINLAB_HASH_';
const CALC_MAX_ROWS = 601;

const SHEETS = {
  profil: 'Profil',
  cile: 'Cíle',
  katalog: 'Katalog',
  plany: 'Plány',
  priprava: 'Příprava',
  treninky: 'Tréninky',
  hodnoceni: 'Hodnocení',
  problemy: 'Problémy',
  statistiky: 'Statistiky',
  volnaId: 'Volná_ID',
  nove: 'Nové_záznamy',
  archiv: 'Archiv_zápisů',
};

const HEADERS = {
  profil: ['Klíč', 'Kategorie', 'Položka', 'Hodnota', 'Poznámka', 'Upraveno'],
  cile: ['ID', 'Priorita', 'Dlouhodobý_cíl', 'Související_kódy', 'Ukazatel_pokroku', 'Aktivní', 'Upraveno'],
  katalog: ['Kód', 'Oblast', 'Téma', 'Kdy_vybrat', 'Otázka_k_hodnocení', 'Aktivní'],
  plany: [
    'ID_bloku', 'Plán', 'Název_plánu', 'Pořadí', 'Cvičení',
    'Kód_tématu', 'Priorita', 'Minuty', 'Rozsah', 'Pauza',
    'Zadání', 'Schéma_JSON', 'Vlastní', 'Aktivní',
  ],
  priprava: [
    'ID', 'Datum', 'Část_dne', 'Stav', 'Název',
    'ID_bloků', 'Minuty', 'Kód_tématu', 'Vazba_problém',
    'Zadání_sparing', 'Zdroj', 'ID_tréninku', 'Upraveno',
  ],
  treninky: [
    'ID', 'Datum', 'Část_dne', 'Plán', 'ID_přípravy',
    'Název', 'Minuty', 'Pro_sparinga', 'Zápasy', 'Sparing',
    'Poznámka', 'Odehrané_bloky_JSON', 'Pokusy_JSON', 'Zdroj', 'Upraveno',
  ],
  hodnoceni: [
    'ID', 'ID_tréninku', 'Datum', 'Kód_tématu', 'Téma',
    'Situace', 'Známka', 'Podání_délka', 'Můj_potah',
    'Způsob_příjmu', 'Pozorování', 'Zdroj', 'Upraveno',
  ],
  problemy: [
    'ID', 'První_trénink', 'Datum_vzniku', 'Kód_tématu', 'Situace',
    'Stav', 'Zjištění', 'Upřesnění', 'Příčina',
    'Doporučené_cvičení', 'Ověření', 'Vývoj', 'Poslední_změna', 'Zdroj',
  ],
  nove: [
    'Akce', 'Typ', 'ID', 'ID_vazby', 'Datum', 'Část_dne',
    'Minuty', 'Pro_sparinga', 'Zápasy', 'Kód_tématu', 'Situace', 'Známka',
    'ID_bloků', 'Poznámka', 'Upřesnění', 'Příčina', 'Ověření', 'Stav_problému',
    'Stav_zpracování',
  ],
  archiv: [
    'Akce', 'Typ', 'ID', 'ID_vazby', 'Datum', 'Část_dne',
    'Minuty', 'Pro_sparinga', 'Zápasy', 'Kód_tématu', 'Situace', 'Známka',
    'ID_bloků', 'Poznámka', 'Upřesnění', 'Příčina', 'Ověření', 'Stav_problému',
    'Výsledek', 'Důvod', 'Zpracováno_kdy',
  ],
};

function onOpen() {
  SpreadsheetApp.getUi()
    .createMenu('SpinLab')
    .addItem('Zobrazit tajný klíč', 'zobrazitTajnyKlic')
    .addItem('Vygenerovat nový klíč', 'resetujTokenSpinLab')
    .addItem('Přepočítat statistiky', 'prepocitatStatistikyMenu')
    .addSeparator()
    .addItem('Vytvořit / aktualizovat list Instrukce_Gemini', 'vytvoritInstrukceGemini')
    .addToUi();
}

function inicializujSpinLab() {
  const props = PropertiesService.getScriptProperties();
  let token = props.getProperty(PROP_TOKEN);
  if (!token) {
    token = generateToken_();
    props.setProperty(PROP_TOKEN, token);
  }
  if (!props.getProperty(PROP_REV)) {
    props.setProperty(PROP_REV, '1');
  }
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  if (ss) {
    refreshStatistiky_(ss);
    if (!props.getProperty(PROP_HASH_COUNT)) {
      saveRecordHashes_(computeCanonicalHashes_(readAllCanonical_(ss)));
    }
  }
  return token;
}

function zobrazitTajnyKlic() {
  const token = inicializujSpinLab();
  SpreadsheetApp.getUi().alert(
    'SpinLab tajný klíč',
    'Zkopíruj tento klíč do Nastavení v aplikaci SpinLab (nikam ho nezveřejňuj):\n\n' + token,
    SpreadsheetApp.getUi().ButtonSet.OK
  );
}

function resetujTokenSpinLab() {
  const ui = SpreadsheetApp.getUi();
  const res = ui.alert(
    'Vygenerovat nový klíč?',
    'Původní klíč přestane fungovat a bude potřeba zadat nový klíč na všech zařízeních.',
    ui.ButtonSet.YES_NO
  );
  if (res !== ui.Button.YES) return;
  const token = generateToken_();
  PropertiesService.getScriptProperties().setProperty(PROP_TOKEN, token);
  ui.alert('Nový klíč vygenerován', token, ui.ButtonSet.OK);
}

function prepocitatStatistikyMenu() {
  refreshStatistiky_(SpreadsheetApp.getActiveSpreadsheet());
  SpreadsheetApp.getActiveSpreadsheet().toast('Statistiky byly přepočítány.', 'SpinLab', 4);
}

function vytvoritInstrukceGemini() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sheetName = 'Instrukce_Gemini';
  let ws = ss.getSheetByName(sheetName);
  if (!ws) {
    ws = ss.insertSheet(sheetName, 0);
  } else {
    ws.clear();
    ss.setActiveSheet(ws);
    ss.moveActiveSheet(1);
  }

  const rows = [
    [
      'SpinLab v2 · Instrukce pro hlasového trenéra Gemini',
      'Před každou akcí přečti tento list a list Volná_ID',
      'Zapisuj pouze na konec listu Nové_záznamy (sloupce A–R)',
      'Ostatní listy jsou pouze ke čtení',
    ],
    ['1. ZLATÁ PRAVIDLA', 'Pravidlo', 'Detail', 'Poznámka'],
    ['Kam zapisovat', 'Zapisuj VÝHRADNĚ do listu Nové_záznamy', 'Vždy přidávej nové řádky až na konec za poslední neprázdný řádek.', 'Ostatní listy jsou JEN KE ČTENÍ. List Archiv_zápisů ignoruj.'],
    ['Jednoznačná ID', 'Nikdy ID nevymýšlej ani nepočítej z hlavy', 'Pro každý Nový záznam vezmi první volné ID z listu Volná_ID (Pxxxx, TRxxxx, Hxxxx, PRxxxx).', 'Při více záznamech téhož typu v jednom rozhovoru pokračuj Volné_ID_2, Volné_ID_3…'],
    ['Více tréninků v jeden den', 'Vždy vyplň Část_dne a přesné ID_vazby', 'Každý trénink má vlastní řádek Trénink s Ráno / Dopoledne / Odpoledne / Večer.', 'Každé Hodnocení i Problém propoj na přesné ID_vazby = TRxxxx.'],
    ['Dodatečné opravy', 'Použij Akce = Oprava a původní ID', 'Najdi existující ID v Tréninky / Hodnocení / Problémy a přidej řádek na konec Nové_záznamy.', 'Vyplň jen měněná pole — prázdná pole nikdy nesmažou uložená data.'],
    ['Ověření po zápisu', 'Zapsaný řádek vždy znovu přečti', 'Potvrď hráči přesná zapsaná ID a rozlišuj „zapsáno ke zpracování v Nové_záznamy“ od „převzato do deníku“.', 'Do historie se řádky převezmou po synchronizaci v aplikaci SpinLab.'],
    ['2. HRÁČ A PROBLÉMY', 'Pravidlo', 'Detail', 'Poznámka'],
    ['Profil a priority', 'Vždy čti listy Profil a Cíle', 'Hráč na vozíku (pravák), S&T Unicorn, FH dlouhé čopy Hellfire X OX, BH Tenergy 05 (1,7 mm).', 'Před návrhem tréninku čti Cíle, Problémy, Statistiky, Tréninky, Plány a Katalog.'],
    ['Pravidlo pro trávu (FH)', 'Po zatlačení trávou nevynucuj další rotaci', 'Po aktivním zatlačení dlouhými čopy nelze předpokládat stejnou rotaci u dalšího míče.', 'Návrh pro aktivní FH končí zatlačením trávou nebo volnou dohrou.'],
    ['Bezpečnost mimo stůl', 'Zajištěný vozík a stabilní sed', 'Při bolesti cvičení okamžitě přerušit; počty opakování i pauzy lze upravit.', 'Platí pro sestavy A a B.'],
    ['Životní cyklus problému', 'Nejdřív ověř existující PRxxxx', 'Pokud stejný otevřený problém už existuje v listu Problémy, aktualizuj ho přes Akce = Oprava.', 'Příčinu bez potvrzení hráče nehádej — zapiš „Zatím neznámá“.'],
    ['Uzavření problému', 'Nikdy neuzavírej jen za známku ve cvičení', 'Stav Vyřešený navrhni jen po výslovném potvrzení hráče, že se zlepšení ověřilo v zápase.', 'Aplikace SpinLab si uzavření vždy nechá ručně potvrdit.'],
    ['Styl rozhovoru', 'Max. 1 otázka najednou', 'Mluv česky a stručně. Neznámé údaje nech prázdné, nikdy nehádej.', 'Pokud v aktuálním rozhraní nelze zapsat, vypiš řádky A–S oddělené tabulátorem.'],
    ['3. SLOUPCE Nové_záznamy', 'Název sloupce', 'Pravidlo vyplnění', 'Povolené hodnoty / příklad'],
    ['A', 'Akce', 'Nový záznam nebo úprava existujícího', 'Nový / Oprava'],
    ['B', 'Typ', 'Druh záznamu', 'Plán / Trénink / Hodnocení / Problém'],
    ['C', 'ID', 'U Nový z Volná_ID; u Oprava původní existující ID', 'P0001 / TR0007 / H0015 / PR0003'],
    ['D', 'ID_vazby', 'Hodnocení a Problém → TRxxxx; Plán → volitelně PRxxxx; Trénink → volitelně Pxxxx', 'TR0008'],
    ['E', 'Datum', 'Datum tréninku nebo plánu', 'YYYY-MM-DD (např. 2026-12-20)'],
    ['F', 'Část_dne', 'Vyplňuj vždy u Trénink a Plán', 'Ráno / Dopoledne / Odpoledne / Večer'],
    ['G', 'Minuty', 'Celková délka v minutách (celé číslo; u tréninku jen na řádku Trénink)', '90 nebo 120'],
    ['H', 'Pro_sparinga', 'Podíl času pro sparinga z celkové délky (volitelné)', '50%'],
    ['I', 'Zápasy', 'Zda se hrálo na body (jen u Trénink)', 'Ano / Ne'],
    ['J', 'Kód_tématu', 'Kód z listu Katalog (pokud chybí, nech prázdné a slova dej do Poznámka)', 'BH3, FH3, PR1, TA3…'],
    ['K', 'Situace', 'Pro cvičení a zápas vždy piš samostatné řádky Hodnocení!', 'Cvičení / Zápas'],
    ['L', 'Známka', '1 velmi slabé, 2 slabé, 3 průměrné, 4 dobré, 5 velmi dobré (volitelné)', '1 až 5'],
    ['M', 'ID_bloků', 'U Plán ID bloků z Plány; u Problém doporučená cvičení', 'T1-05 nebo T1-02, T3-02'],
    ['N', 'Poznámka', 'Plán: zadání pro sparinga; Trénink: souhrn; Hodnocení: pozorování; Problém: Zjištění / Vývoj', 'Krátký věcný text'],
    ['O', 'Upřesnění', 'Jen pro Problém: co přesně víme', 'K míči se dostávám včas'],
    ['P', 'Příčina', 'Jen pro Problém: nehádat bez potvrzení hráče', 'Zatím neznámá'],
    ['Q', 'Ověření', 'Jen pro Problém: jak zlepšení ověříme v zápase', 'Sledovat 2. BH v závěrečném setu'],
    ['R', 'Stav_problému', 'Jen pro Problém', 'Otevřený / Řeší se / Vyřešený'],
    ['S', 'Stav_zpracování', 'VŽDY NECH PRÁZDNÉ (používá jen aplikace)', '(prázdné)'],
    ['4. VZOROVÉ ŘÁDKY', 'Typ operace', 'Příklad hodnot (sloupce A → R)', 'Kdy použít'],
    ['Nový trénink', 'Akce=Nový, Typ=Trénink', 'Nový | Trénink | TR0008 | | 2026-12-20 | Odpoledne | 120 | 40% | Ano | | | | | Odpolední trénink se závěrečným setem', 'Po odehraném tréninku'],
    ['Nové hodnocení', 'Akce=Nový, Typ=Hodnocení', 'Nový | Hodnocení | H0015 | TR0008 | 2026-12-20 | | | | | BH3 | Zápas | 3 | | Druhý BH v zápase občas v síti', 'Samostatně pro Cvičení i Zápas'],
    ['Nový problém', 'Akce=Nový, Typ=Problém', 'Nový | Problém | PR0003 | TR0008 | 2026-12-20 | | | | | BH3 | Zápas | | T1-02, T3-02 | Druhý BH v zápase končí v síti | K míči se dostávám včas | Zatím neznámá | Sledovat v setu | Otevřený', 'Dlouhodobý problém ze zápasu'],
    ['Oprava známky', 'Akce=Oprava, Typ=Hodnocení', 'Oprava | Hodnocení | H0015 | TR0008 | 2026-12-20 | | | | | BH3 | Zápas | 2 | | Oprava po rozhovoru — příliš mnoho chyb do sítě', 'Dodatečná úprava staršího záznamu'],
    ['Návrh tréninku', 'Akce=Nový, Typ=Plán', 'Nový | Plán | P0002 | PR0003 | 2026-12-30 | Odpoledne | 15 | | | BH3 | | | T1-02 | Rychlý první a druhý BH po bloku se změnou směru', 'Plán na příští trénink'],
  ];

  ws.getRange(1, 1, rows.length, 4).setValues(rows);
  ws.getRange(1, 1, 1, 4).setBackground('#13263C').setFontColor('#FFFFFF').setFontWeight('bold');
  [2, 8, 15, 35].forEach(r => {
    ws.getRange(r, 1, 1, 4).setBackground('#DEF5ED').setFontColor('#005A50').setFontWeight('bold');
  });
  ws.getRange(1, 1, rows.length, 4).setWrap(true).setVerticalAlignment('top');
  ws.setColumnWidth(1, 180);
  ws.setColumnWidth(2, 240);
  ws.setColumnWidth(3, 440);
  ws.setColumnWidth(4, 340);
  ws.setFrozenRows(1);
  ss.toast('List Instrukce_Gemini byl vytvořen jako první list.', 'SpinLab', 5);
}

function generateToken_() {
  return (Utilities.getUuid() + Utilities.getUuid()).replace(/-/g, '').slice(0, 40);
}

function jsonOut_(obj) {
  return ContentService
    .createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}

function doGet() {
  return jsonOut_({
    ok: true,
    service: 'SpinLab API',
    version: API_VERSION,
    message: 'API běží. Pro synchronizaci použij POST požadavek z aplikace SpinLab.',
  });
}

function doPost(e) {
  try {
    const raw = e && e.postData && e.postData.contents ? e.postData.contents : '{}';
    const body = JSON.parse(raw);
    const props = PropertiesService.getScriptProperties();
    const expected = props.getProperty(PROP_TOKEN);

    if (!expected) {
      return jsonOut_({
        ok: false,
        error: 'Skript není inicializován. Otevři Google Tabulku a spusť SpinLab -> Zobrazit tajný klíč.',
      });
    }
    if (!body || typeof body.token !== 'string' || !safeEqual_(body.token.trim(), expected)) {
      return jsonOut_({ ok: false, error: 'Neplatný tajný klíč.' });
    }

    const ss = SpreadsheetApp.getActiveSpreadsheet();
    if (!ss) {
      return jsonOut_({
        ok: false,
        error: 'Skript nemá přístup k nadřazené tabulce. Ověř, že je vázaný přímo na tabulku a správně nasazený.',
      });
    }

    const action = body.action || 'ping';

    if (action === 'ping') {
      const inbox = readInbox_(ss);
      return jsonOut_({
        ok: true,
        version: API_VERSION,
        sheetName: ss.getName(),
        sheetId: typeof ss.getId === 'function' ? ss.getId() : ss.getName(),
        revision: getRevision_(),
        pendingInboxCount: inbox.length,
        volnaId: computeVolnaId_(ss),
      });
    }

    if (action === 'pull') {
      return jsonOut_(handlePull_(ss));
    }

    const lock = LockService.getScriptLock();
    if (!lock.tryLock(15000)) {
      return jsonOut_({ ok: false, error: 'Tabulka se právě synchronizuje z jiného zařízení. Zkus to za chvíli.' });
    }

    try {
      if (action === 'push') {
        return jsonOut_(handlePush_(ss, body));
      }
      if (action === 'commit_inbox') {
        return jsonOut_(handleCommitInbox_(ss, body));
      }
      return jsonOut_({ ok: false, error: 'Neznámá akce: ' + action });
    } finally {
      lock.releaseLock();
    }
  } catch (err) {
    return jsonOut_({ ok: false, error: 'Chyba serveru: ' + (err && err.message ? err.message : String(err)) });
  }
}

function safeEqual_(a, b) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

function getRevision_() {
  return Number(PropertiesService.getScriptProperties().getProperty(PROP_REV) || '1');
}

function bumpRevision_() {
  const next = getRevision_() + 1;
  PropertiesService.getScriptProperties().setProperty(PROP_REV, String(next));
  return next;
}

function formatCell_(val, tz) {
  if (val === null || val === undefined) return '';
  if (val instanceof Date) {
    return Utilities.formatDate(val, tz, 'yyyy-MM-dd');
  }
  return String(val).trim();
}

function normPctStr_(raw) {
  const s = String(raw === null || raw === undefined ? '' : raw).replace(/\s/g, '').replace(',', '.');
  if (s === '') return '';
  if (s.slice(-1) === '%') {
    const n = Number(s.slice(0, -1));
    return isNaN(n) ? s : Math.round(n) + '%';
  }
  const n = Number(s);
  if (isNaN(n)) return s;
  if (n >= 0 && n <= 1) return Math.round(n * 100) + '%';
  return Math.round(n) + '%';
}

function fnvHash_(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = (h + ((h << 1) + (h << 4) + (h << 7) + (h << 8) + (h << 24))) >>> 0;
  }
  return h.toString(36);
}

function hashRecord_(tableKey, r) {
  let tuple;
  if (tableKey === 'profil') {
    tuple = [r.Klíč, r.Kategorie, r.Položka, r.Hodnota, r.Poznámka];
  } else if (tableKey === 'cile') {
    tuple = [r.ID, r.Priorita, r.Dlouhodobý_cíl, r.Související_kódy, r.Ukazatel_pokroku, r.Aktivní];
  } else if (tableKey === 'katalog') {
    tuple = [r.Kód, r.Oblast, r.Téma, r.Kdy_vybrat, r.Otázka_k_hodnocení, r.Aktivní];
  } else if (tableKey === 'plany') {
    tuple = [
      r.ID_bloku, r.Plán, r.Název_plánu, r.Pořadí, r.Cvičení,
      r.Kód_tématu, r.Priorita, r.Minuty, r.Rozsah, r.Pauza,
      r.Zadání, r.Schéma_JSON, r.Vlastní, r.Aktivní,
    ];
  } else if (tableKey === 'priprava') {
    tuple = [
      r.ID, r.Datum, r.Část_dne, r.Stav, r.Název,
      r.ID_bloků, r.Minuty, r.Kód_tématu, r.Vazba_problém,
      r.Zadání_sparing, r.Zdroj, r.ID_tréninku,
    ];
  } else if (tableKey === 'treninky') {
    tuple = [
      r.ID, r.Datum, r.Část_dne, r.Plán, r.ID_přípravy,
      r.Název, r.Minuty, normPctStr_(r.Pro_sparinga), r.Zápasy, r.Sparing,
      r.Poznámka, r.Odehrané_bloky_JSON || '[]', r.Pokusy_JSON || '[]', r.Zdroj,
    ];
  } else if (tableKey === 'hodnoceni') {
    tuple = [
      r.ID, r.ID_tréninku, r.Datum, r.Kód_tématu,
      r.Situace, r.Známka, r.Podání_délka, r.Můj_potah,
      r.Způsob_příjmu, r.Pozorování, r.Zdroj,
    ];
  } else if (tableKey === 'problemy') {
    tuple = [
      r.ID, r.První_trénink, r.Datum_vzniku, r.Kód_tématu, r.Situace,
      r.Stav, r.Zjištění, r.Upřesnění, r.Příčina,
      r.Doporučené_cvičení, r.Ověření, r.Vývoj, r.Zdroj,
    ];
  } else {
    tuple = [];
  }
  return fnvHash_(tuple.map(v => String(v === null || v === undefined ? '' : v).trim()).join('\u001f'));
}

function recordKeyFor_(tableKey, r) {
  if (tableKey === 'profil') return r.Klíč;
  if (tableKey === 'katalog') return r.Kód;
  if (tableKey === 'plany') return r.ID_bloku;
  return r.ID;
}

function computeCanonicalHashes_(data) {
  const map = {};
  ['profil', 'cile', 'katalog', 'plany', 'priprava', 'treninky', 'hodnoceni', 'problemy'].forEach(tk => {
    const list = Array.isArray(data[tk]) ? data[tk] : [];
    list.forEach(r => {
      const id = String(recordKeyFor_(tk, r) || '').trim();
      if (!id) return;
      map[tk + ':' + id] = hashRecord_(tk, r);
    });
  });
  return map;
}

function saveRecordHashes_(hashMap) {
  const props = PropertiesService.getScriptProperties();
  const serialized = JSON.stringify(hashMap || {});
  const chunkSize = 7000;
  const chunks = Math.max(1, Math.ceil(serialized.length / chunkSize));
  for (let i = 0; i < chunks; i++) {
    props.setProperty(PROP_HASH_PREFIX + i, serialized.slice(i * chunkSize, (i + 1) * chunkSize));
  }
  props.setProperty(PROP_HASH_COUNT, String(chunks));
}

function loadRecordHashes_() {
  const props = PropertiesService.getScriptProperties();
  const count = Number(props.getProperty(PROP_HASH_COUNT) || '0');
  if (!count) return null;
  let joined = '';
  for (let i = 0; i < count; i++) {
    joined += props.getProperty(PROP_HASH_PREFIX + i) || '';
  }
  if (!joined) return null;
  try {
    return JSON.parse(joined);
  } catch (e) {
    return null;
  }
}

function readSheetObjects_(ss, sheetName, expectedHeaders) {
  const ws = ss.getSheetByName(sheetName);
  if (!ws) return [];
  const lastRow = ws.getLastRow();
  if (lastRow < 2) return [];
  const tz = ss.getSpreadsheetTimeZone();
  const lastCol = Math.max(ws.getLastColumn(), expectedHeaders.length);
  const headerRow = ws.getRange(1, 1, 1, lastCol).getValues()[0].map(c => String(c || '').trim());
  const colIndex = {};
  expectedHeaders.forEach((h, idx) => {
    const found = headerRow.indexOf(h);
    colIndex[h] = found >= 0 ? found : idx;
  });

  const values = ws.getRange(2, 1, lastRow - 1, lastCol).getValues();
  const out = [];
  for (let i = 0; i < values.length; i++) {
    const row = values[i];
    const obj = {};
    let anyVal = false;
    for (let c = 0; c < expectedHeaders.length; c++) {
      const h = expectedHeaders[c];
      const formatted = formatCell_(row[colIndex[h]], tz);
      obj[h] = formatted;
      if (formatted !== '') anyVal = true;
    }
    if (!anyVal) continue;
    out.push(obj);
  }
  return out;
}

function readAllCanonical_(ss) {
  return {
    profil: readSheetObjects_(ss, SHEETS.profil, HEADERS.profil),
    cile: readSheetObjects_(ss, SHEETS.cile, HEADERS.cile),
    katalog: readSheetObjects_(ss, SHEETS.katalog, HEADERS.katalog),
    plany: readSheetObjects_(ss, SHEETS.plany, HEADERS.plany),
    priprava: readSheetObjects_(ss, SHEETS.priprava, HEADERS.priprava),
    treninky: readSheetObjects_(ss, SHEETS.treninky, HEADERS.treninky),
    hodnoceni: readSheetObjects_(ss, SHEETS.hodnoceni, HEADERS.hodnoceni),
    problemy: readSheetObjects_(ss, SHEETS.problemy, HEADERS.problemy),
  };
}

function makeFingerprint_(cells) {
  return cells.slice(0, 18).map(c => String(c === null || c === undefined ? '' : c).trim()).join('\u001f');
}

function readInbox_(ss) {
  const ws = ss.getSheetByName(SHEETS.nove);
  if (!ws) return [];
  const lastRow = ws.getLastRow();
  if (lastRow < 2) return [];
  const tz = ss.getSpreadsheetTimeZone();
  const cols = HEADERS.nove.length;
  const values = ws.getRange(2, 1, lastRow - 1, cols).getValues();
  const rows = [];
  for (let i = 0; i < values.length; i++) {
    const raw = values[i];
    if (raw.every(c => c === '' || c === null || c === undefined)) continue;
    const cells = raw.map(c => formatCell_(c, tz));
    const item = { rowNumber: i + 2, cells: cells, fingerprint: makeFingerprint_(cells) };
    HEADERS.nove.forEach((h, idx) => { item[h] = cells[idx]; });
    rows.push(item);
  }
  return rows;
}

function handlePull_(ss) {
  const data = readAllCanonical_(ss);
  const currentHashes = computeCanonicalHashes_(data);
  const lastWrittenHashes = loadRecordHashes_();
  return {
    ok: true,
    version: API_VERSION,
    revision: getRevision_(),
    sheetName: ss.getName(),
    sheetId: typeof ss.getId === 'function' ? ss.getId() : ss.getName(),
    data: data,
    currentHashes: currentHashes,
    lastWrittenHashes: lastWrittenHashes,
    sheetHash: fnvHash_(JSON.stringify(currentHashes)),
    inbox: readInbox_(ss),
    volnaId: computeVolnaId_(ss),
  };
}

function handlePush_(ss, body) {
  const curRev = getRevision_();
  if (!body.force) {
    if (body.baseRevision === undefined || body.baseRevision === null || Number(body.baseRevision) !== curRev) {
      return {
        ok: false,
        conflict: true,
        currentRevision: curRev,
        error: 'Tabulka má jinou revizi (' + curRev + '). Nejprve načti aktuální stav.',
      };
    }
    if (body.expectedSheetHash) {
      const liveHash = fnvHash_(JSON.stringify(computeCanonicalHashes_(readAllCanonical_(ss))));
      if (liveHash !== body.expectedSheetHash) {
        return {
          ok: false,
          conflict: true,
          currentRevision: curRev,
          error: 'Tabulka byla mezitím ručně upravena. Načti data znovu před uložením.',
        };
      }
    }
  }
  writeCanonicalData_(ss, body.data || {});
  refreshStatistiky_(ss);
  const nextRev = bumpRevision_();
  const nextData = readAllCanonical_(ss);
  const nextHashes = computeCanonicalHashes_(nextData);
  return {
    ok: true,
    revision: nextRev,
    volnaId: computeVolnaId_(ss),
    currentHashes: nextHashes,
    lastWrittenHashes: nextHashes,
    sheetHash: fnvHash_(JSON.stringify(nextHashes)),
    inbox: readInbox_(ss),
  };
}

function resolveInboxTargets_(inbox, requested) {
  const usedRows = {};
  const matched = [];
  const missing = [];
  requested.forEach(item => {
    const reqRow = Number(item.rowNumber);
    const reqFp = item.fingerprint || '';
    let hit = null;
    // 1. Exact rowNumber + exact full 18-col fingerprint
    for (let i = 0; i < inbox.length; i++) {
      const cand = inbox[i];
      if (usedRows[cand.rowNumber]) continue;
      if (cand.rowNumber === reqRow && (!reqFp || cand.fingerprint === reqFp)) {
        hit = cand;
        break;
      }
    }
    // 2. Fallback: row shifted after an earlier deletion -> locate by exact full fingerprint
    if (!hit && reqFp) {
      for (let i = 0; i < inbox.length; i++) {
        const cand = inbox[i];
        if (usedRows[cand.rowNumber]) continue;
        if (cand.fingerprint === reqFp) {
          hit = cand;
          break;
        }
      }
    }
    if (hit) {
      usedRows[hit.rowNumber] = true;
      matched.push({ item: item, inboxRow: hit });
    } else {
      missing.push(reqRow || 0);
    }
  });
  return { matched: matched, missing: missing };
}

function handleCommitInbox_(ss, body) {
  const curRev = getRevision_();
  if (!body.force && (body.baseRevision === undefined || body.baseRevision === null || Number(body.baseRevision) !== curRev)) {
    return {
      ok: false,
      conflict: true,
      currentRevision: curRev,
      error: 'Tabulka byla mezitím změněna (revize ' + curRev + '). Načti data znovu před uložením kontroly.',
    };
  }

  const wsNew = ss.getSheetByName(SHEETS.nove);
  const wsArch = ss.getSheetByName(SHEETS.archiv);
  const tz = ss.getSpreadsheetTimeZone();
  const nowStr = Utilities.formatDate(new Date(), tz, 'yyyy-MM-dd HH:mm');

  const liveInbox = readInbox_(ss);
  const archiveReq = Array.isArray(body.archiveRows) ? body.archiveRows : [];
  const holdReq = Array.isArray(body.holdRows) ? body.holdRows : [];

  // 0. Guard against missing Archiv_zápisů before deleting any rows from Nové_záznamy
  if (archiveReq.length && !wsArch) {
    return {
      ok: false,
      conflict: true,
      currentRevision: curRev,
      inbox: liveInbox,
      error: 'Chybí list Archiv_zápisů. Zápis byl zastaven, aby se neztratily původní záznamy v Nové_záznamy.',
    };
  }

  // 0b. Guard against concurrent manual edits in canonical sheets before writing canonical data
  if (!body.force && body.data && body.expectedSheetHash) {
    const liveHash = fnvHash_(JSON.stringify(computeCanonicalHashes_(readAllCanonical_(ss))));
    if (liveHash !== body.expectedSheetHash) {
      return {
        ok: false,
        conflict: true,
        currentRevision: curRev,
        inbox: liveInbox,
        error: 'Hlavní listy Tabulky byly mezitím ručně upraveny. Načti data znovu před potvrzením dávky.',
      };
    }
  }

  // 1. Verify ALL archive targets BEFORE mutating any canonical table or sheet!
  const archResolved = resolveInboxTargets_(liveInbox, archiveReq);
  if (archResolved.missing.length) {
    return {
      ok: false,
      conflict: true,
      currentRevision: curRev,
      skippedRows: archResolved.missing,
      inbox: liveInbox,
      error: 'Vstupní řádky v Nové_záznamy se během přenosu změnily nebo přesunuly. Synchronizuj znovu.',
    };
  }

  // Verify hold targets as well (among rows not being archived)
  const archivedRowSet = {};
  archResolved.matched.forEach(m => { archivedRowSet[m.inboxRow.rowNumber] = true; });
  const remainingInbox = liveInbox.filter(r => !archivedRowSet[r.rowNumber]);
  const holdResolved = resolveInboxTargets_(remainingInbox, holdReq);

  // 2. Write canonical tables ONLY AFTER full inbox verification passed
  if (body.data) {
    writeCanonicalData_(ss, body.data);
  }

  // 3. Append to Archiv_zápisů BEFORE deleting from Nové_záznamy (safe against mid-step failure + idempotent)
  const existingArchKeys = {};
  if (wsArch && wsArch.getLastRow() >= 2) {
    const existingArch = wsArch.getRange(2, 1, wsArch.getLastRow() - 1, 19).getValues();
    existingArch.forEach(r => {
      const cells = r.map(c => formatCell_(c, tz));
      existingArchKeys[makeFingerprint_(cells) + '|' + (cells[18] || '')] = true;
    });
  }

  const rowsToAppend = [];
  archResolved.matched.forEach(m => {
    const resultText = m.item.result || 'Převzato automaticky';
    const key = m.inboxRow.fingerprint + '|' + resultText;
    if (existingArchKeys[key]) return;
    existingArchKeys[key] = true;
    rowsToAppend.push(
      m.inboxRow.cells.slice(0, 18).concat([resultText, m.item.reason || '', nowStr])
    );
  });

  if (wsArch && rowsToAppend.length) {
    const startRow = Math.max(2, wsArch.getLastRow() + 1);
    wsArch.getRange(startRow, 1, rowsToAppend.length, HEADERS.archiv.length).setValues(rowsToAppend);
  }

  // 4. Delete archived rows from Nové_záznamy bottom-up
  if (wsNew && archResolved.matched.length) {
    const toDelete = archResolved.matched
      .map(m => m.inboxRow.rowNumber)
      .sort((a, b) => b - a);
    toDelete.forEach(rowNum => wsNew.deleteRow(rowNum));
  }

  // 5. Mark held rows' Stav_zpracování after row shifts (re-locating by fingerprint!)
  if (wsNew && holdResolved.matched.length) {
    const afterDeleteInbox = readInbox_(ss);
    const reResolvedHolds = resolveInboxTargets_(afterDeleteInbox, holdReq);
    reResolvedHolds.matched.forEach(m => {
      wsNew.getRange(m.inboxRow.rowNumber, HEADERS.nove.length).setValue(m.item.statusText || 'Ke kontrole');
    });
  }

  refreshStatistiky_(ss);
  const nextRev = bumpRevision_();
  const freshData = readAllCanonical_(ss);
  const freshHashes = computeCanonicalHashes_(freshData);
  saveRecordHashes_(freshHashes);

  return {
    ok: true,
    revision: nextRev,
    archivedCount: archResolved.matched.length,
    skippedRows: [],
    volnaId: computeVolnaId_(ss),
    currentHashes: freshHashes,
    lastWrittenHashes: freshHashes,
    sheetHash: fnvHash_(JSON.stringify(freshHashes)),
    inbox: readInbox_(ss),
  };
}

function writeCanonicalData_(ss, data) {
  if (!data || typeof data !== 'object') return;
  if (Array.isArray(data.profil)) writeTable_(ss, SHEETS.profil, HEADERS.profil, data.profil);
  if (Array.isArray(data.cile)) writeTable_(ss, SHEETS.cile, HEADERS.cile, data.cile);
  if (Array.isArray(data.katalog)) writeTable_(ss, SHEETS.katalog, HEADERS.katalog, data.katalog);
  if (Array.isArray(data.plany)) writeTable_(ss, SHEETS.plany, HEADERS.plany, data.plany);
  if (Array.isArray(data.priprava)) writeTable_(ss, SHEETS.priprava, HEADERS.priprava, data.priprava);
  if (Array.isArray(data.treninky)) writeTable_(ss, SHEETS.treninky, HEADERS.treninky, data.treninky, { percentCol: 8 });
  if (Array.isArray(data.hodnoceni)) writeTable_(ss, SHEETS.hodnoceni, HEADERS.hodnoceni, data.hodnoceni, { topicLookupCol: 5 });
  if (Array.isArray(data.problemy)) writeTable_(ss, SHEETS.problemy, HEADERS.problemy, data.problemy);

  // Persist record hashes right after canonical write so manual sheet edits are always detectable!
  saveRecordHashes_(computeCanonicalHashes_(readAllCanonical_(ss)));
}

function writeTable_(ss, sheetName, headers, records, opts) {
  opts = opts || {};
  let ws = ss.getSheetByName(sheetName);
  if (!ws) {
    ws = ss.insertSheet(sheetName);
    ws.getRange(1, 1, 1, headers.length).setValues([headers]);
  }

  const lastCol = Math.max(ws.getLastColumn(), headers.length);
  const headerRow = ws.getRange(1, 1, 1, lastCol).getValues()[0].map(c => String(c || '').trim());
  const colPositions = headers.map((h, idx) => {
    const found = headerRow.indexOf(h);
    return found >= 0 ? found : idx;
  });

  // Preserve any extra user-added columns beyond our managed headers — KEYED BY RECORD ID (col 0)
  const idHeader = headers[0];
  const idColPos = colPositions[0];
  const managedSet = {};
  colPositions.forEach(p => { managedSet[p] = true; });
  const hasExtraCols = lastCol > headers.length;
  const extraById = {};
  const lastRow = ws.getLastRow();

  if (lastRow > 1) {
    if (!hasExtraCols) {
      ws.getRange(2, 1, lastRow - 1, headers.length).clearContent();
    } else {
      const existing = ws.getRange(2, 1, lastRow - 1, lastCol).getValues();
      const tz = ss.getSpreadsheetTimeZone();
      existing.forEach(r => {
        const recId = formatCell_(r[idColPos], tz);
        if (!recId) return;
        const extras = {};
        for (let cIdx = 0; cIdx < lastCol; cIdx++) {
          if (!managedSet[cIdx] && r[cIdx] !== '' && r[cIdx] !== null && r[cIdx] !== undefined) {
            extras[cIdx] = r[cIdx];
          }
        }
        if (Object.keys(extras).length) extraById[recId] = extras;
      });
      // Clear all data rows cleanly; extra columns are re-attached by ID below
      ws.getRange(2, 1, lastRow - 1, lastCol).clearContent();
    }
  }
  if (!records.length) return;

  const matrix = records.map((rec, idx) => {
    const rowNum = idx + 2;
    const outRow = Array.from({ length: lastCol }, () => '');
    const recId = String(rec[idHeader] === null || rec[idHeader] === undefined ? '' : rec[idHeader]).trim();
    if (hasExtraCols && recId && extraById[recId]) {
      Object.keys(extraById[recId]).forEach(cIdx => {
        outRow[Number(cIdx)] = extraById[recId][cIdx];
      });
    }

    headers.forEach((h, colIdx) => {
      const targetCol = colPositions[colIdx];
      if (opts.topicLookupCol && colIdx + 1 === opts.topicLookupCol) {
        outRow[targetCol] = '=IF(D' + rowNum + '="","",IFERROR(VLOOKUP(D' + rowNum + ',\'Katalog\'!$A$2:$C$300,3,FALSE),D' + rowNum + '))';
        return;
      }
      let v = rec[h];
      if (v === null || v === undefined) {
        outRow[targetCol] = '';
        return;
      }
      if (opts.percentCol && colIdx + 1 === opts.percentCol && v !== '') {
        const rawStr = String(v).trim();
        const hasPct = rawStr.indexOf('%') !== -1;
        const num = Number(rawStr.replace('%', '').replace(',', '.'));
        if (!isNaN(num)) {
          outRow[targetCol] = hasPct ? num / 100 : (num > 1 ? num / 100 : num);
          return;
        }
      }
      outRow[targetCol] = v;
    });
    return outRow;
  });

  ws.getRange(2, 1, matrix.length, lastCol).setValues(matrix);
  if (opts.percentCol) {
    const pctTarget = colPositions[opts.percentCol - 1] + 1;
    ws.getRange(2, pctTarget, matrix.length, 1).setNumberFormat('0%');
  }
}

function refreshStatistiky_(ss) {
  const ws = ss.getSheetByName(SHEETS.statistiky);
  if (!ws) return;
  const katalog = readSheetObjects_(ss, SHEETS.katalog, HEADERS.katalog).filter(k => k.Aktivní !== 'Ne');
  const endR = CALC_MAX_ROWS;

  const lastRow = ws.getLastRow();
  if (lastRow >= 10) {
    ws.getRange(10, 1, lastRow - 9, 7).clearContent();
  }
  if (!katalog.length) return;

  const rows = katalog.map((k, idx) => {
    const r = 10 + idx;
    return [
      k.Kód,
      k.Téma,
      k.Oblast,
      '=COUNTIF(\'Hodnocení\'!$D$2:$D$' + endR + ',A' + r + ')',
      '=IFERROR(ROUND(AVERAGEIFS(\'Hodnocení\'!$G$2:$G$' + endR + ',\'Hodnocení\'!$D$2:$D$' + endR + ',A' + r + ',\'Hodnocení\'!$F$2:$F$' + endR + ',"Cvičení"),2),"")',
      '=IFERROR(ROUND(AVERAGEIFS(\'Hodnocení\'!$G$2:$G$' + endR + ',\'Hodnocení\'!$D$2:$D$' + endR + ',A' + r + ',\'Hodnocení\'!$F$2:$F$' + endR + ',"Zápas"),2),"")',
      '=COUNTIFS(\'Problémy\'!$D$2:$D$' + endR + ',A' + r + ',\'Problémy\'!$F$2:$F$' + endR + ',"Otevřený")+COUNTIFS(\'Problémy\'!$D$2:$D$' + endR + ',A' + r + ',\'Problémy\'!$F$2:$F$' + endR + ',"Řeší se")',
    ];
  });
  ws.getRange(10, 1, rows.length, 7).setValues(rows);
}

function computeVolnaId_(ss) {
  const maxByPrefix = { P: 0, TR: 0, H: 0, PR: 0 };
  const scan = (sheetName, colIndex) => {
    const ws = ss.getSheetByName(sheetName);
    if (!ws || ws.getLastRow() < 2) return;
    const vals = ws.getRange(2, colIndex, ws.getLastRow() - 1, 1).getValues();
    vals.forEach(r => {
      const s = String(r[0] || '').trim().toUpperCase();
      let m;
      if ((m = s.match(/^PR(\d+)$/))) maxByPrefix.PR = Math.max(maxByPrefix.PR, Number(m[1]));
      else if ((m = s.match(/^TR(\d+)$/))) maxByPrefix.TR = Math.max(maxByPrefix.TR, Number(m[1]));
      else if ((m = s.match(/^P(\d+)$/))) maxByPrefix.P = Math.max(maxByPrefix.P, Number(m[1]));
      else if ((m = s.match(/^H(\d+)$/))) maxByPrefix.H = Math.max(maxByPrefix.H, Number(m[1]));
    });
  };
  scan(SHEETS.priprava, 1);
  scan(SHEETS.treninky, 1);
  scan(SHEETS.hodnoceni, 1);
  scan(SHEETS.problemy, 1);
  scan(SHEETS.nove, 3);
  scan(SHEETS.archiv, 3);

  const pad = n => String(n).padStart(4, '0');
  return {
    P: 'P' + pad(maxByPrefix.P + 1),
    TR: 'TR' + pad(maxByPrefix.TR + 1),
    H: 'H' + pad(maxByPrefix.H + 1),
    PR: 'PR' + pad(maxByPrefix.PR + 1),
    max: maxByPrefix,
  };
}
