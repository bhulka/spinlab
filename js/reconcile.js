import {
  PARTS_OF_DAY,
  PROBLEM_STATUSES,
  fmt,
  normalize,
  nowStamp,
  parseDateString,
  parsePercent,
} from './utils.js';
import { allocateId, buildRowDeltaOps, hashSheetRecord, sortStateCollections, stateToSheetPayload } from './state.js';

export function snapshotRecordHash(typ, rec) {
  if (!rec) return null;
  const dummy = { profile: [], goals: [], topics: [], blocks: [], customPlans: [], prepared: [], trainings: [], ratings: [], problems: [] };
  if (typ === 'Trénink') {
    dummy.trainings = [rec];
    return hashSheetRecord('treninky', stateToSheetPayload(dummy).treninky[0]);
  }
  if (typ === 'Hodnocení') {
    dummy.ratings = [rec];
    return hashSheetRecord('hodnoceni', stateToSheetPayload(dummy).hodnoceni[0]);
  }
  if (typ === 'Problém') {
    dummy.problems = [rec];
    return hashSheetRecord('problemy', stateToSheetPayload(dummy).problemy[0]);
  }
  if (typ === 'Plán') {
    dummy.prepared = [rec];
    return hashSheetRecord('priprava', stateToSheetPayload(dummy).priprava[0]);
  }
  return null;
}

const TYPE_TO_SHEET_KEY = {
  Plán: 'priprava',
  Trénink: 'treninky',
  Hodnocení: 'hodnoceni',
  Problém: 'problemy',
};

export const INBOX_HEADERS = [
  'Akce', 'Typ', 'ID', 'ID_vazby', 'Datum', 'Část_dne',
  'Minuty', 'Pro_sparinga', 'Zápasy', 'Kód_tématu', 'Situace', 'Známka',
  'ID_bloků', 'Poznámka', 'Upřesnění', 'Příčina', 'Ověření', 'Stav_problému',
  'Stav_zpracování',
];

const ID_PATTERNS = {
  Plán: /^P\d{4}$/,
  Trénink: /^TR\d{4}$/,
  Hodnocení: /^H\d{4}$/,
  Problém: /^PR\d{4}$/,
};

const TYPE_ORDER = { Plán: 1, Trénink: 2, Hodnocení: 3, Problém: 4 };

function batchSortRank(row) {
  // Independent plans (no PRxxxx dependency) go first so trainings referencing Pxxxx work;
  // Plans depending on a problem (ID_vazby = PRxxxx) go AFTER Problém so same-batch TR -> PR -> P succeeds!
  if (row.Typ === 'Plán' && /^PR\d{4}$/i.test(row.ID_vazby || '')) return 5;
  return TYPE_ORDER[row.Typ] || 9;
}

export function parseTsvInbox(raw) {
  const lines = String(raw || '')
    .replace(/\r/g, '')
    .split('\n')
    .filter(line => line.trim() !== '');
  if (!lines.length) throw new Error('Vlož alespoň jeden řádek z listu Nové_záznamy.');

  const rows = [];
  let rowIndex = 2;
  for (const line of lines) {
    const cells = line.split('\t').map(c => c.trim());
    // Skip header line
    if (cells[0] === 'Akce' && cells[1] === 'Typ') continue;
    // Detect legacy v1 pilot format (Typ, ID, Datum...) and give a clear message
    if (['Plán', 'Trénink', 'Téma', 'Problém'].includes(cells[0]) && !['Nový', 'Oprava'].includes(cells[0])) {
      throw new Error('To vypadá na formát ze starého pilotu v1 (chybí sloupec Akce). Použij sešit SpinLab v2 se sloupci A–S (Akce | Typ | ID | ID_vazby…).');
    }
    while (cells.length < INBOX_HEADERS.length) cells.push('');
    const obj = {
      rowNumber: rowIndex++,
      cells,
      fingerprint: cells.slice(0, 18).map(c => String(c ?? '').trim()).join('\u001f'),
      fromTsv: true,
    };
    INBOX_HEADERS.forEach((h, i) => { obj[h] = cells[i] || ''; });
    rows.push(obj);
  }
  if (!rows.length) throw new Error('Nebyly nalezeny žádné datové řádky (jen záhlaví).');
  return rows;
}

function normalizeRow(raw) {
  const r = { ...raw };
  for (const h of INBOX_HEADERS) {
    r[h] = String(raw[h] ?? '').trim();
  }
  const akceNorm = normalize(r.Akce);
  if (akceNorm === 'novy') r.Akce = 'Nový';
  else if (akceNorm === 'oprava') r.Akce = 'Oprava';

  const typNorm = normalize(r.Typ);
  if (typNorm === 'plan') r.Typ = 'Plán';
  else if (typNorm === 'trenink') r.Typ = 'Trénink';
  else if (typNorm === 'hodnoceni' || typNorm === 'tema') r.Typ = 'Hodnocení';
  else if (typNorm === 'problem') r.Typ = 'Problém';

  r.ID = String(r.ID || '').trim().toUpperCase();
  r.ID_vazby = String(r.ID_vazby || '').trim().toUpperCase();
  r.Kód_tématu = String(r.Kód_tématu || '').trim().toUpperCase();

  const partMatch = PARTS_OF_DAY.find(p => normalize(p) === normalize(r.Část_dne));
  if (partMatch) r.Část_dne = partMatch;

  const sitNorm = normalize(r.Situace);
  if (sitNorm === 'cviceni') r.Situace = 'Cvičení';
  else if (sitNorm === 'zapas') r.Situace = 'Zápas';

  const zapNorm = normalize(r.Zápasy);
  if (zapNorm === 'ano') r.Zápasy = 'Ano';
  else if (zapNorm === 'ne') r.Zápasy = 'Ne';

  const stMatch = PROBLEM_STATUSES.find(st => normalize(st) === normalize(r.Stav_problému));
  if (stMatch) r.Stav_problému = stMatch;

  return r;
}

function splitList(str) {
  return String(str || '').split(/[,;]+/).map(x => x.trim().toUpperCase()).filter(Boolean);
}

