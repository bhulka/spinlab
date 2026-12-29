import {
  askCoach,
  coachRowsToInboxFormat,
  getSpeechVoiceInfo,
  speakCzech,
  startAudioRecorder,
  startCzechDictation,
  stopSpeaking,
} from './coach.js';
import { BASE_PLANS, DEFAULT_BLOCKS, PILOT_DATASET, QUICK_SPARRING, SAMPLE_DEC20_STEP1_TSV, SAMPLE_DEC20_STEP2_FIX_TSV } from './default-data.js';
import { getMoves, renderGraphic } from './diagrams.js';
import { applyReviewDecision, parseTsvInbox, reconcileInbox, snapshotRecordHash } from './reconcile.js';
import { allocateId, applyIdMapToState, createEmptyState, loadState, normalizeState, restoreBackupState, saveState, sortStateCollections } from './state.js';
import { buildPairingUrl, commitReviewToSheet, consumePairingHash, isSyncConfigured, mergeStatesThreeWay, pingSync, syncWithSheet, undoLastSync } from './sync.js';
import {
  renderBlockDetailModal,
  renderBlockEditorModal,
  renderCoachModal,
  renderCustomPlanMakerModal,
  renderGoalEditorModal,
  renderPasteModal,
  renderPlanModal,
  renderPrepEditorModal,
  renderProblemEditorModal,
  renderProfileEditorModal,
  renderReviewsModal,
  renderSessionModal,
  renderSettingsModal,
  renderTopicEditorModal,
  renderTrainingDetailModal,
  renderTrainingEntryModal,
} from './ui-modals.js';
import {
  getBlockById,
  getPlanById,
  renderCatalog,
  renderCatalogResultsHtml,
  renderHome,
  renderJournal,
  renderPlans,
} from './ui-views.js';
import { LOGO_SVG, btn, day, displayId, esc, ib, icon, nowStamp, uid } from './utils.js';

const byId = id => document.getElementById(id);
const root = byId('root');
const modal = byId('modal');

let S = loadState();
const ui = {
  page: 0,
  journalTab: 'Historie',
  probFilter: 'active',
  query: '',
  filter: 'Vše',
  localOk: saveState(S),
  syncing: false,
};

// Active modal drafts
let currentBlock = null;
let currentOrigin = '';
let viewPlanId = '';
let step = -1;
let draftPlan = null;
let draftBlock = null;
let draftBlockIsNew = false;
let draftPrep = null;
let draftPrepIsNew = false;
let draftTraining = null;
let afterSession = false;
let draftProblem = null;
let draftProblemIsNew = false;
let draftGoal = null;
let draftGoalIsNew = false;
let draftProfile = null;
let pendingBackup = null;
let pendingFieldConflict = null;
let localMutationSeq = 0;
let noticeTimer = null;

// Ephemeral in-app voice coach state
const coach = {
  open: false,
  messages: [],
  draft: '',
  busy: false,
  recStarting: false,
  recording: false,
  recSeconds: 0,
  recLevel: 0,
  heardVoice: false,
  dictating: false,
  speakReplies: false,
  missingKey: false,
  lastError: '',
  lastFailedRequest: null,
  pendingRows: [],
  recorderHandle: null,
  dictHandle: null,
};

function cleanupCoachMedia() {
  if (coach.recorderHandle) {
    try { coach.recorderHandle.cancel(); } catch {}
    coach.recorderHandle = null;
  }
  if (coach.dictHandle) {
    try { coach.dictHandle.stop(); } catch {}
    coach.dictHandle = null;
  }
  coach.recStarting = false;
  coach.recording = false;
  coach.recSeconds = 0;
  coach.recLevel = 0;
  coach.heardVoice = false;
  coach.dictating = false;
  stopSpeaking();
}

function refreshCoachDialog() {
  coach.open = true;
  openDialog(renderCoachModal(S, coach));
  const thread = byId('coachThread');
  if (thread) thread.scrollTop = thread.scrollHeight;
}

async function sendCoachMessage({ text = '', audio = null, audioLabel = '' } = {}) {
  const cleanText = String(text || '').trim();
  if (!cleanText && !audio) return toast('Napiš zprávu nebo nahraj hlas.');
  if (coach.busy) return;

  const history = coach.messages.map(m => ({ role: m.role, text: m.text }));
  const userBubble = {
    role: 'user',
    text: cleanText || '(hlasová zpráva — přepisuji…)',
    audioLabel: audioLabel || '',
  };
  coach.messages.push(userBubble);
  coach.draft = '';
  coach.busy = true;
  coach.missingKey = false;
  coach.lastError = '';
  coach.lastFailedRequest = null;
  refreshCoachDialog();

  try {
    const res = await askCoach(S, { message: cleanText, audio, history });
    if (res.transcript && !cleanText) {
      userBubble.text = res.transcript;
    }
    if (res.model) S.sync.coachModel = res.model;
    S.sync.coachEnabled = true;
    if (res.volnaId) S.sync.volnaId = res.volnaId;
    persist(false);

    const modelText = res.reply || 'Hotovo.';
    coach.messages.push({
      role: 'model',
      text: modelText,
      followUpQuestion: res.followUpQuestion || '',
    });
    if (Array.isArray(res.rows) && res.rows.length) {
      coach.pendingRows = res.rows;
    }
    if (coach.speakReplies) {
      speakCzech([modelText, res.followUpQuestion].filter(Boolean).join(' '));
    }
  } catch (err) {
    if (err.coachMissingKey) {
      coach.missingKey = true;
      S.sync.coachEnabled = false;
      persist(false);
    }
    coach.lastError = err.message || 'Trenér neodpověděl (zkontroluj připojení).';
    coach.lastFailedRequest = { text: cleanText, audio, audioLabel };
    coach.messages.pop();
    if (cleanText) coach.draft = cleanText;
    toast(coach.lastError);
  } finally {
    coach.busy = false;
    if (coach.open) refreshCoachDialog();
  }
}

function persist(markDirty = false) {
  if (markDirty) localMutationSeq++;
  ui.localOk = saveState(S, markDirty);
  if (!ui.localOk) toast('Úložiště není dostupné. Exportuj zálohu v Nastavení.');
}

function toast(msg) {
  const el = byId('toast');
  clearTimeout(noticeTimer);
  (modal.open ? modal : document.body).append(el);
  el.textContent = msg;
  noticeTimer = setTimeout(() => { el.textContent = ''; }, 4200);
}

function openDialog({ title, body, foot = '' }) {
  if (byId('toast')?.parentNode === modal) document.body.append(byId('toast'));
  modal.innerHTML = `<div class="dhead"><h2 id="modalHeading">${esc(title)}</h2>${ib('close', 'close', 'Zavřít')}</div>
    <div class="inside">${body}</div>
    ${foot ? `<div class="foot">${foot}</div>` : ''}`;
  if (!modal.open) modal.showModal();
  modal.scrollTop = 0;
}

function closeModal() {
  if (coach.open) {
    coach.open = false;
    cleanupCoachMedia();
  }
  if (byId('toast')?.parentNode === modal) document.body.append(byId('toast'));
  if (modal.open) modal.close();
  modal.innerHTML = '';
}

function confirmAsk(message, action) {
  openDialog({
    title: 'Potvrzení',
    body: `<p>${esc(message)}</p>`,
    foot: btn('close', 'Zrušit') + btn(action, 'Potvrdit', 'btn danger'),
  });
}

function renderShell() {
  document.documentElement.dataset.theme = S.theme;
  document.querySelector('meta[name=theme-color]').content = S.theme === 'dark' ? '#0b1521' : '#f4f7f9';

  const pending = (S.sync.pendingReviews || []).length;
  const configured = isSyncConfigured(S);
  let syncBtn = '';
  if (pending > 0) {
    syncBtn = btn('reviews', `<span class="synctext">Ke kontrole</span><span class="countpill">${pending}</span>`, 'syncbtn alert', 'alert', `aria-label="Ke kontrole z Gemini: ${pending}"`);
  } else if (configured) {
    const cls = S.sync.dirty ? 'syncbtn dirty' : 'syncbtn ok';
    const label = ui.syncing ? 'Sync…' : S.sync.dirty ? 'Neodesláno' : 'Sync';
    const aria = S.sync.dirty ? 'Synchronizovat (neodeslané změny)' : 'Synchronizovat s Google Tabulkou';
    syncBtn = btn('sync', `${S.sync.dirty ? '<span class="syncdot" aria-hidden="true"></span>' : ''}<span class="synctext">${label}</span>`, cls, 'sync', `${ui.syncing ? 'disabled ' : ''}aria-label="${aria}" title="${aria}"`);
  }

  byId('bar').innerHTML =
    btn('page:0', `${LOGO_SVG}<span>Spin<span>Lab</span></span>`, 'logo') +
    `<nav aria-label="Hlavní navigace">${['Dnes', 'Tréninky', 'Cvičení', 'Deník'].map((n, i) =>
      btn(`page:${i}`, n, `navbutton${ui.page === i ? ' active' : ''}`, ['home', 'calendar', 'grid', 'book'][i], ui.page === i ? 'aria-current="page"' : '')
    ).join('')}</nav>` +
    `<div class="tools">
      ${ib('coach', 'mic', 'Hlasový trenér', 'round green')}
      ${syncBtn}
      ${ib('theme', S.theme === 'dark' ? 'sun' : 'moon', S.theme === 'dark' ? 'Světlý režim' : 'Tmavý režim')}
      ${ib('settings', 'gear', 'Nastavení')}
    </div>`;
}

