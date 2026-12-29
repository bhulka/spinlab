import { INBOX_HEADERS, reconcileInbox } from './reconcile.js';
import { isSyncConfigured } from './sync.js';
import { day, nextPrefixedId } from './utils.js';

function maxIdNumber(list, prefix) {
  let max = 0;
  const rx = new RegExp(`^${prefix}(\\d+)$`, 'i');
  for (const item of list || []) {
    const m = String(item?.id || '').trim().match(rx);
    if (m) max = Math.max(max, Number(m[1]));
  }
  return max;
}

export function computeMergedVolnaId(state) {
  const floor = state?.sync?.volnaId?.max || {};
  const max = {
    P: Math.max(Number(floor.P) || 0, maxIdNumber(state?.prepared, 'P')),
    TR: Math.max(Number(floor.TR) || 0, maxIdNumber(state?.trainings, 'TR')),
    H: Math.max(Number(floor.H) || 0, maxIdNumber(state?.ratings, 'H')),
    PR: Math.max(Number(floor.PR) || 0, maxIdNumber(state?.problems, 'PR')),
  };
  return {
    P: nextPrefixedId('P', [], max.P),
    TR: nextPrefixedId('TR', [], max.TR),
    H: nextPrefixedId('H', [], max.H),
    PR: nextPrefixedId('PR', [], max.PR),
    max,
  };
}

/**
 * Builds a compact, grounded snapshot of the player's exact SpinLab state
 * so the in-app voice coach NEVER hallucinates drill IDs, topic codes, or history.
 */
export function buildCoachContext(state) {
  const activeTopics = (state.topics || []).filter(t => t.active !== false);
  const activeBlocks = (state.blocks || []).filter(b => b.active !== false);
  const activeGoals = (state.goals || []).filter(g => g.active !== false);
  const activeProblems = (state.problems || []).filter(p => p.status !== 'Vyřešený');
  const upcomingPrepared = (state.prepared || []).filter(p => p.status === 'Naplánovaný');

  // Compute exact per-topic stats (Cvičení vs Zápas average)
  const statMap = new Map();
  for (const r of state.ratings || []) {
    if (!r.topicCode) continue;
    if (!statMap.has(r.topicCode)) {
      statMap.set(r.topicCode, { code: r.topicCode, count: 0, drillSum: 0, drillN: 0, matchSum: 0, matchN: 0, lastDate: '' });
    }
    const st = statMap.get(r.topicCode);
    st.count++;
    if (r.date && r.date > st.lastDate) st.lastDate = r.date;
    const g = Number(r.grade);
    if (g >= 1 && g <= 5) {
      if (r.context === 'Zápas') { st.matchSum += g; st.matchN++; }
      else { st.drillSum += g; st.drillN++; }
    }
  }
  const topicStats = [...statMap.values()].map(st => ({
    code: st.code,
    count: st.count,
    avgDrill: st.drillN ? Number((st.drillSum / st.drillN).toFixed(2)) : null,
    avgMatch: st.matchN ? Number((st.matchSum / st.matchN).toFixed(2)) : null,
    lastDate: st.lastDate,
  }));

  // Last 12 trainings with their linked ratings inline (so coach sees exact Hxxxx IDs for Oprava!)
  const recentTrainings = (state.trainings || []).slice(0, 12).map(tr => ({
    id: tr.id,
    date: tr.date,
    partOfDay: tr.partOfDay || '',
    plan: tr.plan || '',
    name: tr.name || '',
    minutes: tr.minutes,
    share: tr.share === '' || tr.share == null ? '' : `${tr.share}%`,
    matches: tr.matches || '',
    partner: tr.partner || '',
    notes: tr.notes || '',
    ratings: (state.ratings || [])
      .filter(r => r.trainingId === tr.id)
      .map(r => ({
        id: r.id,
        topicCode: r.topicCode,
        context: r.context || '',
        grade: r.grade === '' || r.grade == null ? '' : r.grade,
        note: r.note || '',
      })),
  }));

  return {
    today: day(),
    volnaId: computeMergedVolnaId(state),
    profile: (state.profile || []).map(p => ({
      label: p.label,
      value: p.value,
      note: p.note || '',
    })),
    goals: activeGoals.map(g => ({
      id: g.id,
      priority: g.priority,
      title: g.title,
      codes: g.codes || [],
      metric: g.metric || '',
    })),
    activeProblems: activeProblems.map(p => ({
      id: p.id,
      firstTrainingId: p.firstTrainingId || '',
      topicCode: p.topicCode || '',
      context: p.context || '',
      status: p.status,
      finding: p.finding,
      detail: p.detail || '',
      cause: p.cause || 'Zatím neznámá',
      drills: p.drills || [],
      verification: p.verification || '',
      recentHistory: (p.history || []).slice(-3),
    })),
    upcomingPrepared: upcomingPrepared.map(p => ({
      id: p.id,
      date: p.date,
      partOfDay: p.partOfDay || '',
      name: p.name || '',
      blockIds: p.blockIds || [],
      minutes: p.minutes || 0,
      topicCode: p.topicCode || '',
      problemId: p.problemId || '',
      sparringHint: p.sparringHint || '',
    })),
    recentTrainings,
    topicStats,
    topics: activeTopics.map(t => ({ code: t.code, area: t.area, name: t.name })),
    blocks: activeBlocks.map(b => ({
      id: b.id,
      plan: b.plan,
      name: b.name,
      topicCode: b.topicCode || '',
      minutes: b.minutes || 0,
      dose: b.dose || '',
      hint: b.hint || '',
    })),
  };
}

