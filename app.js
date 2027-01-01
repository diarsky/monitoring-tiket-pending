const TOKEN_KEY = 'jnt_pending_authtoken';
const AUTO_MODE_KEY = 'jnt_pending_auto_mode';
const AUTO_SEC_KEY = 'jnt_pending_auto_sec';
const SETTINGS_KEY = 'jnt_pending_settings';
const TRACKED_KEY = 'jnt_pending_tracked_map';
const DONE_KEY = 'jnt_pending_done_ids';
const MIN_INTERVAL_SEC = 10;

const CHECK_TOKEN_URL = 'https://jmsgw.jntexpress.id/authn/checkToken';
const WORK_ORDER_URL = 'https://jmsgw.jntexpress.id/servicequality/workOrder/page';
const PAGE_SIZE = 100;

const DEFAULT_REQUIRED_DPS = [
  'TCCLP241', 'ADIPALA', 'CILACAP', 'CLP03A', 'KROYA', 'MERTASINGA', 'NUSAWUNGU'
];

const DEFAULT_EXCLUDED_SOURCES = [
  'sistem kerja outgoing'
];

const ALL_DP_COLUMNS = [
  { key: 'acceptNetworkName', label: 'DP Penerima' },
  { key: 'dutyNetworkName', label: 'DP Penanggungjawab 1' },
  { key: 'secondDutyNetworkName', label: 'DP Penanggungjawab 2' },
  { key: 'registrationNetworkName', label: 'DP Register' },
  { key: 'oldAcceptNetworkName', label: 'DP Penerima Original' },
  { key: 'transferNetworkName', label: 'Asign DP Penanggungjawab' },
  { key: 'firstProcessNetworkName', label: 'DP Penanganan Pertama' },
  { key: 'appealNetworkName', label: 'DP Ajubanding' }
];

function loadJSON(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    if (raw) return JSON.parse(raw);
  } catch (e) {}
  return fallback;
}

function loadSettings() {
  const parsed = loadJSON(SETTINGS_KEY, {});
  return {
    filterEnabled: parsed.filterEnabled !== false,
    requiredDPs: Array.isArray(parsed.requiredDPs) && parsed.requiredDPs.length
      ? parsed.requiredDPs
      : DEFAULT_REQUIRED_DPS.slice(),
    activeColumns: Array.isArray(parsed.activeColumns) && parsed.activeColumns.length
      ? parsed.activeColumns
      : ALL_DP_COLUMNS.map(c => c.key),
    sourceFilterMode: parsed.sourceFilterMode === 'include' ? 'include' : 'exclude',
    sourceList: Array.isArray(parsed.sourceList)
      ? parsed.sourceList
      : DEFAULT_EXCLUDED_SOURCES.slice(),
    soundEnabled: parsed.soundEnabled !== false
  };
}

let settings = loadSettings();
// Simpan tiket yang pernah tampil & belum di-marking Done: { [ticketId]: { record, lastSeen } }
let trackedMap = loadJSON(TRACKED_KEY, {});
// Daftar ticketId yang sudah di-marking Done oleh pengguna
let doneIds = new Set(loadJSON(DONE_KEY, []));

// Data tiket Done (status diperbarui terus) dan tiket yang dihapus permanen
let doneMap = loadJSON('jnt_pending_done_map', {});
let deletedIds = new Set(loadJSON('jnt_pending_deleted_ids', []));
// Isi tab Sampah: { [ticketId]: { record, deletedAt, doneEntry } }
let trashMap = loadJSON('jnt_pending_trash_map', {});
// Tiket yang dihapus sebelum ada tab Sampah hanya tersisa nomornya
deletedIds.forEach(function (id) {
  if (!trashMap[id]) trashMap[id] = { record: { workOrderNo: id }, deletedAt: '-' };
});
// '' = pending saja (default), '*' = semua status, '1'..'5' = kode status sistem
const STATUS_CODES = [1, 2, 3, 4, 5];
let statusChoice = '';
// Tiket hari ini dari semua status (satu request per kode status)
let allRecords = new Map();
let activeTab = 'aktif';
// Done dan Sampah punya pilihan sendiri, default semua status
const viewChoice = { done: '*', sampah: '*' };
let confirmDeleteId = '';
let isRefreshingDone = false;

function saveState() {
  // Penyimpanan penuh tidak boleh menghentikan tampilan data
  try {
    localStorage.setItem(DONE_KEY, JSON.stringify(Array.from(doneIds)));
    localStorage.setItem('jnt_pending_deleted_ids', JSON.stringify(Array.from(deletedIds)));
    localStorage.setItem('jnt_pending_trash_map', JSON.stringify(trashMap));
    localStorage.setItem('jnt_pending_done_map', JSON.stringify(doneMap));
    localStorage.setItem(TRACKED_KEY, JSON.stringify(trackedMap));
  } catch (e) {
    console.warn('Gagal menyimpan riwayat tiket:', e);
  }
}