function render() {
  renderShell();
  const views = [renderHome, renderPlans, renderCatalog, renderJournal];
  root.innerHTML = views[ui.page](S, ui);
}

function goPage(n) {
  closeModal();
  ui.page = n;
  render();
  window.scrollTo(0, 0);
}

// ---------- Timer for Active Session ----------
const elapsed = a => a.used + (a.since ? Math.max(0, Date.now() - a.since) : 0);

function tickTimer() {
  const a = S.active;
  const el = byId('timer');
  if (!a || !el) return;
  const target = (Number(a.list[a.i]?.minutes) || 0) * 60;
  const secs = Math.floor(elapsed(a) / 1000);
  const display = target ? Math.max(0, target - secs) : secs;
  el.textContent = [Math.floor(display / 60), display % 60].map(v => String(v).padStart(2, '0')).join(':');
  if (target && secs >= target && a.since) {
    a.since = null;
    a.used = target * 1000;
    persist();
    openDialog(renderSessionModal(S, step));
    toast('Čas bloku vypršel.');
  }
}
setInterval(tickTimer, 400);

function startSession(planObj, prepId = '') {
  if (S.active) {
    openDialog({
      title: 'Rozpracovaný trénink',
      body: `<p>Právě běží trénink <strong>${esc(S.active.name)}</strong>.</p>`,
      foot: btn('end', 'Ukončit původní') + btn('resume', 'Pokračovat', 'btn primary'),
    });
    return;
  }
  if (!planObj.list.length) return toast('Tento plán neobsahuje žádná cvičení.');
  S.active = {
    name: planObj.name,
    planId: planObj.id || '',
    prepId: prepId || '',
    list: planObj.list.map(b => ({ ...b })),
    i: 0,
    date: day(),
    start: Date.now(),
    used: 0,
    since: null,
    counts: {},
  };
  step = -1;
  persist();
  render();
  openDialog(renderSessionModal(S, step));
  tickTimer();
}

// ---------- Sync ----------
async function runSync(forcePush = false, allowRevisionMerge = false) {
  if (!isSyncConfigured(S)) {
    openDialog(renderSettingsModal(S));
    return;
  }
  if (ui.syncing) return;
  ui.syncing = true;
  renderShell();
  const startSeq = localMutationSeq;
  const preSyncLocal = structuredClone(S);
  try {
    const res = await syncWithSheet(preSyncLocal, { forcePush, allowRevisionMerge });
    if (res.conflict) {
      if (Array.isArray(res.fieldConflicts) && res.fieldConflicts.length && res.remoteState) {
        pendingFieldConflict = {
          conflicts: res.fieldConflicts,
          remoteState: res.remoteState,
          revision: res.currentRevision,
          choices: res.fieldConflicts.map(() => 'remote'),
        };
        openFieldConflictDialog();
      } else if (res.pilotIsolated) {
        openDialog({
          title: 'Pilotní data jsou jen lokálně',
          body: `<p>${esc(res.message)}</p>`,
          foot: btn('clearhistory', 'Vyčistit lokální kopii') + btn('close', 'Zavřít', 'btn primary'),
        });
      } else {
        openDialog({
          title: 'Konflikt synchronizace',
          body: `<p>${esc(res.message)}</p><p class="sm">Tabulka byla změněna jinde. Než cokoli přepíšeš, zálohuj lokální JSON nebo zkus bezpečné sloučení.</p>`,
          foot: btn('backup', 'Stáhnout zálohu') + btn('safemerge', 'Zkusit sloučit změny', 'btn primary'),
        });
      }
      return;
    }

    let nextState = res.state;
    // Preserve any local edits created in-flight while network sync was waiting!
    // Apply server-minted idMap to BOTH live S and preSyncLocal first so already-minted drafts NEVER duplicate!
    if (localMutationSeq !== startSeq) {
      const liveMapped = structuredClone(S);
      const baseMapped = structuredClone(preSyncLocal);
      if (res.idMap && Object.keys(res.idMap).length) {
        applyIdMapToState(liveMapped, res.idMap);
        applyIdMapToState(baseMapped, res.idMap);
      }
      const merged = mergeStatesThreeWay(liveMapped, nextState, { baseSnapshot: baseMapped, unionOnly: false });
      nextState = merged.mergedState;
      nextState.sync = {
        ...nextState.sync,
        dirty: true,
        pendingReviews: [...(nextState.sync.pendingReviews || [])],
      };
      S = nextState;
      saveState(S, false);
    } else {
      S = nextState;
      persist(false);
    }

    render();
    if (res.pendingReviews.length) {
      toast(`Převzato ${res.autoAccepted.length}, ke kontrole čeká ${res.pendingReviews.length}.`);
      openDialog(renderReviewsModal(S));
    } else if (res.autoAccepted.length) {
      toast(`Synchronizováno · automaticky převzato ${res.autoAccepted.length} zápisů z Gemini.`);
    } else {
      toast('Synchronizace s Google Tabulkou proběhla v pořádku.');
    }
  } catch (err) {
    toast(err.message || 'Synchronizace selhala (zkontroluj připojení).');
  } finally {
    ui.syncing = false;
    renderShell();
  }
}

function openFieldConflictDialog() {
  if (!pendingFieldConflict) return;
  const { conflicts, choices } = pendingFieldConflict;
  openDialog({
    title: `Konflikt polí (${conflicts.length})`,
    body: `<p class="sm">Totéž pole bylo upraveno v telefonu i v Google Tabulce. U každé položky vyber, kterou hodnotu ponechat:</p>
      ${conflicts.map((c, i) => `<div class="card pad stack smallspace">
        <div><strong>${esc(c.id)} · ${esc(c.field)}</strong> <span class="meta">(${esc(c.collection)})</span></div>
        <div class="cols">
          ${btn(`fc:${i}:local`, `Mobil: ${esc(c.local === '' || c.local == null ? '(prázdné)' : String(c.local))}`, choices[i] === 'local' ? 'btn primary' : 'btn')}
          ${btn(`fc:${i}:remote`, `Tabulka: ${esc(c.remote === '' || c.remote == null ? '(prázdné)' : String(c.remote))}`, choices[i] === 'remote' ? 'btn primary' : 'btn')}
        </div>
      </div>`).join('')}`,
    foot: btn('close', 'Zrušit') + btn('applyfc', 'Použít vybrané hodnoty a uložit', 'btn primary', 'check'),
  });
}

async function resolveReview(index, decision) {
  const rev = (S.sync.pendingReviews || [])[index];
  if (!rev) return;
  if (rev.fromCanonical) {
    S.sync.pendingReviews = (S.sync.pendingReviews || []).filter((_, i) => i !== index);
    persist(false);
    render();
    if (S.sync.pendingReviews.length) openDialog(renderReviewsModal(S));
    else closeModal();
    return;
  }

  // Block approving dependent child rows while their colliding Nový parent is still undecided
  if (decision === 'approve' && rev.blockedByParent) {
    const parentStillPending = (S.sync.pendingReviews || []).some(
      o => o.reviewId !== rev.reviewId && o.akce === 'Nový' && o.id === rev.blockedByParent && ['Trénink', 'Problém', 'Plán'].includes(o.typ)
    );
    if (parentStillPending) {
      toast(`Nejprve rozhodni o konfliktním záznamu ${rev.blockedByParent}.`);
      return;
    }
  }
  if (decision === 'approve' && rev.blockedByInvalidRow) {
    toast(`Nejprve oprav neplatnou buňku v Google Tabulce u záznamu ${rev.id}.`);
    return;
  }

  // Before applying a local (coach / TSV / offline) Oprava approval, verify live target value still matches preview!
  if (decision === 'approve' && (rev.fromTsv || rev.fromCoach || !isSyncConfigured(S)) && rev.akce === 'Oprava' && rev.expectedRowHash) {
    const liveRec =
      rev.typ === 'Trénink' ? S.trainings.find(x => x.id === rev.id) :
      rev.typ === 'Hodnocení' ? S.ratings.find(x => x.id === rev.id) :
      rev.typ === 'Problém' ? S.problems.find(x => x.id === rev.id) :
      rev.typ === 'Plán' ? S.prepared.find(x => x.id === rev.id) : null;
    const liveHash = snapshotRecordHash(rev.typ, liveRec);
    if (liveHash !== rev.expectedRowHash) {
      const re = rev.row
        ? reconcileInbox(S, [{ ...rev.row, rowNumber: rev.rowNumber || 0, fingerprint: rev.fingerprint || '', fromTsv: !!rev.fromTsv, fromCoach: !!rev.fromCoach }], {
            forceReviewReason: 'Cílový záznam se mezitím změnil — zkontroluj aktualizovaný náhled před potvrzením.',
          })
        : { needsReview: [] };
      if (re.needsReview.length === 1) {
        S.sync.pendingReviews[index] = {
          ...re.needsReview[0],
          reviewId: rev.reviewId,
          fromTsv: !!rev.fromTsv,
          fromCoach: !!rev.fromCoach,
        };
      }
      persist(false);
      render();
      if (modal.open) openDialog(renderReviewsModal(S));
      toast('Cílový záznam se mezitím změnil — zkontroluj aktualizovaný náhled.');
      return;
    }
  }

  const { nextState, archiveEntry } = applyReviewDecision(S, rev, decision);
  nextState.sync.pendingReviews = (nextState.sync.pendingReviews || []).filter((_, i) => i !== index);

  // If connected to Google Sheets and row came from live sheet, commit atomically BEFORE mutating local S
  // and preserve any local edits created in-flight while the network request was waiting!
  if (!rev.fromTsv && isSyncConfigured(S)) {
    const startSeq = localMutationSeq;
    const preReviewLocal = structuredClone(S);
    try {
      const res = await commitReviewToSheet(nextState, archiveEntry);
      if (res.conflict || !res.synced) {
        toast(res.message || 'Tabulka se mezitím změnila — spusť synchronizaci znovu.');
        render();
        return;
      }
      if (localMutationSeq !== startSeq) {
        const merged = mergeStatesThreeWay(S, res.state, { baseSnapshot: preReviewLocal, unionOnly: false });
        const combined = merged.mergedState;
        combined.sync = {
          ...res.state.sync,
          dirty: true,
          pendingReviews: res.state.sync.pendingReviews,
        };
        S = combined;
        saveState(S, false);
      } else {
        S = res.state;
        persist(false);
      }
    } catch {
      toast('Spojení selhalo — zkus rozhodnutí potvrdit po obnovení připojení.');
      render();
      return;
    }
  } else {
    S = nextState;
    persist(decision === 'approve');
  }

  render();
  if (S.sync.pendingReviews.length) {
    if (modal.open) openDialog(renderReviewsModal(S));
  } else {
    if (modal.open) closeModal();
    toast(decision === 'approve' ? 'Změna byla potvrzena a uložena.' : 'Návrh byl zamítnut.');
  }
}