/**
 * Converts structured Gemini JSON rows into the exact 19-column inbox objects
 * accepted by `reconcileInbox`, marked `fromTsv: true` so local review decisions
 * sync cleanly through the normal 3-way merge without touching untouched Sheet rows.
 */
export function coachRowsToInboxFormat(rows) {
  if (!Array.isArray(rows)) return [];
  const emptyJunk = /^(?:-|–|—|n\/a|null|none|neuvedeno|prázdné|prazdne|\(prázdné\))$/i;
  const out = [];
  rows.forEach((raw, idx) => {
    if (!raw || typeof raw !== 'object') return;
    const obj = { rowNumber: 0, fingerprint: '', fromTsv: true, fromCoach: true, cells: [] };
    INBOX_HEADERS.forEach(h => {
      const s = h === 'Stav_zpracování' ? '' : String(raw[h] ?? '').trim();
      obj[h] = emptyJunk.test(s) ? '' : s;
    });
    if (!obj.Akce && !obj.Typ && !obj.ID) return;
    // Client-side mirror guard: never let non-percentage text in Pro_sparinga break Plán/Hodnocení/Problém!
    if (obj.Typ === 'Plán') {
      if (obj.Pro_sparinga) {
        if (!/^\d+(?:[.,]\d+)?\s*%?$/.test(obj.Pro_sparinga)) {
          obj.Poznámka = obj.Poznámka ? `${obj.Poznámka} ${obj.Pro_sparinga}` : obj.Pro_sparinga;
        }
        obj.Pro_sparinga = '';
      }
      obj.Zápasy = '';
      obj.Známka = '';
    } else if (obj.Typ === 'Hodnocení' || obj.Typ === 'Problém') {
      obj.Pro_sparinga = '';
      obj.Zápasy = '';
      obj.Minuty = '';
      obj.Část_dne = '';
    }
    obj.cells = INBOX_HEADERS.map(h => obj[h]);
    obj.fingerprint = `coach:${idx}:${obj.cells.slice(0, 18).join('|')}`;
    out.push(obj);
  });
  return out;
}

/**
 * Runs a non-destructive in-memory dry-run through `reconcileInbox` so the UI can
 * show the player EXACTLY which proposed rows will auto-accept and which will pause
 * in the poloautomat before applying anything.
 */
export function previewCoachProposal(state, rows) {
  const inboxRows = coachRowsToInboxFormat(rows);
  if (!inboxRows.length) {
    return { inboxRows: [], autoAccepted: [], needsReview: [], nextState: state };
  }
  const result = reconcileInbox(state, inboxRows);
  return {
    inboxRows,
    autoAccepted: result.autoAccepted,
    needsReview: result.needsReview,
    nextState: result.nextState,
  };
}

/**
 * Calls the `action: 'coach'` endpoint on the user's container-bound Apps Script.
 */
export async function askCoach(state, { message = '', audio = null, history = [] } = {}) {
  if (!isSyncConfigured(state)) {
    throw new Error('Hlasový trenér vyžaduje připojenou Google Tabulku (Nastavení → URL a tajný klíč).');
  }
  const { url, token } = state.sync;
  const context = buildCoachContext(state);

  const res = await fetch(url.trim(), {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain;charset=utf-8' },
    body: JSON.stringify({
      token: token.trim(),
      action: 'coach',
      message: String(message || '').trim(),
      audio: audio || null,
      history: (history || []).slice(-8),
      context,
    }),
    redirect: 'follow',
  });

  const text = await res.text();
  let json;
  try {
    json = JSON.parse(text);
  } catch {
    throw new Error('Server nevrátil platný JSON. Ověř, že jsi v Apps Scriptu nasadil novou verzi kódu.');
  }
  if (!json.ok) {
    let msg = json.error || 'Chyba při komunikaci s hlasovým trenérem.';
    if (/Neznámá akce:\s*coach/i.test(msg)) {
      msg = 'Apps Script v Google Tabulce má ještě starší verzi bez hlasového trenéra. Vlož aktuální apps-script/Code.gs a dej Nasadit → Spravovat nasazení → tužka → Nová verze → Nasadit.';
    }
    const err = new Error(msg);
    if (json.coachMissingKey) err.coachMissingKey = true;
    throw err;
  }

  return {
    model: json.model || '',
    transcript: json.transcript || '',
    reply: json.reply || '',
    followUpQuestion: json.followUpQuestion || '',
    rows: Array.isArray(json.rows) ? json.rows : [],
    volnaId: json.volnaId || context.volnaId,
  };
}