const metaText = document.getElementById('metaText');
const btnMode = document.getElementById('btnMode');
const intervalInput = document.getElementById('intervalInput');
const filterSwitch = document.getElementById('filterSwitch');
const btnStopAlarm = document.getElementById('btnStopAlarm');
const btnRefresh = document.getElementById('btnRefresh');
const btnSettings = document.getElementById('btnSettings');
const btnLogout = document.getElementById('btnLogout');
const errBox = document.getElementById('errBox');

const freshContainer = document.getElementById('freshContainer');
const freshCount = document.getElementById('freshCount');
const staleSection = document.getElementById('staleSection');
const staleContainer = document.getElementById('staleContainer');
const staleCount = document.getElementById('staleCount');

const authModal = document.getElementById('authModal');
const tokenInput = document.getElementById('tokenInput');
const tokenLen = document.getElementById('tokenLen');
const modalErr = document.getElementById('modalErr');
const btnVerify = document.getElementById('btnVerify');

const settingsModal = document.getElementById('settingsModal');
const btnCloseSettings = document.getElementById('btnCloseSettings');
const dpListInput = document.getElementById('dpListInput');
const dpColsList = document.getElementById('dpColsList');
const sourceListInput = document.getElementById('sourceListInput');
const soundToggle = document.getElementById('soundToggle');
const btnTestSound = document.getElementById('btnTestSound');
const btnResetSettings = document.getElementById('btnResetSettings');
const btnSaveSettings = document.getElementById('btnSaveSettings');

let audioCtx = null;
let alarmLoopTimer = null;
let isAlarmRinging = false;

function getAudio() {
  if (!audioCtx) audioCtx = new (window.AudioContext || window.webkitAudioContext)();
  if (audioCtx.state === 'suspended') audioCtx.resume();
  return audioCtx;
}

// Browser baru mengizinkan suara setelah halaman diklik atau ditekan tombol
['pointerdown', 'keydown'].forEach(function (ev) {
  document.addEventListener(ev, function () { try { getAudio(); } catch (e) {} });
});

let alarmNodes = [];

// Klakson darurat: enam hentakan dua nada sumbang yang menyapu cepat
function playSingleSirenBurst() {
  try {
    const ctx = getAudio();
    const out = ctx.createDynamicsCompressor();
    out.connect(ctx.destination);
    for (let i = 0; i < 6; i++) {
      const start = ctx.currentTime + i * 0.16;
      [i % 2 ? 2100 : 2960, i % 2 ? 2230 : 3140].forEach(function (f) {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'square';
        osc.frequency.setValueAtTime(f, start);
        osc.frequency.exponentialRampToValueAtTime(f * 0.55, start + 0.13);
        gain.gain.setValueAtTime(0.9, start);
        gain.gain.setValueAtTime(0, start + 0.13);
        osc.connect(gain);
        gain.connect(out);
        osc.start(start);
        osc.stop(start + 0.14);
        alarmNodes.push(osc);
        osc.onended = function () { alarmNodes = alarmNodes.filter(function (n) { return n !== osc; }); };
      });
    }
  } catch (e) {}
}

function playAlertSound(force) {
  if (!force && !settings.soundEnabled) return;
  if (isAlarmRinging) return; // Sudah bunyi, jangan tumpuk timer

  isAlarmRinging = true;
  if (btnStopAlarm) btnStopAlarm.style.display = 'inline-flex';
  playSingleSirenBurst();
  alarmLoopTimer = setInterval(playSingleSirenBurst, 960);
  btnTestSound.textContent = 'Matikan alarm';
}

function stopAlertSound() {
  alarmNodes.forEach(function (n) { try { n.stop(); } catch (e) {} });
  alarmNodes = [];
  btnTestSound.textContent = 'Tes Suara';
  isAlarmRinging = false;
  if (alarmLoopTimer) {
    clearInterval(alarmLoopTimer);
    alarmLoopTimer = null;
  }
  if (btnStopAlarm) btnStopAlarm.style.display = 'none';
}

if (btnStopAlarm) {
  btnStopAlarm.addEventListener('click', stopAlertSound);
}

let autoEnabled = localStorage.getItem(AUTO_MODE_KEY) !== '0';
let intervalSec = Math.max(MIN_INTERVAL_SEC, parseInt(localStorage.getItem(AUTO_SEC_KEY) || '10', 10) || 10);
let countdown = intervalSec;
let timerHandle = null;
let isLoading = false;
// Semua tiket dari tarikan terakhir (belum difilter), hanya di memori
let lastRecords = new Map();
let lastLoadTime = '';
const PAGE_RENDER = 60;
let renderLimit = PAGE_RENDER;

intervalInput.value = intervalSec;

function getTodayWIB() {
  return new Date(Date.now() + 7 * 3600 * 1000).toISOString().slice(0, 10);
}