// ---------- Open editors ----------
function openNewTraining(fromActive = false, existingTr = null) {
  afterSession = fromActive;
  if (existingTr) {
    draftTraining = {
      ...structuredClone(existingTr),
      ratings: structuredClone(S.ratings.filter(r => r.trainingId === existingTr.id)),
    };
  } else {
    const a = fromActive ? S.active : null;
    const hNow = new Date().getHours();
    const guessPart = hNow < 10 ? 'Ráno' : hNow < 13 ? 'Dopoledne' : hNow < 18 ? 'Odpoledne' : 'Večer';
    const played = a
      ? a.list.flatMap((b, i) => a.counts[i]?.[1] ? [{ id: b.id, i, plan: b.minutes, actual: '' }] : [])
      : [];
    const counts = a ? played.map(x => [x.id, ...a.counts[x.i]]) : [];
    const trId = allocateId(S, 'TR');
    draftTraining = {
      id: trId,
      date: a ? a.date : day(),
      partOfDay: guessPart,
      plan: a?.planId || '',
      prepId: a?.prepId || '',
      name: a ? a.name : '',
      minutes: '',
      share: '',
      matches: '',
      partner: '',
      notes: '',
      played,
      counts,
      source: 'Aplikace',
      updatedAt: nowStamp(),
      ratings: [],
    };
  }
  openDialog(renderTrainingEntryModal(S, draftTraining, afterSession));
}

function addTopicToDraft(code, ctx = '') {
  if (!code) return;
  if (draftTraining.ratings.some(r => r.topicCode === code && (!ctx || r.context === ctx))) return;
  const tempState = { ...S, ratings: [...S.ratings, ...draftTraining.ratings] };
  draftTraining.ratings.push({
    id: allocateId(tempState, 'H'),
    trainingId: draftTraining.id,
    date: draftTraining.date,
    topicCode: code,
    context: ctx,
    grade: '',
    serveLength: code === 'PI1' ? 'Krátké' : code === 'PI2' ? 'Dlouhé' : '',
    rubber: '',
    receiveKind: '',
    note: '',
    source: 'Aplikace',
    updatedAt: nowStamp(),
  });
}

function saveTrainingDraft() {
  const l = draftTraining;
  const mins = Number(l.minutes);
  if (!l.date || !Number.isInteger(mins) || mins < 1 || mins > 1440) {
    return toast('Vyplň datum a délku od 1 do 1 440 minut.');
  }
  if (l.share !== '' && !(Number(l.share) >= 0 && Number(l.share) <= 100)) {
    return toast('Podíl pro sparinga musí být 0 až 100 %.');
  }
  if (l.matches === 'Ne' && l.ratings.some(r => r.context === 'Zápas')) {
    return toast('Rozpor: Zápasy = Ne, ale máš vyplněné hodnocení Zápas.');
  }
  if (l.matches === '' && l.ratings.some(r => r.context === 'Zápas')) l.matches = 'Ano';

  const stamp = nowStamp();
  const trRecord = {
    id: l.id,
    date: l.date,
    partOfDay: l.partOfDay || '',
    plan: l.plan || '',
    prepId: l.prepId || '',
    name: (l.name || '').trim() || `Trénink${l.partOfDay ? ` · ${l.partOfDay}` : ''}`,
    minutes: mins,
    share: l.share === '' ? '' : Number(l.share),
    matches: l.matches || '',
    partner: (l.partner || '').trim(),
    notes: (l.notes || '').trim(),
    played: l.played || [],
    counts: l.counts || [],
    source: l.source || 'Aplikace',
    updatedAt: stamp,
  };

  S.trainings = S.trainings.filter(x => x.id !== trRecord.id);
  S.trainings.push(trRecord);
  S.ratings = S.ratings.filter(r => r.trainingId !== trRecord.id);
  for (const r of l.ratings) {
    S.ratings.push({
      ...r,
      trainingId: trRecord.id,
      date: trRecord.date,
      grade: r.grade === '' || r.grade == null ? '' : Number(r.grade),
      updatedAt: stamp,
    });
  }
  if (trRecord.prepId) {
    const prep = S.prepared.find(p => p.id === trRecord.prepId);
    if (prep) {
      prep.status = 'Odehraný';
      prep.trainingId = trRecord.id;
      prep.updatedAt = stamp;
    }
  }
  if (afterSession) S.active = null;
  sortStateCollections(S);
  persist(true);
  ui.journalTab = 'Historie';
  goPage(3);
  toast(`Trénink (${displayId(trRecord.id)}) uložen.`);
}

