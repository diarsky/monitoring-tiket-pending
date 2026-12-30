package main

import (
	"fmt"
	"io"
	"net/http"
	"os"
	"strings"
)

const indexHTML = `<!DOCTYPE html>
<html lang="id">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Monitoring Tiket Pending</title>
  <style>
    * { box-sizing: border-box; font-family: system-ui, -apple-system, sans-serif; }
    body { margin: 0; background: #f8fafc; color: #0f172a; padding: 16px; }
    .head { display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 10px; margin-bottom: 12px; }
    h2 { margin: 0; font-size: 1.1rem; }
    .meta { font-size: 0.82rem; color: #475569; margin-top: 2px; }
    .bar { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; }
    input[type="date"], input[type="text"] { padding: 6px 10px; border: 1px solid #cbd5e1; border-radius: 6px; font-size: 0.82rem; }
    button { padding: 6px 14px; border: none; border-radius: 6px; background: #dc2626; color: #fff; font-weight: 600; cursor: pointer; font-size: 0.82rem; }
    button:hover { background: #b91c1c; }
    button:disabled { opacity: 0.6; cursor: not-allowed; }
    .btn-light { background: #e2e8f0; color: #0f172a; }
    .btn-light:hover { background: #cbd5e1; }
    .err { background: #fee2e2; color: #991b1b; padding: 10px 12px; border-radius: 6px; margin-bottom: 12px; font-size: 0.84rem; display: none; word-break: break-word; }
    .wrap { background: #fff; border: 1px solid #e2e8f0; border-radius: 8px; overflow: auto; max-height: 82vh; }
    table { border-collapse: collapse; width: 100%; font-size: 0.78rem; white-space: nowrap; }
    thead th { position: sticky; top: 0; background: #0f172a; color: #fff; padding: 8px 10px; text-align: left; font-weight: 600; }
    tbody td { padding: 7px 10px; border-bottom: 1px solid #f1f5f9; }
    tbody tr:hover { background: #f8fafc; }
    .badge { display: inline-block; padding: 2px 8px; border-radius: 999px; background: #ffedd5; color: #c2410c; font-weight: 600; font-size: 0.72rem; }
    .empty { padding: 24px; text-align: center; color: #64748b; }
    .token-pill { font-family: monospace; font-size: 0.76rem; background: #dcfce7; color: #166534; padding: 4px 8px; border-radius: 6px; }
    .backdrop { position: fixed; inset: 0; background: rgba(15, 23, 42, 0.72); display: none; align-items: center; justify-content: center; padding: 16px; z-index: 9999; }
    .backdrop.show { display: flex; }
    .modal { background: #fff; width: 100%; max-width: 440px; border-radius: 10px; padding: 20px; box-shadow: 0 20px 40px rgba(0,0,0,0.25); }
    .modal h3 { margin: 0 0 8px 0; font-size: 1rem; }
    .modal p { margin: 0 0 12px 0; font-size: 0.82rem; color: #475569; line-height: 1.45; }
    .modal input { width: 100%; font-family: monospace; padding: 9px 10px; font-size: 0.85rem; }
    .modal-row { display: flex; justify-content: space-between; font-size: 0.74rem; color: #64748b; margin-top: 6px; }
    .modal-err { color: #b91c1c; background: #fee2e2; padding: 8px 10px; border-radius: 6px; font-size: 0.78rem; margin-top: 10px; display: none; word-break: break-word; }
    .modal-foot { display: flex; justify-content: flex-end; gap: 8px; margin-top: 14px; }
  </style>
</head>
<body>
  <div class="head">
    <div>
      <h2>Monitoring Tiket Pending</h2>
      <div class="meta" id="metaText">Memeriksa sesi AuthToken...</div>
    </div>
    <div class="bar">
      <span id="tokenShort" class="token-pill" style="display:none;"></span>
      <input type="date" id="dateInput">
      <button id="btnRefresh" disabled>Refresh Data</button>
      <button id="btnLogout" class="btn-light" style="display:none;">Ganti Token</button>
    </div>
  </div>

  <div id="errBox" class="err"></div>

  <div class="wrap">
    <table>
      <thead>
        <tr>
          <th>#</th>
          <th>Kode Tiket</th>
          <th>No Waybill</th>
          <th>Status Tiket</th>
          <th>Total Waktu Ticketing</th>
          <th>Sisa Waktu Respons</th>
          <th>DP Penerima</th>
          <th>DP Penanggungjawab 1</th>
          <th>DP Penanggungjawab 2</th>
          <th>DP Register</th>
          <th>DP Penerima Original</th>
          <th>Asign DP Penanggungjawab</th>
          <th>DP Penanganan Pertama</th>
          <th>DP Ajubanding</th>
          <th>Tingkat Urgency</th>
        </tr>
      </thead>
      <tbody id="tbody">
        <tr><td colspan="15" class="empty">Menunggu verifikasi AuthToken...</td></tr>
      </tbody>
    </table>
  </div>

  <!-- MODAL INPUT AUTHTOKEN -->
  <div id="authModal" class="backdrop">
    <div class="modal">
      <h3>Masukkan AuthToken</h3>
      <p>AuthToken disimpan di browser kamu dan diverifikasi langsung dari browser ke <code>/authn/checkToken</code> (menghindari blokir WAF).</p>
      <input type="text" id="tokenInput" maxlength="32" placeholder="Masukkan 32 karakter authtoken..." autocomplete="off">
      <div class="modal-row">
        <span>Status: wajib aktif</span>
        <span id="tokenLen">0 / 32</span>
      </div>
      <div id="modalErr" class="modal-err"></div>
      <div class="modal-foot">
        <button id="btnVerify">Verifikasi &amp; Masuk</button>
      </div>
    </div>
  </div>

  <script>
    const TOKEN_KEY = 'jnt_pending_authtoken';
    const CHECK_TOKEN_URL = 'https://jmsgw.jntexpress.id/authn/checkToken';
    const WORK_ORDER_URL = 'https://jmsgw.jntexpress.id/servicequality/workOrder/page';
    const PAGE_SIZE = 100;

    // Wajib ada minimal di salah satu kolom DP agar baris ditampilkan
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

    const dateInput = document.getElementById('dateInput');
    const metaText = document.getElementById('metaText');
    const tokenShort = document.getElementById('tokenShort');
    const btnRefresh = document.getElementById('btnRefresh');
    const btnLogout = document.getElementById('btnLogout');
    const errBox = document.getElementById('errBox');
    const tbody = document.getElementById('tbody');

    const authModal = document.getElementById('authModal');
    const tokenInput = document.getElementById('tokenInput');
    const tokenLen = document.getElementById('tokenLen');
    const modalErr = document.getElementById('modalErr');
    const btnVerify = document.getElementById('btnVerify');

    function getTodayWIB() {
      const now = new Date();
      const y = now.getFullYear();
      const m = String(now.getMonth() + 1).padStart(2, '0');
      const d = String(now.getDate()).padStart(2, '0');
      return y + '-' + m + '-' + d;
    }

    dateInput.value = getTodayWIB();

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

    function matchesRequiredDP(row) {
      for (const col of DP_COLUMNS) {
        const raw = row && row[col];
        if (!raw) continue;
        const val = String(raw).trim().toUpperCase();
        if (REQUIRED_DPS.includes(val)) return true;
      }
      return false;
    }

    function showAuthModal(msg) {
      authModal.classList.add('show');
      btnRefresh.disabled = true;
      btnLogout.style.display = 'none';
      tokenShort.style.display = 'none';
      if (msg) {
        modalErr.textContent = msg;
        modalErr.style.display = 'block';
      } else {
        modalErr.style.display = 'none';
      }
      tokenInput.focus();
    }

    function hideAuthModal(token) {
      authModal.classList.remove('show');
      btnRefresh.disabled = false;
      btnLogout.style.display = 'inline-block';
      tokenShort.textContent = token.slice(0, 6) + '...' + token.slice(-4);
      tokenShort.style.display = 'inline-block';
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
      const token = (localStorage.getItem(TOKEN_KEY) || '').trim();
      if (!token) {
        showAuthModal('');
        return;
      }

      const dateStr = dateInput.value || getTodayWIB();
      const startTime = dateStr + ' 00:00:00';
      const endTime = dateStr + ' 23:59:59';

      errBox.style.display = 'none';
      btnRefresh.disabled = true;
      metaText.textContent = 'Menarik data pending tanggal ' + dateStr + '...';
      tbody.innerHTML = '<tr><td colspan="15" class="empty">Memuat data langsung dari JMS...</td></tr>';

      const matched = [];
      let totalFetched = 0;
      let total = null;
      let current = 1;

      try {
        while (true) {
          metaText.textContent = 'Menarik halaman ' + current + '... terkumpul ' + totalFetched + (total !== null ? ' / ' + total : '');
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

        metaText.innerHTML = 'Tanggal: <strong>' + esc(dateStr) + '</strong> • Total Ditarik: <strong>' + totalFetched + '</strong> • Ditampilkan (Filter OR DP): <strong>' + matched.length + '</strong>';
        if (matched.length === 0) {
          tbody.innerHTML = '<tr><td colspan="15" class="empty">Tidak ada tiket pending yang cocok dengan filter DP pada tanggal ini.</td></tr>';
          return;
        }

        tbody.innerHTML = matched.map(function (r, idx) {
          return '<tr>' +
            '<td>' + (idx + 1) + '</td>' +
            '<td>' + esc(strVal(r, 'workOrderNo')) + '</td>' +
            '<td>' + esc(strVal(r, 'waybillNo')) + '</td>' +
            '<td><span class="badge">' + esc(strVal(r, 'statusName')) + '</span></td>' +
            '<td>' + esc(strVal(r, 'totalDurationStr', 'totalDuration')) + '</td>' +
            '<td>' + esc(strVal(r, 'surplusProcessTime')) + '</td>' +
            '<td>' + esc(strVal(r, 'acceptNetworkName')) + '</td>' +
            '<td>' + esc(strVal(r, 'dutyNetworkName')) + '</td>' +
            '<td>' + esc(strVal(r, 'secondDutyNetworkName')) + '</td>' +
            '<td>' + esc(strVal(r, 'registrationNetworkName')) + '</td>' +
            '<td>' + esc(strVal(r, 'oldAcceptNetworkName')) + '</td>' +
            '<td>' + esc(strVal(r, 'transferNetworkName')) + '</td>' +
            '<td>' + esc(strVal(r, 'firstProcessNetworkName')) + '</td>' +
            '<td>' + esc(strVal(r, 'appealNetworkName')) + '</td>' +
            '<td>' + esc(strVal(r, 'emergencyLevelName')) + '</td>' +
          '</tr>';
        }).join('');
      } catch (err) {
        errBox.textContent = 'Gagal memuat data: ' + err.message;
        errBox.style.display = 'block';
        metaText.textContent = 'Gagal memuat data.';
        tbody.innerHTML = '<tr><td colspan="15" class="empty">Gagal memuat data.</td></tr>';
      } finally {
        btnRefresh.disabled = false;
      }
    }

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
        hideAuthModal(token);
        loadPendingData();
      } catch (e) {
        showAuthModal('Gagal verifikasi: ' + e.message);
      } finally {
        btnVerify.disabled = false;
        btnVerify.textContent = 'Verifikasi & Masuk';
      }
    });

    btnRefresh.addEventListener('click', loadPendingData);
    dateInput.addEventListener('change', loadPendingData);
    btnLogout.addEventListener('click', function () {
      localStorage.removeItem(TOKEN_KEY);
      tbody.innerHTML = '<tr><td colspan="15" class="empty">Menunggu verifikasi AuthToken...</td></tr>';
      metaText.textContent = 'Token dihapus. Silakan masukkan token baru.';
      showAuthModal('');
    });

    (async function boot() {
      const saved = (localStorage.getItem(TOKEN_KEY) || '').trim();
      if (!saved) {
        metaText.textContent = 'AuthToken belum tersedia.';
        showAuthModal('');
        return;
      }
      metaText.textContent = 'Memeriksa masa berlaku AuthToken tersimpan...';
      try {
        const result = await verifyToken(saved);
        if (!result.valid) {
          localStorage.removeItem(TOKEN_KEY);
          metaText.textContent = 'AuthToken sudah tidak berlaku.';
          showAuthModal(result.message);
          return;
        }
        hideAuthModal(saved);
        loadPendingData();
      } catch (e) {
        showAuthModal('Gagal mengecek token tersimpan: ' + e.message);
      }
    })();
  </script>
</body>
</html>`

func main() {
	port := strings.TrimSpace(os.Getenv("PORT"))
	if port == "" {
		port = "8080"
	}

	http.HandleFunc("/", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "text/html; charset=utf-8")
		_, _ = io.WriteString(w, indexHTML)
	})

	fmt.Printf("Monitoring Tiket Pending berjalan di http://localhost:%s\n", port)
	if err := http.ListenAndServe(":"+port, nil); err != nil {
		fmt.Printf("Server gagal: %v\n", err)
		os.Exit(1)
	}
}