function topicName(state, code) {
  const t = state.topics.find(x => x.code === code);
  return t ? t.name : code || 'Obecné téma';
}

function trainingLabel(state, trId) {
  const tr = state.trainings.find(x => x.id === trId);
  if (!tr) return trId || 'neznámý trénink';
  return `${fmt(tr.date, { day: 'numeric', month: 'numeric', year: 'numeric' })}${tr.partOfDay ? ` · ${tr.partOfDay}` : ''} (${tr.id})`;
}

function isUnknownCause(v) {
  const n = normalize(v);
  return !n || n === 'zatim neznama' || n === 'neznama' || n === 'neurcena';
}

/**
 * Reconciles incoming rows from `Nové_záznamy` using the "Opatrnější poloautomat" policy:
 * - Clean `Nový` rows (valid schema, valid links, no duplicate suspicion, not closing a problem) -> autoAccepted.
 * - Any `Oprava` overwriting an existing non-empty field -> needsReview (with before/after diff).
 * - Any attempt to set a Problem to `Vyřešený` -> ALWAYS needsReview.
 * - Any duplicate suspicion, missing link, unknown code, format error, or contradiction -> needsReview.
 *
 * Pure function: returns { nextState, autoAccepted, needsReview, archiveRows, holdRows }.
 */
