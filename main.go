package main

import (
	"bytes"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"os"
	"strings"
	"time"
)

const (
	checkTokenURL = "https://jmsgw.jntexpress.id/authn/checkToken"
	workOrderURL  = "https://jmsgw.jntexpress.id/servicequality/workOrder/page"
	pageSize      = 100
)

// Wajib ada minimal di salah satu kolom DP agar baris ditampilkan
var requiredDPs = []string{
	"TCCLP241",
	"ADIPALA",
	"CILACAP",
	"CLP03A",
	"KROYA",
	"MERTASINGA",
	"NUSAWUNGU",
}

// Semua kolom DP yang dicek
var dpColumns = []string{
	"acceptNetworkName",       // DP Penerima
	"dutyNetworkName",         // DP Penanggungjawab 1
	"secondDutyNetworkName",   // DP Penanggungjawab 2
	"registrationNetworkName", // DP Register
	"oldAcceptNetworkName",    // DP Penerima Original
	"transferNetworkName",     // Asign DP Penanggungjawab
	"firstProcessNetworkName", // DP Penanganan Pertama
	"appealNetworkName",       // DP Ajubanding
}

type apiResponse struct {
	Code int `json:"code"`
	Data struct {
		Total   int              `json:"total"`
		Records []map[string]any `json:"records"`
	} `json:"data"`
}

type RowView struct {
	KodeTiket           string `json:"kodeTiket"`
	NoWaybill           string `json:"noWaybill"`
	StatusTiket         string `json:"statusTiket"`
	TotalWaktuTicketing string `json:"totalWaktuTicketing"`
	SisaWaktuRespons    string `json:"sisaWaktuRespons"`
	DPPenerima          string `json:"dpPenerima"`
	DPPenanggungJawab1  string `json:"dpPenanggungJawab1"`
	DPPenanggungJawab2  string `json:"dpPenanggungJawab2"`
	DPRegister          string `json:"dpRegister"`
	DPPenerimaOriginal  string `json:"dpPenerimaOriginal"`
	AsignDPPenanggung   string `json:"asignDpPenanggung"`
	DPPenangananPertama string `json:"dpPenangananPertama"`
	DPAjubanding        string `json:"dpAjubanding"`
	TingkatUrgency      string `json:"tingkatUrgency"`
}

func strVal(row map[string]any, key, fallbackKey string) string {
	if v, ok := row[key]; ok && v != nil {
		s := strings.TrimSpace(fmt.Sprint(v))
		if s != "" && s != "<nil>" {
			return s
		}
	}
	if fallbackKey != "" {
		if v, ok := row[fallbackKey]; ok && v != nil {
			s := strings.TrimSpace(fmt.Sprint(v))
			if s != "" && s != "<nil>" {
				return s
			}
		}
	}
	return "-"
}

func matchesRequiredDP(row map[string]any) bool {
	for _, col := range dpColumns {
		raw, ok := row[col]
		if !ok || raw == nil {
			continue
		}
		val := strings.TrimSpace(strings.ToUpper(fmt.Sprint(raw)))
		for _, target := range requiredDPs {
			if val == target {
				return true
			}
		}
	}
	return false
}

func writeJSON(w http.ResponseWriter, status int, data any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(data)
}

func setJMSHeaders(req *http.Request, token, routeName, routeNameList string) {
	req.Header.Set("accept", "application/json, text/plain, */*")
	req.Header.Set("accept-language", "id-ID,id;q=0.9,en-US;q=0.8,en;q=0.7")
	req.Header.Set("authtoken", token)
	req.Header.Set("lang", "ID")
	req.Header.Set("langtype", "ID")
	req.Header.Set("origin", "https://jms.jntexpress.id")
	req.Header.Set("referer", "https://jms.jntexpress.id/")
	req.Header.Set("routename", routeName)
	if routeNameList != "" {
		req.Header.Set("routernamelist", routeNameList)
	}
	req.Header.Set("timezone", "GMT+0700")
	req.Header.Set("user-agent", "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36")
}

func checkAuthToken(token string) (bool, string) {
	req, err := http.NewRequest("GET", checkTokenURL, nil)
	if err != nil {
		return false, err.Error()
	}
	setJMSHeaders(req, token, "checkToken", "")

	client := &http.Client{Timeout: 20 * time.Second}
	resp, err := client.Do(req)
	if err != nil {
		return false, err.Error()
	}
	defer resp.Body.Close()

	raw, _ := io.ReadAll(resp.Body)
	if resp.StatusCode != http.StatusOK {
		return false, fmt.Sprintf("HTTP %d: %s", resp.StatusCode, strings.TrimSpace(string(raw)))
	}

	var res map[string]any
	if err := json.Unmarshal(raw, &res); err != nil {
		return false, "Respon checkToken tidak valid"
	}

	// Gateway JMS umumnya mengembalikan code == 1 atau succ == true jika valid
	if succ, ok := res["succ"].(bool); ok {
		if succ {
			return true, "Token valid"
		}
		msg, _ := res["msg"].(string)
		if msg == "" {
			msg = "Token tidak berlaku atau sudah expired"
		}
		return false, msg
	}
	if code, ok := res["code"].(float64); ok && (code == 1 || code == 200 || code == 0) {
		return true, "Token valid"
	}
	msg, _ := res["msg"].(string)
	if msg == "" {
		msg = "Token tidak berlaku atau sudah expired"
	}
	return false, msg
}

