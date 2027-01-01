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

function saveState() {
  // Penyimpanan penuh tidak boleh menghentikan tampilan data
  try {
    localStorage.setItem(DONE_KEY, JSON.stringify(Array.from(doneIds)));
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

function playSingleSirenBurst() {
  try {
    if (!audioCtx) {
      audioCtx = new (window.AudioContext || window.webkitAudioContext)();
    }
    if (audioCtx.state === 'suspended') {
      audioCtx.resume();
    }
    const now = audioCtx.currentTime;
    // Sirine 2-nada cepat & kencang (ala alarm darurat)
    const freqs = [1450, 880, 1450, 880];
    freqs.forEach(function (f, i) {
      const start = now + i * 0.16;
      const osc = audioCtx.createOscillator();
      const gain = audioCtx.createGain();

      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(f, start);
      osc.frequency.linearRampToValueAtTime(i % 2 === 0 ? 1700 : 620, start + 0.15);

      gain.gain.setValueAtTime(0.001, start);
      gain.gain.exponentialRampToValueAtTime(0.85, start + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.001, start + 0.155);

      osc.connect(gain);
      gain.connect(audioCtx.destination);
      osc.start(start);
      osc.stop(start + 0.16);
    });
  } catch (e) {}
}

function playAlertSound(force) {
  if (!force && !settings.soundEnabled) return;
  if (isAlarmRinging) return; // Sudah bunyi, jangan tumpuk timer

  isAlarmRinging = true;
  if (btnStopAlarm) btnStopAlarm.style.display = 'inline-flex';
  playSingleSirenBurst();
  alarmLoopTimer = setInterval(playSingleSirenBurst, 750);
}

function stopAlertSound() {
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
    if (!doneIds.has(id) && matchesRules(r)) {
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

function buildCardHTML(entry, isStale) {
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
        '<span class="badge">' + esc(strVal(r, 'statusName')) + '</span>' +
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
      '<span class="seen-time">Terlihat ' + esc(entry.lastSeen) + '</span>' +
      '<button type="button" class="btn-done" data-done-id="' + esc(getTicketId(r)) + '">Tandai selesai</button>' +
    '</div>' +
  '</article>';
}

function renderList(container, entries, isStale) {
  let html = entries.slice(0, renderLimit).map(function (e) { return buildCardHTML(e, isStale); }).join('');
  if (entries.length > renderLimit) {
    html += '<button type="button" class="btn-more" data-more>Tampilkan lebih banyak (' + (entries.length - renderLimit) + ' lagi)</button>';
  }
  container.innerHTML = html;
}

function renderSections() {
  const fresh = [];
  const stale = [];
  lastRecords.forEach(function (r, id) {
    if (!doneIds.has(id) && isVisible(r)) fresh.push({ record: r, lastSeen: lastLoadTime });
  });
  Object.keys(trackedMap).forEach(function (id) {
    if (!doneIds.has(id) && !lastRecords.has(id) && isVisible(trackedMap[id].record)) stale.push(trackedMap[id]);
  });

  freshCount.textContent = fresh.length;
  renderList(freshContainer, fresh, false);
  if (!fresh.length) {
    const msg = !lastLoadTime ? 'Data belum dimuat.'
      : settings.filterEnabled && lastRecords.size ? 'Tidak ada tiket yang cocok. Matikan Filter untuk melihat semua.'
      : 'Tidak ada tiket pending hari ini.';
    freshContainer.innerHTML = '<div class="empty">' + msg + '</div>';
  }

  staleCount.textContent = stale.length;
  staleSection.style.display = stale.length ? 'block' : 'none';
  renderList(staleContainer, stale, true);

  if (lastLoadTime) {
    metaText.textContent = 'Ditarik ' + lastRecords.size + ', tampil ' + fresh.length +
      (settings.filterEnabled ? '' : ' (filter mati)') + ', pukul ' + lastLoadTime;
  }
}

document.addEventListener('click', function (e) {
  if (e.target.closest('[data-more]')) {
    renderLimit += PAGE_RENDER;
    renderSections();
    return;
  }
  const btn = e.target.closest('[data-done-id]');
  if (!btn) return;
  const id = btn.getAttribute('data-done-id');
  if (!id) return;
  doneIds.add(id);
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
      const res = await fetch(WORK_ORDER_URL, {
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
        body: JSON.stringify({
          current: current,
          size: PAGE_SIZE,
          statusList: [2],
          otherType: 0,
          orderNoList: [],
          timeType: 1,
          searchTime: [startTime, endTime],
          registrationStartTime: startTime,
          registrationEndTime: endTime,
          pickCustomerCode: [],
          orderSourceCodeList: [],
          orderSourceIncludeFlag: 1,
          oderType: 1,
          numberType: 1,
          type: '1',
          appealStatus: [],
          countryId: '1'
        })
      });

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

    // Alarm hanya untuk tiket yang cocok aturan, walau filter tampilan mati
    const alarmNeeded = Array.from(lastRecords).some(function (p) {
      return !doneIds.has(p[0]) && matchesRules(p[1]);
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
  playSingleSirenBurst();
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