export function reconcileInbox(currentState, rawRows, opts = {}) {
  const { invalidRowKeys = null, forceReviewReason = '' } = opts || {};
  const nextState = structuredClone(currentState);
  const autoAccepted = [];
  const needsReview = [];
  const archiveRows = [];
  const holdRows = [];

  const topicCodes = new Set(nextState.topics.map(t => t.code.toUpperCase()));
  const blockIds = new Set(nextState.blocks.map(b => b.id.toUpperCase()));

  // Sort batch so independent Plán & Trénink run before Hodnocení & Problém, and problem-linked Plán runs after Problém
  const indexed = (rawRows || []).map((raw, idx) => ({ raw, idx, row: normalizeRow(raw) }));
  indexed.sort((a, b) =>
    (a.row.Akce === 'Oprava' ? 1 : 0) - (b.row.Akce === 'Oprava' ? 1 : 0) ||
    batchSortRank(a.row) - batchSortRank(b.row) ||
    a.idx - b.idx
  );

  const stamp = nowStamp();
  // Track parent IDs from this batch that were held in needsReview (e.g. colliding Nový TR0007)
  // so dependent Hodnocení/Problém/Plán rows in the same batch are NEVER silently attached to an unrelated existing row!
  const heldParentIds = new Set();

  for (const { raw, row } of indexed) {
    const source = raw.fromTsv ? 'TSV' : 'Nové_záznamy';
    const issues = [];
    const warnings = [];

    if (!['Nový', 'Oprava'].includes(row.Akce)) {
      issues.push(`Neplatná akce „${raw.Akce || '(prázdné)'}“. Musí být Nový nebo Oprava.`);
    }
    if (!['Plán', 'Trénink', 'Hodnocení', 'Problém'].includes(row.Typ)) {
      issues.push(`Neplatný typ záznamu „${raw.Typ || '(prázdné)'}“.`);
    }
    if (row.Typ && ID_PATTERNS[row.Typ] && !ID_PATTERNS[row.Typ].test(row.ID)) {
      issues.push(`ID „${row.ID || '(chybí)'}“ neodpovídá formátu pro ${row.Typ}.`);
    }

    const parsedDate = parseDateString(row.Datum);
    if (row.Datum && parsedDate === null) {
      issues.push(`Neplatné datum „${row.Datum}“. Očekává se YYYY-MM-DD.`);
    }
    if (row.Kód_tématu && !topicCodes.has(row.Kód_tématu)) {
      issues.push(`Neznámý kód tématu „${row.Kód_tématu}“ (není v Katalogu).`);
    }
    if (row.Situace && !['Cvičení', 'Zápas'].includes(row.Situace)) {
      issues.push(`Neplatná situace „${row.Situace}“.`);
    }
    if (row.Známka !== '' && !/^[1-5]$/.test(String(row.Známka))) {
      issues.push(`Známka „${row.Známka}“ musí být číslo 1 až 5.`);
    }
    if (row.Zápasy && !['Ano', 'Ne'].includes(row.Zápasy)) {
      issues.push(`Hodnota Zápasy „${row.Zápasy}“ musí být Ano nebo Ne.`);
    }
    const share = parsePercent(row.Pro_sparinga);
    if (row.Pro_sparinga !== '' && Number.isNaN(share)) {
      issues.push(`Neplatný podíl pro sparinga „${row.Pro_sparinga}“.`);
    }
    if (row.Část_dne && !PARTS_OF_DAY.includes(row.Část_dne)) {
      issues.push(`Neplatná část dne „${row.Část_dne}“.`);
    }

    const parsedBlocks = splitList(row.ID_bloků);
    const unknownBlocks = parsedBlocks.filter(id => !blockIds.has(id));
    if (unknownBlocks.length) {
      issues.push(`Neznámé ID bloku: ${unknownBlocks.join(', ')}.`);
    }

    const minutesNum = row.Minuty === '' ? '' : Number(row.Minuty);
    if (row.Minuty !== '' && (!Number.isInteger(minutesNum) || minutesNum < 1 || minutesNum > 1440)) {
      issues.push(`Neplatný počet minut „${row.Minuty}“ (povoleno 1 až 1440).`);
    }

    // If base validation failed, stop right here for manual review
    if (issues.length) {
      if (row.Akce === 'Nový' && row.ID && ['Trénink', 'Problém', 'Plán'].includes(row.Typ)) {
        heldParentIds.add(row.ID);
      }
      needsReview.push(makeReviewItem(raw, row, {
        kind: 'error',
        title: `${row.Typ || 'Záznam'} ${row.ID || ''}`.trim(),
        reasons: issues,
        diffs: [],
      }));
      holdRows.push({ rowNumber: raw.rowNumber, fingerprint: raw.fingerprint, statusText: 'Ke kontrole' });
      continue;
    }

    // Never archive or apply an Oprava targeting a row that currently has an invalid cell in Google Sheets!
    const targetSheetKey = TYPE_TO_SHEET_KEY[row.Typ] && row.ID ? `${TYPE_TO_SHEET_KEY[row.Typ]}:${row.ID}` : '';
    if (row.Akce === 'Oprava' && targetSheetKey && invalidRowKeys && invalidRowKeys.has(targetSheetKey)) {
      needsReview.push(makeReviewItem(raw, row, {
        kind: 'error',
        blockedByInvalidRow: true,
        title: `Oprava · ${row.Typ} ${row.ID}`,
        reasons: [`Cílový záznam ${row.ID} má v Google Tabulce neplatnou buňku — nejprve ji oprav v Tabulce, poté se tento návrh převezme.`],
        diffs: [],
      }));
      holdRows.push({ rowNumber: raw.rowNumber, fingerprint: raw.fingerprint, statusText: 'Ke kontrole' });
      continue;
    }

    const rawStatus = String(raw.Stav_zpracování || '').trim();
    const parentRejected = Boolean(rawStatus.startsWith('Rodič zamítnut'));

    // Route by Typ + Akce
    if (row.Typ === 'Trénink') {
      const existing = nextState.trainings.find(t => t.id === row.ID);
      if (row.Akce === 'Nový') {
        if (existing) issues.push(`Trénink s ID ${row.ID} už v historii existuje (duplicita ID).`);
        if (!parsedDate) issues.push('Novému tréninku chybí datum.');
        if (minutesNum === '') issues.push('Novému tréninku chybí délka v minutách.');

        // Duplicate check: same date AND (same partOfDay OR either side missing partOfDay)
        if (parsedDate) {
          const sameDayDup = nextState.trainings.find(t =>
            t.id !== row.ID &&
            t.date === parsedDate &&
            (!t.partOfDay || !row.Část_dne || t.partOfDay === row.Část_dne)
          );
          if (sameDayDup) {
            issues.push(
              `Podezření na duplicitu: pro ${fmt(parsedDate)} už existuje trénink ${sameDayDup.id}` +
              (sameDayDup.partOfDay ? ` (${sameDayDup.partOfDay})` : ' (bez určené části dne)') + '.'
            );
          }
        }
        if (row.ID_vazby && !nextState.prepared.some(p => p.id === row.ID_vazby)) {
          warnings.push(`Odkazovaná příprava ${row.ID_vazby} nebyla nalezena.`);
        }

        const record = {
          id: row.ID,
          date: parsedDate,
          partOfDay: row.Část_dne || '',
          plan: parsedBlocks[0] ? parsedBlocks[0].split('-')[0] : '',
          prepId: row.ID_vazby || '',
          name: `Trénink${row.Část_dne ? ` · ${row.Část_dne}` : ''}`,
          minutes: minutesNum || 0,
          share: share === '' ? '' : share,
          matches: row.Zápasy || '',
          partner: '',
          notes: row.Poznámka || '',
          played: [],
          counts: [],
          source,
          updatedAt: stamp,
        };

        if (forceReviewReason && !issues.length && !warnings.length) {
          warnings.push(forceReviewReason);
        }

        if (issues.length || warnings.length) {
          heldParentIds.add(row.ID);
          needsReview.push(makeReviewItem(raw, row, {
            kind: existing ? 'duplicate' : 'warning',
            title: `Nový trénink ${row.ID} · ${parsedDate || '?'}`,
            targetSummary: existing ? `Existující ${trainingLabel(nextState, existing.id)}` : '',
            reasons: [...issues, ...warnings],
            proposed: record,
            diffs: [],
          }));
          holdRows.push({ rowNumber: raw.rowNumber, fingerprint: raw.fingerprint, statusText: 'Ke kontrole' });
        } else {
          nextState.trainings.push(record);
          if (record.prepId) {
            const pr = nextState.prepared.find(p => p.id === record.prepId);
            if (pr) { pr.status = 'Odehraný'; pr.trainingId = record.id; pr.updatedAt = stamp; }
          }
          autoAccepted.push({
            id: record.id,
            typ: 'Trénink',
            akce: 'Nový',
            summary: `${record.id} · ${fmt(record.date)}${record.partOfDay ? ` (${record.partOfDay})` : ''}, ${record.minutes} min`,
          });
          archiveRows.push({ rowNumber: raw.rowNumber, fingerprint: raw.fingerprint, result: 'Převzato automaticky', reason: '' });
        }
      } else {
        // Akce === 'Oprava' for Trénink
        if (!existing) {
          needsReview.push(makeReviewItem(raw, row, {
            kind: 'error',
            title: `Oprava tréninku ${row.ID}`,
            reasons: [`Trénink ${row.ID} nebyl v historii nalezen.`],
            diffs: [],
          }));
          holdRows.push({ rowNumber: raw.rowNumber, fingerprint: raw.fingerprint, statusText: 'Ke kontrole' });
          continue;
        }
        const diffs = computeDiffs(existing, [
          ['date', 'Datum', parsedDate || ''],
          ['partOfDay', 'Část dne', row.Část_dne],
          ['minutes', 'Minuty', minutesNum],
          ['share', 'Pro sparinga (%)', share],
          ['matches', 'Zápasy', row.Zápasy],
          ['notes', 'Poznámka', row.Poznámka],
        ]);
        const overwrites = diffs.some(d => d.overwrites);
        if (!diffs.length) {
          archiveRows.push({ rowNumber: raw.rowNumber, fingerprint: raw.fingerprint, result: 'Převzato automaticky', reason: 'Bez změny (shodné hodnoty)' });
        } else if (overwrites || forceReviewReason) {
          needsReview.push(makeReviewItem(raw, row, {
            kind: 'overwrite',
            title: `Oprava tréninku ${existing.id}`,
            targetSummary: trainingLabel(nextState, existing.id),
            expectedRowHash: snapshotRecordHash('Trénink', existing),
            reasons: overwrites
              ? ['Oprava přepisuje již uložený údaj (opatrnější poloautomat vyžaduje potvrzení).']
              : [forceReviewReason],
            diffs,
          }));
          holdRows.push({ rowNumber: raw.rowNumber, fingerprint: raw.fingerprint, statusText: 'Ke kontrole' });
        } else {
          applyDiffsToObject(existing, diffs, stamp);
          autoAccepted.push({
            id: existing.id,
            typ: 'Trénink',
            akce: 'Oprava',
            summary: `Doplněn ${existing.id} (${diffs.map(d => d.label).join(', ')})`,
          });
          archiveRows.push({ rowNumber: raw.rowNumber, fingerprint: raw.fingerprint, result: 'Převzato automaticky', reason: 'Doplnění prázdných polí' });
        }
      }
      continue;
    }

    if (row.Typ === 'Hodnocení') {
      const existing = nextState.ratings.find(h => h.id === row.ID);
      if (row.Akce === 'Nový') {
        if (existing) issues.push(`Hodnocení ${row.ID} už existuje.`);
        if (!row.ID_vazby) {
          issues.push('Hodnocení musí mít vyplněné ID_vazby (ID tréninku TRxxxx).');
        }
        const parentHeld = Boolean(row.ID_vazby && heldParentIds.has(row.ID_vazby));
        const orphanedParentWait = Boolean(row.ID_vazby && !parentHeld && rawStatus === `Čeká na ${row.ID_vazby}`);
        if (parentHeld) {
          issues.push(`Navázaný trénink ${row.ID_vazby} z téže dávky je v konfliktu a čeká na kontrolu — hodnocení nelze přiřadit k jinému tréninku.`);
        } else if (parentRejected) {
          issues.push(`Původní navázaný trénink ${row.ID_vazby} byl zamítnut — hodnocení nebylo automaticky přiřazeno k jinému tréninku.`);
        } else if (orphanedParentWait) {
          issues.push(`Hodnocení původně čekalo na konfliktní trénink ${row.ID_vazby}, který už není v Nové_záznamy — ověř ručně, ke kterému tréninku patří.`);
        }
        const parentBlocked = parentHeld || parentRejected || orphanedParentWait;
        const parentTr = !parentBlocked ? nextState.trainings.find(t => t.id === row.ID_vazby) : null;
        if (row.ID_vazby && !parentBlocked && !parentTr) {
          issues.push(`Navázaný trénink ${row.ID_vazby} neexistuje (nebo čeká na kontrolu).`);
        }
        if (parentTr && parsedDate && parentTr.date && parsedDate !== parentTr.date) {
          issues.push(`Datum hodnocení (${parsedDate}) nesouhlasí s datem tréninku ${parentTr.id} (${parentTr.date}).`);
        }
        if (parentTr && parentTr.matches === 'Ne' && row.Situace === 'Zápas') {
          issues.push(`Trénink ${parentTr.id} má Zápasy = Ne, ale hodnocení má situaci Zápas.`);
        }
        const effectiveDate = parsedDate || parentTr?.date || '';
        const dupRating = parentTr && row.Kód_tématu
          ? nextState.ratings.find(h =>
              h.trainingId === parentTr.id &&
              h.topicCode === row.Kód_tématu &&
              h.context === (row.Situace || '')
            )
          : null;
        if (dupRating) {
          issues.push(`Trénink ${parentTr.id} už obsahuje hodnocení ${dupRating.id} pro ${row.Kód_tématu} (${row.Situace || 'bez rozlišení'}).`);
        }

        const record = {
          id: row.ID,
          trainingId: row.ID_vazby,
          date: effectiveDate,
          topicCode: row.Kód_tématu || '',
          context: row.Situace || '',
          grade: row.Známka === '' ? '' : Number(row.Známka),
          serveLength: '',
          rubber: '',
          receiveKind: '',
          note: row.Poznámka || '',
          source,
          updatedAt: stamp,
        };

        if (forceReviewReason && !issues.length) {
          issues.push(forceReviewReason);
        }

        if (issues.length) {
          const holdStatus = parentHeld
            ? `Čeká na ${row.ID_vazby}`
            : (parentRejected || orphanedParentWait)
              ? rawStatus
              : 'Ke kontrole';
          needsReview.push(makeReviewItem(raw, row, {
            kind: dupRating || existing ? 'duplicate' : 'error',
            title: `Nové hodnocení ${row.ID} · ${topicName(nextState, row.Kód_tématu)}`,
            targetSummary: parentTr ? trainingLabel(nextState, parentTr.id) : row.ID_vazby,
            blockedByParent: parentHeld ? row.ID_vazby : null,
            parentRejected: parentRejected ? row.ID_vazby : null,
            reasons: issues,
            proposed: record,
            diffs: [],
          }));
          holdRows.push({ rowNumber: raw.rowNumber, fingerprint: raw.fingerprint, statusText: holdStatus });
        } else {
          nextState.ratings.push(record);
          if (parentTr && record.context === 'Zápas' && !parentTr.matches) {
            parentTr.matches = 'Ano';
          }
          autoAccepted.push({
            id: record.id,
            typ: 'Hodnocení',
            akce: 'Nový',
            summary: `${record.id} (${record.trainingId}) · ${topicName(nextState, record.topicCode)}${record.context ? ` · ${record.context}` : ''}${record.grade ? ` · ${record.grade}/5` : ''}`,
          });
          archiveRows.push({ rowNumber: raw.rowNumber, fingerprint: raw.fingerprint, result: 'Převzato automaticky', reason: '' });
        }
      } else {
        // Akce === 'Oprava' for Hodnocení
        if (!existing) {
          needsReview.push(makeReviewItem(raw, row, {
            kind: 'error',
            title: `Oprava hodnocení ${row.ID}`,
            reasons: [`Hodnocení ${row.ID} nebylo nalezeno.`],
            diffs: [],
          }));
          holdRows.push({ rowNumber: raw.rowNumber, fingerprint: raw.fingerprint, statusText: 'Ke kontrole' });
          continue;
        }
        if (row.ID_vazby && existing.trainingId && row.ID_vazby !== existing.trainingId) {
          needsReview.push(makeReviewItem(raw, row, {
            kind: 'error',
            title: `Oprava hodnocení ${existing.id}`,
            targetSummary: trainingLabel(nextState, existing.trainingId),
            reasons: [`ID_vazby v tabulce (${row.ID_vazby}) nesouhlasí s tréninkem hodnocení (${existing.trainingId}).`],
            diffs: [],
          }));
          holdRows.push({ rowNumber: raw.rowNumber, fingerprint: raw.fingerprint, statusText: 'Ke kontrole' });
          continue;
        }
        const diffs = computeDiffs(existing, [
          ['topicCode', 'Téma', row.Kód_tématu],
          ['context', 'Situace', row.Situace],
          ['grade', 'Známka', row.Známka === '' ? '' : Number(row.Známka)],
          ['note', 'Pozorování', row.Poznámka],
        ]);
        const overwrites = diffs.some(d => d.overwrites);
        if (!diffs.length) {
          archiveRows.push({ rowNumber: raw.rowNumber, fingerprint: raw.fingerprint, result: 'Převzato automaticky', reason: 'Bez změny (shodné hodnoty)' });
        } else if (overwrites || forceReviewReason) {
          needsReview.push(makeReviewItem(raw, row, {
            kind: 'overwrite',
            title: `Oprava hodnocení ${existing.id} · ${topicName(nextState, existing.topicCode)}`,
            targetSummary: `${trainingLabel(nextState, existing.trainingId)}${existing.context ? ` · ${existing.context}` : ''}`,
            expectedRowHash: snapshotRecordHash('Hodnocení', existing),
            reasons: overwrites
              ? ['Oprava přepisuje již uloženou hodnotu (opatrnější poloautomat vyžaduje potvrzení).']
              : [forceReviewReason],
            diffs,
          }));
          holdRows.push({ rowNumber: raw.rowNumber, fingerprint: raw.fingerprint, statusText: 'Ke kontrole' });
        } else {
          applyDiffsToObject(existing, diffs, stamp);
          autoAccepted.push({
            id: existing.id,
            typ: 'Hodnocení',
            akce: 'Oprava',
            summary: `Doplněno ${existing.id} (${trainingLabel(nextState, existing.trainingId)})`,
          });
          archiveRows.push({ rowNumber: raw.rowNumber, fingerprint: raw.fingerprint, result: 'Převzato automaticky', reason: 'Doplnění prázdných polí' });
        }
      }
      continue;
    }

    if (row.Typ === 'Problém') {
      const existing = nextState.problems.find(p => p.id === row.ID);
      if (row.Stav_problému && !PROBLEM_STATUSES.includes(row.Stav_problému)) {
        issues.push(`Neplatný stav problému „${row.Stav_problému}“.`);
      }
      const wantsClose = row.Stav_problému === 'Vyřešený';

      if (row.Akce === 'Nový') {
        if (existing) issues.push(`Problém ${row.ID} už existuje.`);
        const parentHeld = Boolean(row.ID_vazby && heldParentIds.has(row.ID_vazby));
        const orphanedParentWait = Boolean(row.ID_vazby && !parentHeld && rawStatus === `Čeká na ${row.ID_vazby}`);
        if (parentHeld) {
          issues.push(`Navázaný trénink ${row.ID_vazby} z téže dávky čeká na kontrolu.`);
        } else if (parentRejected) {
          issues.push(`Původní navázaný trénink ${row.ID_vazby} byl zamítnut — problém nebyl automaticky přiřazen k jinému tréninku.`);
        } else if (orphanedParentWait) {
          issues.push(`Problém původně čekal na konfliktní trénink ${row.ID_vazby}, který už není v Nové_záznamy.`);
        }
        const parentBlocked = parentHeld || parentRejected || orphanedParentWait;
        const parentTr = (!parentBlocked && row.ID_vazby) ? nextState.trainings.find(t => t.id === row.ID_vazby) : null;
        if (row.ID_vazby && !parentBlocked && !parentTr) {
          issues.push(`Navázaný trénink ${row.ID_vazby} neexistuje (nebo čeká na kontrolu).`);
        }
        if (!row.Poznámka) issues.push('Novému problému chybí popis zjištění (sloupec Poznámka).');
        if (wantsClose) {
          issues.push('Uzavření problému na „Vyřešený“ vyžaduje tvé ruční potvrzení po ověření v zápase.');
        }

        // Duplicate open problem check (same topic + overlapping wording)
        if (row.Kód_tématu && row.Poznámka) {
          const normNote = normalize(row.Poznámka);
          const similar = nextState.problems.find(p =>
            p.status !== 'Vyřešený' &&
            p.topicCode === row.Kód_tématu &&
            (normalize(p.finding) === normNote || normalize(p.finding).includes(normNote) || normNote.includes(normalize(p.finding)))
          );
          if (similar) {
            issues.push(`Podobný otevřený problém už existuje (${similar.id}: „${similar.finding}“). Zvaž spíš jeho aktualizaci.`);
          }
        }

        const effectiveDate = parsedDate || parentTr?.date || stamp.slice(0, 10);
        const record = {
          id: row.ID,
          firstTrainingId: row.ID_vazby || '',
          createdDate: effectiveDate,
          topicCode: row.Kód_tématu || '',
          context: row.Situace || '',
          status: row.Stav_problému || 'Otevřený',
          finding: row.Poznámka || '',
          detail: row.Upřesnění || '',
          cause: row.Příčina || 'Zatím neznámá',
          drills: parsedBlocks,
          verification: row.Ověření || '',
          history: [`${effectiveDate}${row.ID_vazby ? ` (${row.ID_vazby})` : ''}: ${row.Poznámka}`],
          updatedAt: stamp,
          source,
        };

        if (forceReviewReason && !issues.length) {
          issues.push(forceReviewReason);
        }

        if (issues.length) {
          const holdStatus = parentHeld
            ? `Čeká na ${row.ID_vazby}`
            : (parentRejected || orphanedParentWait)
              ? rawStatus
              : 'Ke kontrole';
          heldParentIds.add(row.ID);
          needsReview.push(makeReviewItem(raw, row, {
            kind: wantsClose ? 'close_problem' : 'warning',
            title: `Nový problém ${row.ID} · ${topicName(nextState, row.Kód_tématu)}`,
            targetSummary: parentTr ? trainingLabel(nextState, parentTr.id) : '',
            blockedByParent: parentHeld ? row.ID_vazby : null,
            parentRejected: parentRejected ? row.ID_vazby : null,
            reasons: issues,
            proposed: record,
            diffs: [],
          }));
          holdRows.push({ rowNumber: raw.rowNumber, fingerprint: raw.fingerprint, statusText: holdStatus });
        } else {
          nextState.problems.push(record);
          autoAccepted.push({
            id: record.id,
            typ: 'Problém',
            akce: 'Nový',
            summary: `${record.id} (${record.topicCode || 'Obecné'}) · ${record.finding}`,
          });
          archiveRows.push({ rowNumber: raw.rowNumber, fingerprint: raw.fingerprint, result: 'Převzato automaticky', reason: '' });
        }
      } else {
        // Akce === 'Oprava' for Problém
        if (!existing) {
          needsReview.push(makeReviewItem(raw, row, {
            kind: 'error',
            title: `Aktualizace problému ${row.ID}`,
            reasons: [`Problém ${row.ID} nebyl nalezen.`],
            diffs: [],
          }));
          holdRows.push({ rowNumber: raw.rowNumber, fingerprint: raw.fingerprint, statusText: 'Ke kontrole' });
          continue;
        }
        const diffs = [];
        const addDiff = (field, label, afterVal, treatUnknownAsEmpty = false) => {
          if (afterVal === '' || afterVal == null) return;
          const beforeVal = Array.isArray(existing[field]) ? existing[field].join(', ') : (existing[field] ?? '');
          const afterStr = Array.isArray(afterVal) ? afterVal.join(', ') : String(afterVal);
          if (String(beforeVal) === afterStr) return;
          const beforeEmpty = treatUnknownAsEmpty ? isUnknownCause(beforeVal) : String(beforeVal).trim() === '';
          diffs.push({
            field,
            label,
            before: beforeVal,
            after: afterVal,
            afterDisplay: afterStr,
            overwrites: !beforeEmpty,
          });
        };

        addDiff('detail', 'Upřesnění', row.Upřesnění);
        addDiff('cause', 'Příčina', row.Příčina, true);
        if (parsedBlocks.length) addDiff('drills', 'Doporučené cvičení', parsedBlocks);
        addDiff('verification', 'Ověření', row.Ověření);
        addDiff('status', 'Stav', row.Stav_problému);

        const newHistoryEntry = row.Poznámka
          ? `${parsedDate || stamp.slice(0, 10)}${row.ID_vazby ? ` (${row.ID_vazby})` : ''}: ${row.Poznámka}`
          : '';
        if (newHistoryEntry && !(existing.history || []).includes(newHistoryEntry)) {
          diffs.push({
            field: 'historyAppend',
            label: 'Nový záznam do Vývoje',
            before: '',
            after: newHistoryEntry,
            afterDisplay: newHistoryEntry,
            overwrites: false,
          });
        }

        const reviewReasons = [];
        if (wantsClose) {
          reviewReasons.push('Uzavření problému na „Vyřešený“ vyžaduje tvé ruční potvrzení po ověření v zápase.');
        }
        if (diffs.some(d => d.overwrites && d.field !== 'status')) {
          reviewReasons.push('Oprava přepisuje existující pole problému (vyžaduje potvrzení).');
        }
        if (diffs.some(d => d.field === 'status' && d.overwrites) && !wantsClose) {
          reviewReasons.push(`Změna stavu problému (${existing.status} → ${row.Stav_problému}) vyžaduje potvrzení.`);
        }
        if (forceReviewReason && diffs.length && !reviewReasons.length) {
          reviewReasons.push(forceReviewReason);
        }

        if (!diffs.length) {
          archiveRows.push({ rowNumber: raw.rowNumber, fingerprint: raw.fingerprint, result: 'Převzato automaticky', reason: 'Bez změny' });
        } else if (reviewReasons.length) {
          needsReview.push(makeReviewItem(raw, row, {
            kind: wantsClose ? 'close_problem' : 'overwrite',
            title: `Aktualizace problému ${existing.id} · ${existing.finding}`,
            targetSummary: `${topicName(nextState, existing.topicCode)} · stav: ${existing.status}`,
            expectedRowHash: snapshotRecordHash('Problém', existing),
            reasons: reviewReasons,
            diffs,
          }));
          holdRows.push({ rowNumber: raw.rowNumber, fingerprint: raw.fingerprint, statusText: 'Ke kontrole' });
        } else {
          applyProblemDiffs(existing, diffs, stamp);
          autoAccepted.push({
            id: existing.id,
            typ: 'Problém',
            akce: 'Oprava',
            summary: `Aktualizován ${existing.id} (${diffs.map(d => d.label).join(', ')})`,
          });
          archiveRows.push({ rowNumber: raw.rowNumber, fingerprint: raw.fingerprint, result: 'Převzato automaticky', reason: 'Doplnění vývoje / prázdných polí' });
        }
      }
      continue;
    }

    if (row.Typ === 'Plán') {
      const existing = nextState.prepared.find(p => p.id === row.ID);
      if (row.Akce === 'Nový') {
        if (existing) issues.push(`Připravovaný trénink ${row.ID} už existuje.`);
        if (!parsedDate) issues.push('Návrhu tréninku chybí datum.');
        if (!parsedBlocks.length && !row.Poznámka) {
          issues.push('Návrh tréninku musí uvést alespoň ID bloku nebo zadání v poznámce.');
        }
        const planParentHeld = Boolean(row.ID_vazby && heldParentIds.has(row.ID_vazby));
        const planOrphanedWait = Boolean(row.ID_vazby && !planParentHeld && rawStatus === `Čeká na ${row.ID_vazby}`);
        if (planParentHeld) {
          issues.push(`Navázaný problém ${row.ID_vazby} z téže dávky čeká na kontrolu.`);
        } else if (parentRejected) {
          issues.push(`Původní navázaný záznam ${row.ID_vazby} byl zamítnut — návrh nebyl automaticky přiřazen.`);
        } else if (planOrphanedWait) {
          issues.push(`Návrh původně čekal na konfliktní záznam ${row.ID_vazby}, který už není v Nové_záznamy.`);
        } else if (row.ID_vazby && !nextState.problems.some(p => p.id === row.ID_vazby)) {
          warnings.push(`Navázaný problém ${row.ID_vazby} nebyl nalezen.`);
        }
        // Check if topic matches single block when both are given
        if (parsedBlocks.length === 1 && row.Kód_tématu) {
          const blk = nextState.blocks.find(b => b.id.toUpperCase() === parsedBlocks[0]);
          if (blk && blk.topicCode && blk.topicCode !== row.Kód_tématu) {
            issues.push(`Kód tématu (${row.Kód_tématu}) nesouhlasí s vybraným blokem ${blk.id} (${blk.topicCode}).`);
          }
        }

        const firstBlk = parsedBlocks.length ? nextState.blocks.find(b => b.id.toUpperCase() === parsedBlocks[0]) : null;
        const record = {
          id: row.ID,
          date: parsedDate,
          partOfDay: row.Část_dne || '',
          status: 'Naplánovaný',
          name: firstBlk ? (parsedBlocks.length === 1 ? firstBlk.name : `${firstBlk.name} (+${parsedBlocks.length - 1})`) : (row.Kód_tématu ? topicName(nextState, row.Kód_tématu) : 'Návrh z tabulky'),
          blockIds: parsedBlocks,
          minutes: minutesNum || (firstBlk ? firstBlk.minutes : 0),
          topicCode: row.Kód_tématu || firstBlk?.topicCode || '',
          problemId: row.ID_vazby || '',
          sparringHint: row.Poznámka || '',
          source,
          trainingId: '',
          updatedAt: stamp,
        };

        if (forceReviewReason && !issues.length && !warnings.length) {
          warnings.push(forceReviewReason);
        }

        if (issues.length || warnings.length) {
          const holdStatus = planParentHeld
            ? `Čeká na ${row.ID_vazby}`
            : (parentRejected || planOrphanedWait)
              ? rawStatus
              : 'Ke kontrole';
          needsReview.push(makeReviewItem(raw, row, {
            kind: existing ? 'duplicate' : 'warning',
            title: `Návrh tréninku ${row.ID} · ${parsedDate || '?'}`,
            blockedByParent: planParentHeld ? row.ID_vazby : null,
            parentRejected: parentRejected ? row.ID_vazby : null,
            reasons: [...issues, ...warnings],
            proposed: record,
            diffs: [],
          }));
          holdRows.push({ rowNumber: raw.rowNumber, fingerprint: raw.fingerprint, statusText: holdStatus });
        } else {
          nextState.prepared.push(record);
          autoAccepted.push({
            id: record.id,
            typ: 'Plán',
            akce: 'Nový',
            summary: `${record.id} na ${fmt(record.date)} · ${record.name}${record.minutes ? ` (${record.minutes} min)` : ''}`,
          });
          archiveRows.push({ rowNumber: raw.rowNumber, fingerprint: raw.fingerprint, result: 'Převzato automaticky', reason: '' });
        }
      } else {
        // Akce === 'Oprava' for Plán
        if (!existing) {
          needsReview.push(makeReviewItem(raw, row, {
            kind: 'error',
            title: `Oprava plánu ${row.ID}`,
            reasons: [`Připravovaný trénink ${row.ID} nebyl nalezen.`],
            diffs: [],
          }));
          holdRows.push({ rowNumber: raw.rowNumber, fingerprint: raw.fingerprint, statusText: 'Ke kontrole' });
          continue;
        }
        const diffs = computeDiffs(existing, [
          ['date', 'Datum', parsedDate || ''],
          ['partOfDay', 'Část dne', row.Část_dne],
          ['minutes', 'Minuty', minutesNum],
          ['blockIds', 'Bloky', parsedBlocks.length ? parsedBlocks : ''],
          ['sparringHint', 'Zadání pro sparinga', row.Poznámka],
        ]);
        const overwrites = diffs.some(d => d.overwrites);
        if (!diffs.length) {
          archiveRows.push({ rowNumber: raw.rowNumber, fingerprint: raw.fingerprint, result: 'Převzato automaticky', reason: 'Bez změny' });
        } else if (overwrites || forceReviewReason) {
          needsReview.push(makeReviewItem(raw, row, {
            kind: 'overwrite',
            title: `Oprava návrhu ${existing.id} · ${existing.name}`,
            targetSummary: `${fmt(existing.date)}${existing.partOfDay ? ` · ${existing.partOfDay}` : ''}`,
            expectedRowHash: snapshotRecordHash('Plán', existing),
            reasons: overwrites
              ? ['Oprava přepisuje uložený návrh tréninku (vyžaduje potvrzení).']
              : [forceReviewReason],
            diffs,
          }));
          holdRows.push({ rowNumber: raw.rowNumber, fingerprint: raw.fingerprint, statusText: 'Ke kontrole' });
        } else {
          applyDiffsToObject(existing, diffs, stamp);
          autoAccepted.push({
            id: existing.id,
            typ: 'Plán',
            akce: 'Oprava',
            summary: `Doplněn návrh ${existing.id}`,
          });
          archiveRows.push({ rowNumber: raw.rowNumber, fingerprint: raw.fingerprint, result: 'Převzato automaticky', reason: 'Doplnění prázdných polí' });
        }
      }
    }
  }

  sortStateCollections(nextState);
  return { nextState, autoAccepted, needsReview, archiveRows, holdRows };
}