func fetchPage(token, startTime, endTime string, current int) (*apiResponse, error) {
	payload := map[string]any{
		"current":                current,
		"size":                   pageSize,
		"statusList":             []int{2}, // Pending
		"otherType":              0,
		"orderNoList":            []any{},
		"timeType":               1,
		"searchTime":             []string{startTime, endTime},
		"registrationStartTime":  startTime,
		"registrationEndTime":    endTime,
		"pickCustomerCode":       []any{},
		"orderSourceCodeList":    []any{},
		"orderSourceIncludeFlag": 1,
		"oderType":               1,
		"numberType":             1,
		"type":                   "1",
		"appealStatus":           []any{},
		"countryId":              "1",
	}

	body, _ := json.Marshal(payload)
	req, err := http.NewRequest("POST", workOrderURL, bytes.NewReader(body))
	if err != nil {
		return nil, err
	}
	req.Header.Set("content-type", "application/json;charset=UTF-8")
	setJMSHeaders(
		req,
		token,
		"ordinaryOrder",
		"%E6%9C%8D%E5%8A%A1%E8%B4%A8%E9%87%8F%3E%E5%AE%A2%E6%9C%8D%3E%E5%B7%A5%E5%8D%95%E7%AE%A1%E7%90%86%3E%E6%99%AE%E9%80%9A%E5%B7%A5%E5%8D%95%E7%AE%A1%E7%90%86",
	)

	client := &http.Client{Timeout: 30 * time.Second}
	resp, err := client.Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()

	raw, err := io.ReadAll(resp.Body)
	if err != nil {
		return nil, err
	}
	if resp.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("HTTP %d: %s", resp.StatusCode, strings.TrimSpace(string(raw)))
	}

	var parsed apiResponse
	if err := json.Unmarshal(raw, &parsed); err != nil {
		return nil, err
	}
	return &parsed, nil
}