function getNowTime() {
  const now = new Date();
  return String(now.getHours()).padStart(2, '0') + ':' +
    String(now.getMinutes()).padStart(2, '0') + ':' +
    String(now.getSeconds()).padStart(2, '0');
}

function esc(s) {
  return String(s == null || s === '' ? '-' : s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function strVal(row, key, fallbackKey) {
  let v = row && row[key];
  if ((v === undefined || v === null || String(v).trim() === '') && fallbackKey) {
    v = row && row[fallbackKey];
  }
  return (v === undefined || v === null || String(v).trim() === '') ? '-' : String(v).trim();
}

function getTicketId(row) {
  const wo = strVal(row, 'workOrderNo');
  if (wo !== '-') return wo;
  return strVal(row, 'waybillNo');
}

function isTargetDP(val) {
  if (!val || val === '-') return false;
  return settings.requiredDPs.includes(String(val).trim().toUpperCase());
}

function matchesRequiredDP(row) {
  for (const col of settings.activeColumns) {
    const raw = row && row[col];
    if (!raw) continue;
    if (isTargetDP(raw)) return true;
  }
  return false;
}

function normSource(v) {
  return String(v == null ? '' : v).trim().replace(/\s+/g, ' ').toLowerCase();
}

// Daftar kosong = semua sourceName tampil
function matchesSourceFilter(row) {
  const list = settings.sourceList.map(normSource).filter(Boolean);
  if (!list.length) return true;
  const isMatch = list.includes(normSource(row && row.sourceName));
  return settings.sourceFilterMode === 'include' ? isMatch : !isMatch;
}

function matchesRules(row) {
  return matchesRequiredDP(row) && matchesSourceFilter(row);
}

function isVisible(row) {
  return !settings.filterEnabled || matchesRules(row);
}

// Riwayat "Belum Done" hanya menyimpan tiket yang cocok aturan filter
function trackMatches() {
  lastRecords.forEach(function (r, id) {
    if (trashMap[id]) trashMap[id].record = r;
    if (doneIds.has(id) && !deletedIds.has(id)) updateDone(id, r);
    if (!doneIds.has(id) && !deletedIds.has(id) && matchesRules(r)) {
      trackedMap[id] = { record: r, lastSeen: lastLoadTime };
    } else {
      delete trackedMap[id];
    }
  });
  saveState();
}

function updateFilterUI() {
  if (filterSwitch) {
    filterSwitch.checked = settings.filterEnabled;
  }
}

function getSelectedSourceMode() {
  const checked = document.querySelector('input[name="sourceFilterMode"]:checked');
  return checked && checked.value === 'include' ? 'include' : 'exclude';
}

function setSelectedSourceMode(mode) {
  const target = mode === 'include' ? 'include' : 'exclude';
  const radios = document.querySelectorAll('input[name="sourceFilterMode"]');
  radios.forEach(function (r) {
    r.checked = (r.value === target);
  });
}

function updateDone(id, record) {
  const old = doneMap[id];
  doneMap[id] = { record: record, doneAt: old ? old.doneAt : '-', checkedAt: getNowTime(), lastSeen: getNowTime() };
}

function renderDPItem(label, val) {
  if (val === '-') return '';
  const hitClass = isTargetDP(val) ? ' hit' : '';
  return '<div class="dp-item' + hitClass + '">' +
    '<div class="kv-label">' + esc(label) + '</div>' +
    '<div class="kv-val">' + esc(val) + '</div>' +
  '</div>';
}

function kv(label, val) {
  return '<div><div class="kv-label">' + label + '</div><div class="kv-val">' + esc(val) + '</div></div>';
}

function cardActions(entry, id, isDone) {
  const status = strVal(entry.record, 'statusName');
  const main = isDone
    ? '<button type="button" class="btn-status st-' + (entry.record._status || 0) + '" data-status title="Klik untuk periksa ulang">Status terbaru: ' + esc(status) + ' &#8635;</button>'
    : '<button type="button" class="btn-done" data-done-id="' + esc(id) + '">Tandai selesai</button>';
  const undo = isDone ? '<button type="button" class="btn-undo" data-undo-id="' + esc(id) + '">Kembalikan</button>' : '';
  return '<div class="card-actions">' + main + undo +
    '<button type="button" class="btn-delete" data-delete-id="' + esc(id) + '">' +
    (confirmDeleteId === id ? 'Klik lagi untuk hapus' : 'Hapus') + '</button></div>';
}

function buildCardHTML(entry, isStale, isDone) {
  const r = entry.record;
  const urgency = strVal(r, 'emergencyLevelName');
  const sourceName = strVal(r, 'sourceName');
  const restricted = normSource(sourceName) === 'sistem kerja outgoing';

  return '<article class="card' + (isStale ? ' stale-card' : '') + '">' +
    '<div class="card-head">' +
      '<div>' +
        '<div class="card-title">' + esc(strVal(r, 'workOrderNo')) + '</div>' +
        '<div class="card-sub">AWB ' + esc(strVal(r, 'waybillNo')) + '</div>' +
      '</div>' +
      '<div class="badges">' +
        '<span class="badge st-' + (r._status || 0) + '">' + esc(strVal(r, 'statusName')) + '</span>' +
        (urgency !== '-' ? '<span class="badge badge-urg">' + esc(urgency) + '</span>' : '') +
      '</div>' +
    '</div>' +
    '<div class="time-box">' +
      kv('Total waktu ticketing', strVal(r, 'totalDurationStr', 'totalDuration')) +
      kv('Sisa waktu respons', strVal(r, 'surplusProcessTime')) +
    '</div>' +
    '<div class="source-box' + (restricted ? ' restricted' : '') + '">' +
      '<div class="kv-label">Sumber tiket</div>' +
      '<div class="source-val">' + esc(sourceName) + '</div>' +
      (restricted ? '<span class="source-note">Jangan dikerjakan DP</span>' : '') +
    '</div>' +
    '<div class="dp-grid">' +
      ALL_DP_COLUMNS.map(function (c) { return renderDPItem(c.label, strVal(r, c.key)); }).join('') +
    '</div>' +
    '<div class="card-foot">' +
      (entry.deletedAt
        ? '<span class="seen-time">Dihapus ' + esc(entry.deletedAt) + '</span>' +
          '<button type="button" class="btn-status" data-restore-id="' + esc(getTicketId(r)) + '">Pulihkan</button>'
        : '<span class="seen-time">' + (isDone
        ? 'Selesai ' + esc(entry.doneAt) + '<br>Status dicek ' + esc(entry.checkedAt || 'belum')
        : 'Terlihat ' + esc(entry.lastSeen)) + '</span>' +
      cardActions(entry, getTicketId(r), isDone)) +
    '</div>' +
  '</article>';
}

function renderList(container, entries, isStale, isDone) {
  let html = entries.slice(0, renderLimit).map(function (e) { return buildCardHTML(e, isStale, isDone); }).join('');
  if (entries.length > renderLimit) {
    html += '<button type="button" class="btn-more" data-more>Tampilkan lebih banyak (' + (entries.length - renderLimit) + ' lagi)</button>';
  }
  container.innerHTML = html;
}

function matchesStatus(entry, choice) {
  return choice === '*' || String(entry.record._status || 2) === (choice || '2');
}

document.getElementById('statusFilter').addEventListener('change', function (e) {
  if (activeTab === 'aktif') statusChoice = e.target.value;
  else viewChoice[activeTab] = e.target.value;
  renderLimit = PAGE_RENDER;
  if (statusChoice) refreshDoneStatuses();
  renderSections();
});

function renderSections() {
  const fresh = [];
  const stale = [];
  (statusChoice ? allRecords : lastRecords).forEach(function (r, id) {
    if (!doneIds.has(id) && !deletedIds.has(id) && isVisible(r)) fresh.push({ record: r, lastSeen: lastLoadTime });
  });
  Object.keys(trackedMap).forEach(function (id) {
    if (!doneIds.has(id) && !deletedIds.has(id) && !lastRecords.has(id) && !(statusChoice && allRecords.has(id)) && isVisible(trackedMap[id].record)) stale.push(trackedMap[id]);
  });

  const freshShown = fresh.filter(function (e) { return matchesStatus(e, statusChoice); });
  const staleShown = stale.filter(function (e) { return matchesStatus(e, statusChoice); });
  freshCount.textContent = freshShown.length;
  renderList(freshContainer, freshShown, false);
  if (!freshShown.length) {
    const msg = statusChoice && isRefreshingDone ? 'Memuat tiket...'
      : statusChoice && fresh.length ? 'Tidak ada tiket dengan status ini.'
      : !lastLoadTime ? 'Data belum dimuat.'
      : settings.filterEnabled && lastRecords.size ? 'Tidak ada tiket yang cocok. Matikan Filter untuk melihat semua.'
      : 'Tidak ada tiket pending hari ini.';
    freshContainer.innerHTML = '<div class="empty">' + msg + '</div>';
  }

  staleCount.textContent = staleShown.length;
  staleSection.style.display = staleShown.length ? 'block' : 'none';
  renderList(staleContainer, staleShown, true);

  const done = Object.keys(doneMap).reverse().map(function (id) { return doneMap[id]; }).filter(function (e) { return matchesStatus(e, viewChoice.done); });
  const trash = Object.keys(trashMap).reverse().map(function (id) { return trashMap[id]; }).filter(function (e) { return matchesStatus(e, viewChoice.sampah); });
  document.getElementById('statusFilter').value = activeTab === 'aktif' ? statusChoice : viewChoice[activeTab];
  document.getElementById('tabTrashCount').textContent = trash.length;
  renderList(document.getElementById('trashContainer'), trash, false, false);
  if (!trash.length) document.getElementById('trashContainer').innerHTML = '<div class="empty">' + (viewChoice.sampah !== '*' ? 'Tidak ada tiket dengan status ini.' : 'Tempat sampah kosong.') + '</div>';
  document.getElementById('viewTrash').hidden = activeTab !== 'sampah';
  document.getElementById('tabActiveCount').textContent = freshShown.length + staleShown.length;
  document.getElementById('tabDoneCount').textContent = done.length;
  renderList(document.getElementById('doneContainer'), done, false, true);
  if (!done.length) document.getElementById('doneContainer').innerHTML = '<div class="empty">' + (viewChoice.done !== '*' ? 'Tidak ada tiket dengan status ini.' : 'Belum ada tiket yang ditandai selesai.') + '</div>';
  document.getElementById('viewActive').hidden = activeTab !== 'aktif';
  document.getElementById('viewDone').hidden = activeTab !== 'done';

  if (lastLoadTime) {
    metaText.textContent = 'Ditarik ' + lastRecords.size + ', tampil ' + freshShown.length +
      (settings.filterEnabled ? '' : ' (filter mati)') + ', pukul ' + lastLoadTime + ' (versi 7)';
  }
}

document.addEventListener('click', function (e) {
  if (e.target.closest('[data-more]')) {
    renderLimit += PAGE_RENDER;
    renderSections();
    return;
  }
  const tab = e.target.closest('[data-tab]');
  if (tab) {
    activeTab = tab.getAttribute('data-tab');
    renderLimit = PAGE_RENDER;
    document.querySelectorAll('[data-tab]').forEach(function (b) { b.classList.toggle('on', b === tab); });
    renderSections();
    return;
  }
  const restore = e.target.closest('[data-restore-id]');
  if (restore) {
    const backId = restore.getAttribute('data-restore-id');
    const item = trashMap[backId];
    if (!item) return;
    deletedIds.delete(backId);
    delete trashMap[backId];
    if (item.doneEntry) {
      doneMap[backId] = item.doneEntry;
    } else if (!doneIds.has(backId) && item.record.statusName) {
      trackedMap[backId] = { record: item.record, lastSeen: lastLoadTime || item.deletedAt };
    }
    saveState();
    renderSections();
    return;
  }
  const undo = e.target.closest('[data-undo-id]');
  if (undo) {
    const undoId = undo.getAttribute('data-undo-id');
    const item = doneMap[undoId];
    if (!item) return;
    doneIds.delete(undoId);
    delete doneMap[undoId];
    trackedMap[undoId] = { record: item.record, lastSeen: item.lastSeen || item.checkedAt || '-' };
    saveState();
    renderSections();
    return;
  }
  if (e.target.closest('[data-status]')) {
    refreshDoneStatuses();
    return;
  }
  const del = e.target.closest('[data-delete-id]');
  if (del) {
    const delId = del.getAttribute('data-delete-id');
    if (confirmDeleteId !== delId) {
      confirmDeleteId = delId;
      setTimeout(function () {
        if (confirmDeleteId === delId) { confirmDeleteId = ''; renderSections(); }
      }, 4000);
    } else {
      confirmDeleteId = '';
      const entry = doneMap[delId] || trackedMap[delId];
      const record = lastRecords.get(delId) || allRecords.get(delId) || (entry && entry.record) || { workOrderNo: delId };
      trashMap[delId] = { record: record, deletedAt: getTodayWIB() + ' ' + getNowTime(), doneEntry: doneMap[delId] || null };
      deletedIds.add(delId);
      delete trackedMap[delId];
      delete doneMap[delId];
      saveState();
    }
    renderSections();
    return;
  }
  const btn = e.target.closest('[data-done-id]');
  if (!btn) return;
  const id = btn.getAttribute('data-done-id');
  const record = lastRecords.get(id) || allRecords.get(id) || (trackedMap[id] && trackedMap[id].record);
  if (!record) return;
  doneIds.add(id);
  doneMap[id] = { record: record, doneAt: getTodayWIB() + ' ' + getNowTime(), checkedAt: lastRecords.has(id) ? lastLoadTime : '', lastSeen: lastLoadTime };
  delete trackedMap[id];
  saveState();
  renderSections();
});

function openSettingsModal() {
  dpListInput.value = settings.requiredDPs.join(', ');
  dpColsList.innerHTML = ALL_DP_COLUMNS.map(function (c) {
    const checked = settings.activeColumns.includes(c.key) ? ' checked' : '';
    return '<label class="check-item">' +
      '<input type="checkbox" value="' + esc(c.key) + '"' + checked + '>' +
      '<span>' + esc(c.label) + '</span>' +
    '</label>';
  }).join('');
  setSelectedSourceMode(settings.sourceFilterMode);
  sourceListInput.value = settings.sourceList.join(', ');
  soundToggle.checked = settings.soundEnabled;
  settingsModal.classList.add('show');
}

function closeSettingsModal() {
  settingsModal.classList.remove('show');
}

function stopAutoTimer() {
  if (timerHandle) {
    clearInterval(timerHandle);
    timerHandle = null;
  }
}

function updateModeUI() {
  if (autoEnabled) {
    btnMode.classList.add('active');
    btnMode.textContent = 'Auto ' + countdown + 's';
  } else {
    btnMode.classList.remove('active');
    btnMode.textContent = 'Manual';
  }
}

function startAutoTimer() {
  stopAutoTimer();
  if (!autoEnabled || !localStorage.getItem(TOKEN_KEY)) {
    updateModeUI();
    return;
  }
  countdown = intervalSec;
  updateModeUI();
  timerHandle = setInterval(function () {
    if (isLoading) return;
    countdown -= 1;
    if (countdown <= 0) {
      countdown = intervalSec;
      updateModeUI();
      loadPendingData();
    } else {
      updateModeUI();
    }
  }, 1000);
}

function showAuthModal(msg) {
  stopAutoTimer();
  authModal.classList.add('show');
  btnRefresh.disabled = true;
  btnLogout.style.display = 'none';
  if (msg) {
    modalErr.textContent = msg;
    modalErr.style.display = 'block';
  } else {
    modalErr.style.display = 'none';
  }
  tokenInput.focus();
}

function hideAuthModal() {
  authModal.classList.remove('show');
  btnRefresh.disabled = false;
  btnLogout.style.display = 'inline-flex';
  updateModeUI();
}

async function verifyToken(token) {
  const res = await fetch(CHECK_TOKEN_URL, {
    method: 'GET',
    headers: {
      'accept': 'application/json, text/plain, */*',
      'lang': 'ID',
      'langtype': 'ID',
      'routename': 'checkToken',
      'timezone': 'GMT+0700',
      'authtoken': token
    }
  });
  if (!res.ok) {
    return { valid: false, message: 'HTTP ' + res.status };
  }
  const json = await res.json();
  if (typeof json.succ === 'boolean') {
    return { valid: json.succ, message: json.msg || (json.succ ? 'Valid' : 'Token tidak berlaku / expired') };
  }
  if (json.code === 1 || json.code === 200 || json.code === 0) {
    return { valid: true, message: 'Valid' };
  }
  return { valid: false, message: json.msg || 'Token tidak berlaku / expired' };
}

function requestOrders(token, extra) {
  return fetch(WORK_ORDER_URL, {
        method: 'POST',
        headers: {
          'accept': 'application/json, text/plain, */*',
          'content-type': 'application/json;charset=UTF-8',
          'lang': 'ID',
          'langtype': 'ID',
          'routename': 'ordinaryOrder',
          'routernamelist': '%E6%9C%8D%E5%8A%A1%E8%B4%A8%E9%87%8F%3E%E5%AE%A2%E6%9C%8D%3E%E5%B7%A5%E5%8D%95%E7%AE%A1%E7%90%86%3E%E6%99%AE%E9%80%9A%E5%B7%A5%E5%8D%95%E7%AE%A1%E7%90%86',
          'timezone': 'GMT+0700',
          'authtoken': token
        },
        body: JSON.stringify(Object.assign({
          size: PAGE_SIZE,
          statusList: [2],
          otherType: 0,
          orderNoList: [],
          timeType: 1,
          pickCustomerCode: [],
          orderSourceCodeList: [],
          orderSourceIncludeFlag: 1,
          oderType: 1,
          numberType: 1,
          type: '1',
          appealStatus: [],
          countryId: '1'
        }, extra))
      });
}

// Diambil per kode status supaya tiap tiket diketahui statusnya
async function fetchStatuses(token, codes, extra) {
  const found = new Map();
  for (const code of codes) {
    let fetched = 0;
    for (let current = 1; ; current++) {
      const res = await requestOrders(token, Object.assign({ current: current, statusList: [code] }, extra));
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const json = await res.json();
      if (json.succ === false) throw new Error(json.msg || 'Ditolak server');
      const records = (json.data && json.data.records) || [];
      records.forEach(function (r) {
        r._status = code;
        found.set(getTicketId(r), r);
      });
      fetched += records.length;
      if (records.length < PAGE_SIZE || fetched >= json.data.total) break;
    }
  }
  return found;
}

function dayRange(from, to) {
  const start = from + ' 00:00:00';
  const end = to + ' 23:59:59';
  return { searchTime: [start, end], registrationStartTime: start, registrationEndTime: end };
}

// Memperbarui daftar semua status dan status terbaru tiket Done
async function refreshDoneStatuses() {
  const token = (localStorage.getItem(TOKEN_KEY) || '').trim();
  if (!token || isRefreshingDone || (!statusChoice && !Object.keys(doneMap).length)) return;
  isRefreshingDone = true;
  const choice = statusChoice;
  try {
    const today = getTodayWIB();
    // Satu status saja sudah cukup kalau tidak ada tiket Done yang perlu dicek
    const codes = choice && choice !== '*' && !Object.keys(doneMap).length ? [Number(choice)] : STATUS_CODES;
    allRecords = await fetchStatuses(token, codes, dayRange(today, today));
    allRecords.forEach(function (r, id) { if (trashMap[id]) trashMap[id].record = r; });
    allRecords.forEach(function (r, id) { if (doneMap[id]) updateDone(id, r); });

    // Tiket Done dari hari sebelumnya dicari lewat nomornya (30 hari terakhir)
    const from = new Date(Date.now() - 30 * 86400000).toISOString().slice(0, 10);
    let missing = Object.keys(doneMap).filter(function (id) { return !allRecords.has(id); });
    for (const key of ['workOrderNo', 'waybillNo']) {
      const found = new Set();
      for (let i = 0; i < missing.length; i += 50) {
        const numbers = missing.slice(i, i + 50)
          .map(function (id) { return doneMap[id] && strVal(doneMap[id].record, key); })
          .filter(function (n) { return n && n !== '-'; });
        if (!numbers.length) continue;
        const result = await fetchStatuses(token, STATUS_CODES, Object.assign({ orderNoList: numbers }, dayRange(from, today)));
        result.forEach(function (r, id) {
          if (doneMap[id]) { updateDone(id, r); found.add(id); }
        });
      }
      missing = missing.filter(function (id) { return !found.has(id); });
    }
    saveState();
  } catch (e) {
    errBox.textContent = 'Gagal memuat semua status: ' + e.message;
    errBox.style.display = 'block';
  } finally {
    isRefreshingDone = false;
    // Pilihan diganti saat masih memuat: ambil ulang
    if (choice !== statusChoice) refreshDoneStatuses();
    renderSections();
  }
}

async function loadPendingData() {
  if (isLoading) return;
  const token = (localStorage.getItem(TOKEN_KEY) || '').trim();
  if (!token) {
    showAuthModal('');
    return;
  }

  const dateStr = getTodayWIB();
  const startTime = dateStr + ' 00:00:00';
  const endTime = dateStr + ' 23:59:59';

  isLoading = true;
  errBox.style.display = 'none';
  btnRefresh.disabled = true;
  btnRefresh.classList.add('spin');
  metaText.textContent = 'Memuat...';

  const nowTime = getNowTime();
  const records_ = new Map();
  let totalFetched = 0;
  let total = null;
  let current = 1;

  try {
    while (true) {
      const res = await requestOrders(token, { current: current, searchTime: [startTime, endTime], registrationStartTime: startTime, registrationEndTime: endTime });

      if (res.status === 401) {
        localStorage.removeItem(TOKEN_KEY);
        showAuthModal('Token expired. Silakan masukkan token baru.');
        return;
      }
      if (!res.ok) {
        throw new Error('HTTP ' + res.status);
      }

      const json = await res.json();
      if (json && json.succ === false) {
        throw new Error(json.msg || 'Permintaan ditolak server');
      }
      const data = (json && json.data) ? json.data : {};
      const records = Array.isArray(data.records) ? data.records : [];
      if (total === null && typeof data.total === 'number') total = data.total;

      totalFetched += records.length;
      for (const r of records) {
        r._status = 2;
        records_.set(getTicketId(r), r);
      }

      if (records.length === 0 || records.length < PAGE_SIZE) break;
      if (total !== null && totalFetched >= total) break;
      current += 1;
    }

    lastRecords = records_;
    lastLoadTime = nowTime;
    trackMatches();
    renderSections();

    refreshDoneStatuses();

    // Alarm hanya untuk tiket yang cocok aturan, walau filter tampilan mati
    const alarmNeeded = Array.from(lastRecords).some(function (p) {
      return !doneIds.has(p[0]) && !deletedIds.has(p[0]) && matchesRules(p[1]);
    });
    if (alarmNeeded) playAlertSound(false);
  } catch (err) {
    errBox.textContent = 'Gagal memuat data: ' + err.message;
    errBox.style.display = 'block';
    metaText.textContent = 'Gagal memuat • ' + nowTime;
  } finally {
    isLoading = false;
    btnRefresh.disabled = false;
    btnRefresh.classList.remove('spin');
    if (autoEnabled) {
      countdown = intervalSec;
      updateModeUI();
    }
  }
}

filterSwitch.addEventListener('change', function () {
  settings.filterEnabled = filterSwitch.checked;
  localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
  renderLimit = PAGE_RENDER;
  renderSections();
});

btnSettings.addEventListener('click', openSettingsModal);
btnCloseSettings.addEventListener('click', closeSettingsModal);
settingsModal.addEventListener('click', function (e) {
  if (e.target === settingsModal) closeSettingsModal();
});
btnTestSound.addEventListener('click', function () {
  if (isAlarmRinging) stopAlertSound();
  else playAlertSound(true);
});
btnResetSettings.addEventListener('click', function () {
  dpListInput.value = DEFAULT_REQUIRED_DPS.join(', ');
  dpColsList.querySelectorAll('input').forEach(function (el) { el.checked = true; });
  setSelectedSourceMode('exclude');
  sourceListInput.value = DEFAULT_EXCLUDED_SOURCES.join(', ');
  soundToggle.checked = true;
});
btnSaveSettings.addEventListener('click', function () {
  const dps = dpListInput.value
    .split(/[\n,]+/)
    .map(function (s) { return s.trim().toUpperCase(); })
    .filter(Boolean);
  const cols = Array.from(dpColsList.querySelectorAll('input[type="checkbox"]:checked'))
    .map(function (el) { return el.value; });
  const sources = sourceListInput.value
    .split(/[\n,]+/)
    .map(function (s) { return s.trim(); })
    .filter(Boolean);

  settings = {
    filterEnabled: settings.filterEnabled,
    requiredDPs: dps.length ? dps : DEFAULT_REQUIRED_DPS.slice(),
    activeColumns: cols.length ? cols : ALL_DP_COLUMNS.map(c => c.key),
    sourceFilterMode: getSelectedSourceMode(),
    sourceList: sources,
    soundEnabled: soundToggle.checked
  };
  localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
  updateFilterUI();
  closeSettingsModal();
  if (!settings.soundEnabled) stopAlertSound();
  trackMatches();
  renderSections();
});

btnMode.addEventListener('click', function () {
  autoEnabled = !autoEnabled;
  localStorage.setItem(AUTO_MODE_KEY, autoEnabled ? '1' : '0');
  if (autoEnabled) {
    startAutoTimer();
  } else {
    stopAutoTimer();
    updateModeUI();
  }
});

intervalInput.addEventListener('input', function () {
  let val = parseInt(intervalInput.value, 10);
  if (isNaN(val) || val < MIN_INTERVAL_SEC) return;
  intervalSec = val;
  localStorage.setItem(AUTO_SEC_KEY, String(val));
  if (autoEnabled) {
    startAutoTimer();
  }
});

intervalInput.addEventListener('blur', function () {
  let val = parseInt(intervalInput.value, 10);
  if (isNaN(val) || val < MIN_INTERVAL_SEC) val = MIN_INTERVAL_SEC;
  intervalSec = val;
  intervalInput.value = val;
  localStorage.setItem(AUTO_SEC_KEY, String(val));
  if (autoEnabled) {
    startAutoTimer();
  }
});

tokenInput.addEventListener('input', function () {
  tokenLen.textContent = tokenInput.value.trim().length + ' / 32';
});

btnVerify.addEventListener('click', async function () {
  const token = tokenInput.value.trim();
  if (!token) {
    showAuthModal('AuthToken tidak boleh kosong.');
    return;
  }
  btnVerify.disabled = true;
  btnVerify.textContent = 'Memeriksa...';
  modalErr.style.display = 'none';
  try {
    const result = await verifyToken(token);
    if (!result.valid) {
      showAuthModal(result.message);
      return;
    }
    localStorage.setItem(TOKEN_KEY, token);
    tokenInput.value = '';
    tokenLen.textContent = '0 / 32';
    hideAuthModal();
    loadPendingData();
    startAutoTimer();
  } catch (e) {
    showAuthModal('Gagal verifikasi: ' + e.message);
  } finally {
    btnVerify.disabled = false;
    btnVerify.textContent = 'Verifikasi & Masuk';
  }
});

btnRefresh.addEventListener('click', loadPendingData);

btnLogout.addEventListener('click', function () {
  stopAutoTimer();
  localStorage.removeItem(TOKEN_KEY);
  lastRecords = new Map();
  allRecords = new Map();
  lastLoadTime = '';
  stopAlertSound();
  freshContainer.innerHTML = '<div class="empty">Menunggu verifikasi AuthToken...</div>';
  staleSection.style.display = 'none';
  metaText.textContent = 'Token dihapus.';
  showAuthModal('');
});

(async function boot() {
  updateModeUI();
  updateFilterUI();
  renderSections();
  const saved = (localStorage.getItem(TOKEN_KEY) || '').trim();
  if (!saved) {
    metaText.textContent = 'AuthToken belum tersedia.';
    showAuthModal('');
    return;
  }
  metaText.textContent = 'Memeriksa token...';
  try {
    const result = await verifyToken(saved);
    if (!result.valid) {
      localStorage.removeItem(TOKEN_KEY);
      metaText.textContent = 'AuthToken tidak berlaku.';
      showAuthModal(result.message);
      return;
    }
    hideAuthModal();
    loadPendingData();
    startAutoTimer();
  } catch (e) {
    showAuthModal('Gagal mengecek token: ' + e.message);
  }
})();