function makeReviewItem(raw, row, extra) {
  return {
    reviewId: `${raw.rowNumber || 0}:${row.Akce}:${row.Typ}:${row.ID}:${Date.now().toString(36)}`,
    rowNumber: raw.rowNumber,
    fingerprint: raw.fingerprint,
    fromTsv: !!raw.fromTsv,
    fromCoach: !!raw.fromCoach,
    akce: row.Akce,
    typ: row.Typ,
    id: row.ID,
    row,
    ...extra,
  };
}

function computeDiffs(existing, pairs) {
  const diffs = [];
  for (const [field, label, incoming] of pairs) {
    if (incoming === '' || incoming == null) continue;
    const beforeRaw = existing[field];
    const beforeDisplay = Array.isArray(beforeRaw) ? beforeRaw.join(', ') : (beforeRaw === '' || beforeRaw == null ? '' : String(beforeRaw));
    const afterDisplay = Array.isArray(incoming) ? incoming.join(', ') : String(incoming);
    if (beforeDisplay === afterDisplay) continue;
    diffs.push({
      field,
      label,
      before: beforeDisplay,
      after: incoming,
      afterDisplay,
      overwrites: beforeDisplay.trim() !== '',
    });
  }
  return diffs;
}

function applyDiffsToObject(target, diffs, stamp) {
  for (const d of diffs) {
    target[d.field] = d.after;
  }
  target.updatedAt = stamp;
}