// ---------- Action Dispatch ----------
function handleAction(cmd) {
  const parts = cmd.split(':');
  const a = parts[0];
  const v = parts.slice(1).join(':');
  const k = Number(v);

  switch (a) {
    case 'close':
      closeModal();
      break;
    case 'page':
      if (k === 2) { ui.filter = 'Vše'; ui.query = ''; }
      goPage(k);
      break;
    case 'theme':
    case 'mode':
      S.theme = S.theme === 'dark' ? 'light' : 'dark';
      persist(false);
      renderShell();
      if (a === 'mode') openDialog(renderSettingsModal(S));
      break;
    case 'settings':
      openDialog(renderSettingsModal(S));
      break;
    case 'coach':
      refreshCoachDialog();
      break;
    case 'coachquick':
      sendCoachMessage({ text: v });
      break;
    case 'coachsend': {
      const txt = (byId('coach_input')?.value || coach.draft || '').trim();
      sendCoachMessage({ text: txt });
      break;
    }
    case 'coachrec': {
      if (coach.recStarting) break;
      if (coach.recording && coach.recorderHandle) {
        const handle = coach.recorderHandle;
        coach.recorderHandle = null;
        coach.recording = false;
        coach.recLevel = 0;
        handle.stop().then(rec => {
          sendCoachMessage({
            text: (coach.draft || '').trim(),
            audio: { mimeType: rec.mimeType, data: rec.data },
            audioLabel: `Hlasová zpráva (${rec.durationSec} s)`,
          });
        }).catch(err => {
          coach.lastError = err.message || 'Nahrávání se nezdařilo.';
          toast(coach.lastError);
          if (coach.open) refreshCoachDialog();
        });
      } else {
        cleanupCoachMedia();
        coach.recStarting = true;
        coach.lastError = '';
        refreshCoachDialog();
        startAudioRecorder({
          maxSeconds: 60,
          onTick(secs) {
            if (coach.recording && secs !== coach.recSeconds) {
              coach.recSeconds = secs;
              const clk = byId('recClock');
              if (clk) clk.textContent = `${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, '0')}`;
              if (secs >= 3 && !coach.heardVoice) {
                const h = byId('recHint');
                if (h) h.textContent = 'Mikrofon zatím neslyší hlas — zkontroluj, zda není ztlumený nebo vybraný jiný vstup.';
              }
            }
          },
          onLevel(pct) {
            if (!coach.recording) return;
            coach.recLevel = pct;
            const bar = byId('recLevel');
            if (bar) bar.style.width = `${Math.max(4, pct)}%`;
            if (pct >= 10 && !coach.heardVoice) {
              coach.heardVoice = true;
              const h = byId('recHint');
              if (h) h.textContent = 'Mikrofon tě slyší. Až domluvíš, klepni na „Domluvil jsem — odeslat“.';
            }
          },
          onAutoStop() {
            if (coach.recording) handleAction('coachrec');
          },
        }).then(handle => {
          coach.recStarting = false;
          if (!coach.open) {
            handle.cancel();
            return;
          }
          coach.recorderHandle = handle;
          coach.recording = true;
          coach.recSeconds = 0;
          coach.recLevel = 4;
          coach.heardVoice = false;
          refreshCoachDialog();
        }).catch(err => {
          coach.recStarting = false;
          coach.recording = false;
          coach.lastError = err.message || 'Přístup k mikrofonu byl zamítnut.';
          toast(coach.lastError);
          if (coach.open) refreshCoachDialog();
        });
      }
      break;
    }
    case 'coachrecancel':
      cleanupCoachMedia();
      if (coach.open) refreshCoachDialog();
      break;
    case 'coachdict': {
      if (coach.dictating && coach.dictHandle) {
        coach.dictHandle.stop();
        coach.dictHandle = null;
        coach.dictating = false;
        refreshCoachDialog();
      } else {
        cleanupCoachMedia();
        try {
          const baseDraft = (coach.draft || '').trim();
          coach.dictating = true;
          refreshCoachDialog();
          coach.dictHandle = startCzechDictation({
            onInterim(txt) {
              coach.draft = [baseDraft, txt].filter(Boolean).join(' ');
              const inp = byId('coach_input');
              if (inp) inp.value = coach.draft;
            },
            onFinal(txt) {
              coach.draft = [baseDraft, txt].filter(Boolean).join(' ');
            },
            onError() {
              toast('Diktát se nepodařil — zkus tlačítko Nahrát hlas.');
            },
            onEnd() {
              coach.dictating = false;
              coach.dictHandle = null;
              if (coach.open) refreshCoachDialog();
            },
          });
        } catch (err) {
          coach.dictating = false;
          toast(err.message || 'Diktát není v tomto prohlížeči dostupný.');
          refreshCoachDialog();
        }
      }
      break;
    }
    case 'coachspeak': {
      const m = coach.messages[k];
      if (m) {
        const ok = speakCzech([m.text, m.followUpQuestion].filter(Boolean).join(' '));
        if (!ok) toast('Předčítání není v tomto prohlížeči podporováno.');
      }
      break;
    }
    case 'coachvoice': {
      coach.speakReplies = !coach.speakReplies;
      if (!coach.speakReplies) {
        stopSpeaking();
      } else {
        const info = getSpeechVoiceInfo();
        if (info.czech) {
          toast(`Čtení zapnuto (${info.czech.name}).`);
        } else if (info.count === 0) {
          toast('Čtení zapnuto (použije výchozí systémový hlas telefonu).');
        } else {
          toast(`Čtení zapnuto, prohlížeč ale hlásí jen hlasy: ${info.langs.join(', ')} (v Brave bývá potřeba Chrome).`);
        }
      }
      refreshCoachDialog();
      break;
    }
    case 'coachretry': {
      const req = coach.lastFailedRequest;
      if (req) sendCoachMessage(req);
      break;
    }
    case 'coachclear':
      cleanupCoachMedia();
      coach.messages = [];
      coach.pendingRows = [];
      coach.draft = '';
      coach.lastError = '';
      coach.lastFailedRequest = null;
      refreshCoachDialog();
      break;
    case 'coachdiscard':
      coach.pendingRows = [];
      refreshCoachDialog();
      toast('Navržený zápis od trenéra zahozen.');
      break;
    case 'coachapply': {
      if (!coach.pendingRows.length) break;
      const inboxRows = coachRowsToInboxFormat(coach.pendingRows);
      const res = reconcileInbox(S, inboxRows);
      S = res.nextState;
      S.sync.pendingReviews = [...(S.sync.pendingReviews || []), ...res.needsReview];
      S.sync.lastAutoSummary = res.autoAccepted;
      coach.pendingRows = [];
      persist(res.autoAccepted.length > 0);
      render();
      if (res.needsReview.length) {
        coach.open = false;
        cleanupCoachMedia();
        toast(`Převzato ${res.autoAccepted.length} · ke kontrole čeká ${res.needsReview.length}.`);
        openDialog(renderReviewsModal(S));
      } else {
        closeModal();
        toast(`Převzato ${res.autoAccepted.length} záznamů od trenéra.`);
        if (isSyncConfigured(S) && navigator.onLine && !S.sync.pilotLocalOnly) {
          runSync(false);
        }
      }
      break;
    }
    case 'sync':
      runSync(false);
      break;
    case 'safemerge':
      closeModal();
      runSync(false, true);
      break;
    case 'fc': {
      const [idxStr, side] = v.split(':');
      if (pendingFieldConflict) {
        pendingFieldConflict.choices[Number(idxStr)] = side;
        openFieldConflictDialog();
      }
      break;
    }
    case 'applyfc': {
      if (!pendingFieldConflict) break;
      const { conflicts, remoteState, choices, revision } = pendingFieldConflict;
      const idKeyOf = col => (col === 'profile' ? 'key' : col === 'topics' ? 'code' : 'id');
      if (!S.sync.baseSnapshot) S.sync.baseSnapshot = {};
      conflicts.forEach((c, i) => {
        const idKey = idKeyOf(c.collection);
        const side = choices[i];
        const remoteArr = Array.isArray(remoteState[c.collection]) ? remoteState[c.collection] : [];
        const rOrig = remoteArr.find(x => x[idKey] === c.id);
        if (!Array.isArray(S.sync.baseSnapshot[c.collection])) {
          S.sync.baseSnapshot[c.collection] = [];
        }
        const baseArr = S.sync.baseSnapshot[c.collection];
        const setBaseRec = recObj => {
          const idx = baseArr.findIndex(x => x[idKey] === c.id);
          if (recObj) {
            if (idx >= 0) baseArr[idx] = structuredClone(recObj);
            else baseArr.push(structuredClone(recObj));
          } else if (idx >= 0) {
            baseArr.splice(idx, 1);
          }
        };

        if (c.field === '_deleted') {
          const deleteChosen =
            (side === 'local' && c.local === '(smazáno)') ||
            (side === 'remote' && c.remote === '(smazáno)');
          if (deleteChosen) {
            S[c.collection] = (S[c.collection] || []).filter(x => x[idKey] !== c.id);
            setBaseRec(rOrig || null);
          } else if (side === 'remote' && rOrig) {
            S[c.collection] = (S[c.collection] || []).filter(x => x[idKey] !== c.id);
            S[c.collection].push(structuredClone(rOrig));
            setBaseRec(rOrig);
          } else {
            setBaseRec(null);
          }
          return;
        }

        const chosen = side === 'local' ? c.local : c.remote;
        const localArr = S[c.collection] || [];
        let lRec = localArr.find(x => x[idKey] === c.id);
        if (!lRec && rOrig) {
          lRec = structuredClone(rOrig);
          localArr.push(lRec);
        }
        if (lRec) lRec[c.field] = chosen;

        if (rOrig) {
          let bRec = baseArr.find(x => x[idKey] === c.id);
          if (!bRec) {
            bRec = structuredClone(rOrig);
            baseArr.push(bRec);
          } else {
            bRec[c.field] = structuredClone(rOrig[c.field]);
          }
        }
      });
      sortStateCollections(S);
      S.sync.revision = revision || S.sync.revision;
      S.sync.dirty = true;
      pendingFieldConflict = null;
      persist(true);
      closeModal();
      runSync(false, true);
      break;
    }
    case 'undosync': {
      const reverted = undoLastSync(S);
      if (!reverted) return toast('Žádný krok synchronizace k vrácení.');
      S = reverted;
      persist(false);
      closeModal();
      render();
      toast('Poslední synchronizace vrácena u nezměněných polí.');
      break;
    }
    case 'forcepush':
      closeModal();
      runSync(true);
      break;
    case 'pulloverwrite':
      S.sync.dirty = false;
      closeModal();
      runSync(false);
      break;
    case 'clearauto':
      S.sync.lastAutoSummary = [];
      persist(false);
      render();
      break;
    case 'reviews':
      openDialog(renderReviewsModal(S));
      break;
    case 'approve':
      resolveReview(k, 'approve');
      break;
    case 'reject':
      resolveReview(k, 'reject');
      break;

    // Plans & Prepared
    case 'plan':
      viewPlanId = v;
      openDialog(renderPlanModal(S, v));
      break;
    case 'choose':
      S.currentPlan = v;
      persist(false);
      goPage(0);
      break;
    case 'start':
      startSession(getPlanById(S, v));
      break;
    case 'startprep': {
      const pr = S.prepared.find(p => p.id === v);
      if (!pr) break;
      let list = (pr.blockIds || []).map(id => {
        const blk = getBlockById(S, id);
        if (!blk) return null;
        return {
          ...blk,
          minutes: pr.blockIds.length === 1 && pr.minutes ? pr.minutes : blk.minutes,
          hint: pr.sparringHint || blk.hint,
        };
      }).filter(Boolean);
      if (!list.length) {
        list = [{
          id: pr.id,
          plan: 'PRIP',
          name: pr.name || 'Připravený trénink',
          topicCode: pr.topicCode || '',
          minutes: pr.minutes || 30,
          hint: pr.sparringHint || '',
          route: null,
        }];
      }
      startSession({ id: pr.id, name: pr.name || pr.id, list }, pr.id);
      break;
    }
    case 'newprep':
      draftPrepIsNew = true;
      draftPrep = {
        id: allocateId(S, 'P'),
        date: day(),
        partOfDay: 'Odpoledne',
        status: 'Naplánovaný',
        name: '',
        blockIds: [],
        minutes: 60,
        topicCode: '',
        problemId: '',
        sparringHint: '',
        source: 'Aplikace',
        trainingId: '',
      };
      openDialog(renderPrepEditorModal(S, draftPrep, true));
      break;
    case 'newprepfromprob': {
      const pr = S.problems.find(p => p.id === v);
      if (!pr) break;
      const sumMin = (pr.drills || []).reduce((s, id) => s + (getBlockById(S, id)?.minutes || 0), 0);
      draftPrepIsNew = true;
      draftPrep = {
        id: allocateId(S, 'P'),
        date: day(),
        partOfDay: 'Odpoledne',
        status: 'Naplánovaný',
        name: `Zaměření na ${pr.id}`,
        blockIds: [...(pr.drills || [])],
        minutes: sumMin || 30,
        topicCode: pr.topicCode || '',
        problemId: pr.id,
        sparringHint: pr.verification ? `Ověření v závěru: ${pr.verification}` : pr.finding,
        source: 'Aplikace',
        trainingId: '',
      };
      openDialog(renderPrepEditorModal(S, draftPrep, true));
      break;
    }
    case 'editprep': {
      const found = S.prepared.find(p => p.id === v);
      if (!found) break;
      draftPrepIsNew = false;
      draftPrep = structuredClone(found);
      openDialog(renderPrepEditorModal(S, draftPrep, false));
      break;
    }
    case 'prepdropblk':
      draftPrep.blockIds.splice(k, 1);
      openDialog(renderPrepEditorModal(S, draftPrep, draftPrepIsNew));
      break;
    case 'saveprep': {
      if (!draftPrep.date) return toast('Vyplň datum tréninku.');
      const firstBlk = draftPrep.blockIds[0] ? getBlockById(S, draftPrep.blockIds[0]) : null;
      draftPrep.name = (draftPrep.name || '').trim() || (firstBlk ? firstBlk.name : 'Připravovaný trénink');
      draftPrep.topicCode = draftPrep.topicCode || firstBlk?.topicCode || '';
      draftPrep.minutes = Number(draftPrep.minutes) || 0;
      draftPrep.updatedAt = nowStamp();
      S.prepared = S.prepared.filter(p => p.id !== draftPrep.id);
      S.prepared.push(structuredClone(draftPrep));
      sortStateCollections(S);
      persist(true);
      closeModal();
      render();
      toast(`Příprava ${draftPrep.id} uložena.`);
      break;
    }
    case 'cancelprep': {
      const pr = S.prepared.find(p => p.id === v);
      if (!pr) break;
      pr.status = 'Zrušený';
      pr.updatedAt = nowStamp();
      sortStateCollections(S);
      persist(true);
      render();
      toast(`Příprava ${pr.id} zrušena.`);
      break;
    }

    // Custom plans
    case 'make': {
      const src = v ? getPlanById(S, v) : null;
      draftPlan = src
        ? {
            id: src.custom ? src.id : `m${uid()}`,
            name: src.custom ? src.name : `${src.name} · vlastní`,
            list: src.list.map(b => ({ id: b.id, minutes: b.minutes })),
          }
        : { id: `m${uid()}`, name: '', list: [] };
      openDialog(renderCustomPlanMakerModal(S, draftPlan));
      break;
    }
    case 'move':
      [draftPlan.list[k], draftPlan.list[k - 1]] = [draftPlan.list[k - 1], draftPlan.list[k]];
      openDialog(renderCustomPlanMakerModal(S, draftPlan));
      break;
    case 'remove':
      draftPlan.list.splice(k, 1);
      openDialog(renderCustomPlanMakerModal(S, draftPlan));
      break;
    case 'saveplan':
      if (!draftPlan.name.trim() || !draftPlan.list.length) {
        return toast('Zadej název a vyber alespoň jedno cvičení.');
      }
      S.customPlans = S.customPlans.filter(c => c.id !== draftPlan.id);
      S.customPlans.push(structuredClone(draftPlan));
      persist(true);
      render();
      viewPlanId = draftPlan.id;
      openDialog(renderPlanModal(S, draftPlan.id));
      break;
    case 'delplan':
      confirmAsk('Opravdu smazat tuto vlastní sestavu? Záznamy v deníku zůstanou.', `yesplan:${v}`);
      break;
    case 'yesplan':
      S.customPlans = S.customPlans.filter(c => c.id !== v);
      if (S.currentPlan === v) S.currentPlan = 'T1';
      persist(true);
      goPage(1);
      break;

    // Catalog, Exercise Detail & Editor
    case 'detail': {
      const b = getBlockById(S, v);
      if (!b) return toast(`Cvičení ${v} nebylo nalezeno.`);
      currentBlock = b;
      currentOrigin = '';
      step = -1;
      openDialog(renderBlockDetailModal(S, b, '', step));
      break;
    }
    case 'custdetail': {
      const p = getPlanById(S, S.currentPlan);
      currentBlock = p.list[k];
      currentOrigin = S.currentPlan;
      step = -1;
      openDialog(renderBlockDetailModal(S, currentBlock, currentOrigin, step));
      break;
    }
    case 'fromplan': {
      const p = getPlanById(S, viewPlanId);
      currentBlock = p.list[k];
      currentOrigin = viewPlanId;
      step = -1;
      openDialog(renderBlockDetailModal(S, currentBlock, currentOrigin, step));
      break;
    }
    case 'quick': {
      const idx = Number(v[1]) - 1;
      const p = getPlanById(S, v);
      const b = p.list.find(x => x.priority === 1) || p.list[0];
      currentBlock = { ...b, minutes: 10, hint: QUICK_SPARRING[idx] || b.hint, quick: true };
      currentOrigin = v;
      step = -1;
      openDialog(renderBlockDetailModal(S, currentBlock, v, step));
      break;
    }
    case 'like': {
      const i = S.marks.indexOf(currentBlock.id);
      if (i === -1) S.marks.push(currentBlock.id);
      else S.marks.splice(i, 1);
      persist(false);
      openDialog(renderBlockDetailModal(S, currentBlock, currentOrigin, step));
      if (ui.page === 2) byId('results').innerHTML = renderCatalogResultsHtml(S, ui);
      break;
    }
    case 'step': {
      const target = byId('timer') ? S.active.list[S.active.i] : currentBlock;
      const dir = document.activeElement?.dataset?.dir;
      if (k < -1 || k >= getMoves(target).length) break;
      step = k;
      byId('viz').innerHTML = renderGraphic(target, step);
      if (dir) byId('viz').querySelector(`[data-dir="${dir}"]`)?.focus({ preventScroll: true });
      break;
    }
    case 'newblock': {
      const customNums = S.blocks.map(b => {
        const m = String(b.id).match(/^V-(\d+)$/i);
        return m ? Number(m[1]) : 0;
      });
      const nextNum = Math.max(0, ...customNums) + 1;
      draftBlockIsNew = true;
      draftBlock = {
        id: `V-${String(nextNum).padStart(2, '0')}`,
        plan: 'VLASTNI',
        planName: 'Vlastní cvičení',
        order: nextNum,
        name: '',
        topicCode: '',
        priority: 0,
        minutes: '',
        dose: '',
        rest: '',
        hint: '',
        route: [],
        custom: true,
        active: true,
      };
      openDialog(renderBlockEditorModal(S, draftBlock, true));
      break;
    }
    case 'editblock': {
      const b = getBlockById(S, v);
      if (!b) break;
      draftBlockIsNew = false;
      draftBlock = structuredClone(b);
      if (!Array.isArray(draftBlock.route)) draftBlock.route = [];
      openDialog(renderBlockEditorModal(S, draftBlock, false));
      break;
    }
    case 'addroute':
      draftBlock.route = Array.isArray(draftBlock.route) ? draftBlock.route : [];
      draftBlock.route.push([1, 0, draftBlock.route.length % 2, '']);
      openDialog(renderBlockEditorModal(S, draftBlock, draftBlockIsNew));
      break;
    case 'delroute':
      draftBlock.route.splice(k, 1);
      openDialog(renderBlockEditorModal(S, draftBlock, draftBlockIsNew));
      break;
    case 'saveblock': {
      const cleanId = (draftBlock.id || '').trim().toUpperCase();
      if (!cleanId || !/^[A-Z0-9_-]{2,14}$/.test(cleanId)) return toast('ID bloku musí mít 2–14 znaků (písmena, čísla, pomlčka).');
      if (!draftBlock.name.trim()) return toast('Zadej název cvičení.');
      if (draftBlockIsNew && S.blocks.some(b => b.id.toUpperCase() === cleanId)) {
        return toast(`ID bloku ${cleanId} už existuje.`);
      }
      const routeClean = (draftBlock.route || [])
        .filter(r => r && r.length >= 3)
        .map(r => [Number(r[0]), Number(r[1]), Number(r[2]), String(r[3] || '').trim()]);
      const isBuiltIn = DEFAULT_BLOCKS.some(x => x.id === cleanId);
      const saved = {
        ...draftBlock,
        id: cleanId,
        name: draftBlock.name.trim(),
        planName: BASE_PLANS[draftBlock.plan] || 'Vlastní cvičení',
        minutes: Number(draftBlock.minutes) || 0,
        priority: Number(draftBlock.priority) || 0,
        route: routeClean.length ? routeClean : null,
        custom: !isBuiltIn,
        active: true,
      };
      S.blocks = S.blocks.filter(b => b.id !== cleanId);
      S.blocks.push(saved);
      persist(true);
      currentBlock = saved;
      step = -1;
      render();
      openDialog(renderBlockDetailModal(S, saved, currentOrigin, step));
      toast(`Cvičení ${saved.id} uloženo.`);
      break;
    }
    case 'delblock':
      confirmAsk(`Smazat vlastní cvičení ${v}?`, `yesblock:${v}`);
      break;
    case 'yesblock':
      S.blocks = S.blocks.filter(b => b.id !== v);
      persist(true);
      closeModal();
      render();
      toast(`Cvičení ${v} smazáno.`);
      break;
    case 'newtopic':
      openDialog(renderTopicEditorModal(S));
      break;
    case 'savetopic': {
      const code = (byId('nt_code')?.value || '').trim().toUpperCase();
      const area = (byId('nt_area')?.value || '').trim() || 'Ostatní';
      const name = (byId('nt_name')?.value || '').trim();
      const desc = (byId('nt_desc')?.value || '').trim();
      const question = (byId('nt_q')?.value || '').trim();
      if (!code || !/^[A-Z0-9]{2,8}$/.test(code)) return toast('Kód tématu musí mít 2–8 písmen/číslic (např. BH4).');
      if (!name) return toast('Zadej název tématu.');
      if (S.topics.some(t => t.code.toUpperCase() === code)) return toast(`Téma s kódem ${code} už existuje.`);
      S.topics.push({ code, area, name, desc, question, active: true });
      persist(true);
      closeModal();
      render();
      toast(`Téma ${code} přidáno do katalogu.`);
      break;
    }
    case 'filter':
      ui.filter = v || 'Vše';
      ui.query = '';
      goPage(2);
      break;
    case 'goals':
      ui.journalTab = 'Cíle';
      goPage(3);
      break;
    case 'issues':
      ui.journalTab = 'Problémy';
      goPage(3);
      break;

    // Active session
    case 'single':
      startSession({ id: currentBlock.id, name: currentBlock.name, list: [currentBlock] });
      break;
    case 'resume':
      step = -1;
      openDialog(renderSessionModal(S, step));
      tickTimer();
      break;
    case 'next':
      S.active.i += k;
      step = -1;
      S.active.since = null;
      S.active.used = 0;
      persist(false);
      render();
      openDialog(renderSessionModal(S, step));
      tickTimer();
      break;
    case 'clock': {
      const a = S.active;
      if (a.since) { a.used = elapsed(a); a.since = null; }
      else {
        if (a.list[a.i].minutes && a.used >= a.list[a.i].minutes * 60000) a.used = 0;
        a.since = Date.now();
      }
      persist(false);
      const st = modal.scrollTop;
      openDialog(renderSessionModal(S, step));
      modal.scrollTop = st;
      tickTimer();
      break;
    }
    case 'reset':
      S.active.since = null;
      S.active.used = 0;
      persist(false);
      openDialog(renderSessionModal(S, step));
      tickTimer();
      break;
    case 'count':
    case 'clearcount': {
      const act = S.active;
      let c = act.counts[act.i] ?? (act.counts[act.i] = [0, 0]);
      if (a === 'count') { c[0] += k; c[1]++; }
      else { act.counts[act.i] = c = [0, 0]; }
      persist(false);
      const cel = byId('count');
      if (cel) cel.textContent = c.join(' / ');
      break;
    }
    case 'end': {
      const a = S.active;
      if (!a) break;
      if (a.since) { a.used = elapsed(a); a.since = null; persist(false); }
      openDialog({
        title: 'Ukončit trénink',
        body: `<h3>${esc(a.name)}</h3><p>Zadej skutečnou délku včetně přestávek a času pro sparinga.</p>${btn('resume', 'Zpět ke cvičení', 'link')}`,
        foot: btn('stop', 'Zahodit', 'btn danger') + btn('finish', 'Zapsat trénink', 'btn primary'),
      });
      break;
    }
    case 'stop':
      confirmAsk('Zahodit rozpracovaný trénink včetně naměřených pokusů?', 'yesstop');
      break;
    case 'yesstop':
      S.active = null;
      persist(false);
      goPage(0);
      break;
    case 'finish':
      openNewTraining(true);
      break;

    // Training Logs (TRxxxx)
    case 'new':
      openNewTraining(false);
      break;
    case 'mins':
      draftTraining.minutes = k;
      openDialog(renderTrainingEntryModal(S, draftTraining, afterSession));
      break;
    case 'addtopic':
      addTopicToDraft(v);
      openDialog(renderTrainingEntryModal(S, draftTraining, afterSession));
      break;
    case 'droprate':
      draftTraining.ratings.splice(k, 1);
      openDialog(renderTrainingEntryModal(S, draftTraining, afterSession));
      break;
    case 'split': {
      const r = draftTraining.ratings[k];
      if (!r.context) r.context = 'Cvičení';
      addTopicToDraft(r.topicCode, r.context === 'Zápas' ? 'Cvičení' : 'Zápas');
      openDialog(renderTrainingEntryModal(S, draftTraining, afterSession));
      break;
    }
    case 'saveentry':
      saveTrainingDraft();
      break;
    case 'log': {
      const dlg = renderTrainingDetailModal(S, v);
      if (dlg) openDialog(dlg);
      break;
    }
    case 'edit': {
      const tr = S.trainings.find(t => t.id === v);
      if (tr) openNewTraining(false, tr);
      break;
    }
    case 'delete':
      confirmAsk(`Smazat trénink ${v} včetně jeho hodnocení?`, `yesdelete:${v}`);
      break;
    case 'yesdelete': {
      S.trainings = S.trainings.filter(t => t.id !== v);
      S.ratings = S.ratings.filter(r => r.trainingId !== v);
      const existingTrIds = new Set(S.trainings.map(t => t.id));
      for (const pr of S.problems) {
        if (pr.firstTrainingId === v) {
          const alt = (pr.history || [])
            .map(line => (line.match(/\b(TR\d{4})\b/) || [])[1])
            .find(id => id && id !== v && existingTrIds.has(id));
          pr.firstTrainingId = alt || '';
          pr.updatedAt = nowStamp();
        }
      }
      for (const prep of S.prepared) {
        if (prep.trainingId === v) {
          prep.trainingId = '';
          if (prep.status === 'Odehraný') prep.status = 'Naplánovaný';
          prep.updatedAt = nowStamp();
        }
      }
      persist(true);
      goPage(3);
      toast(`Trénink ${v} smazán.`);
      break;
    }

    // Journal tabs & Problems (PRxxxx)
    case 'tab':
      ui.journalTab = v;
      render();
      break;
    case 'probfilter':
      ui.probFilter = v;
      render();
      break;
    case 'newprob':
    case 'newprobfromtr': {
      const tr = a === 'newprobfromtr' ? S.trainings.find(t => t.id === v) : null;
      draftProblemIsNew = true;
      draftProblem = {
        id: allocateId(S, 'PR'),
        firstTrainingId: tr?.id || '',
        createdDate: tr?.date || day(),
        topicCode: 'BH3',
        context: 'Zápas',
        status: 'Otevřený',
        finding: '',
        detail: '',
        cause: 'Zatím neznámá',
        drills: [],
        verification: '',
        history: [],
        source: 'Aplikace',
      };
      openDialog(renderProblemEditorModal(S, draftProblem, true));
      break;
    }
    case 'editprob': {
      const p = S.problems.find(x => x.id === v);
      if (!p) break;
      draftProblemIsNew = false;
      draftProblem = structuredClone(p);
      openDialog(renderProblemEditorModal(S, draftProblem, false));
      break;
    }
    case 'pbdropdrill':
      draftProblem.drills.splice(k, 1);
      openDialog(renderProblemEditorModal(S, draftProblem, draftProblemIsNew));
      break;
    case 'saveprob': {
      if (!draftProblem.finding.trim()) return toast('Vyplň zjištění problému.');
      const stamp = nowStamp();
      if (!draftProblem.history.length) {
        draftProblem.history = [`${draftProblem.createdDate}${draftProblem.firstTrainingId ? ` (${draftProblem.firstTrainingId})` : ''}: ${draftProblem.finding.trim()}`];
      }
      draftProblem.cause = (draftProblem.cause || '').trim() || 'Zatím neznámá';
      draftProblem.updatedAt = stamp;
      S.problems = S.problems.filter(p => p.id !== draftProblem.id);
      S.problems.push(structuredClone(draftProblem));
      sortStateCollections(S);
      persist(true);
      closeModal();
      render();
      toast(`Problém ${draftProblem.id} uložen.`);
      break;
    }
    case 'addprobnote': {
      const p = S.problems.find(x => x.id === v);
      if (!p) break;
      openDialog({
        title: `Přidat záznam do vývoje (${p.id})`,
        body: `<p><strong>${esc(p.finding)}</strong></p>
          <div class="cols">
            <label>Datum<input type="date" id="pn_date" value="${day()}"></label>
            <label>Navázaný trénink<select id="pn_tr"><option value="">Bez vazby</option>${S.trainings.slice(0, 15).map(t => `<option value="${esc(t.id)}">${esc(t.id)} · ${esc(t.date)} ${esc(t.partOfDay)}</option>`).join('')}</select></label>
          </div>
          <label>Nové pozorování / ověření<textarea id="pn_text" placeholder="Co se ukázalo v posledním tréninku nebo zápase?"></textarea></label>`,
        foot: btn('close', 'Zrušit') + btn(`saveprobnote:${p.id}`, 'Přidat do vývoje', 'btn primary', 'check'),
      });
      break;
    }
    case 'saveprobnote': {
      const p = S.problems.find(x => x.id === v);
      const txt = (byId('pn_text')?.value || '').trim();
      if (!p || !txt) return toast('Zadej text pozorování.');
      const d = byId('pn_date')?.value || day();
      const trId = byId('pn_tr')?.value || '';
      p.history = Array.isArray(p.history) ? p.history : [];
      p.history.push(`${d}${trId ? ` (${trId})` : ''}: ${txt}`);
      if (p.status === 'Otevřený') p.status = 'Řeší se';
      p.updatedAt = nowStamp();
      sortStateCollections(S);
      persist(true);
      closeModal();
      render();
      toast(`Vývoj problému ${p.id} doplněn.`);
      break;
    }
    case 'probstatus': {
      const [prId, targetStatus] = v.split(':');
      const p = S.problems.find(x => x.id === prId);
      if (!p) break;
      if (targetStatus === 'Vyřešený') {
        confirmAsk(
          `Opravdu označit problém ${p.id} (${p.finding}) jako Vyřešený? Doporučuje se až po ověření v zápase: „${p.verification || 'bez definovaného ověření'}“.`,
          `yesprobclose:${p.id}`
        );
      } else {
        p.status = targetStatus;
        p.updatedAt = nowStamp();
        sortStateCollections(S);
        persist(true);
        render();
        toast(`Stav problému ${p.id} změněn na ${targetStatus}.`);
      }
      break;
    }
    case 'yesprobclose': {
      const p = S.problems.find(x => x.id === v);
      if (!p) break;
      p.status = 'Vyřešený';
      p.history = Array.isArray(p.history) ? p.history : [];
      p.history.push(`${day()}: Označeno jako vyřešené po ověření v zápase.`);
      p.updatedAt = nowStamp();
      sortStateCollections(S);
      persist(true);
      closeModal();
      render();
      toast(`Problém ${p.id} uzavřen.`);
      break;
    }
    case 'delprob':
      confirmAsk(`Opravdu smazat problém ${v}?`, `yesdelprob:${v}`);
      break;
    case 'yesdelprob':
      S.problems = S.problems.filter(p => p.id !== v);
      persist(true);
      closeModal();
      render();
      toast(`Problém ${v} smazán.`);
      break;

    // Goals & Profile
    case 'newgoal': {
      const nextNum = Math.max(0, ...S.goals.map(g => Number(String(g.id).replace(/^C/i, '')) || 0)) + 1;
      draftGoalIsNew = true;
      draftGoal = { id: `C${nextNum}`, priority: 'Vedlejší', title: '', codes: [], metric: '', active: true };
      openDialog(renderGoalEditorModal(draftGoal, true));
      break;
    }
    case 'editgoal': {
      const g = S.goals.find(x => x.id === v);
      if (!g) break;
      draftGoalIsNew = false;
      draftGoal = structuredClone(g);
      openDialog(renderGoalEditorModal(draftGoal, false));
      break;
    }
    case 'savegoal': {
      const id = (byId('gl_id')?.value || draftGoal.id).trim().toUpperCase();
      const title = (byId('gl_title')?.value || '').trim();
      if (!id || !title) return toast('Vyplň ID a název cíle.');
      const saved = {
        id,
        priority: byId('gl_prio')?.value || 'Neurčena',
        title,
        codes: (byId('gl_codes')?.value || '').split(/[,;]+/).map(x => x.trim().toUpperCase()).filter(Boolean),
        metric: (byId('gl_metric')?.value || '').trim(),
        active: true,
        updatedAt: nowStamp(),
      };
      S.goals = S.goals.filter(g => g.id !== id);
      S.goals.push(saved);
      persist(true);
      closeModal();
      render();
      toast(`Cíl ${id} uložen.`);
      break;
    }
    case 'delgoal':
      S.goals = S.goals.filter(g => g.id !== v);
      persist(true);
      closeModal();
      render();
      toast(`Cíl ${v} smazán.`);
      break;
    case 'editprofile':
      draftProfile = structuredClone(S.profile);
      openDialog(renderProfileEditorModal(draftProfile));
      break;
    case 'addprofrow':
      draftProfile.push({ key: `polozka_${uid()}`, category: 'Poznámka', label: '', value: '', note: '', updatedAt: nowStamp() });
      openDialog(renderProfileEditorModal(draftProfile));
      break;
    case 'delprofrow':
      draftProfile.splice(k, 1);
      openDialog(renderProfileEditorModal(draftProfile));
      break;
    case 'saveprofile':
      S.profile = draftProfile
        .filter(p => (p.label || '').trim() || (p.value || '').trim())
        .map(p => ({ ...p, updatedAt: nowStamp() }));
      persist(true);
      closeModal();
      render();
      toast('Herní profil uložen.');
      break;

    // Paste / Dec 20 Simulator
    case 'paste':
      openDialog(renderPasteModal());
      break;
    case 'sample1':
      if (byId('source')) byId('source').value = SAMPLE_DEC20_STEP1_TSV;
      break;
    case 'sample2':
      if (byId('source')) byId('source').value = SAMPLE_DEC20_STEP2_FIX_TSV;
      break;
    case 'runpaste': {
      try {
        const rows = parseTsvInbox(byId('source')?.value || '');
        const res = reconcileInbox(S, rows);
        S = res.nextState;
        S.sync.pendingReviews = [...(S.sync.pendingReviews || []), ...res.needsReview];
        S.sync.lastAutoSummary = res.autoAccepted;
        persist(res.autoAccepted.length > 0);
        render();
        if (res.needsReview.length) {
          toast(`Automaticky převzato: ${res.autoAccepted.length} · Ke kontrole: ${res.needsReview.length}`);
          openDialog(renderReviewsModal(S));
        } else {
          closeModal();
          toast(`Automaticky převzato ${res.autoAccepted.length} bezchybných záznamů.`);
        }
      } catch (err) {
        toast(err.message || 'Chyba při zpracování vložených řádků.');
      }
      break;
    }

    // Settings: Sync API & Backup & Pilot Data
    case 'testapi': {
      const url = (byId('sy_url')?.value || '').trim();
      const token = (byId('sy_token')?.value || '').trim();
      if (!url || !token) return toast('Zadej URL webové aplikace i tajný klíč.');
      toast('Ověřuji spojení s Google Tabulkou…');
      pingSync(url, token).then(res => {
        S.sync.url = url;
        S.sync.token = token;
        S.sync.sheetName = res.sheetName || '';
        S.sync.volnaId = res.volnaId || S.sync.volnaId;
        S.sync.coachEnabled = Boolean(res.coachEnabled);
        S.sync.coachModel = res.coachModel || '';
        persist(false);
        renderShell();
        openDialog(renderSettingsModal(S));
        toast(`Připojeno k tabulce „${res.sheetName}“ (čekajících zápisů: ${res.pendingInboxCount}).`);
      }).catch(err => {
        toast(err.message || 'Spojení se nezdařilo.');
      });
      break;
    }
    case 'copypair': {
      const link = buildPairingUrl(window.location.href, S.sync.url, S.sync.token);
      navigator.clipboard?.writeText(link)
        .then(() => toast('Párovací odkaz zkopírován. Pošli si ho do telefonu a otevři.'))
        .catch(() => prompt('Zkopíruj párovací odkaz:', link));
      break;
    }
    case 'backup': {
      const clean = structuredClone(S);
      // Do not export secret token into plain backup JSON by default
      clean.sync = { ...clean.sync, token: '' };
      const aEl = document.createElement('a');
      aEl.href = URL.createObjectURL(new Blob([JSON.stringify(clean, null, 2)], { type: 'application/json' }));
      aEl.download = `SpinLab-v2-${day()}.json`;
      document.body.append(aEl);
      aEl.click();
      aEl.remove();
      setTimeout(() => URL.revokeObjectURL(aEl.href), 3000);
      toast('Záloha JSON stažena.');
      break;
    }
    case 'yesrestore':
      if (pendingBackup) {
        try {
          S = restoreBackupState(pendingBackup, S.sync);
          pendingBackup = null;
          persist(false);
          goPage(0);
          toast('Záloha byla obnovena.');
        } catch (err) {
          toast(err.message || 'Zálohu se nepodařilo obnovit.');
        }
      }
      break;
    case 'loadpilot':
      confirmAsk('Načíst ukázková pilotní data (TR0001–TR0006, PR0001–PR0002, P0001) jen lokálně? Nevymaže to Google Tabulku.', 'yesloadpilot');
      break;
    case 'yesloadpilot':
      S.prepared = structuredClone(PILOT_DATASET.prepared);
      S.trainings = structuredClone(PILOT_DATASET.trainings);
      S.ratings = structuredClone(PILOT_DATASET.ratings);
      S.problems = structuredClone(PILOT_DATASET.problems);
      S.sync.pendingReviews = [];
      S.sync.lastAutoSummary = [];
      S.sync.baseSnapshot = null;
      S.sync.localCleared = false;
      S.sync.pilotLocalOnly = true;
      S.sync.dirty = false;
      sortStateCollections(S);
      persist(false);
      goPage(0);
      toast('Pilotní data načtena lokálně.');
      break;
    case 'clearhistory':
      confirmAsk('Vyčistit jen lokální kopii historie v tomto zařízení? Záznamy v Google Tabulce zůstanou zachovány.', 'yesclearhistory');
      break;
    case 'yesclearhistory':
      S.prepared = [];
      S.trainings = [];
      S.ratings = [];
      S.problems = [];
      S.sync.pendingReviews = [];
      S.sync.lastAutoSummary = [];
      S.sync.baseSnapshot = null;
      S.sync.localCleared = false;
      S.sync.restoreMode = 'same-sheet';
      S.sync.pilotLocalOnly = false;
      S.sync.dirty = false;
      persist(false);
      goPage(0);
      toast('Lokální historie vyčištěna (Google Tabulka zůstala nedotčena).');
      break;
  }
}

