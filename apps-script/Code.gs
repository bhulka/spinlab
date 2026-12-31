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

const API_VERSION = 3;
const API_CAPABILITIES = { rowOps: true, serverIds: true, coach: true, atomicRows: typeof Utilities !== 'undefined' && typeof Utilities.gzip === 'function' && typeof SpreadsheetApp.flush === 'function' };
const PROP_TOKEN = 'SPINLAB_SECRET_TOKEN';
const PROP_REV = 'SPINLAB_REVISION';
const PROP_HASH_COUNT = 'SPINLAB_HASH_CHUNKS';
const PROP_HASH_PREFIX = 'SPINLAB_HASH_';
const PROP_OP_LOG = 'SPINLAB_OP_LOG';
const PROP_DRAFT_MAP = 'SPINLAB_DRAFT_MAP';
const DRAFT_SHEET_NAME = '_SpinLab_Drafts';
const DRAFT_ID_HEADER = '_SpinLab_Draft_ID';
const PROP_GEMINI_KEY = 'SPINLAB_GEMINI_API_KEY';
const PROP_GEMINI_MODEL = 'SPINLAB_GEMINI_MODEL';
const DEFAULT_GEMINI_MODEL = 'gemini-3.5-flash-lite';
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
    .addItem('Zapnout hlas a zobrazit klíč', 'spinlabHlasZapnout')
    .addItem('Zobrazit tajný klíč', 'zobrazitTajnyKlic')
    .addItem('Vygenerovat nový klíč', 'resetujTokenSpinLab')
    .addItem('Přepočítat statistiky', 'prepocitatStatistikyMenu')
    .addSeparator()
    .addItem('Nastavit Gemini API klíč (hlasový trenér)', 'nastavitGeminiApiKlic')
    .addItem('Vybrat model Gemini', 'nastavitGeminiModel')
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
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(15000)) throw Error('Probíhá synchronizace. Zopakuj přepočet za chvíli.');
  let repaired;
  try {
    restoreRows_(ss);
    // Validate all dependent sheet headers before mutating Hodnocení or Statistiky.
    const hodnoceniPlan = hodnoceniFormulaPlan_(ss);
    const statsPlan = statistikyPlan_(ss);
    repaired = repairHodnoceniFormulas_(ss, hodnoceniPlan);
    refreshStatistiky_(ss, statsPlan);
    SpreadsheetApp.flush();
  } finally {
    lock.releaseLock();
  }
  try {
    if (typeof spinlabHlasObnovit === 'function') spinlabHlasObnovit();
  } catch (e) {}
  ss.toast('Statistiky přepočítány a opraveno ' + repaired + ' vzorců Téma v listu Hodnocení.', 'SpinLab', 5);
}

function nastavitGeminiApiKlic() {
  const ui = SpreadsheetApp.getUi();
  const props = PropertiesService.getScriptProperties();
  const hasExisting = Boolean(props.getProperty(PROP_GEMINI_KEY));
  const promptText =
    'Vlož svůj osobní Gemini API klíč z Google AI Studio (https://aistudio.google.com/apikey).\n' +
    'Klíč se uloží pouze v této tabulce (nikdy se neposílá do prohlížeče ani na GitHub).\n' +
    (hasExisting ? '\nAktuálně je klíč NASTAVEN. Prázdné pole a OK klíč vymaže.' : '');
  const res = ui.prompt('SpinLab · Gemini API klíč', promptText, ui.ButtonSet.OK_CANCEL);
  if (res.getSelectedButton() !== ui.Button.OK) return;
  const val = String(res.getResponseText() || '').trim();
  props.setProperty(PROP_GEMINI_KEY, val);
  SpreadsheetApp.getActiveSpreadsheet().toast(
    val ? 'Gemini API klíč byl uložen. Hlasový trenér v aplikaci je aktivní.' : 'Gemini API klíč byl vymazán.',
    'SpinLab',
    5
  );
}