function applyProblemDiffs(target, diffs, stamp) {
  for (const d of diffs) {
    if (d.field === 'historyAppend') {
      target.history = Array.isArray(target.history) ? target.history : [];
      if (!target.history.includes(d.after)) target.history.push(d.after);
    } else {
      target[d.field] = d.after;
    }
  }
  target.updatedAt = stamp;
}

/**
 * Applies a user's manual decision ('approve' or 'reject') on a pending review item.
 * Returns { nextState, archiveEntry }.
 */
export function applyReviewDecision(currentState, reviewItem, decision) {
  const nextState = structuredClone(currentState);
  const stamp = nowStamp();

  if (decision === 'reject') {
    const isNewParent = reviewItem.akce === 'Nový' && reviewItem.id && ['Trénink', 'Problém', 'Plán'].includes(reviewItem.typ);
    if (isNewParent) {
      for (const sib of nextState.sync?.pendingReviews || []) {
        if (sib.reviewId === reviewItem.reviewId) continue;
        if (sib.akce === 'Nový' && sib.row?.ID_vazby === reviewItem.id) {
          sib.blockedByParent = null;
          sib.parentRejected = reviewItem.id;
          sib.reasons = [`Původní navázaný záznam ${reviewItem.id} byl zamítnut — záznam nebyl automaticky přiřazen k jinému tréninku.`];
        }
      }
    }
    return {
      nextState,
      archiveEntry: {
        rowNumber: reviewItem.rowNumber,
        fingerprint: reviewItem.fingerprint,
        result: 'Zamítnuto',
        reason: (reviewItem.reasons || []).join(' '),
        ops: [],
        rejectParentId: isNewParent ? reviewItem.id : null,
      },
    };
  }

  // decision === 'approve'
  const { akce, typ, id, diffs = [], proposed } = reviewItem;
  let reallocatedId = null;

  if (akce === 'Oprava') {
    if (typ === 'Trénink') {
      const t = nextState.trainings.find(x => x.id === id);
      if (t) applyDiffsToObject(t, diffs, stamp);
    } else if (typ === 'Hodnocení') {
      const h = nextState.ratings.find(x => x.id === id);
      if (h) applyDiffsToObject(h, diffs, stamp);
    } else if (typ === 'Problém') {
      const p = nextState.problems.find(x => x.id === id);
      if (p) applyProblemDiffs(p, diffs, stamp);
    } else if (typ === 'Plán') {
      const p = nextState.prepared.find(x => x.id === id);
      if (p) applyDiffsToObject(p, diffs, stamp);
    }
  } else if (akce === 'Nový' && proposed) {
    // NEVER overwrite an existing record when approving Akce='Nový'!
    // If the proposed ID already exists, allocate a fresh non-colliding ID and keep BOTH records!
    const prefixMap = { Trénink: 'TR', Hodnocení: 'H', Problém: 'PR', Plán: 'P' };
    const colMap = { Trénink: 'trainings', Hodnocení: 'ratings', Problém: 'problems', Plán: 'prepared' };
    const colKey = colMap[typ];
    if (colKey) {
      const copy = { ...structuredClone(proposed), updatedAt: stamp };
      const collides = nextState[colKey].some(x => x.id === copy.id);
      if (collides) {
        const freshId = allocateId(nextState, prefixMap[typ]);
        reallocatedId = { from: copy.id, to: freshId };
        copy.id = freshId;
        // Re-link any pending sibling reviews from the same colliding batch to the new ID!
        for (const sib of nextState.sync?.pendingReviews || []) {
          if (sib.reviewId === reviewItem.reviewId) continue;
          if (sib.blockedByParent === reallocatedId.from) sib.blockedByParent = null;
          if (sib.row?.ID_vazby === reallocatedId.from) sib.row.ID_vazby = freshId;
          if (sib.proposed?.trainingId === reallocatedId.from) sib.proposed.trainingId = freshId;
          if (sib.proposed?.firstTrainingId === reallocatedId.from) sib.proposed.firstTrainingId = freshId;
          if (sib.proposed?.problemId === reallocatedId.from) sib.proposed.problemId = freshId;
        }
      }
      nextState[colKey].push(copy);
    }
  }

  sortStateCollections(nextState);
  // Compute ONLY the exact minimal row-level delta ops produced by THIS single review decision!
  // Pin expectedRowHash to the exact record version shown to the player in the preview diff so a stale preview
  // can NEVER overwrite a newer manual edit made in Google Sheets while the dialog was open!
  const reviewOps = buildRowDeltaOps(currentState, nextState, currentState.sync?.currentHashes || null);
  if (reviewItem.expectedRowHash) {
    for (const op of reviewOps) {
      if (op.op === 'update' && op.id === reviewItem.id) {
        op.expectedRowHash = reviewItem.expectedRowHash;
      }
    }
  }

  return {
    nextState,
    reallocatedId,
    archiveEntry: {
      rowNumber: reviewItem.rowNumber,
      fingerprint: reviewItem.fingerprint,
      result: 'Převzato po kontrole',
      reason: (reviewItem.reasons || []).join(' '),
      ops: reviewOps,
      relinkInbox: reallocatedId ? { from: reallocatedId.from, to: reallocatedId.to } : null,
    },
  };
}
