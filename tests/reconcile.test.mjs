import test from 'node:test';
import assert from 'node:assert/strict';

import {
  SAMPLE_DEC20_STEP1_TSV,
  SAMPLE_DEC20_STEP2_FIX_TSV,
} from '../js/default-data.js';
import {
  applyReviewDecision,
  parseTsvInbox,
  reconcileInbox,
} from '../js/reconcile.js';
import {
  createEmptyState,
  sheetPayloadToState,
  stateToSheetPayload,
} from '../js/state.js';
import { mergeStatesThreeWay, undoLastSync } from '../js/sync.js';
import { parseStrokeSequence } from '../js/diagrams.js';

test('Dec 20 Step 1: two 2-hour trainings same day + ratings + problem auto-accept cleanly', () => {
  const initial = createEmptyState(true);
  const rows = parseTsvInbox(SAMPLE_DEC20_STEP1_TSV);
  assert.equal(rows.length, 7);

  const res = reconcileInbox(initial, rows);
  assert.equal(res.needsReview.length, 0, 'No false duplicates or errors expected');
  assert.equal(res.autoAccepted.length, 7);
  assert.equal(res.archiveRows.length, 7);

  const trMorning = res.nextState.trainings.find(t => t.id === 'TR0007');
  const trAfternoon = res.nextState.trainings.find(t => t.id === 'TR0008');
  assert.ok(trMorning && trAfternoon);
  assert.equal(trMorning.date, '2026-12-20');
  assert.equal(trMorning.partOfDay, 'Dopoledne');
  assert.equal(trMorning.minutes, 120);
  assert.equal(trAfternoon.date, '2026-12-20');
  assert.equal(trAfternoon.partOfDay, 'Odpoledne');
  assert.equal(trAfternoon.minutes, 120);

  const pr3 = res.nextState.problems.find(p => p.id === 'PR0003');
  assert.ok(pr3);
  assert.equal(pr3.status, 'Otevřený');
  assert.equal(pr3.cause, 'Zatím neznámá');
  assert.deepEqual(pr3.drills, ['T1-02', 'T3-02']);
  assert.equal(pr3.history.length, 1);
});

test('Dec 20 Step 2: retroactive edit of ONLY afternoon rating pauses for confirmation and leaves morning untouched', () => {
  const initial = createEmptyState(true);
  const step1 = reconcileInbox(initial, parseTsvInbox(SAMPLE_DEC20_STEP1_TSV));
  const fixRows = parseTsvInbox(SAMPLE_DEC20_STEP2_FIX_TSV);

  const step2 = reconcileInbox(step1.nextState, fixRows);
  assert.equal(step2.autoAccepted.length, 0);
  assert.equal(step2.needsReview.length, 1);

  const rev = step2.needsReview[0];
  assert.equal(rev.kind, 'overwrite');
  assert.equal(rev.id, 'H0015');
  assert.ok(rev.targetSummary.includes('Odpoledne'));
  assert.ok(rev.targetSummary.includes('TR0008'));

  const gradeDiff = rev.diffs.find(d => d.field === 'grade');
  assert.ok(gradeDiff);
  assert.equal(gradeDiff.before, '3');
  assert.equal(gradeDiff.after, 2);

  // Approve decision -> updates ONLY afternoon H0015, morning H0012 untouched
  const { nextState, archiveEntry } = applyReviewDecision(step2.nextState, rev, 'approve');
  assert.equal(archiveEntry.result, 'Převzato po kontrole');
  assert.equal(nextState.ratings.find(r => r.id === 'H0015').grade, 2);
  assert.equal(nextState.ratings.find(r => r.id === 'H0012').grade, 4);
  assert.equal(nextState.ratings.find(r => r.id === 'H0014').grade, 4);
});