function nastavitGeminiModel() {
  const ui = SpreadsheetApp.getUi();
  const props = PropertiesService.getScriptProperties();
  const cur = props.getProperty(PROP_GEMINI_MODEL) || DEFAULT_GEMINI_MODEL;
  const res = ui.prompt(
    'SpinLab · Model Gemini',
    'Aktuální model: ' + cur + '\nDoporučený: gemini-3.5-flash-lite (případně jiný aktuální model z Google AI Studio):',
    ui.ButtonSet.OK_CANCEL
  );
  if (res.getSelectedButton() !== ui.Button.OK) return;
  const val = String(res.getResponseText() || '').trim() || DEFAULT_GEMINI_MODEL;
  props.setProperty(PROP_GEMINI_MODEL, val);
  SpreadsheetApp.getActiveSpreadsheet().toast('Model Gemini nastaven na: ' + val, 'SpinLab', 4);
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
    if (body && body.action === 'voice_snapshot_v1') return spinlabHlasOdpoved_(body);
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

    if ((action === 'ping' || action === 'coach') && props.getProperty(SL_TX)) {
      return jsonOut_({ok:false,error:'Čeká obnova zápisu. Synchronizuj deník před dalším požadavkem.'});
    }
    if (action === 'ping') {
      const inbox = readInbox_(ss);
      return jsonOut_({
        ok: true,
        version: API_VERSION,
        capabilities: API_CAPABILITIES,
        sheetName: ss.getName(),
        sheetId: typeof ss.getId === 'function' ? ss.getId() : ss.getName(),
        revision: getRevision_(),
        pendingInboxCount: inbox.length,
        volnaId: computeVolnaId_(ss),
        coachEnabled: Boolean(String(props.getProperty(PROP_GEMINI_KEY) || '').trim()),
        coachModel: props.getProperty(PROP_GEMINI_MODEL) || DEFAULT_GEMINI_MODEL,
      });
    }

    // Reads and writes share the lock. Never expose a partially written batch.

    if (action === 'coach') {
      return jsonOut_(handleCoach_(ss, body, props));
    }

    const lock = LockService.getScriptLock();
    if (!lock.tryLock(15000)) {
      return jsonOut_({ ok: false, error: 'Tabulka se právě synchronizuje z jiného zařízení. Zkus to za chvíli.' });
    }

    try {
      if (props.getProperty(SL_TX)) restoreRows_(ss);
      if (action === 'pull') return jsonOut_(handlePull_(ss));
      if (action === 'pushAtomic') {
        if (!API_CAPABILITIES.atomicRows || body.force || !Array.isArray(body.ops) || !body.ops.length ||
            body.ops.some(o => !o || !Object.prototype.hasOwnProperty.call(TABLE_META, o.table) ||
              !['create','update'].includes(o.op) || !o.row || !o.id || (o.op === 'update' && !o.expectedRowHash))) {
          return jsonOut_({ok:false, error:'Zkontroluj položky souhrnu.'});
        }
        try {
          return jsonOut_(handlePush_(ss, body));
        } finally {
          restoreRows_(ss);
        }
      }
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
    capabilities: API_CAPABILITIES,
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

  // Idempotency check: if client retried after losing network reply, return cached result without duplicating rows!
  if (body.batchOpId) {
    const prevOp = lookupOpLog_(body.batchOpId);
    if (prevOp) {
      const liveData = readAllCanonical_(ss);
      const liveHashes = computeCanonicalHashes_(liveData);
      return {
        ok: true,
        idempotent: true,
        revision: curRev,
        idMap: prevOp.idMap || {},
        volnaId: computeVolnaId_(ss),
        currentHashes: liveHashes,
        lastWrittenHashes: liveHashes,
        sheetHash: fnvHash_(JSON.stringify(liveHashes)),
        freshData: liveData,
        inbox: readInbox_(ss),
      };
    }
  }

  if (!body.force) {
    if (body.baseRevision === undefined || body.baseRevision === null || Number(body.baseRevision) !== curRev) {
      return {
        ok: false,
        conflict: true,
        currentRevision: curRev,
        error: 'Tabulka má jinou revizi (' + curRev + '). Nejprve načti aktuální stav.',
      };
    }
  }

  const prePushHashes = computeCanonicalHashes_(readAllCanonical_(ss));
  const prePushSheetHash = fnvHash_(JSON.stringify(prePushHashes));
  let idMap = {};
  let hadDraftMatch = false;

  if (Array.isArray(body.ops)) {
    const atomic = body.action === 'pushAtomic';
    if (atomic && (!body.expectedSheetHash || prePushSheetHash !== body.expectedSheetHash)) {
      return {ok:false, conflict:true, currentRevision:curRev, error:'Deník se mezitím změnil.'};
    }
    const opRes = applyRowOps_(ss, body.ops, { force: Boolean(body.force), atomic, batchOpId: body.batchOpId });
    if (!opRes.ok) {
      return opRes;
    }
    idMap = opRes.idMap || {};
    hadDraftMatch = Boolean(opRes.hadDraftMatch);
    if (opRes.katalogChanged) {
      refreshStatistiky_(ss);
    }
  } else {
    if (!body.force && body.expectedSheetHash && prePushSheetHash !== body.expectedSheetHash) {
      return {
        ok: false,
        conflict: true,
        currentRevision: curRev,
        error: 'Tabulka byla mezitím ručně upravena. Načti data znovu před uložením.',
      };
    }
    statistikyPlan_(ss);
    writeCanonicalData_(ss, body.data || {});
    refreshStatistiky_(ss);
  }

  const nextRev = bumpRevision_();
  const nextData = readAllCanonical_(ss);
  const nextHashes = computeCanonicalHashes_(nextData);
  saveRecordHashes_(nextHashes);
  const nextSheetHash = fnvHash_(JSON.stringify(nextHashes));

  if (body.batchOpId) {
    recordOpLog_(body.batchOpId, { revision: nextRev, idMap: idMap });
  }

  const out = {
    ok: true,
    revision: nextRev,
    idMap: idMap,
    volnaId: computeVolnaId_(ss),
    currentHashes: nextHashes,
    lastWrittenHashes: nextHashes,
    sheetHash: nextSheetHash,
    inbox: readInbox_(ss),
  };
  if (hadDraftMatch || (body.expectedSheetHash && prePushSheetHash !== body.expectedSheetHash)) {
    out.freshData = nextData;
  }
  return out;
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

  const useRowOps = Array.isArray(body.ops);

  // 0b. Guard against concurrent manual edits for legacy full-data writes (row-level ops check per-row hashes instead!)
  if (!body.force && !useRowOps && body.data && body.expectedSheetHash) {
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

  // 1b. Server-side parent-dependency guard: NEVER approve a child Nový row while its colliding parent
  // Nový row is still unresolved in Nové_záznamy!
  const pendingParentIds = {};
  remainingInbox.forEach(r => {
    if (r.Akce === 'Nový' && r.ID && (r.Typ === 'Trénink' || r.Typ === 'Problém' || r.Typ === 'Plán')) {
      pendingParentIds[r.ID] = true;
    }
  });
  if (useRowOps && body.ops.length > 0) {
    for (let i = 0; i < archResolved.matched.length; i++) {
      const m = archResolved.matched[i];
      if (m.item.result === 'Zamítnuto') continue;
      const ir = m.inboxRow;
      if (ir.Akce === 'Nový' && ir.ID_vazby && pendingParentIds[ir.ID_vazby]) {
        return {
          ok: false,
          conflict: true,
          currentRevision: curRev,
          inbox: liveInbox,
          error: 'Nejprve rozhodni o konfliktním záznamu ' + ir.ID_vazby + ' v Nové_záznamy.',
        };
      }
    }
  }

  // 2. Apply targeted row-level ops (or legacy whole-data fallback) ONLY AFTER inbox verification passed!
  // Also support idempotent retry of a colliding parent reallocation whose relink crashed midway.
  let idMap = {};
  let katalogChanged = false;
  const relinkReq = body.relinkInbox && body.relinkInbox.from && body.relinkInbox.to ? body.relinkInbox : null;
  const parentInboxKey = relinkReq && archResolved.matched.length === 1
    ? 'INBOX:' + archResolved.matched[0].inboxRow.fingerprint
    : '';

  if (useRowOps) {
    let effectiveOps = body.ops;
    let reusedParentId = '';
    if (parentInboxKey && effectiveOps.length > 0) {
      const draftMap = loadDraftMap_(ss);
      const prevParent = draftMap[parentInboxKey];
      const typToTable = { 'Trénink': 'treninky', 'Problém': 'problemy', 'Plán': 'priprava', 'Hodnocení': 'hodnoceni' };
      const parentTable = (prevParent && prevParent.table && TABLE_META[prevParent.table])
        ? prevParent.table
        : (typToTable[archResolved.matched[0].inboxRow.Typ] || '');
      if (parentTable) {
        const checkSt = inspectTableRows_(ss, parentTable);
        let foundParentId = '';
        let foundParentHash = '';
        let needsParentRepair = false;
        if (prevParent && prevParent.id && checkSt.byId[prevParent.id]) {
          foundParentId = prevParent.id;
          foundParentHash = prevParent.hash || '';
        } else if (checkSt.byDraftId && checkSt.byDraftId[parentInboxKey]) {
          foundParentId = checkSt.byDraftId[parentInboxKey].id;
          foundParentHash = checkSt.byDraftId[parentInboxKey].hash || '';
          needsParentRepair = true;
        }
        if (foundParentId) {
          reusedParentId = foundParentId;
          idMap[String(relinkReq.to).trim()] = reusedParentId;
          effectiveOps = effectiveOps.filter(op => !(op.op === 'create' && op.id === String(relinkReq.to).trim()));
          if (needsParentRepair) {
            const repairParentMap = {};
            repairParentMap[parentInboxKey] = { table: parentTable, id: reusedParentId, hash: foundParentHash };
            recordDraftIds_(ss, repairParentMap);
          }
        }
      }
    }
    if (effectiveOps.length > 0) {
      const opOpts = { force: Boolean(body.force) };
      if (parentInboxKey && !reusedParentId) {
        const reqTo = String(relinkReq.to).trim();
        const parentCreateOp = effectiveOps.find(op => op.op === 'create' && op.id === reqTo);
        if (parentCreateOp) {
          opOpts.draftKeys = {};
          opOpts.draftKeys[parentCreateOp.table + ':' + reqTo] = parentInboxKey;
        }
      }
      const opRes = applyRowOps_(ss, effectiveOps, opOpts);
      if (!opRes.ok) {
        opRes.inbox = liveInbox;
        return opRes;
      }
      idMap = Object.assign(idMap, opRes.idMap || {});
      katalogChanged = Boolean(opRes.katalogChanged);
    }
  } else if (body.data) {
    statistikyPlan_(ss);
    writeCanonicalData_(ss, body.data);
    katalogChanged = true;
  }

  // 2b. Persist parent relinking / rejection markers onto held children BEFORE archiving & deleting parent
  // so a mid-relink failure NEVER leaves an orphaned child pointing at an unrelated existing training!
  if (wsNew && relinkReq) {
    const relinkFrom = String(relinkReq.from).trim();
    const relinkTo = idMap[String(relinkReq.to).trim()] || String(relinkReq.to).trim();
    if (relinkFrom && relinkTo && relinkFrom !== relinkTo) {
      remainingInbox.forEach(r => {
        if (r.ID_vazby === relinkFrom && (r.Stav_zpracování || r.Akce === 'Nový')) {
          wsNew.getRange(r.rowNumber, 4).setValue(relinkTo);
          if (String(r.Stav_zpracování || '').indexOf('Čeká na ') === 0) {
            wsNew.getRange(r.rowNumber, HEADERS.nove.length).setValue('Ke kontrole');
          }
        }
      });
    }
  }
  if (wsNew && body.rejectParentId) {
    const rejId = String(body.rejectParentId).trim();
    if (rejId) {
      remainingInbox.forEach(r => {
        if (r.Akce === 'Nový' && r.ID_vazby === rejId) {
          wsNew.getRange(r.rowNumber, HEADERS.nove.length).setValue('Rodič zamítnut: ' + rejId);
        }
      });
    }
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

  if (katalogChanged) {
    refreshStatistiky_(ss);
  }
  const nextRev = bumpRevision_();
  const freshData = readAllCanonical_(ss);
  const freshHashes = computeCanonicalHashes_(freshData);
  // Only update lastWrittenHashes for rows we actually touched (preserve manual sheet edits on untouched rows!)
  if (useRowOps) {
    const prevWritten = loadRecordHashes_() || {};
    const mergedWritten = Object.assign({}, prevWritten);
    (body.ops || []).forEach(op => {
      const finalId = (op.id && idMap[op.id]) ? idMap[op.id] : op.id;
      const key = op.table + ':' + finalId;
      if (op.op === 'delete') delete mergedWritten[key];
      else if (freshHashes[key]) mergedWritten[key] = freshHashes[key];
    });
    saveRecordHashes_(mergedWritten);
  } else {
    saveRecordHashes_(freshHashes);
  }

  return {
    ok: true,
    revision: nextRev,
    idMap: idMap,
    archivedCount: archResolved.matched.length,
    skippedRows: [],
    volnaId: computeVolnaId_(ss),
    currentHashes: freshHashes,
    lastWrittenHashes: loadRecordHashes_() || freshHashes,
    sheetHash: fnvHash_(JSON.stringify(freshHashes)),
    inbox: readInbox_(ss),
  };
}

// ---------- Row-Level Delta Operations & Server-Authoritative IDs ----------

const TABLE_META = {
  profil:    { sheet: SHEETS.profil,    headers: HEADERS.profil,    idHeader: 'Klíč',     prefix: null },
  cile:      { sheet: SHEETS.cile,      headers: HEADERS.cile,      idHeader: 'ID',       prefix: null },
  katalog:   { sheet: SHEETS.katalog,   headers: HEADERS.katalog,   idHeader: 'Kód',      prefix: null },
  plany:     { sheet: SHEETS.plany,     headers: HEADERS.plany,     idHeader: 'ID_bloku', prefix: null },
  priprava:  { sheet: SHEETS.priprava,  headers: HEADERS.priprava,  idHeader: 'ID',       prefix: 'P'  },
  treninky:  { sheet: SHEETS.treninky,  headers: HEADERS.treninky,  idHeader: 'ID',       prefix: 'TR', percentCol: 8 },
  hodnoceni: { sheet: SHEETS.hodnoceni, headers: HEADERS.hodnoceni, idHeader: 'ID',       prefix: 'H',  topicLookupCol: 5 },
  problemy:  { sheet: SHEETS.problemy,  headers: HEADERS.problemy,  idHeader: 'ID',       prefix: 'PR' },
};

function isLocalDraftId_(id) {
  return /^L-(?:TR|PR|P|H)-/i.test(String(id || '').trim());
}

function encodeDraftCell_(draftId, hash) {
  const id = String(draftId || '').trim();
  if (!id) return '';
  const h = String(hash || '').trim();
  if (isLocalDraftId_(id)) {
    return h ? id + '|' + h : id;
  }
  return JSON.stringify({ d: id, h: h });
}

function parseDraftCell_(raw) {
  const s = raw === null || raw === undefined ? '' : String(raw).trim();
  if (!s) return null;
  if (s.charAt(0) === '{') {
    try {
      const obj = JSON.parse(s);
      const d = obj && obj.d ? String(obj.d) : '';
      if (d) return { draftId: d, hash: String(obj.h || '').trim() };
    } catch (e) {
      return null;
    }
  }
  const sep = s.indexOf('|');
  if (sep > 0) {
    const d = s.slice(0, sep).trim();
    const h = s.slice(sep + 1).trim();
    if (d) return { draftId: d, hash: h };
  }
  return { draftId: s, hash: '' };
}

function ensureDraftIdColumn_(st) {
  if (st.draftColIdx >= 0) return st.draftColIdx;
  const colIdx = st.lastCol;
  // Write the header cell BEFORE any data rows are appended so a failure here leaves zero partial rows.
  st.ws.getRange(1, colIdx + 1, 1, 1).setValue(DRAFT_ID_HEADER);
  if (typeof st.ws.hideColumns === 'function') {
    try { st.ws.hideColumns(colIdx + 1); } catch (e) {}
  }
  st.draftColIdx = colIdx;
  st.lastCol = colIdx + 1;
  return colIdx;
}

function effectiveDraftKeyForAppend_(o) {
  if (o.draftKey && o.finalId) return o.draftKey;
  if (isLocalDraftId_(o.id) && o.finalId && o.finalId !== o.id) return o.id;
  return '';
}

const OP_LOG_MAX_BYTES = 8500;

function utf8Length_(str) {
  return encodeURIComponent(String(str === null || str === undefined ? '' : str)).replace(/%../g, 'x').length;
}

function opLogEntryBytes_(batchOpId, entry) {
  const single = {};
  single[String(batchOpId)] = {
    revision: Number(entry && entry.revision) || 0,
    idMap: (entry && entry.idMap) || {},
    ts: Date.now(),
  };
  return utf8Length_(JSON.stringify(single));
}

function loadOpLog_() {
  try {
    const raw = PropertiesService.getScriptProperties().getProperty(PROP_OP_LOG);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch (e) {
    return {};
  }
}

function lookupOpLog_(batchOpId) {
  const log = loadOpLog_();
  return log[String(batchOpId)] || null;
}

function recordOpLog_(batchOpId, entry) {
  const log = loadOpLog_();
  const current = String(batchOpId);
  log[current] = { revision: entry.revision, idMap: entry.idMap || {}, ts: Date.now() };
  const keys = Object.keys(log);
  // A single training can assign a dozen IDs. Bound storage by bytes as well as count.
  // Entries without `ts` (e.g. manually edited or legacy records) sort as oldest (0).
  const old = keys.filter(k => k !== current).sort((a, b) => (log[a].ts || 0) - (log[b].ts || 0));
  let serialized = JSON.stringify(log);
  while (old.length && (old.length >= 25 || utf8Length_(serialized) > OP_LOG_MAX_BYTES)) {
    delete log[old.shift()];
    serialized = JSON.stringify(log);
  }
  if (utf8Length_(serialized) > OP_LOG_MAX_BYTES) {
    return false;
  }
  PropertiesService.getScriptProperties().setProperty(PROP_OP_LOG, serialized);
  return true;
}

function getDraftSheet_(ss, createIfMissing) {
  let ws = ss.getSheetByName(DRAFT_SHEET_NAME);
  if (!ws && createIfMissing) {
    ws = ss.insertSheet(DRAFT_SHEET_NAME);
    ws.getRange(1, 1, 1, 4).setValues([['Draft_ID', 'Tabulka', 'Kanonicke_ID', 'Hash']]);
    if (typeof ws.hideSheet === 'function') ws.hideSheet();
  }
  return ws;
}

function loadDraftMap_(ss) {
  const map = {};
  // Legacy fallback: read any mappings written before _SpinLab_Drafts existed
  try {
    const raw = PropertiesService.getScriptProperties().getProperty(PROP_DRAFT_MAP);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object') {
        Object.keys(parsed).forEach(k => {
          const v = parsed[k];
          if (typeof v === 'string') map[k] = { id: v, table: '', hash: '' };
          else if (v && v.id) map[k] = { id: String(v.id), table: String(v.table || ''), hash: String(v.hash || '') };
        });
      }
    }
  } catch (e) {}

  // Primary permanent registry: hidden sheet _SpinLab_Drafts (no 60-entry eviction, survives sheet copies)
  const ws = ss ? getDraftSheet_(ss, false) : null;
  if (ws && ws.getLastRow() >= 2) {
    const vals = ws.getRange(2, 1, ws.getLastRow() - 1, 4).getValues();
    for (let i = 0; i < vals.length; i++) {
      const draftId = String(vals[i][0] || '').trim();
      const tbl = String(vals[i][1] || '').trim();
      const canonId = String(vals[i][2] || '').trim();
      const hash = String(vals[i][3] || '').trim();
      if (draftId && canonId) {
        map[draftId] = { id: canonId, table: tbl, hash: hash };
      }
    }
  }
  return map;
}

function recordDraftIds_(ss, newMappings) {
  const entries = Object.keys(newMappings || {});
  if (!entries.length || !ss) return;
  const ws = getDraftSheet_(ss, true);
  const existingRowByKey = {};
  const lastRow = ws.getLastRow();
  if (lastRow >= 2) {
    const existing = ws.getRange(2, 1, lastRow - 1, 1).getValues();
    for (let i = 0; i < existing.length; i++) {
      const k = String(existing[i][0] || '').trim();
      if (k) existingRowByKey[k] = i + 2;
    }
  }
  const toAppend = [];
  entries.forEach(draftId => {
    const raw = newMappings[draftId];
    const m = typeof raw === 'string' ? { table: '', id: raw, hash: '' } : raw;
    if (!m || !m.id) return;
    const rowVals = [draftId, m.table || '', m.id, m.hash || ''];
    if (existingRowByKey[draftId]) {
      ws.getRange(existingRowByKey[draftId], 1, 1, 4).setValues([rowVals]);
    } else {
      toAppend.push(rowVals);
    }
  });
  if (toAppend.length) {
    const startRow = Math.max(2, ws.getLastRow() + 1);
    ws.getRange(startRow, 1, toAppend.length, 4).setValues(toAppend);
  }
}

function formulaSep_(ss) {
  if (!ss || typeof ss.getSpreadsheetLocale !== 'function') return ',';
  const loc = String(ss.getSpreadsheetLocale() || '').trim().toLowerCase().replace('-', '_');
  if (!loc) return ',';
  const lang = loc.split('_')[0];
  const commaLangs = {
    en: true, ja: true, ko: true, zh: true, th: true, hi: true, he: true, iw: true,
    ar: true, bn: true, ta: true, te: true, ml: true, kn: true, gu: true, mr: true,
    pa: true, my: true, km: true, lo: true, ms: true, tl: true, fil: true,
  };
  if (commaLangs[lang] || loc === 'es_mx' || loc === 'es_419') return ',';
  return ';';
}

// Use physical header positions, including any columns added by the owner.
function formulaColumn_(index) {
  let label = '';
  for (let n = index + 1; n > 0; n = Math.floor((n - 1) / 26)) {
    label = String.fromCharCode(65 + (n - 1) % 26) + label;
  }
  return label;
}

function formulaHeaders_(ss, key) {
  const ws = ss.getSheetByName(SHEETS[key]);
  if (!ws || !ws.getLastColumn()) return HEADERS[key];
  return ws.getRange(1, 1, 1, ws.getLastColumn()).getValues()[0].map(v => String(v || '').trim());
}

function formulaIndex_(headers, field) {
  const i = headers.indexOf(field);
  if (i < 0 || headers.lastIndexOf(field) !== i) throw Error('Zkontroluj záhlaví sloupce ' + field + '.');
  return i;
}

function topicLookup_(ss, codeIndex) {
  const headers = formulaHeaders_(ss, 'katalog');
  const key = formulaIndex_(headers, 'Kód');
  const title = formulaIndex_(headers, 'Téma');
  const from = formulaColumn_(key), to = formulaColumn_(title);
  const s = formulaSep_(ss), code = formulaColumn_(codeIndex);
  return row => {
    const cell = code + row;
    const lookup = title > key
      ? "VLOOKUP(" + cell + s + "'Katalog'!$" + from + "$2:$" + to + "$300" + s + (title - key + 1) + s + "FALSE)"
      : "INDEX('Katalog'!$" + to + "$2:$" + to + "$300" + s + "MATCH(" + cell + s + "'Katalog'!$" + from + "$2:$" + from + "$300" + s + "0))";
    return '=IF(' + cell + '=""' + s + '""' + s + 'IFERROR(' + lookup + s + cell + '))';
  };
}

function buildSheetRow_(headers, colPositions, lastCol, existingRow, rec, rowNum, opts) {
  opts = opts || {};
  const outRow = existingRow ? existingRow.slice() : new Array(lastCol).fill('');
  while (outRow.length < lastCol) outRow.push('');
  headers.forEach((h, colIdx) => {
    const targetCol = colPositions[colIdx];
    if (opts.topicLookupCol && colIdx + 1 === opts.topicLookupCol) {
      outRow[targetCol] = opts.topicFormula(rowNum);
      return;
    }
    const v = rec[h];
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
}

function inspectTableRows_(ss, tableKey) {
  const meta = TABLE_META[tableKey];
  const ws = ss.getSheetByName(meta.sheet);
  if (!ws) {
    // Defer creating missing sheets until the complete batch has passed validation.
    return { ws: null, meta, lastCol: meta.headers.length, colPositions: meta.headers.map((_, i) => i),
      draftColIdx: -1, byId: {}, byDraftId: {} };
  }
  const lastCol = Math.max(ws.getLastColumn(), meta.headers.length);
  const headerRow = ws.getRange(1, 1, 1, lastCol).getValues()[0].map(c => String(c || '').trim());
  const colPositions = meta.headers.map(h => formulaIndex_(headerRow, h));
  const draftColIdx = headerRow.indexOf(DRAFT_ID_HEADER);
  const tz = ss.getSpreadsheetTimeZone();
  const byId = {};
  const byDraftId = {};
  const lastRow = ws.getLastRow();
  if (lastRow >= 2) {
    const rawValues = ws.getRange(2, 1, lastRow - 1, lastCol).getValues();
    for (let i = 0; i < rawValues.length; i++) {
      const rawRow = rawValues[i];
      if (rawRow.every(c => c === '' || c === null || c === undefined)) continue;
      const obj = {};
      meta.headers.forEach((h, idx) => {
        obj[h] = formatCell_(rawRow[colPositions[idx]], tz);
      });
      const recId = String(obj[meta.idHeader] || '').trim();
      if (!recId) continue;
      const draftMeta = draftColIdx >= 0 ? parseDraftCell_(rawRow[draftColIdx]) : null;
      const rowHash = hashRecord_(tableKey, obj);
      byId[recId] = { rowNum: i + 2, rawRow: rawRow, obj: obj, hash: rowHash, draftMeta: draftMeta };
      if (draftMeta && draftMeta.draftId && !byDraftId[draftMeta.draftId]) {
        byDraftId[draftMeta.draftId] = { id: recId, hash: draftMeta.hash || '', rowNum: i + 2 };
      }
    }
  }
  return { ws: ws, meta: meta, lastCol: lastCol, colPositions: colPositions, draftColIdx: draftColIdx, byId: byId, byDraftId: byDraftId };
}

// The bound script keeps @OnlyCurrentDoc. Under the script lock, persist a
// before-image of affected ranges until the revision becomes the commit point.
// A timeout leaves the marker in place for recovery by the next locked call.
const SL_TX = 'SPINLAB_PENDING_ROWS';
function encodedCells_(range) {
  const values = range.getValues()[0];
  const formulas = range.getFormulas ? range.getFormulas()[0] : [];
  return values.map((v,i) => formulas[i] ? {formula:formulas[i]} :
    v instanceof Date ? {date:v.getTime()} : v);
}
function storedCells_(values) {
  return values.map(v => v && typeof v === 'object' ?
    (v.formula || new Date(v.date)) : typeof v === 'string' && v.startsWith('=') ? "'" + v : v);
}
function endRows_(props, count) {
  props.deleteProperty(SL_TX);
  for (let i=0;i<count;i++) props.deleteProperty(SL_TX+'_'+i);
}
function restoreRows_(ss) {
  const props = PropertiesService.getScriptProperties();
  const marker = props.getProperty(SL_TX);
  if (!marker) return;
  const {revision,count} = JSON.parse(marker);
  let encoded = '';
    for (let i=0;i<count;i++) encoded += props.getProperty(SL_TX+'_'+i);
    const bytes = Utilities.base64Decode(encoded);
    const tx = JSON.parse(Utilities.ungzip(Utilities.newBlob(bytes,'application/x-gzip','rows.gz')).getDataAsString('UTF-8'));
  const rows = Array.isArray(tx) ? tx : tx.parts;
  if (getRevision_() === revision) {
    for (const part of rows.reverse()) {
      const ws = ss.getSheetByName(part.sheet);
      if (!ws) continue;
      const range = ws.getRange(part.row,part.col,1,part.before.length);
      const now = encodedCells_(range);
      const normal = v => v?.formula || (v?.date != null ? formatCell_(new Date(v.date),ss.getSpreadsheetTimeZone()) : String(v ?? ''));
      const same = (v,w) => normal(v) === normal(w);
      if (JSON.stringify(now) === JSON.stringify(part.before)) continue;
      if (!now.every((v,i)=>same(v,part.after[i]) || same(v,part.before[i]))) {
        throw Error('Obnova pozastavena. Zkontroluj ruční změnu v listu '+part.sheet+', řádek '+part.row+'.');
      }
      range.setValues([storedCells_(part.before)]);
    }
    SpreadsheetApp.flush();
  } else if (getRevision_() === revision + 1 && !Array.isArray(tx)) {
    // The data committed. Repair metadata if execution stopped between the
    // revision change and acknowledgement. These writes are safe to repeat.
    if (tx.batchOpId && !lookupOpLog_(tx.batchOpId)) {
      saveRecordHashes_(computeCanonicalHashes_(readAllCanonical_(ss)));
      recordOpLog_(tx.batchOpId,{revision:revision+1,idMap:tx.idMap});
    }
    for (const [sheet,row,col] of tx.percent) {
      const ws = ss.getSheetByName(sheet);
      if (ws) ws.getRange(row,col,1,1).setNumberFormat('0%');
    }
    if (Object.keys(tx.drafts).length) recordDraftIds_(ss,tx.drafts);
  }
  endRows_(props,count);
}

function atomicRows_(ss, states, ops, batchOpId, idMap) {
  const drafts = {}, percent = [];
  const parts = [], seen = new Set(), last = {};
  const missingSheetsToCreate = new Set();
  const draftColsToCreate = new Set();
  const draftColMap = {};
  const lastColMap = {};
  for (const o of ops) {
    if (o.skipWrite) continue;
    const st = states[o.table], ws = st.ws, meta = st.meta;
    const existing = st.byId[o.finalId], key = o.table+':'+o.finalId;
    if (seen.has(key) || !o.finalId || Boolean(existing) !== (o.op === 'update')) {
      throw Error('Duplicitní nebo neplatný řádek souhrnu.');
    }
    seen.add(key);
    if (!ws) missingSheetsToCreate.add(o.table);
    if (last[o.table] === undefined) last[o.table] = ws ? ws.getLastRow() : 1;
    const row = existing ? existing.rowNum : ++last[o.table];
    const draft = !existing && meta.prefix && effectiveDraftKeyForAppend_(o);
    let draftCol = st.draftColIdx;
    let effectiveLastCol = st.lastCol;
    if (draft) {
      if (draftColMap[o.table] === undefined) {
        draftColMap[o.table] = st.draftColIdx >= 0 ? st.draftColIdx : st.lastCol;
        lastColMap[o.table] = st.draftColIdx >= 0 ? st.lastCol : st.lastCol + 1;
      }
      draftCol = draftColMap[o.table];
      effectiveLastCol = lastColMap[o.table];
      if (st.draftColIdx < 0) draftColsToCreate.add(o.table);
      drafts[draft]={table:o.table,id:o.finalId,hash:hashRecord_(o.table,o.row)};
    }
    if (meta.percentCol) percent.push([meta.sheet,row,st.colPositions[meta.percentCol-1]+1]);
    const cells = buildSheetRow_(meta.headers, st.colPositions, effectiveLastCol, null, o.row, row, meta);
    const edits = [];
    st.colPositions.forEach((col,i)=>{
      const field = meta.headers[i];
      if (existing && (meta.topicLookupCol === i+1 || String(existing.obj[field] ?? '') === String(o.row[field] ?? ''))) return;
      let v = cells[col];
      if (['Minuty','Známka','Pořadí'].includes(field) && /^\d+$/.test(String(v))) v = Number(v);
      if (meta.topicLookupCol === i+1) v = {formula:v};
      edits.push([col,v]);
    });
    if (draft) edits.push([draftCol,encodeDraftCell_(draft,hashRecord_(o.table,o.row))]);
    edits.sort((a,b)=>a[0]-b[0]);
    let part;
    for (const [col,v] of edits) {
      if (!part || part.col+part.after.length !== col+1) {
        part = {sheet:meta.sheet,row,col:col+1,after:[]};
        parts.push(part);
      }
      part.after.push(v);
    }
  }
  if (!parts.length) return;
  const range = part => ss.getSheetByName(part.sheet).getRange(part.row,part.col,1,part.after.length);
  for (const part of parts) {
    const ws = ss.getSheetByName(part.sheet);
    part.before = ws ? encodedCells_(ws.getRange(part.row,part.col,1,part.after.length)) : new Array(part.after.length).fill('');
  }
  const props = PropertiesService.getScriptProperties();
  const raw = Utilities.newBlob(JSON.stringify({parts,batchOpId,idMap,percent,drafts}),'application/json','rows.json');
  const chunks = Utilities.base64Encode(Utilities.gzip(raw).getBytes()).match(/.{1,8000}/g);
  if (chunks.length>24) throw Error('Rozděl změny na menší části.');
  try {
    chunks.forEach((v,i)=>props.setProperty(SL_TX+'_'+i,v));
    props.setProperty(SL_TX,JSON.stringify({revision:getRevision_(),count:chunks.length}));
  } catch(e) {
    endRows_(props,chunks.length);
    throw e;
  }
  missingSheetsToCreate.forEach(tableKey => {
    const st = states[tableKey];
    if (!st.ws) {
      st.ws = ss.insertSheet(st.meta.sheet);
      st.ws.getRange(1, 1, 1, st.meta.headers.length).setValues([st.meta.headers]);
    }
  });
  draftColsToCreate.forEach(tableKey => ensureDraftIdColumn_(states[tableKey]));
  for (const part of parts) range(part).setValues([storedCells_(part.after)]);
  SpreadsheetApp.flush();
}

function applyRowOps_(ss, rawOps, opts) {
  opts = opts || {};
  const draftKeys = opts.draftKeys || {};
  const ops = (rawOps || []).map(o => ({
    table: o.table,
    op: o.op || 'upsert',
    id: String(o.id || '').trim(),
    row: o.row ? Object.assign({}, o.row) : null,
    expectedRowHash: o.expectedRowHash || null,
    draftKey: draftKeys[o.table + ':' + String(o.id || '').trim()] || '',
  })).filter(o => o.table && TABLE_META[o.table]);

  if (!ops.length) return { ok: true, idMap: {}, katalogChanged: false };

  // Phase 1: Inspect every touched sheet BEFORE writing a single cell
  const tableState = {};
  ops.forEach(o => {
    if (!tableState[o.table]) tableState[o.table] = inspectTableRows_(ss, o.table);
  });

  // Phase 2: Per-row optimistic concurrency check (aborts cleanly with ZERO writes if target row changed!)
  if (!opts.force) {
    for (let i = 0; i < ops.length; i++) {
      const o = ops[i];
      if (o.op === 'create') continue;
      const existing = tableState[o.table].byId[o.id];
      if (o.expectedRowHash) {
        if (existing && existing.hash !== o.expectedRowHash) {
          return {
            ok: false,
            conflict: true,
            currentRevision: getRevision_(),
            conflictTable: o.table,
            conflictId: o.id,
            error: 'Řádek ' + o.id + ' byl mezitím změněn přímo v Google Tabulce. Načti data znovu.',
          };
        }
        if (!existing && o.op === 'update') {
          return {
            ok: false,
            conflict: true,
            currentRevision: getRevision_(),
            conflictTable: o.table,
            conflictId: o.id,
            error: 'Řádek ' + o.id + ' byl mezitím v Google Tabulce smazán. Načti data znovu.',
          };
        }
      }
    }
  }

  // Phase 3: Server-authoritative ID minting for all `create` ops (with per-draft idempotency!)
  const volna = computeVolnaId_(ss);
  const counters = {
    P: Number(volna.max.P) || 0,
    TR: Number(volna.max.TR) || 0,
    H: Number(volna.max.H) || 0,
    PR: Number(volna.max.PR) || 0,
  };
  const pad4 = n => String(n).padStart(4, '0');
  const reservedByTable = {};
  const idMap = {};
  const draftMap = loadDraftMap_(ss);
  let hadDraftMatch = false;

  ops.forEach(o => {
    const st = tableState[o.table];
    if (!reservedByTable[o.table]) reservedByTable[o.table] = {};
    if (o.op !== 'create') {
      o.finalId = o.id;
      return;
    }
    // Per-record draft idempotency: recover from _SpinLab_Drafts OR atomically embedded _SpinLab_Draft_ID cell
    // so a crash between row setValues() and recordDraftIds_() can NEVER duplicate a row!
    if (isLocalDraftId_(o.id)) {
      const mapEntry = draftMap[o.id];
      const rowEntry = st.byDraftId && st.byDraftId[o.id] ? st.byDraftId[o.id] : null;
      let resolvedEntry = null;

      if (mapEntry && (!mapEntry.table || mapEntry.table === o.table) && mapEntry.id && st.byId[mapEntry.id]) {
        const useRowHash = rowEntry && rowEntry.id === mapEntry.id && rowEntry.hash;
        resolvedEntry = {
          table: o.table,
          id: mapEntry.id,
          hash: useRowHash ? rowEntry.hash : (mapEntry.hash || ''),
        };
        if (!mapEntry.table || (useRowHash && mapEntry.hash !== rowEntry.hash)) {
          o.needsDraftRepair = true;
        }
      } else if (rowEntry && rowEntry.id && st.byId[rowEntry.id]) {
        resolvedEntry = { table: o.table, id: rowEntry.id, hash: rowEntry.hash || '' };
        o.needsDraftRepair = true;
      }

      if (resolvedEntry) {
        idMap[o.id] = resolvedEntry.id;
        o.finalId = resolvedEntry.id;
        if (o.row) o.row[st.meta.idHeader] = resolvedEntry.id;
        o.existingDraftEntry = resolvedEntry;
        hadDraftMatch = true;
        reservedByTable[o.table][resolvedEntry.id] = true;
        return;
      }
    }

    const prefix = st.meta.prefix;
    const existsAlready = Boolean(st.byId[o.id]) || Boolean(reservedByTable[o.table][o.id]);
    if (prefix && (isLocalDraftId_(o.id) || !o.id || existsAlready)) {
      let nextId;
      do {
        counters[prefix]++;
        nextId = prefix + pad4(counters[prefix]);
      } while (st.byId[nextId] || reservedByTable[o.table][nextId]);
      if (o.id) idMap[o.id] = nextId;
      o.finalId = nextId;
      if (o.row) o.row[st.meta.idHeader] = nextId;
      reservedByTable[o.table][nextId] = true;
    } else {
      o.finalId = o.id;
      if (o.row && o.id) o.row[st.meta.idHeader] = o.id;
      if (o.id) reservedByTable[o.table][o.id] = true;
    }
  });

  // Pass 2: Rewrite all cross-references across the entire op batch using `idMap`
  const mapKeys = Object.keys(idMap);
  if (mapKeys.length) {
    ops.forEach(o => {
      if (!o.row) return;
      if (o.table === 'priprava') {
        if (o.row.ID_tréninku && idMap[o.row.ID_tréninku]) o.row.ID_tréninku = idMap[o.row.ID_tréninku];
        if (o.row.Vazba_problém && idMap[o.row.Vazba_problém]) o.row.Vazba_problém = idMap[o.row.Vazba_problém];
      } else if (o.table === 'treninky') {
        if (o.row.ID_přípravy && idMap[o.row.ID_přípravy]) o.row.ID_přípravy = idMap[o.row.ID_přípravy];
      } else if (o.table === 'hodnoceni') {
        if (o.row.ID_tréninku && idMap[o.row.ID_tréninku]) o.row.ID_tréninku = idMap[o.row.ID_tréninku];
      } else if (o.table === 'problemy') {
        if (o.row.První_trénink && idMap[o.row.První_trénink]) o.row.První_trénink = idMap[o.row.První_trénink];
        if (o.row.Vývoj) {
          let hist = String(o.row.Vývoj);
          mapKeys.forEach(oldId => {
            if (hist.indexOf(oldId) !== -1) hist = hist.split(oldId).join(idMap[oldId]);
          });
          o.row.Vývoj = hist;
        }
      }
    });
  }

  // Phase 3b: Distinguish pure retry vs post-lost-reply local edit on matched drafts!
  for (let i = 0; i < ops.length; i++) {
    const o = ops[i];
    if (!o.existingDraftEntry) continue;
    const st = tableState[o.table];
    const existing = st.byId[o.finalId];
    if (!existing || !o.row) {
      o.skipWrite = true;
      continue;
    }
    const incomingHash = hashRecord_(o.table, o.row);
    if (incomingHash === existing.hash) {
      o.skipWrite = true;
    } else {
      const origHash = o.existingDraftEntry.hash || '';
      if (!opts.force && origHash && existing.hash !== origHash) {
        return {
          ok: false,
          conflict: true,
          currentRevision: getRevision_(),
          conflictTable: o.table,
          conflictId: o.finalId,
          error: 'Řádek ' + o.finalId + ' byl mezitím upraven v telefonu i přímo v Google Tabulce. Načti data znovu.',
        };
      }
      o.op = 'update';
      o.skipWrite = false;
      o.updateDraftHash = incomingHash;
    }
  }

  // Phase 3c: Reject batches whose idMap acknowledgment cannot fit into SPINLAB_OP_LOG
  // BEFORE mutating any sheet cells or writing SL_TX!
  if (opts.batchOpId && opLogEntryBytes_(opts.batchOpId, { revision: getRevision_() + 1, idMap: idMap }) > OP_LOG_MAX_BYTES) {
    return {
      ok: false,
      error: 'Dávka změn je příliš velká pro uložení potvrzení operace. Rozděl změny na menší části.',
    };
  }

  if (tableState.katalog) {
    statistikyPlan_(ss);
  }
  const ratings = tableState.hodnoceni;
  if (ratings) {
    const codeIndex = ratings.colPositions[formulaIndex_(ratings.meta.headers, 'Kód_tématu')];
    ratings.meta = Object.assign({}, ratings.meta, { topicFormula: topicLookup_(ss, codeIndex) });
  }
  if (opts.atomic) {
    atomicRows_(ss, tableState, ops, opts.batchOpId, idMap);
    return {ok:true, idMap, hadDraftMatch, katalogChanged:!!tableState.katalog};
  }

  // Phase 4: Execute targeted row-level writes (NEVER calls clearContent on confirmed rows!)
  const opsByTable = {};
  ops.forEach(o => {
    if (!opsByTable[o.table]) opsByTable[o.table] = [];
    opsByTable[o.table].push(o);
  });

  let katalogChanged = false;
  Object.keys(opsByTable).forEach(tableKey => {
    const st = tableState[tableKey];
    const meta = st.meta;
    const list = opsByTable[tableKey];
    const hasCreates = list.some(o => !o.skipWrite && o.op !== 'delete' && o.row && !st.byId[o.finalId]);
    if (!st.ws && !hasCreates) return;
    if (!st.ws) {
      st.ws = ss.insertSheet(st.meta.sheet);
      st.ws.getRange(1, 1, 1, st.meta.headers.length).setValues([st.meta.headers]);
    }
    const ws = st.ws;
    if (tableKey === 'katalog') katalogChanged = true;
    const appends = [];
    const deleteRowNums = [];
    const repairMappings = {};
    const needsDraftCol = meta.prefix && list.some(o => {
      if (o.skipWrite || o.op === 'delete' || !o.row) return false;
      const existing = st.byId[o.finalId];
      if (existing) return Boolean(o.updateDraftHash && isLocalDraftId_(o.id));
      return Boolean(effectiveDraftKeyForAppend_(o));
    });
    if (needsDraftCol) {
      ensureDraftIdColumn_(st);
    }

    list.forEach(o => {
      if (o.skipWrite) {
        if (o.needsDraftRepair && isLocalDraftId_(o.id) && o.finalId) {
          repairMappings[o.id] = {
            table: tableKey,
            id: o.finalId,
            hash: (o.existingDraftEntry && o.existingDraftEntry.hash) || (o.row ? hashRecord_(tableKey, o.row) : ''),
          };
        }
        return;
      }
      const existing = st.byId[o.finalId];
      if (o.op === 'delete') {
        if (existing) deleteRowNums.push(existing.rowNum);
        return;
      }
      if (!o.row) return;
      if (existing) {
        const rowValues = buildSheetRow_(meta.headers, st.colPositions, st.lastCol, existing.rawRow, o.row, existing.rowNum, meta);
        if (o.updateDraftHash && isLocalDraftId_(o.id) && st.draftColIdx >= 0) {
          rowValues[st.draftColIdx] = encodeDraftCell_(o.id, o.updateDraftHash);
        }
        ws.getRange(existing.rowNum, 1, 1, st.lastCol).setValues([rowValues]);
        if (o.updateDraftHash && isLocalDraftId_(o.id)) {
          const upd = {};
          upd[o.id] = { table: tableKey, id: o.finalId, hash: o.updateDraftHash };
          recordDraftIds_(ss, upd);
        }
        if (meta.percentCol) {
          ws.getRange(existing.rowNum, st.colPositions[meta.percentCol - 1] + 1, 1, 1).setNumberFormat('0%');
        }
        existing.rawRow = rowValues;
      } else {
        appends.push(o);
      }
    });

    if (appends.length) {
      const startRow = Math.max(2, ws.getLastRow() + 1);
      const tableDraftMappings = Object.assign({}, repairMappings);
      const matrix = appends.map((o, idx) => {
        const rowValues = buildSheetRow_(meta.headers, st.colPositions, st.lastCol, null, o.row, startRow + idx, meta);
        const dk = effectiveDraftKeyForAppend_(o);
        if (dk && st.draftColIdx >= 0) {
          const rowHash = o.row ? hashRecord_(tableKey, o.row) : '';
          rowValues[st.draftColIdx] = encodeDraftCell_(dk, rowHash);
          tableDraftMappings[dk] = {
            table: tableKey,
            id: o.finalId,
            hash: rowHash,
          };
        }
        return rowValues;
      });
      // Write canonical row data AND stable draft ID + hash atomically in the SAME setValues() call!
      ws.getRange(startRow, 1, matrix.length, st.lastCol).setValues(matrix);
      // Mirror/heal mappings in _SpinLab_Drafts immediately after setValues succeeds
      // and BEFORE optional formatting (setNumberFormat). Even if this call fails, the row's
      // _SpinLab_Draft_ID cell guarantees duplicate-free recovery and registry healing on retry.
      recordDraftIds_(ss, tableDraftMappings);
      if (meta.percentCol) {
        ws.getRange(startRow, st.colPositions[meta.percentCol - 1] + 1, matrix.length, 1).setNumberFormat('0%');
      }
    } else if (Object.keys(repairMappings).length) {
      recordDraftIds_(ss, repairMappings);
    }

    if (deleteRowNums.length) {
      const uniqueDesc = Array.from(new Set(deleteRowNums)).sort((a, b) => b - a);
      uniqueDesc.forEach(r => ws.deleteRow(r));
    }
  });

  return { ok: true, idMap: idMap, katalogChanged: katalogChanged, hadDraftMatch: hadDraftMatch };
}

function writeCanonicalData_(ss, data) {
  if (!data || typeof data !== 'object') return;
  const specs = [
    ['profil', SHEETS.profil, HEADERS.profil, {}],
    ['cile', SHEETS.cile, HEADERS.cile, {}],
    ['katalog', SHEETS.katalog, HEADERS.katalog, {}],
    ['plany', SHEETS.plany, HEADERS.plany, {}],
    ['priprava', SHEETS.priprava, HEADERS.priprava, {}],
    ['treninky', SHEETS.treninky, HEADERS.treninky, { percentCol: 8 }],
    ['hodnoceni', SHEETS.hodnoceni, HEADERS.hodnoceni, { topicLookupCol: 5 }],
    ['problemy', SHEETS.problemy, HEADERS.problemy, {}],
  ].filter(([key]) => Array.isArray(data[key]));

  // Validate all target headers and downstream formula headers BEFORE any mutation or sheet creation.
  const plans = specs.map(([key, sheetName, headers, opts]) => {
    const ws = ss.getSheetByName(sheetName);
    let colPositions;
    if (ws) {
      const lastCol = Math.max(ws.getLastColumn(), headers.length);
      const headerRow = ws.getRange(1, 1, 1, lastCol).getValues()[0].map(c => String(c || '').trim());
      colPositions = headers.map(h => formulaIndex_(headerRow, h));
    } else {
      colPositions = headers.map((_, i) => i);
    }
    const tableOpts = Object.assign({}, opts);
    if (opts.topicLookupCol && data[key].length > 0) {
      const codeIndex = colPositions[formulaIndex_(headers, 'Kód_tématu')];
      tableOpts.topicFormula = topicLookup_(ss, codeIndex);
    }
    return [sheetName, headers, data[key], tableOpts];
  });

  plans.forEach(([sheetName, headers, records, tableOpts]) => {
    writeTable_(ss, sheetName, headers, records, tableOpts);
  });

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
  const colPositions = headers.map(h => formulaIndex_(headerRow, h));

  // Preserve any extra user-added columns beyond our managed headers — KEYED BY RECORD ID (col 0)
  const idHeader = headers[0];
  const idColPos = colPositions[0];
  const managedSet = {};
  colPositions.forEach(p => { managedSet[p] = true; });
  const hasExtraCols = lastCol > headers.length;
  const extraById = {};
  const lastRow = ws.getLastRow();

  if (lastRow > 1 && hasExtraCols) {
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
  }
  if (!records.length) {
    if (lastRow > 1) ws.getRange(2, 1, lastRow - 1, lastCol).clearContent();
    return;
  }

  const topicFormula = opts.topicLookupCol && !opts.topicFormula
    ? topicLookup_(ss, colPositions[formulaIndex_(headers, 'Kód_tématu')])
    : opts.topicFormula;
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
        outRow[targetCol] = topicFormula(rowNum);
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

  // Write new values FIRST; delete trailing rows only AFTER setValues succeeds (crash-safe!)
  ws.getRange(2, 1, matrix.length, lastCol).setValues(matrix);
  if (opts.percentCol) {
    const pctTarget = colPositions[opts.percentCol - 1] + 1;
    ws.getRange(2, pctTarget, matrix.length, 1).setNumberFormat('0%');
  }
  if (lastRow > matrix.length + 1) {
    for (let r = lastRow; r >= matrix.length + 2; r--) {
      ws.deleteRow(r);
    }
  }
}

function hodnoceniFormulaPlan_(ss) {
  const ws = ss && ss.getSheetByName(SHEETS.hodnoceni);
  if (!ws) return null;
  const lastRow = ws.getLastRow();
  if (lastRow < 2) return null;
  const lastCol = Math.max(ws.getLastColumn(), HEADERS.hodnoceni.length);
  const headerRow = ws.getRange(1, 1, 1, lastCol).getValues()[0].map(c => String(c || '').trim());
  const idCol = formulaIndex_(headerRow, 'ID');
  const topicCol = formulaIndex_(headerRow, 'Téma');
  const formula = topicLookup_(ss, formulaIndex_(headerRow, 'Kód_tématu'));
  return { ws, lastRow, idCol, topicCol, formula };
}

function repairHodnoceniFormulas_(ss, precomputedPlan) {
  const plan = precomputedPlan !== undefined ? precomputedPlan : hodnoceniFormulaPlan_(ss);
  if (!plan) return 0;
  const { ws, lastRow, idCol, topicCol, formula } = plan;
  const ids = ws.getRange(2, idCol + 1, lastRow - 1, 1).getValues();
  // Never clear a partially completed row or rewrite a user's formula in a gap.
  let count = 0, batch = [];
  for (let i = 0; i <= ids.length; i++) {
    if (i < ids.length && String(ids[i][0] ?? '').trim()) {
      batch.push([formula(i + 2)]);
    } else if (batch.length) {
      ws.getRange(i + 2 - batch.length, topicCol + 1, batch.length, 1).setValues(batch);
      count += batch.length;
      batch = [];
    }
  }
  return count;
}

function statistikyPlan_(ss) {
  const ws = ss.getSheetByName(SHEETS.statistiky);
  if (!ws) return null;
  const katalogHeaders = formulaHeaders_(ss, 'katalog');
  ['Kód', 'Téma', 'Oblast', 'Aktivní'].forEach(h => formulaIndex_(katalogHeaders, h));
  const ratings = formulaHeaders_(ss, 'hodnoceni');
  const problems = formulaHeaders_(ss, 'problemy');
  function range(sheet, headers, field) {
    const col = formulaColumn_(formulaIndex_(headers, field));
    return "'" + sheet + "'!$" + col + "$2:$" + col + "$" + CALC_MAX_ROWS;
  }
  return {
    ws,
    s: formulaSep_(ss),
    code: range(SHEETS.hodnoceni, ratings, 'Kód_tématu'),
    score: range(SHEETS.hodnoceni, ratings, 'Známka'),
    context: range(SHEETS.hodnoceni, ratings, 'Situace'),
    problem: range(SHEETS.problemy, problems, 'Kód_tématu'),
    status: range(SHEETS.problemy, problems, 'Stav'),
  };
}

function refreshStatistiky_(ss, precomputedPlan) {
  const plan = precomputedPlan !== undefined ? precomputedPlan : statistikyPlan_(ss);
  if (!plan) return;
  const { ws, s, code, score, context, problem, status } = plan;
  const katalog = readSheetObjects_(ss, SHEETS.katalog, HEADERS.katalog).filter(k => String(k.Aktivní || '').trim().toLowerCase() !== 'ne');

  const lastRow = ws.getLastRow();
  if (lastRow >= 10) {
    ws.getRange(10, 1, lastRow - 9, 7).clearContent();
  }
  if (!katalog.length) return;

  const rows = katalog.map((k, idx) => {
    const key = 'A' + (10 + idx);
    const average = kind => '=IFERROR(ROUND(AVERAGEIFS(' + [score, code, key, context, '"' + kind + '"'].join(s) + ')' + s + '2)' + s + '"")';
    const count = state => 'COUNTIFS(' + [problem, key, status, '"' + state + '"'].join(s) + ')';
    return [
      k.Kód,
      k.Téma,
      k.Oblast,
      '=COUNTIF(' + code + s + key + ')',
      average('Cvičení'),
      average('Zápas'),
      '=' + count('Otevřený') + '+' + count('Řeší se'),
    ];
  });
  ws.getRange(10, 1, rows.length, 7).setValues(rows);
}

function computeVolnaId_(ss) {
  const maxByPrefix = { P: 0, TR: 0, H: 0, PR: 0 };
  const scan = sheetName => {
    const ws = ss.getSheetByName(sheetName);
    if (!ws || ws.getLastRow() < 2) return;
    const lastCol = ws.getLastColumn();
    if (lastCol < 1) return;
    const headerRow = ws.getRange(1, 1, 1, lastCol).getValues()[0].map(c => String(c || '').trim());
    const colIndex = formulaIndex_(headerRow, 'ID') + 1;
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
  scan(SHEETS.priprava);
  scan(SHEETS.treninky);
  scan(SHEETS.hodnoceni);
  scan(SHEETS.problemy);
  scan(SHEETS.nove);
  scan(SHEETS.archiv);

  const pad = n => String(n).padStart(4, '0');
  return {
    P: 'P' + pad(maxByPrefix.P + 1),
    TR: 'TR' + pad(maxByPrefix.TR + 1),
    H: 'H' + pad(maxByPrefix.H + 1),
    PR: 'PR' + pad(maxByPrefix.PR + 1),
    max: maxByPrefix,
  };
}

// ---------- In-App Grounded Voice Coach (Gemini API) ----------

function mergeVolnaId_(sheetVolna, clientVolna) {
  const sm = (sheetVolna && sheetVolna.max) || {};
  const cm = (clientVolna && clientVolna.max) || {};
  const max = {
    P: Math.max(Number(sm.P) || 0, Number(cm.P) || 0),
    TR: Math.max(Number(sm.TR) || 0, Number(cm.TR) || 0),
    H: Math.max(Number(sm.H) || 0, Number(cm.H) || 0),
    PR: Math.max(Number(sm.PR) || 0, Number(cm.PR) || 0),
  };
  const pad = n => String(n).padStart(4, '0');
  return {
    P: 'P' + pad(max.P + 1),
    TR: 'TR' + pad(max.TR + 1),
    H: 'H' + pad(max.H + 1),
    PR: 'PR' + pad(max.PR + 1),
    max: max,
  };
}

function buildCoachSystemPrompt_(context, volnaId) {
  const rules = [
    'Jsi osobní trenér stolního tenisu v aplikaci SpinLab. Mluvíš výhradně česky, stručně, věcně a prakticky.',
    'DRŽ SE PŘÍSNĚ POSKYTNUTÝCH DAT HRÁČE. Nikdy nevymýšlej neexistující kódy témat, neexistující ID bloků ani smyšlenou historii.',
    'PRAVIDLA HRÁČE A VYBAVENÍ:',
    '- Hráč na vozíku (pravák). Sleduj jeho přesný profil (FH dlouhé čopy / tráva, BH hladký potah).',
    '- ZÁSADNÍ PRAVIDLO PRO TRÁVU (FH): Po aktivním zatlačení dlouhými čopy nelze vynucovat ani předpokládat stejnou rotaci dalšího míče. Cvičení na aktivní FH končí zatlačením trávou nebo volnou dohrou a novou výměnou (nikdy neslibuj pevný nekonečný cyklus „→ znovu čop“).',
    '- Cvičení mimo stůl (A, B): vždy respektuj zajištěný vozík, stabilní sed a přerušení při bolesti.',
    'PRAVIDLA KONVERZACE:',
    '- Pokud chybí klíčový údaj (např. délka tréninku v minutách, část dne u druhého tréninku, nebo potvrzení známky), zeptej se maximálně JEDNOU stručnou otázkou a pole `rows` nech prázdné `[]`.',
    '- Když hráč žádá radu, přehled statistik nebo návrh tréninku, vycházej ze statistik, cílů, otevřených problémů a reálného katalogu cvičení.',
    '- Pokud hráč poslal hlasovou nahrávku, vždy vyplň přesný český přepis do `transcript`.',
    'PRAVIDLA PRO NÁVRH ŘÁDKŮ (`rows` ve formátu Nové_záznamy):',
    '- Povolené `Akce`: "Nový" nebo "Oprava". Povolené `Typ`: "Plán", "Trénink", "Hodnocení", "Problém".',
    '- Pro `Akce="Nový"` používej ID přesně od prvních volných ID: ' +
      'Plán=' + volnaId.P + ', Trénink=' + volnaId.TR + ', Hodnocení=' + volnaId.H + ', Problém=' + volnaId.PR +
      ' (při více nových záznamech téhož typu v jedné dávce je postupně zvyšuj o 1).',
    '- Pro `Akce="Oprava"` použij PŘESNÉ existující ID z historie hráče a vyplň jen měněná pole (ostatní nech "").',
    '- Více tréninků v jeden den: u každého řádku Trénink i Plán vždy vyplň `Část_dne` (Ráno / Dopoledne / Odpoledne / Večer) a každé Hodnocení / Problém napoj přes `ID_vazby` na konkrétní `TRxxxx`.',
    '- Hodnocení Cvičení a Zápas vždy piš jako SAMOSTATNÉ řádky Hodnocení (`Situace`: "Cvičení" nebo "Zápas", `Známka`: "1" až "5" nebo "").',
    '- Životní cyklus problému: nejprve zkontroluj `activeProblems` — pokud stejný problém už existuje, aktualizuj ho přes `Akce="Oprava"` s jeho existujícím `PRxxxx`. Příčinu bez potvrzení hráče nehádej (zapiš "Zatím neznámá"). Stav "Vyřešený" navrhni POUZE po výslovném potvrzení hráče ze zápasu (nikdy jen za známku ve cvičení).',
    '- `Kód_tématu` musí být z `context.topics` (jinak nech ""). `ID_bloků` musí být z `context.blocks` oddělené čárkou.',
    '- POZOR NA SLOUPEC `Pro_sparinga`: znamená VÝHRADNĚ procentuální podíl času pro sparinga u `Typ="Trénink"` (např. `"50%"`, jinak VŽDY `""`)! U `Typ="Plán"`, `Typ="Hodnocení"` a `Typ="Problém"` musí být `Pro_sparinga` i `Zápasy` VŽDY prázdné `""`. Textové zadání pro sparinga u `Typ="Plán"` patří VÝHRADNĚ do sloupce `Poznámka`!',
    '- Pokud některé pole nepoužíváš, nech ho PRÁZDNÉ `""` (nikdy nepiš `"-"`, `"N/A"`, `"neuvedeno"`).',
    '- Pokud jen odpovídáš na dotaz bez požadavku něco zapsat nebo naplánovat, vrať `rows: []`.',
  ].join('\n');

  const safeCtx = Object.assign({}, context || {}, { volnaId: volnaId });
  return rules + '\n\nAKTUÁLNÍ DATA HRÁČE (JSON):\n' + JSON.stringify(safeCtx);
}

function getCoachResponseSchema_() {
  const rowProps = {};
  HEADERS.nove.slice(0, 18).forEach(function(h) {
    rowProps[h] = { type: 'STRING' };
  });
  return {
    type: 'OBJECT',
    properties: {
      transcript: { type: 'STRING' },
      reply: { type: 'STRING' },
      followUpQuestion: { type: 'STRING' },
      rows: {
        type: 'ARRAY',
        items: {
          type: 'OBJECT',
          properties: rowProps,
          required: ['Akce', 'Typ', 'ID'],
        },
      },
    },
    required: ['reply', 'rows'],
  };
}

function sanitizeCoachRows_(rows) {
  if (!Array.isArray(rows)) return [];
  const allowedCols = HEADERS.nove.slice(0, 18);
  const emptyJunk = /^(?:-|–|—|n\/a|null|none|neuvedeno|prázdné|prazdne|\(prázdné\))$/i;
  const out = [];
  rows.forEach(function(raw) {
    if (!raw || typeof raw !== 'object') return;
    const clean = {};
    allowedCols.forEach(function(col) {
      const v = raw[col];
      const str = v === null || v === undefined ? '' : String(v).trim();
      clean[col] = emptyJunk.test(str) ? '' : str;
    });
    if (!clean.Akce && !clean.Typ && !clean.ID) return;

    // Guard against Gemini mistaking `Pro_sparinga` (percentage share) for sparring drill instructions on Plán rows!
    if (clean.Typ === 'Plán') {
      if (clean.Pro_sparinga) {
        if (!/^\d+(?:[.,]\d+)?\s*%?$/.test(clean.Pro_sparinga)) {
          clean.Poznámka = clean.Poznámka
            ? clean.Poznámka + ' ' + clean.Pro_sparinga
            : clean.Pro_sparinga;
        }
        clean.Pro_sparinga = '';
      }
      clean.Zápasy = '';
      clean.Známka = '';
    } else if (clean.Typ === 'Hodnocení' || clean.Typ === 'Problém') {
      clean.Pro_sparinga = '';
      clean.Zápasy = '';
      clean.Minuty = '';
      clean.Část_dne = '';
    } else if (clean.Typ === 'Trénink' && clean.Pro_sparinga) {
      if (!/^\d+(?:[.,]\d+)?\s*%?$/.test(clean.Pro_sparinga)) {
        clean.Pro_sparinga = '';
      }
    }

    out.push(clean);
  });
  return out;
}

function handleCoach_(ss, body, props) {
  const apiKey = String(props.getProperty(PROP_GEMINI_KEY) || '').trim();
  if (!apiKey) {
    return {
      ok: false,
      coachMissingKey: true,
      error: 'V Google Tabulce ještě není nastavený Gemini API klíč. Otevři Tabulku → menu SpinLab → Nastavit Gemini API klíč (hlasový trenér).',
    };
  }

  const message = String(body.message || '').trim();
  const audio = body.audio && body.audio.data ? body.audio : null;
  if (!message && !audio) {
    return { ok: false, error: 'Zadej zprávu nebo nahraj hlasovou poznámku.' };
  }
  if (audio && String(audio.data).length > 5500000) {
    return { ok: false, error: 'Hlasová nahrávka je příliš dlouhá (max. cca 60 sekund). Zkus ji zkrátit.' };
  }

  const sheetVolna = computeVolnaId_(ss);
  const mergedVolna = mergeVolnaId_(sheetVolna, body.context && body.context.volnaId);
  const primaryModel = String(props.getProperty(PROP_GEMINI_MODEL) || DEFAULT_GEMINI_MODEL).trim() || DEFAULT_GEMINI_MODEL;

  const contents = [];
  const hist = Array.isArray(body.history) ? body.history.slice(-8) : [];
  hist.forEach(function(turn) {
    if (!turn || !turn.text) return;
    const role = turn.role === 'model' ? 'model' : 'user';
    contents.push({ role: role, parts: [{ text: String(turn.text) }] });
  });

  const userParts = [];
  if (audio) {
    const cleanMime = String(audio.mimeType || 'audio/webm').split(';')[0].trim() || 'audio/webm';
    userParts.push({ inlineData: { mimeType: cleanMime, data: String(audio.data) } });
  }
  userParts.push({
    text: message || 'Hráč poslal hlasovou zprávu v češtině. Přesně ji přepiš do pole transcript, stručně odpověz jako trenér a pokud hráč hlásí trénink, opravu, problém nebo chce plán, navrhni řádky do rows.',
  });
  contents.push({ role: 'user', parts: userParts });

  const reqBody = {
    systemInstruction: { parts: [{ text: buildCoachSystemPrompt_(body.context, mergedVolna) }] },
    contents: contents,
    generationConfig: {
      temperature: 0.2,
      responseMimeType: 'application/json',
      responseSchema: getCoachResponseSchema_(),
    },
  };

  const callModel = function(mName) {
    const endpoint = 'https://generativelanguage.googleapis.com/v1beta/models/' + encodeURIComponent(mName) + ':generateContent';
    const resp = UrlFetchApp.fetch(endpoint, {
      method: 'post',
      contentType: 'application/json',
      headers: { 'x-goog-api-key': apiKey },
      payload: JSON.stringify(reqBody),
      muteHttpExceptions: true,
    });
    return { model: mName, status: resp.getResponseCode(), rawText: resp.getContentText() };
  };

  const pauseMs = function(ms) {
    if (typeof Utilities !== 'undefined' && typeof Utilities.sleep === 'function') {
      Utilities.sleep(ms);
    }
  };

  // Try primary model with 1 automatic retry on transient 503/429 overload
  let attempt = callModel(primaryModel);
  if (attempt.status === 503 || attempt.status === 429) {
    pauseMs(1200);
    attempt = callModel(primaryModel);
  }

  // If primary model is still overloaded (503/429) or unavailable (404), query live available Flash models and fall back automatically!
  if (attempt.status === 503 || attempt.status === 429 || attempt.status === 404) {
    const fallbacks = listFallbackFlashModels_(apiKey, primaryModel);
    for (let i = 0; i < fallbacks.length; i++) {
      const alt = callModel(fallbacks[i]);
      if (alt.status >= 200 && alt.status < 300) {
        attempt = alt;
        break;
      }
      if (attempt.status === 404 && alt.status !== 404) {
        attempt = alt;
      }
    }
  }

  const model = attempt.model;
  const status = attempt.status;
  const rawText = attempt.rawText;
  if (status < 200 || status >= 300) {
    let apiErr = '';
    try {
      const errObj = JSON.parse(rawText);
      apiErr = errObj && errObj.error && errObj.error.message ? errObj.error.message : '';
    } catch (e) {}
    if (status === 401 || status === 403) {
      return { ok: false, error: 'Neplatný Gemini API klíč (HTTP ' + status + '). Zkontroluj klíč v menu SpinLab → Nastavit Gemini API klíč.' };
    }
    if (status === 429) {
      return { ok: false, error: 'Dočasně vyčerpán bezplatný limit Gemini API (HTTP 429). Zkus to prosím za chvilku.' };
    }
    if (status === 503) {
      return { ok: false, error: 'Servery Gemini jsou právě krátkodobě přetížené (HTTP 503). Zkus za pár sekund kliknout na „Zkusit znovu“.' };
    }
    if (status === 404) {
      return { ok: false, error: 'Model „' + model + '“ není dostupný (HTTP 404). V Google Tabulce zvol menu SpinLab → Vybrat model Gemini a zadej aktuální model.' + (apiErr ? ' Detail: ' + apiErr : '') };
    }
    return { ok: false, error: 'Chyba Gemini API (HTTP ' + status + ')' + (apiErr ? ': ' + apiErr : '.') };
  }

  let geminiJson;
  try {
    geminiJson = JSON.parse(rawText);
  } catch (e) {
    return { ok: false, error: 'Gemini API nevrátilo platný JSON.' };
  }

  const cand = geminiJson && geminiJson.candidates && geminiJson.candidates[0];
  const parts = cand && cand.content && cand.content.parts ? cand.content.parts : [];
  let textOut = parts.map(function(p) { return p.text || ''; }).join('').trim();
  if (!textOut) {
    return { ok: false, error: 'Gemini vrátilo prázdnou odpověď. Zkus dotaz přeformulovat.' };
  }
  textOut = textOut.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '').trim();

  let parsed;
  try {
    parsed = JSON.parse(textOut);
  } catch (e) {
    return {
      ok: true,
      model: model,
      transcript: '',
      reply: textOut,
      followUpQuestion: '',
      rows: [],
      volnaId: mergedVolna,
    };
  }

  return {
    ok: true,
    model: model,
    transcript: String(parsed.transcript || '').trim(),
    reply: String(parsed.reply || '').trim(),
    followUpQuestion: String(parsed.followUpQuestion || '').trim(),
    rows: sanitizeCoachRows_(parsed.rows),
    volnaId: mergedVolna,
  };
}

function listFallbackFlashModels_(apiKey, excludeModel) {
  try {
    const resp = UrlFetchApp.fetch('https://generativelanguage.googleapis.com/v1beta/models?pageSize=50', {
      method: 'get',
      headers: { 'x-goog-api-key': apiKey },
      muteHttpExceptions: true,
    });
    if (resp.getResponseCode() < 200 || resp.getResponseCode() >= 300) return [];
    const data = JSON.parse(resp.getContentText());
    const models = Array.isArray(data && data.models) ? data.models : [];
    const candidates = [];
    models.forEach(function(m) {
      const name = String(m && m.name || '').replace(/^models\//, '');
      const methods = Array.isArray(m && m.supportedGenerationMethods) ? m.supportedGenerationMethods : [];
      if (!name || name === excludeModel) return;
      if (methods.indexOf('generateContent') === -1) return;
      if (/^gemini-.*flash/i.test(name) && !/image|tts|audio|live|thinking|exp|2\.0/i.test(name)) {
        candidates.push(name);
      }
    });
    // Prefer newer versions first (lexicographic descending works cleanly for gemini-3.x > gemini-2.x)
    candidates.sort().reverse();
    return candidates.slice(0, 3);
  } catch (e) {
    return [];
  }
}

/** @OnlyCurrentDoc
 * SpinLab – hlasové čtení. V projektu smí být pouze jedna kopie.
 * Pokud už používáte úplný Code.gs s touto funkcí, další soubor nepřidávejte.
 * Jen při doplnění staršího skriptu bez hlasového čtení postupujte následovně.
 * Do doPost(e) hned za const body = JSON.parse(raw); vložte řádek
 * if (body && body.action === 'voice_snapshot_v1') return spinlabHlasOdpoved_(body);
 */
const SL_HLAS_POLE = {
 "profil": [
  "Profil",
  "Klíč",
  "Položka",
  "Hodnota"
 ],
 "cile": [
  "Cíle",
  "ID",
  "Priorita",
  "Dlouhodobý_cíl",
  "Související_kódy",
  "Ukazatel_pokroku",
  "Aktivní"
 ],
 "problemy": [
  "Problémy",
  "ID",
  "První_trénink",
  "Datum_vzniku",
  "Kód_tématu",
  "Situace",
  "Stav",
  "Zjištění",
  "Upřesnění",
  "Příčina",
  "Doporučené_cvičení",
  "Ověření",
  "Vývoj",
  "Poslední_změna"
 ],
 "cviceni": [
  "Plány",
  "ID_bloku",
  "Plán",
  "Název_plánu",
  "Pořadí",
  "Cvičení",
  "Kód_tématu",
  "Priorita",
  "Minuty",
  "Rozsah",
  "Pauza",
  "Zadání",
  "Aktivní"
 ],
 "treninky": [
  "Tréninky",
  "ID",
  "Datum",
  "Část_dne",
  "Plán",
  "ID_přípravy",
  "Název",
  "Minuty",
  "Zápasy"
 ],
 "hodnoceni": [
  "Hodnocení",
  "ID",
  "ID_tréninku",
  "Datum",
  "Kód_tématu",
  "Téma",
  "Situace",
  "Známka",
  "Pozorování"
 ],
 "katalog": [
  "Katalog",
  "Kód",
  "Oblast",
  "Téma",
  "Kdy_vybrat",
  "Otázka_k_hodnocení",
  "Aktivní"
 ],
 "priprava": [
  "Příprava",
  "ID",
  "Datum",
  "Část_dne",
  "Stav",
  "Název",
  "ID_bloků",
  "Minuty",
  "Kód_tématu",
  "Vazba_problém",
  "ID_tréninku"
 ]
};
const SL_HLAS_PROFIL = ["styl","drevo","fh_potah","bh_potah","zasada","pohyb","bezpecnost"];
const SL_HLAS = 'SPINLAB_VOICE_1_';

function spinlabHlasNacti_() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  if (!ss) throw Error('Spusťte z projektu vázaného na tabulku SpinLab.');
  const tz = ss.getSpreadsheetTimeZone();
  const data = {};
  const utc = new Date().toISOString();
  for (const [area, [name,...fields]] of Object.entries(SL_HLAS_POLE)) {
    const sheet = ss.getSheetByName(name);
    if (!sheet || !sheet.getLastRow()) throw Error('Chybí list nebo záhlaví ' + name);
    const n = sheet.getLastRow(), w = sheet.getLastColumn();
    if (w > 150 || n*w > 400000) throw Error('Příliš velký list ' + name);
    const rows = sheet.getRange(1,1,n,w).getValues();
    const header = rows.shift().map(x=>String(x).trim());
    const ix = fields.map(f=>{
      const i = header.indexOf(f);
      if (i<0 || header.lastIndexOf(f)!==i) throw Error('Zkontrolujte sloupec '+name+' / '+f);
      return i;
    });
    data[area] = [];
    for (const row of rows) {
      const id = String(row[ix[0]] ?? '').trim();
      if (!id || (area==='profil' && !SL_HLAS_PROFIL.includes(id))) continue;
      const item = {};
      fields.forEach((f,i)=>{
        const value = row[ix[i]];
        const v = value instanceof Date ? Utilities.formatDate(value,tz,'yyyy-MM-dd') : String(value == null ? '' : value).trim();
        if (v.length>4000) throw Error('Příliš dlouhé pole '+name+' / '+f);
        if (v) item[f] = v;
      });
      data[area].push(item);
    }
  }
  const json = JSON.stringify({format:'spinlab-1',utc,data});
  if (Utilities.newBlob(json).getBytes().length > 1500000) throw Error('Deník je příliš velký pro hlasový přehled.');
  return json;
}
function spinlabHlasUloz_(p) {
  if (typeof restoreRows_ === 'function' && API_CAPABILITIES.atomicRows) restoreRows_(SpreadsheetApp.getActiveSpreadsheet());
  const json = spinlabHlasNacti_();
  const packed = Utilities.base64Encode(Utilities.gzip(Utilities.newBlob(json,'application/json','data.json')).getBytes());
  if (packed.length > 200000) throw Error('Překročena velikost hlasového přehledu.');
  const slot = p.getProperty(SL_HLAS+'active')==='a'?'b':'a';
  const prefix = SL_HLAS+slot;
  const parts = [];
  for (let i=0; i<packed.length; i+=8000) parts.push(packed.slice(i,i+8000));
  // Vyhraď místo i pro příští obnovu. Aktivní verzi ponech až do přepnutí.
  const props = p.getProperties();
  let activeBytes = 0, otherBytes = 0;
  for (const [k,v] of Object.entries(props)) {
    const m = k.startsWith(SL_HLAS) && /^([ab])(\d+)$/.exec(k.slice(SL_HLAS.length));
    if (!m) otherBytes += Utilities.newBlob(k+v).getBytes().length;
    else if (m[1] !== slot) activeBytes += v.length;
    else if (Number(m[2]) >= parts.length) p.deleteProperty(k);
  }
  if (otherBytes + packed.length + Math.max(activeBytes, packed.length) + 8000 > 500000)
    throw Error('Nedostatek místa pro bezpečnou obnovu hlasového přehledu.');
  const batch = {};
  parts.forEach((s,i)=>batch[prefix+i]=s);
  batch[prefix+'N'] = String(parts.length);
  p.setProperties(batch,false);
  p.setProperty(SL_HLAS+'active',slot);
}
function spinlabHlasZamek_(fn) {
  const lock=LockService.getScriptLock();
  try {lock.waitLock(12000);} catch(e) {throw Error('voice_busy');}
  try {return fn(PropertiesService.getUserProperties());}
  finally {lock.releaseLock();}
}
function spinlabHlasObnovit() {
  spinlabHlasZamek_(p=>{
    if (p.getProperty(SL_HLAS+'key')) spinlabHlasUloz_(p);
  });
}
function spinlabHlasSpoustece_() {
  return ScriptApp.getProjectTriggers().filter(t=>t.getHandlerFunction()==='spinlabHlasObnovit');
}
function spinlabHlasZapnout() {
  const key = spinlabHlasZamek_(p=>{
    spinlabHlasUloz_(p);
    const triggers=spinlabHlasSpoustece_();
    if (!triggers.length) ScriptApp.newTrigger('spinlabHlasObnovit').timeBased().everyMinutes(5).create();
    triggers.slice(1).forEach(t=>ScriptApp.deleteTrigger(t));
    const k=p.getProperty(SL_HLAS+'key') || (Utilities.getUuid()+Utilities.getUuid()).replace(/-/g,'');
    p.setProperty(SL_HLAS+'key',k);
    return k;
  });
  const html=HtmlService.createHtmlOutput('<p>Klíč pouze pro čtení deníku. Zkopírujte ho do soukromé stránky SpinLab. Neposílejte ho do chatu.</p><input readonly style="width:97%" onclick="this.select()" value="'+key+'">').setHeight(145);
  SpreadsheetApp.getUi().showModalDialog(html,'SpinLab · hlasové čtení');
}
function spinlabHlasVypnout() {
  spinlabHlasZamek_(p=>{
    p.deleteProperty(SL_HLAS+'key');
    p.getKeys().filter(k=>k.startsWith(SL_HLAS)).forEach(k=>p.deleteProperty(k));
    spinlabHlasSpoustece_().forEach(t=>ScriptApp.deleteTrigger(t));
  });
}
function spinlabHlasOdpoved_(body) {
  const fail=(error='voice_unavailable')=>jsonOut_({ok:false,error});
  if (typeof body.voiceKey!=='string' || !/^[0-9a-f]{64}$/.test(body.voiceKey)) return fail();
  let authenticated=false;
  try {
    const valid=p=>safeEqual_(body.voiceKey,p.getProperty(SL_HLAS+'key') || '');
    if (!valid(PropertiesService.getUserProperties())) return fail();
    authenticated=true;
    const raw=spinlabHlasZamek_(p=>{
      if (!valid(p)) return null;
      const slot=p.getProperty(SL_HLAS+'active');
      const prefix=SL_HLAS+slot, n=Number(p.getProperty(prefix+'N'));
      if ((slot!=='a' && slot!=='b') || !Number.isInteger(n) || n<1 || n>25) return '';
      let b64='';
      for(let i=0;i<n;i++) {
        const chunk=p.getProperty(prefix+i);
        if(!chunk) return '';
        b64+=chunk;
      }
      return b64;
    });
    if(raw===null) return fail();
    if(!raw) return fail('voice_storage');
    const blob=Utilities.newBlob(Utilities.base64Decode(raw),'application/x-gzip','data.json.gz');
    return ContentService.createTextOutput(Utilities.ungzip(blob).getDataAsString('UTF-8')).setMimeType(ContentService.MimeType.JSON);
  } catch(e) {
    if(!authenticated) return fail();
    return fail(e.message==='voice_busy'?'voice_busy':'voice_storage');
  }
}