func fetchFilteredRows(token, dateStr string) (int, []RowView, error) {
	startTime := dateStr + " 00:00:00"
	endTime := dateStr + " 23:59:59"

	rows := []RowView{}
	totalFetched := 0

	for page := 1; ; page++ {
		res, err := fetchPage(token, startTime, endTime, page)
		if err != nil {
			return totalFetched, nil, err
		}
		records := res.Data.Records
		totalFetched += len(records)

		for _, r := range records {
			if !matchesRequiredDP(r) {
				continue
			}
			rows = append(rows, RowView{
				KodeTiket:           strVal(r, "workOrderNo", ""),
				NoWaybill:           strVal(r, "waybillNo", ""),
				StatusTiket:         strVal(r, "statusName", ""),
				TotalWaktuTicketing: strVal(r, "totalDurationStr", "totalDuration"),
				SisaWaktuRespons:    strVal(r, "surplusProcessTime", ""),
				DPPenerima:          strVal(r, "acceptNetworkName", ""),
				DPPenanggungJawab1:  strVal(r, "dutyNetworkName", ""),
				DPPenanggungJawab2:  strVal(r, "secondDutyNetworkName", ""),
				DPRegister:          strVal(r, "registrationNetworkName", ""),
				DPPenerimaOriginal:  strVal(r, "oldAcceptNetworkName", ""),
				AsignDPPenanggung:   strVal(r, "transferNetworkName", ""),
				DPPenangananPertama: strVal(r, "firstProcessNetworkName", ""),
				DPAjubanding:        strVal(r, "appealNetworkName", ""),
				TingkatUrgency:      strVal(r, "emergencyLevelName", ""),
			})
		}

		if len(records) < pageSize || totalFetched >= res.Data.Total {
			break
		}
	}
	return totalFetched, rows, nil
}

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
    .err { background: #fee2e2; color: #991b1b; padding: 10px 12px; border-radius: 6px; margin-bottom: 12px; font-size: 0.84rem; display: none; }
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
      <p>AuthToken disimpan di browser kamu dan diverifikasi ke <code>/authn/checkToken</code> sebelum sistem dapat digunakan.</p>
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
      return String(s == null ? '' : s)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');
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
      const res = await fetch('/api/check-token', {
        method: 'GET',
        headers: { 'X-Auth-Token': token }
      });
      return res.json();
    }

    async function loadPendingData() {
      const token = localStorage.getItem(TOKEN_KEY) || '';
      if (!token) {
        showAuthModal('');
        return;
      }
      const dateStr = dateInput.value || getTodayWIB();
      errBox.style.display = 'none';
      btnRefresh.disabled = true;
      metaText.textContent = 'Menarik data pending tanggal ' + dateStr + '...';
      tbody.innerHTML = '<tr><td colspan="15" class="empty">Memuat data dari server JMS...</td></tr>';

      try {
        const res = await fetch('/api/pending?date=' + encodeURIComponent(dateStr), {
          headers: { 'X-Auth-Token': token }
        });
        const data = await res.json();
        if (res.status === 401) {
          localStorage.removeItem(TOKEN_KEY);
          showAuthModal(data.error || 'Token sudah expired, silakan masukkan token baru.');
          return;
        }
        if (!res.ok) {
          throw new Error(data.error || ('HTTP ' + res.status));
        }

        metaText.innerHTML = 'Tanggal: <strong>' + esc(data.date) + '</strong> • Total Ditarik: <strong>' + data.totalFetched + '</strong> • Ditampilkan (Filter OR DP): <strong>' + data.totalMatched + '</strong>';
        if (!data.rows || data.rows.length === 0) {
          tbody.innerHTML = '<tr><td colspan="15" class="empty">Tidak ada tiket pending yang cocok dengan filter DP pada tanggal ini.</td></tr>';
          return;
        }

        tbody.innerHTML = data.rows.map(function (r, idx) {
          return '<tr>' +
            '<td>' + (idx + 1) + '</td>' +
            '<td>' + esc(r.kodeTiket) + '</td>' +
            '<td>' + esc(r.noWaybill) + '</td>' +
            '<td><span class="badge">' + esc(r.statusTiket) + '</span></td>' +
            '<td>' + esc(r.totalWaktuTicketing) + '</td>' +
            '<td>' + esc(r.sisaWaktuRespons) + '</td>' +
            '<td>' + esc(r.dpPenerima) + '</td>' +
            '<td>' + esc(r.dpPenanggungJawab1) + '</td>' +
            '<td>' + esc(r.dpPenanggungJawab2) + '</td>' +
            '<td>' + esc(r.dpRegister) + '</td>' +
            '<td>' + esc(r.dpPenerimaOriginal) + '</td>' +
            '<td>' + esc(r.asignDpPenanggung) + '</td>' +
            '<td>' + esc(r.dpPenangananPertama) + '</td>' +
            '<td>' + esc(r.dpAjubanding) + '</td>' +
            '<td>' + esc(r.tingkatUrgency) + '</td>' +
          '</tr>';
        }).join('');
      } catch (err) {
        errBox.textContent = err.message;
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
          showAuthModal(result.message || 'AuthToken tidak berlaku atau expired.');
          return;
        }
        localStorage.setItem(TOKEN_KEY, token);
        tokenInput.value = '';
        tokenLen.textContent = '0 / 32';
        hideAuthModal(token);
        loadPendingData();
      } catch (e) {
        showAuthModal('Gagal memverifikasi token: ' + e.message);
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
          showAuthModal(result.message || 'AuthToken tersimpan sudah expired. Silakan input token baru.');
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
	loc := time.FixedZone("WIB", 7*3600)
	port := strings.TrimSpace(os.Getenv("PORT"))
	if port == "" {
		port = "8080"
	}

	http.HandleFunc("/", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "text/html; charset=utf-8")
		_, _ = io.WriteString(w, indexHTML)
	})

	http.HandleFunc("/api/check-token", func(w http.ResponseWriter, r *http.Request) {
		token := strings.TrimSpace(r.Header.Get("X-Auth-Token"))
		if token == "" {
			writeJSON(w, http.StatusOK, map[string]any{"valid": false, "message": "AuthToken kosong"})
			return
		}
		valid, msg := checkAuthToken(token)
		writeJSON(w, http.StatusOK, map[string]any{"valid": valid, "message": msg})
	})

	http.HandleFunc("/api/pending", func(w http.ResponseWriter, r *http.Request) {
		token := strings.TrimSpace(r.Header.Get("X-Auth-Token"))
		if token == "" {
			writeJSON(w, http.StatusUnauthorized, map[string]any{"error": "AuthToken belum diisi"})
			return
		}
		valid, msg := checkAuthToken(token)
		if !valid {
			writeJSON(w, http.StatusUnauthorized, map[string]any{"error": msg})
			return
		}
		dateStr := strings.TrimSpace(r.URL.Query().Get("date"))
		if dateStr == "" {
			dateStr = time.Now().In(loc).Format("2006-01-02")
		}
		fetched, rows, err := fetchFilteredRows(token, dateStr)
		if err != nil {
			writeJSON(w, http.StatusBadGateway, map[string]any{"error": err.Error()})
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{
			"date":         dateStr,
			"totalFetched": fetched,
			"totalMatched": len(rows),
			"rows":         rows,
		})
	})

	fmt.Printf("Monitoring Tiket Pending berjalan di http://localhost:%s\n", port)
	if err := http.ListenAndServe(":"+port, nil); err != nil {
		fmt.Printf("Server gagal: %v\n", err)
		os.Exit(1)
	}
}