test('Problem lifecycle: closing to Vyřešený ALWAYS pauses for review; appending history auto-accepts', () => {
  const step1 = reconcileInbox(createEmptyState(true), parseTsvInbox(SAMPLE_DEC20_STEP1_TSV));
  const state = step1.nextState;

  // 1) Purely additive update to PR0003 (new chronological note + real cause replacing "Zatím neznámá")
  const additive = reconcileInbox(state, [{
    rowNumber: 2,
    fingerprint: 'Oprava|Problém|PR0003|2026-12-27',
    Akce: 'Oprava',
    Typ: 'Problém',
    ID: 'PR0003',
    ID_vazby: 'TR0008',
    Datum: '2026-12-27',
    Poznámka: 'Při zkrácení nápřahu míček přešel síť.',
    Příčina: 'Příliš dlouhý nápřah po prvním BH',
  }]);
  assert.equal(additive.needsReview.length, 0);
  assert.equal(additive.autoAccepted.length, 1);
  const prUpdated = additive.nextState.problems.find(p => p.id === 'PR0003');
  assert.equal(prUpdated.cause, 'Příliš dlouhý nápřah po prvním BH');
  assert.equal(prUpdated.history.length, 2);

  // 2) Attempt by Gemini to close PR0003 -> MUST pause for confirmation
  const closeAttempt = reconcileInbox(additive.nextState, [{
    rowNumber: 3,
    fingerprint: 'Oprava|Problém|PR0003|2026-12-28',
    Akce: 'Oprava',
    Typ: 'Problém',
    ID: 'PR0003',
    Datum: '2026-12-28',
    Stav_problému: 'Vyřešený',
    Poznámka: 'Ve cvičení známka 5.',
  }]);
  assert.equal(closeAttempt.autoAccepted.length, 0);
  assert.equal(closeAttempt.needsReview.length, 1);
  assert.equal(closeAttempt.needsReview[0].kind, 'close_problem');
  assert.equal(closeAttempt.nextState.problems.find(p => p.id === 'PR0003').status, 'Otevřený');
});

test('Duplicate detection flags same-day same partOfDay or missing partOfDay', () => {
  const step1 = reconcileInbox(createEmptyState(true), parseTsvInbox(SAMPLE_DEC20_STEP1_TSV));
  const dup = reconcileInbox(step1.nextState, [
    {
      rowNumber: 2,
      fingerprint: 'Nový|Trénink|TR0009|2026-12-20',
      Akce: 'Nový',
      Typ: 'Trénink',
      ID: 'TR0009',
      Datum: '2026-12-20',
      Část_dne: 'Dopoledne',
      Minuty: '120',
    },
    {
      rowNumber: 3,
      fingerprint: 'Nový|Trénink|TR0010|2026-12-20',
      Akce: 'Nový',
      Typ: 'Trénink',
      ID: 'TR0010',
      Datum: '2026-12-20',
      Část_dne: '',
      Minuty: '90',
    },
  ]);
  assert.equal(dup.autoAccepted.length, 0);
  assert.equal(dup.needsReview.length, 2);
});

test('Validation stops unknown topic/block codes, missing links, and match contradictions', () => {
  const state = createEmptyState(true);
  const bad = reconcileInbox(state, [
    {
      rowNumber: 2,
      fingerprint: 'Nový|Hodnocení|H0099|2026-12-21',
      Akce: 'Nový',
      Typ: 'Hodnocení',
      ID: 'H0099',
      ID_vazby: 'TR0003', // TR0003 has Zápasy = Ne!
      Datum: '2026-12-12',
      Kód_tématu: 'BH3',
      Situace: 'Zápas',
      Známka: '3',
    },
    {
      rowNumber: 3,
      fingerprint: 'Nový|Plán|P0002|2026-12-30',
      Akce: 'Nový',
      Typ: 'Plán',
      ID: 'P0002',
      Datum: '2026-12-30',
      ID_bloků: 'T9-99',
      Minuty: '15',
    },
    {
      rowNumber: 4,
      fingerprint: 'Nový|Hodnocení|H0100|2026-12-21',
      Akce: 'Nový',
      Typ: 'Hodnocení',
      ID: 'H0100',
      ID_vazby: '',
      Datum: '2026-12-21',
      Kód_tématu: 'XYZ',
      Známka: '4',
    },
  ]);
  assert.equal(bad.autoAccepted.length, 0);
  assert.equal(bad.needsReview.length, 3);
});

