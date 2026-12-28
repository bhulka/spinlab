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
  refreshStatistiky_(SpreadsheetApp.getActiveSpreadsheet());
  Logger.log('SpinLab tajný klíč: ' + token);
  return token;
}

function zobrazitTajnyKlic() {
  const token = inicializujSpinLab();
  SpreadsheetApp.getUi().alert(
    'SpinLab tajný klíč',
    'Zkopíruj tento klíč do Nastavení v aplikaci SpinLab:\n\n' + token,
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
    const action = body.action || 'ping';

    if (action === 'ping') {
      const inbox = readInbox_(ss);
      return jsonOut_({
        ok: true,
        version: API_VERSION,
        sheetName: ss.getName(),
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

function readSheetObjects_(ss, sheetName, expectedHeaders) {
  const ws = ss.getSheetByName(sheetName);
  if (!ws) return [];
  const lastRow = ws.getLastRow();
  if (lastRow < 2) return [];
  const tz = ss.getSpreadsheetTimeZone();
  const cols = expectedHeaders.length;
  const values = ws.getRange(2, 1, lastRow - 1, cols).getValues();
  const out = [];
  for (let i = 0; i < values.length; i++) {
    const row = values[i];
    if (row.every(c => c === '' || c === null || c === undefined)) continue;
    const obj = {};
    for (let c = 0; c < cols; c++) {
      obj[expectedHeaders[c]] = formatCell_(row[c], tz);
    }
    out.push(obj);
  }
  return out;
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

function makeFingerprint_(cells) {
  return [cells[0] || '', cells[1] || '', cells[2] || '', cells[4] || ''].join('|');
}

function handlePull_(ss) {
  return {
    ok: true,
    version: API_VERSION,
    revision: getRevision_(),
    sheetName: ss.getName(),
    data: {
      profil: readSheetObjects_(ss, SHEETS.profil, HEADERS.profil),
      cile: readSheetObjects_(ss, SHEETS.cile, HEADERS.cile),
      katalog: readSheetObjects_(ss, SHEETS.katalog, HEADERS.katalog),
      plany: readSheetObjects_(ss, SHEETS.plany, HEADERS.plany),
      priprava: readSheetObjects_(ss, SHEETS.priprava, HEADERS.priprava),
      treninky: readSheetObjects_(ss, SHEETS.treninky, HEADERS.treninky),
      hodnoceni: readSheetObjects_(ss, SHEETS.hodnoceni, HEADERS.hodnoceni),
      problemy: readSheetObjects_(ss, SHEETS.problemy, HEADERS.problemy),
    },
    inbox: readInbox_(ss),
    volnaId: computeVolnaId_(ss),
  };
}

function handlePush_(ss, body) {
  const curRev = getRevision_();
  if (!body.force && body.baseRevision && Number(body.baseRevision) !== curRev) {
    return {
      ok: false,
      conflict: true,
      currentRevision: curRev,
      error: 'Tabulka byla mezitím změněna (revize ' + curRev + '). Nejprve načti aktuální stav.',
    };
  }
  writeCanonicalData_(ss, body.data || {});
  refreshStatistiky_(ss);
  const nextRev = bumpRevision_();
  return {
    ok: true,
    revision: nextRev,
    volnaId: computeVolnaId_(ss),
    inbox: readInbox_(ss),
  };
}

function handleCommitInbox_(ss, body) {
  const curRev = getRevision_();
  if (!body.force && body.baseRevision && Number(body.baseRevision) !== curRev) {
    return {
      ok: false,
      conflict: true,
      currentRevision: curRev,
      error: 'Tabulka byla mezitím změněna (revize ' + curRev + '). Načti data znovu před uložením kontroly.',
    };
  }

  if (body.data) {
    writeCanonicalData_(ss, body.data);
  }

  const wsNew = ss.getSheetByName(SHEETS.nove);
  const wsArch = ss.getSheetByName(SHEETS.archiv);
  const tz = ss.getSpreadsheetTimeZone();
  const nowStr = Utilities.formatDate(new Date(), tz, 'yyyy-MM-dd HH:mm');

  // 1. Mark held rows (column S = 19)
  const holdRows = Array.isArray(body.holdRows) ? body.holdRows : [];
  holdRows.forEach(h => {
    const r = Number(h.rowNumber);
    if (!wsNew || !r || r < 2 || r > wsNew.getLastRow()) return;
    const currentCells = wsNew.getRange(r, 1, 1, HEADERS.nove.length).getValues()[0].map(c => formatCell_(c, tz));
    if (!h.fingerprint || makeFingerprint_(currentCells) === h.fingerprint) {
      wsNew.getRange(r, HEADERS.nove.length).setValue(h.statusText || 'Ke kontrole');
    }
  });

  // 2. Archive processed/rejected rows bottom-up with fingerprint guard
  const archiveRows = (Array.isArray(body.archiveRows) ? body.archiveRows : [])
    .slice()
    .sort((a, b) => Number(b.rowNumber) - Number(a.rowNumber));

  const archived = [];
  const skipped = [];

  archiveRows.forEach(item => {
    const r = Number(item.rowNumber);
    if (!wsNew || !r || r < 2 || r > wsNew.getLastRow()) {
      skipped.push(r);
      return;
    }
    const raw = wsNew.getRange(r, 1, 1, HEADERS.nove.length).getValues()[0];
    const cells = raw.map(c => formatCell_(c, tz));
    if (item.fingerprint && makeFingerprint_(cells) !== item.fingerprint) {
      skipped.push(r);
      return;
    }
    const archRow = cells.slice(0, 18).concat([
      item.result || 'Převzato automaticky',
      item.reason || '',
      nowStr,
    ]);
    archived.unshift(archRow);
    wsNew.deleteRow(r);
  });

  if (wsArch && archived.length) {
    const startRow = Math.max(2, wsArch.getLastRow() + 1);
    wsArch.getRange(startRow, 1, archived.length, HEADERS.archiv.length).setValues(archived);
  }

  refreshStatistiky_(ss);
  const nextRev = bumpRevision_();
  return {
    ok: true,
    revision: nextRev,
    archivedCount: archived.length,
    skippedRows: skipped,
    volnaId: computeVolnaId_(ss),
    inbox: readInbox_(ss),
  };
}

function writeCanonicalData_(ss, data) {
  if (Array.isArray(data.profil)) writeTable_(ss, SHEETS.profil, HEADERS.profil, data.profil);
  if (Array.isArray(data.cile)) writeTable_(ss, SHEETS.cile, HEADERS.cile, data.cile);
  if (Array.isArray(data.katalog)) writeTable_(ss, SHEETS.katalog, HEADERS.katalog, data.katalog);
  if (Array.isArray(data.plany)) writeTable_(ss, SHEETS.plany, HEADERS.plany, data.plany);
  if (Array.isArray(data.priprava)) writeTable_(ss, SHEETS.priprava, HEADERS.priprava, data.priprava);
  if (Array.isArray(data.treninky)) writeTable_(ss, SHEETS.treninky, HEADERS.treninky, data.treninky, { percentCol: 8 });
  if (Array.isArray(data.hodnoceni)) writeTable_(ss, SHEETS.hodnoceni, HEADERS.hodnoceni, data.hodnoceni, { topicLookupCol: 5 });
  if (Array.isArray(data.problemy)) writeTable_(ss, SHEETS.problemy, HEADERS.problemy, data.problemy);
}

function writeTable_(ss, sheetName, headers, records, opts) {
  opts = opts || {};
  let ws = ss.getSheetByName(sheetName);
  if (!ws) {
    ws = ss.insertSheet(sheetName);
    ws.getRange(1, 1, 1, headers.length).setValues([headers]);
  }
  const lastRow = ws.getLastRow();
  if (lastRow > 1) {
    ws.getRange(2, 1, lastRow - 1, Math.max(headers.length, ws.getLastColumn())).clearContent();
  }
  if (!records.length) return;

  const matrix = records.map((rec, idx) => {
    const rowNum = idx + 2;
    return headers.map((h, colIdx) => {
      if (opts.topicLookupCol && colIdx + 1 === opts.topicLookupCol) {
        return '=IF(D' + rowNum + '="","",IFERROR(VLOOKUP(D' + rowNum + ',\'Katalog\'!$A$2:$C$300,3,FALSE),D' + rowNum + '))';
      }
      let v = rec[h];
      if (v === null || v === undefined) return '';
      if (opts.percentCol && colIdx + 1 === opts.percentCol && v !== '') {
        const num = Number(String(v).replace('%', '').replace(',', '.'));
        if (!isNaN(num)) return num > 1 ? num / 100 : num;
      }
      return v;
    });
  });

  const range = ws.getRange(2, 1, matrix.length, headers.length);
  range.setValues(matrix);
  if (opts.percentCol) {
    ws.getRange(2, opts.percentCol, matrix.length, 1).setNumberFormat('0%');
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
