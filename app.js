const TOKEN_KEY = 'jnt_pending_authtoken';
const AUTO_MODE_KEY = 'jnt_pending_auto_mode';
const AUTO_SEC_KEY = 'jnt_pending_auto_sec';
const MIN_INTERVAL_SEC = 10;

const CHECK_TOKEN_URL = 'https://jmsgw.jntexpress.id/authn/checkToken';
const WORK_ORDER_URL = 'https://jmsgw.jntexpress.id/servicequality/workOrder/page';
const PAGE_SIZE = 100;

// Wajib ada minimal di salah satu kolom DP agar kartu ditampilkan
const REQUIRED_DPS = [
  'TCCLP241', 'ADIPALA', 'CILACAP', 'CLP03A', 'KROYA', 'MERTASINGA', 'NUSAWUNGU'
];

const DP_COLUMNS = [
  'acceptNetworkName',
  'dutyNetworkName',
  'secondDutyNetworkName',
  'registrationNetworkName',
  'oldAcceptNetworkName',
  'transferNetworkName',
  'firstProcessNetworkName',
  'appealNetworkName'
];

const metaText = document.getElementById('metaText');
const btnMode = document.getElementById('btnMode');
const intervalInput = document.getElementById('intervalInput');
const btnRefresh = document.getElementById('btnRefresh');
const btnLogout = document.getElementById('btnLogout');
const errBox = document.getElementById('errBox');
const cardsContainer = document.getElementById('cardsContainer');

const authModal = document.getElementById('authModal');
const tokenInput = document.getElementById('tokenInput');
const tokenLen = document.getElementById('tokenLen');
const modalErr = document.getElementById('modalErr');
const btnVerify = document.getElementById('btnVerify');

let autoEnabled = localStorage.getItem(AUTO_MODE_KEY) !== '0';
let intervalSec = Math.max(MIN_INTERVAL_SEC, parseInt(localStorage.getItem(AUTO_SEC_KEY) || '10', 10) || 10);
let countdown = intervalSec;
let timerHandle = null;
let isLoading = false;

intervalInput.value = intervalSec;

function getTodayWIB() {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return y + '-' + m + '-' + d;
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

function isTargetDP(val) {
  if (!val || val === '-') return false;
  return REQUIRED_DPS.includes(String(val).trim().toUpperCase());
}

function matchesRequiredDP(row) {
  for (const col of DP_COLUMNS) {
    const raw = row && row[col];
    if (!raw) continue;
    if (isTargetDP(raw)) return true;
  }
  return false;
}

function renderDPItem(label, val) {
  const hitClass = isTargetDP(val) ? ' hit' : '';
  return '<div class="dp-item' + hitClass + '">' +
    '<div class="kv-label">' + esc(label) + '</div>' +
    '<div class="kv-val">' + esc(val) + '</div>' +
  '</div>';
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

  const matched = [];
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
      const data = (json && json.data) ? json.data : {};
      const records = Array.isArray(data.records) ? data.records : [];
      if (total === null && typeof data.total === 'number') total = data.total;

      totalFetched += records.length;
      for (const r of records) {
        if (matchesRequiredDP(r)) matched.push(r);
      }

      if (records.length === 0 || records.length < PAGE_SIZE) break;
      if (total !== null && totalFetched >= total) break;
      current += 1;
    }

    metaText.innerHTML = 'Ditarik: <strong>' + totalFetched + '</strong> • Tampil: <strong>' + matched.length + '</strong> • ' + getNowTime();
    metaText.style.color = '#16a34a';
    setTimeout(function () { metaText.style.color = ''; }, 800);

    if (matched.length === 0) {
      cardsContainer.innerHTML = '<div class="empty">Tidak ada tiket pending yang cocok dengan filter DP hari ini.</div>';
      return;
    }

    cardsContainer.innerHTML = matched.map(function (r, idx) {
      const urgency = strVal(r, 'emergencyLevelName');
      return '<div class="card">' +
        '<div class="card-head">' +
          '<div>' +
            '<span class="card-idx">#' + (idx + 1) + '</span>' +
            '<div class="card-title">' + esc(strVal(r, 'workOrderNo')) + '</div>' +
            '<div class="card-sub">AWB: ' + esc(strVal(r, 'waybillNo')) + '</div>' +
          '</div>' +
          '<div class="badges">' +
            '<span class="badge">' + esc(strVal(r, 'statusName')) + '</span>' +
            (urgency !== '-' ? '<span class="badge badge-urg">' + esc(urgency) + '</span>' : '') +
          '</div>' +
        '</div>' +
        '<div class="time-box">' +
          '<div>' +
            '<div class="kv-label">Total Waktu Ticketing</div>' +
            '<div class="kv-val">' + esc(strVal(r, 'totalDurationStr', 'totalDuration')) + '</div>' +
          '</div>' +
          '<div>' +
            '<div class="kv-label">Sisa Waktu Respons</div>' +
            '<div class="kv-val">' + esc(strVal(r, 'surplusProcessTime')) + '</div>' +
          '</div>' +
        '</div>' +
        '<div class="dp-grid">' +
          renderDPItem('DP Penerima', strVal(r, 'acceptNetworkName')) +
          renderDPItem('DP Penanggungjawab 1', strVal(r, 'dutyNetworkName')) +
          renderDPItem('DP Penanggungjawab 2', strVal(r, 'secondDutyNetworkName')) +
          renderDPItem('DP Register', strVal(r, 'registrationNetworkName')) +
          renderDPItem('DP Penerima Original', strVal(r, 'oldAcceptNetworkName')) +
          renderDPItem('Asign DP Penanggungjawab', strVal(r, 'transferNetworkName')) +
          renderDPItem('DP Penanganan Pertama', strVal(r, 'firstProcessNetworkName')) +
          renderDPItem('DP Ajubanding', strVal(r, 'appealNetworkName')) +
        '</div>' +
      '</div>';
    }).join('');
  } catch (err) {
    errBox.textContent = 'Gagal memuat data: ' + err.message;
    errBox.style.display = 'block';
    metaText.textContent = 'Gagal memuat • ' + getNowTime();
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
  cardsContainer.innerHTML = '<div class="empty">Menunggu verifikasi AuthToken...</div>';
  metaText.textContent = 'Token dihapus.';
  showAuthModal('');
});

(async function boot() {
  updateModeUI();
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