// ---------- Event Listeners ----------
modal.addEventListener('cancel', e => {
  e.preventDefault();
  closeModal();
});

document.addEventListener('keydown', e => {
  if (e.target?.id === 'coach_input' && e.key === 'Enter' && !e.shiftKey) {
    e.preventDefault();
    handleAction('coachsend');
    return;
  }
  if (!modal.open || !byId('viz') || !['ArrowRight', 'ArrowLeft'].includes(e.key) || e.ctrlKey || e.altKey || e.metaKey) return;
  const dir = e.key === 'ArrowRight' ? '1' : '-1';
  const target = byId('viz').querySelector(`[data-dir="${dir}"]`);
  if (target) { e.preventDefault(); target.click(); }
});

document.addEventListener('click', e => {
  const b = e.target.closest('button[data-a]');
  if (b && !b.disabled) handleAction(b.dataset.a);
});

const trFieldMap = { ld: 'date', lpart: 'partOfDay', lm: 'minutes', ls: 'share', lx: 'matches', ln: 'name', lp: 'partner', lz: 'notes' };
const blkFieldMap = { eb_id: 'id', eb_plan: 'plan', eb_name: 'name', eb_topic: 'topicCode', eb_prio: 'priority', eb_min: 'minutes', eb_dose: 'dose', eb_rest: 'rest', eb_hint: 'hint' };
const prepFieldMap = { pr_date: 'date', pr_part: 'partOfDay', pr_name: 'name', pr_min: 'minutes', pr_prob: 'problemId', pr_hint: 'sparringHint' };
const probFieldMap = { pb_topic: 'topicCode', pb_ctx: 'context', pb_status: 'status', pb_finding: 'finding', pb_detail: 'detail', pb_cause: 'cause', pb_ver: 'verification' };