test('Sheet payload round-trip preserves custom exercises with routes, problems, and prepared trainings', () => {
  const state = createEmptyState(true);
  state.blocks.push({
    id: 'V-01',
    plan: 'VLASTNI',
    planName: 'Vlastní cvičení',
    order: 1,
    name: 'Testovací vlastní cvičení',
    topicCode: 'BH3',
    priority: 1,
    minutes: 12,
    dose: '',
    rest: '',
    hint: 'Krátký servis do FH, pak 2x BH.',
    route: [[1, 2, 0, 'Podání do FH'], [2, 0, 1, 'Blok trávou']],
    custom: true,
    active: true,
  });

  const payload = stateToSheetPayload(state);
  const restored = sheetPayloadToState(payload, createEmptyState(false));

  const customBlk = restored.blocks.find(b => b.id === 'V-01');
  assert.ok(customBlk);
  assert.equal(customBlk.custom, true);
  assert.deepEqual(customBlk.route, [[1, 2, 0, 'Podání do FH'], [2, 0, 1, 'Blok trávou']]);
  assert.equal(restored.trainings.length, state.trainings.length);
  assert.equal(restored.ratings.length, state.ratings.length);
  assert.equal(restored.problems.length, state.problems.length);
  assert.deepEqual(restored.problems.find(p => p.id === 'PR0002').history, state.problems.find(p => p.id === 'PR0002').history);
  assert.equal(restored.prepared.length, 1);
});

test('3-way merge auto-merges unrelated Sheet + mobile edits and flags true same-field conflict', () => {
  const base = reconcileInbox(createEmptyState(true), parseTsvInbox(SAMPLE_DEC20_STEP1_TSV)).nextState;
  const local = structuredClone(base);
  const remote = structuredClone(base);

  // Unrelated edits: mobile changes TR0007 minutes, Sheet changes H0015 grade
  local.trainings.find(t => t.id === 'TR0007').minutes = 110;
  remote.ratings.find(r => r.id === 'H0015').grade = 2;

  const merged = mergeStatesThreeWay(local, remote, { baseSnapshot: base });
  assert.equal(merged.fieldConflicts.length, 0);
  assert.equal(merged.needsPush, true);
  assert.equal(merged.mergedState.trainings.find(t => t.id === 'TR0007').minutes, 110);
  assert.equal(merged.mergedState.ratings.find(r => r.id === 'H0015').grade, 2);

  // True conflict: both sides edit H0015 grade differently
  local.ratings.find(r => r.id === 'H0015').grade = 4;
  const conflicted = mergeStatesThreeWay(local, remote, { baseSnapshot: base });
  assert.equal(conflicted.fieldConflicts.length, 1);
  assert.equal(conflicted.fieldConflicts[0].id, 'H0015');
  assert.equal(conflicted.fieldConflicts[0].local, 4);
  assert.equal(conflicted.fieldConflicts[0].remote, 2);
});

test('undoLastSync reverts only collections untouched since the last sync', () => {
  const beforeSync = createEmptyState(true);
  const afterSync = reconcileInbox(beforeSync, parseTsvInbox(SAMPLE_DEC20_STEP1_TSV)).nextState;
  afterSync.sync.baseSnapshot = structuredClone({
    profile: afterSync.profile,
    goals: afterSync.goals,
    topics: afterSync.topics,
    blocks: afterSync.blocks,
    customPlans: afterSync.customPlans,
    prepared: afterSync.prepared,
    trainings: afterSync.trainings,
    ratings: afterSync.ratings,
    problems: afterSync.problems,
  });
  afterSync.sync.lastUndoSnapshot = structuredClone({
    profile: beforeSync.profile,
    goals: beforeSync.goals,
    topics: beforeSync.topics,
    blocks: beforeSync.blocks,
    customPlans: beforeSync.customPlans,
    prepared: beforeSync.prepared,
    trainings: beforeSync.trainings,
    ratings: beforeSync.ratings,
    problems: beforeSync.problems,
  });

  // User manually edits a goal after sync -> must NOT be reverted; untouched trainings MUST revert
  afterSync.goals[0].title = 'Ručně upravený cíl po syncu';
  const reverted = undoLastSync(afterSync);
  assert.equal(reverted.trainings.length, 6);
  assert.equal(reverted.goals[0].title, 'Ručně upravený cíl po syncu');
});

test('parseStrokeSequence recognizes 2× FH, 2× BH and 2xFh, 2xBh without false positives', () => {
  assert.deepEqual(parseStrokeSequence('2× FH, 2× BH'), ['FH', 'FH', 'BH', 'BH']);
  assert.deepEqual(parseStrokeSequence('2xFh, 2xBh'), ['FH', 'FH', 'BH', 'BH']);
  assert.deepEqual(parseStrokeSequence('Dva bekhendy'), []);
});