// ---------- Browser Voice I/O (Graceful feature detection) ----------

export function isAudioRecordingSupported() {
  return typeof navigator !== 'undefined' &&
    Boolean(navigator.mediaDevices?.getUserMedia) &&
    typeof MediaRecorder !== 'undefined';
}

export function isSpeechRecognitionSupported() {
  if (typeof window === 'undefined') return false;
  return Boolean(window.SpeechRecognition || window.webkitSpeechRecognition);
}

let cachedVoices = [];

export function isSpeechSynthesisSupported() {
  return typeof window !== 'undefined' && Boolean(window.speechSynthesis);
}

function loadSpeechVoices() {
  if (!isSpeechSynthesisSupported()) return [];
  try {
    const list = window.speechSynthesis.getVoices?.() || [];
    if (list.length) cachedVoices = list;
    return cachedVoices;
  } catch {
    return [];
  }
}

if (isSpeechSynthesisSupported()) {
  loadSpeechVoices();
  try {
    window.speechSynthesis.addEventListener?.('voiceschanged', loadSpeechVoices);
  } catch {}
}

export function findCzechVoice() {
  const voices = loadSpeechVoices();
  const czech = voices.filter(v =>
    /^(?:cs|ces|cze)(?:[-_]|$)/i.test(String(v.lang || '')) ||
    /\b(czech|češtin|česk|jakub|vlasta|anton[ií]n|zuzana)\b/i.test(String(v.name || ''))
  );
  if (!czech.length) return null;
  return czech.find(v => /natural|online|google|vlasta|antonin|zuzana/i.test(v.name)) || czech[0];
}

export function getSpeechVoiceInfo() {
  const voices = loadSpeechVoices();
  const czech = findCzechVoice();
  return { count: voices.length, czech, langs: [...new Set(voices.map(v => v.lang).filter(Boolean))].slice(0, 4) };
}

export function stopSpeaking() {
  try {
    if (isSpeechSynthesisSupported()) window.speechSynthesis.cancel();
  } catch {}
}

export function speakCzech(text) {
  if (!text || !isSpeechSynthesisSupported()) return false;
  try {
    const csVoice = findCzechVoice();
    window.speechSynthesis.cancel();
    const utter = new SpeechSynthesisUtterance(String(text));
    if (csVoice) {
      utter.voice = csVoice;
      utter.lang = csVoice.lang || 'cs-CZ';
    } else {
      // On Android (especially Brave), getVoices() can be empty even when Android system TTS is Czech
      utter.lang = 'cs-CZ';
    }
    utter.rate = 1.0;
    window.speechSynthesis.speak(utter);
    return true;
  } catch {
    return false;
  }
}

function blobToBase64(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      const str = String(reader.result || '');
      const comma = str.indexOf(',');
      resolve(comma >= 0 ? str.slice(comma + 1) : str);
    };
    reader.onerror = () => reject(new Error('Nepodařilo se zpracovat nahraný zvuk.'));
    reader.readAsDataURL(blob);
  });
}