document.addEventListener('input', e => {
  const t = e.target;
  const d = t.dataset;

  if (t.id === 'query') {
    ui.query = t.value;
    const res = byId('results');
    if (res) res.innerHTML = renderCatalogResultsHtml(S, ui);
    return;
  }
  if (t.id === 'coach_input') {
    coach.draft = t.value;
    return;
  }
  if (t.id === 'cName' && draftPlan) draftPlan.name = t.value;
  if (d.min != null && draftPlan) draftPlan.list[Number(d.min)].minutes = Number(t.value) || 0;

  if (draftTraining) {
    if (t.id in trFieldMap) draftTraining[trFieldMap[t.id]] = t.value;
    if (d.r != null) draftTraining.ratings[Number(d.r)][d.k] = t.value;
    if (d.actual != null) {
      const found = draftTraining.played.find(b => b.i === Number(d.actual));
      if (found) found.actual = t.value;
    }
  }
  if (draftBlock) {
    if (t.id in blkFieldMap) draftBlock[blkFieldMap[t.id]] = t.value;
    if (d.rt != null) draftBlock.route[Number(d.rt)][Number(d.rk)] = t.value;
  }
  if (draftPrep && t.id in prepFieldMap) draftPrep[prepFieldMap[t.id]] = t.value;
  if (draftProblem) {
    if (t.id in probFieldMap) draftProblem[probFieldMap[t.id]] = t.value;
    if (t.id === 'pb_hist') draftProblem.history = t.value.split(/\r?\n/).map(x => x.trim()).filter(Boolean);
  }
  if (draftProfile && d.pf != null) {
    draftProfile[Number(d.pf)][d.pk] = t.value;
  }
});