export async function startAudioRecorder({ maxSeconds = 60, onTick, onLevel, onAutoStop } = {}) {
  if (!isAudioRecordingSupported()) {
    throw new Error('Tento prohlížeč nepodporuje nahrávání zvuku z mikrofonu.');
  }
  let stream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
    });
  } catch (err) {
    if (err?.name === 'NotAllowedError' || err?.name === 'PermissionDeniedError') {
      throw new Error('Přístup k mikrofonu je zablokovaný. Povol mikrofon v prohlížeči na bhulka.github.io/spinlab (ikona vlevo od adresy → Oprávnění → Mikrofon, u nainstalované aplikace na PC přes ⋮ → Informace o aplikaci → Nastavení webu).');
    }
    if (err?.name === 'NotFoundError' || err?.name === 'DevicesNotFoundError') {
      throw new Error('V zařízení nebyl nalezen žádný připojený mikrofon.');
    }
    throw new Error(err?.message || 'Nepodařilo se otevřít mikrofon.');
  }

  const preferredTypes = ['audio/webm;codecs=opus', 'audio/webm', 'audio/ogg;codecs=opus', 'audio/mp4'];
  const chosenMime = preferredTypes.find(t => typeof MediaRecorder.isTypeSupported === 'function' && MediaRecorder.isTypeSupported(t)) || '';
  const recorder = chosenMime ? new MediaRecorder(stream, { mimeType: chosenMime }) : new MediaRecorder(stream);
  const chunks = [];
  const startedAt = Date.now();
  let stopped = false;

  // Live microphone level meter so the user immediately sees the mic is picking up their voice!
  let audioCtx = null;
  let meterTimer = null;
  if (onLevel && typeof window !== 'undefined' && (window.AudioContext || window.webkitAudioContext)) {
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      audioCtx = new AC();
      const source = audioCtx.createMediaStreamSource(stream);
      const analyser = audioCtx.createAnalyser();
      analyser.fftSize = 256;
      source.connect(analyser);
      const dataArr = new Uint8Array(analyser.frequencyBinCount);
      meterTimer = setInterval(() => {
        if (stopped) return;
        analyser.getByteTimeDomainData(dataArr);
        let sumSq = 0;
        for (let i = 0; i < dataArr.length; i++) {
          const v = (dataArr[i] - 128) / 128;
          sumSq += v * v;
        }
        const rms = Math.sqrt(sumSq / dataArr.length);
        const pct = Math.min(100, Math.round(rms * 380));
        onLevel(pct);
      }, 90);
    } catch {}
  }

  recorder.ondataavailable = ev => {
    if (ev.data && ev.data.size > 0) chunks.push(ev.data);
  };

  const cleanup = () => {
    clearInterval(timer);
    if (meterTimer) clearInterval(meterTimer);
    if (audioCtx) { try { audioCtx.close(); } catch {} audioCtx = null; }
    stream.getTracks().forEach(t => { try { t.stop(); } catch {} });
  };

  const timer = setInterval(() => {
    const secs = Math.floor((Date.now() - startedAt) / 1000);
    if (onTick) onTick(secs);
    if (secs >= maxSeconds && !stopped) {
      stopped = true;
      if (onAutoStop) onAutoStop();
    }
  }, 250);

  recorder.start(250);

  return {
    stop() {
      return new Promise((resolve, reject) => {
        if (recorder.state === 'inactive') {
          cleanup();
          return reject(new Error('Nahrávání nebylo aktivní.'));
        }
        stopped = true;
        recorder.onstop = async () => {
          cleanup();
          try {
            const rawMime = recorder.mimeType || chosenMime || 'audio/webm';
            const cleanMime = rawMime.split(';')[0].trim() || 'audio/webm';
            const blob = new Blob(chunks, { type: cleanMime });
            if (!blob.size) {
              return reject(new Error('Nahrávka byla prázdná — mluv prosím o chvilku déle nebo zkontroluj mikrofon.'));
            }
            const data = await blobToBase64(blob);
            const durationSec = Math.max(1, Math.round((Date.now() - startedAt) / 1000));
            resolve({ mimeType: cleanMime, data, durationSec });
          } catch (err) {
            reject(err);
          }
        };
        recorder.onerror = () => {
          cleanup();
          reject(new Error('Chyba mikrofonu při nahrávání.'));
        };
        recorder.stop();
      });
    },
    cancel() {
      stopped = true;
      try { if (recorder.state !== 'inactive') recorder.stop(); } catch {}
      cleanup();
    },
  };
}

export function startCzechDictation({ onInterim, onFinal, onError, onEnd } = {}) {
  const SR = typeof window !== 'undefined' && (window.SpeechRecognition || window.webkitSpeechRecognition);
  if (!SR) throw new Error('Prohlížeč nepodporuje živý diktát — použij nahrávání hlasu nebo klávesnici.');
  const rec = new SR();
  rec.lang = 'cs-CZ';
  rec.interimResults = true;
  rec.continuous = false;
  rec.maxAlternatives = 1;

  let finalText = '';
  rec.onresult = ev => {
    let interim = '';
    for (let i = ev.resultIndex; i < ev.results.length; i++) {
      const piece = ev.results[i][0]?.transcript || '';
      if (ev.results[i].isFinal) finalText += (finalText ? ' ' : '') + piece.trim();
      else interim += piece;
    }
    if (onInterim) onInterim((finalText + (interim ? ' ' + interim : '')).trim());
  };
  rec.onerror = ev => {
    if (onError) onError(ev?.error || 'dictation-error');
  };
  rec.onend = () => {
    if (finalText && onFinal) onFinal(finalText.trim());
    if (onEnd) onEnd();
  };
  rec.start();
  return {
    stop() {
      try { rec.stop(); } catch {}
    },
  };
}