document.addEventListener('change', async e => {
  const t = e.target;
  if (t.id === 'area') {
    ui.filter = t.value;
    const res = byId('results');
    if (res) res.innerHTML = renderCatalogResultsHtml(S, ui);
  }
  if (t.id === 'pickblock' && t.value && draftPlan) {
    const blk = getBlockById(S, t.value);
    if (blk) {
      draftPlan.list.push({ id: blk.id, minutes: blk.minutes });
      openDialog(renderCustomPlanMakerModal(S, draftPlan));
      modal.scrollTop = modal.scrollHeight;
    }
  }
  if (t.id === 'lt' && t.value && draftTraining) {
    addTopicToDraft(t.value);
    openDialog(renderTrainingEntryModal(S, draftTraining, afterSession));
  }
  if (t.dataset?.play != null && draftTraining && S.active) {
    const idx = Number(t.dataset.play);
    draftTraining.played = draftTraining.played.filter(b => b.i !== idx);
    if (t.checked && S.active.list[idx]) {
      draftTraining.played.push({ id: S.active.list[idx].id, i: idx, plan: S.active.list[idx].minutes, actual: '' });
      draftTraining.played.sort((a, b) => a.i - b.i);
    }
    openDialog(renderTrainingEntryModal(S, draftTraining, afterSession));
  }
  if (t.id === 'pr_addblk' && t.value && draftPrep) {
    if (!draftPrep.blockIds.includes(t.value)) draftPrep.blockIds.push(t.value);
    openDialog(renderPrepEditorModal(S, draftPrep, draftPrepIsNew));
  }
  if (t.id === 'pb_adddrill' && t.value && draftProblem) {
    if (!draftProblem.drills.includes(t.value)) draftProblem.drills.push(t.value);
    openDialog(renderProblemEditorModal(S, draftProblem, draftProblemIsNew));
  }
  if (t.id === 'restore' && t.files?.length) {
    try {
      const parsed = JSON.parse(await t.files[0].text());
      restoreBackupState(parsed, S.sync);
      pendingBackup = parsed;
      confirmAsk(
        `Záloha obsahuje ${(parsed.trainings || parsed.logs || []).length} tréninků. Nahradit lokální data?`,
        'yesrestore'
      );
    } catch (err) {
      pendingBackup = null;
      toast(err?.message || 'Tento soubor není platná záloha SpinLab.');
      t.value = '';
    }
  }
});

// ---------- Bootstrap ----------
const paired = consumePairingHash();
if (paired) {
  S.sync.url = paired.url;
  S.sync.token = paired.token;
  persist(false);
  toast('Zařízení spárováno s Google Tabulkou! Spouštím synchronizaci…');
}

render();

// Auto-sync on startup if configured and online
if (isSyncConfigured(S) && navigator.onLine) {
  runSync(false);
}

// Register PWA Service Worker (works on https:// and http://localhost)
if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost' || location.hostname === '127.0.0.1')) {
  let reloadedForUpdate = false;
  navigator.serviceWorker.addEventListener?.('controllerchange', () => {
    if (reloadedForUpdate) return;
    reloadedForUpdate = true;
    window.location.reload();
  });
  navigator.serviceWorker.register('./sw.js', { updateViaCache: 'none' })
    .then(reg => { try { reg.update(); } catch {} })
    .catch(() => {});
}
