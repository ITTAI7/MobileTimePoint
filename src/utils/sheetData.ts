import { RawSheetResponse, CleanTask, CleanUser, CleanRecord, RawTask, RawUser, RawRecord, SheetAudit, RecalcResult, TrustedDevice } from '../types';

export const DEFAULT_GAS_API_URL = 'https://script.google.com/macros/s/AKfycbz39OiajdWzbMOroIMCtdU_JmtSE5zNq9wnoModKLDEDuzcW3vzquh4Is1GJn1Ucw2P/exec';

// Built-in initial seed based directly on the actual fetched sheet response
export const INITIAL_TASKS_SEED: CleanTask[] = [
  { id: 'T01', category: '每日任務', name: '1小時內洗完澡', points: 2 },
  { id: 'T02', category: '每日任務', name: '洗學校碗筷', points: 2 },
  { id: 'T03', category: '加分項目', name: '幫忙做家事', points: 3 },
  { id: 'T04', category: '扣分項目', name: '忘記關燈', points: -2 },
  { id: 'T05', category: '兌換項目', name: '兌換30分鐘手機時間', points: -10 },
];

export const INITIAL_USERS_SEED: CleanUser[] = [
  { id: 'U01', name: '哥哥', grade: '國中二', currentPoints: 0, avatarColor: 'blue' },
  { id: 'U02', name: '妹妹', grade: '國小五', currentPoints: 0, avatarColor: 'emerald' },
];

export function getStoredApiUrl(): string {
  try {
    return localStorage.getItem('weekend_points_api_url') || DEFAULT_GAS_API_URL;
  } catch {
    return DEFAULT_GAS_API_URL;
  }
}

export function setStoredApiUrl(url: string) {
  try {
    localStorage.setItem('weekend_points_api_url', url.trim());
  } catch {
    // ignore
  }
}

export function parseCleanTasks(rawTasks?: RawTask[]): CleanTask[] {
  if (!Array.isArray(rawTasks) || rawTasks.length === 0) {
    return INITIAL_TASKS_SEED;
  }

  return rawTasks.map((t, index) => {
    const id = String(t.TaskID || t.id || `T${index + 1}`);
    const category = String(t['Category (類別)'] || t.Category || t['類別'] || '一般項目');
    const name = String(t['Task_Name (任務名稱)'] || t.Task_Name || t['任務名稱'] || `任務 ${index + 1}`);
    
    const rawPts = t['Default_Points (預設分數)'] ?? t.Default_Points ?? t['預設分數'] ?? 0;
    const points = typeof rawPts === 'number' ? rawPts : parseInt(String(rawPts), 10) || 0;

    return { id, category, name, points };
  });
}

export function parseCleanUsers(rawUsers?: RawUser[]): CleanUser[] {
  if (!Array.isArray(rawUsers) || rawUsers.length === 0) {
    return [
      ...INITIAL_USERS_SEED,
      // 不給密碼：讀不到試算表時寧可無法解鎖，也不要有一組人人都知道的萬用密碼
      { id: 'ADM', name: '家長', grade: '', currentPoints: 0, isAdmin: true },
    ];
  }

  const colors = ['blue', 'emerald', 'amber', 'purple', 'rose'];

  return rawUsers.map((u, index) => {
    const id = String(u.UserID || u.id || `U${index + 1}`).trim();
    const name = String(u['Name (姓名)'] || u.Name || u['姓名'] || `孩子 ${index + 1}`).trim();
    const grade = String(u['Grade (年級)'] || u.Grade || u['年級'] || '').trim();
    
    const rawPts = u['Current_Points (目前積分)'] ?? u.Current_Points ?? u['目前積分'] ?? 0;
    let currentPoints = 0;
    if (typeof rawPts === 'number') {
      currentPoints = rawPts;
    } else if (typeof rawPts === 'string' && rawPts.trim() !== '') {
      currentPoints = parseInt(rawPts.trim(), 10) || 0;
    }

    const rawPassword = u['密碼'] ?? u.Password ?? '';
    const password = rawPassword !== '' && rawPassword !== null && rawPassword !== undefined ? String(rawPassword).trim() : undefined;
    // 只認身分，不看「有沒有填密碼」—— 孩子那列的密碼欄被誤填時，
    // 那個孩子會被當成家長，從小孩區與登記名單上消失。
    const isAdmin = id.toUpperCase() === 'ADM' || name === '家長';

    return {
      id,
      name,
      grade,
      currentPoints,
      password,
      isAdmin,
      avatarColor: colors[index % colors.length],
    };
  });
}

/** 舊版留下的本機明文密碼，現在只剩清除用途 */
export const PARENT_PASSWORD_OVERRIDE_KEY = 'weekend_points_parent_password';

/* ─────────────── 家長密碼的雜湊 ───────────────
 * 試算表的讀取網址是公開的（就寫在前端程式裡），所以伺服器不回傳密碼本身，
 * 只回傳 adminPasswordHash。解鎖時把輸入的密碼算成雜湊再比對，
 * 本機也只存這個雜湊，離線時一樣能解鎖。
 *
 * 要強調的是：**這是遮蔽，不是加密**。四位數密碼的雜湊對懂的人來說
 * 幾毫秒就能暴力反推。它擋的是「隨手翻一下」，不是有心破解。
 */

const PASSWORD_HASH_KEY = 'weekend_points_parent_password_hash_v1';
// 必須與 gas/Code.gs 的 PASSWORD_HASH_SALT 一致，否則所有密碼都會比對失敗
const HASH_SALT = 'mobiletimepoint:v1:';

const SHA256_K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

/**
 * SHA-256（UTF-8 編碼後計算），回傳 16 進位字串。
 *
 * 不用 crypto.subtle：它只在 HTTPS 下存在，用區網 IP 開發時會拿不到，
 * 密碼就完全無法驗證。自己算的結果與 subtle、與 Apps Script 的 computeDigest 完全相同。
 */
function sha256Hex(message: string): string {
  const data = new TextEncoder().encode(message);
  // 補位：先補 0x80，再補 0 到長度為 64 的倍數，最後 8 bytes 放原文的位元長度
  const total = Math.ceil((data.length + 9) / 64) * 64;
  const buf = new Uint8Array(total);
  buf.set(data);
  buf[data.length] = 0x80;
  const view = new DataView(buf.buffer);
  const bitLen = data.length * 8;
  view.setUint32(total - 8, Math.floor(bitLen / 0x100000000));
  view.setUint32(total - 4, bitLen >>> 0);

  const h = new Uint32Array([
    0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
  ]);
  const w = new Uint32Array(64);
  const rotr = (x: number, n: number) => (x >>> n) | (x << (32 - n));

  for (let off = 0; off < total; off += 64) {
    for (let i = 0; i < 16; i++) w[i] = view.getUint32(off + i * 4);
    for (let i = 16; i < 64; i++) {
      const s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3);
      const s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10);
      w[i] = w[i - 16] + s0 + w[i - 7] + s1;
    }

    let a = h[0], b = h[1], c = h[2], d = h[3], e = h[4], f = h[5], g = h[6], hh = h[7];
    for (let i = 0; i < 64; i++) {
      const t1 = (hh + (rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25)) + ((e & f) ^ (~e & g)) + SHA256_K[i] + w[i]) >>> 0;
      const t2 = ((rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22)) + ((a & b) ^ (a & c) ^ (b & c))) >>> 0;
      hh = g;
      g = f;
      f = e;
      e = (d + t1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (t1 + t2) >>> 0;
    }
    h[0] += a; h[1] += b; h[2] += c; h[3] += d;
    h[4] += e; h[5] += f; h[6] += g; h[7] += hh;
  }

  return Array.from(h)
    .map((x) => x.toString(16).padStart(8, '0'))
    .join('');
}

export function hashPassword(password: string): string {
  return sha256Hex(HASH_SALT + password.trim());
}

export function getCachedPasswordHash(): string | null {
  try {
    return localStorage.getItem(PASSWORD_HASH_KEY);
  } catch {
    return null;
  }
}

export function saveCachedPasswordHash(hash: string) {
  try {
    localStorage.setItem(PASSWORD_HASH_KEY, hash);
  } catch {
    // ignore
  }
}

export function clearCachedPasswordHash() {
  try {
    localStorage.removeItem(PASSWORD_HASH_KEY);
  } catch {
    // ignore
  }
}

/**
 * 舊版改密碼會在本機另存一份明文 override，而且優先於試算表 ——
 * 那台手機從此不理會試算表的密碼。現在一律以試算表為準，App 啟動時就清掉它。
 */
export function clearParentPasswordOverride(): void {
  try {
    localStorage.removeItem(PARENT_PASSWORD_OVERRIDE_KEY);
  } catch {
    // ignore
  }
}

export function parseCleanRecords(rawRecords?: RawRecord[], users?: CleanUser[]): CleanRecord[] {
  if (!Array.isArray(rawRecords)) return [];

  // Create lookup for user names
  const userNameMap: Record<string, string> = {};
  if (Array.isArray(users)) {
    users.forEach((u) => {
      userNameMap[u.id] = u.name;
    });
  }

  return rawRecords.map((r, index) => {
    const rawTimestamp = r['Timestamp (時間戳記)'] || r['Timestamp (時間)'] || r.Timestamp || r.Date;
    // 沒有 LogID 時的後備 id 必須每次解析都一樣，不能用 Date.now() ——
    // 否則每次重新載入同一筆資料的 React key 都會變，整個列表跟著重掛載。
    const id = String(r.LogID || r.RecordID || r.ID || `R${index}-${rawTimestamp ?? ''}`).trim();
    const timestamp = String(rawTimestamp || new Date().toISOString());
    const userId = String(r['UserID (對象)'] || r['UserID (使用者ID)'] || r.UserID || '').trim();
    const userName = String(
      r['Name (姓名)'] || r.Name || (userId && userNameMap[userId] ? userNameMap[userId] : '')
    ).trim();
    const taskName = String(
      r['Task_Name (項目)'] || r['Task_Name (項目名稱)'] || r.Task_Name || r['項目名稱'] || '任務點數變動'
    ).trim();
    const category = String(r['Category (類別)'] || r.Category || '一般').trim();
    
    const rawPts = r['Points (異動積分)'] ?? r['Points (變動點數)'] ?? r.Points ?? 0;
    const points = typeof rawPts === 'number' ? rawPts : parseInt(String(rawPts), 10) || 0;

    const rawBal = r['Current_Points (目前積分)'] ?? r['目前積分'] ?? r['Balance (剩餘點數)'] ?? r.Balance ?? 0;
    const balanceAfter = typeof rawBal === 'number' ? rawBal : parseInt(String(rawBal), 10) || 0;

    const note = r['Note (備註說明)']
      ? String(r['Note (備註說明)'])
      : r['Note (備註)']
      ? String(r['Note (備註)'])
      : r.Note
      ? String(r.Note)
      : undefined;

    return {
      id,
      timestamp,
      userId,
      userName,
      taskName,
      category,
      points,
      balanceAfter,
      note,
      isLocal: false,
    };
  });
}

/**
 * 解析伺服器的對帳結果。
 * 舊版 Apps Script 不會回傳 audit，這時回 null（視為「沒有對帳資訊」而非「有問題」）。
 */
export function parseAudit(raw: unknown): SheetAudit | null {
  if (!raw || typeof raw !== 'object') return null;
  const a = raw as Record<string, unknown>;
  if (typeof a.ok !== 'boolean') return null;

  const items = Array.isArray(a.mismatches) ? a.mismatches : [];
  const mismatches = items.map((item) => {
    const m = (item || {}) as Record<string, unknown>;
    return {
      userId: String(m.userId ?? ''),
      name: String(m.name ?? m.userId ?? ''),
      stored: Number(m.stored) || 0,
      sum: Number(m.sum) || 0,
      diff: Number(m.diff) || 0,
    };
  });

  const rawOrphans = Array.isArray(a.orphans) ? a.orphans : [];
  const orphans = rawOrphans.map((item) => {
    const o = (item || {}) as Record<string, unknown>;
    return { userId: String(o.userId ?? ''), sum: Number(o.sum) || 0 };
  });

  const duplicateLogIds = (Array.isArray(a.duplicateLogIds) ? a.duplicateLogIds : []).map((x) =>
    String(x)
  );

  const staleBalances = (Array.isArray(a.staleBalances) ? a.staleBalances : []).map((item) => {
    const s = (item || {}) as Record<string, unknown>;
    return {
      userId: String(s.userId ?? ''),
      name: String(s.name ?? s.userId ?? ''),
      rows: Number(s.rows) || 0,
    };
  });

  return {
    ok: a.ok,
    mismatches,
    orphans,
    duplicateLogIds,
    staleBalances,
    skipped: typeof a.skipped === 'string' ? a.skipped : undefined,
  };
}

/**
 * 請伺服器以「點數存摺」為準重算餘額與總分。
 *
 * dryRun = true 只取得「會改什麼」，不寫入。
 * 這個動作是冪等的（重算兩次結果相同），所以回應遺失時可以安全重試 ——
 * 與 addLog 不同，那個重送會產生重複紀錄。
 */
export async function recalculateGoogleSheet(dryRun: boolean): Promise<RecalcResult> {
  const empty = { dryRun, balanceRowsChanged: 0, totals: [], orphans: [] };

  // 這裡可以重試，是因為重算冪等（算幾次結果都一樣）。
  // addLog / addTask 就絕對不行 —— 重送會多出一筆紀錄。
  const ATTEMPTS = 3;
  let json: Record<string, unknown> | null = null;

  for (let attempt = 1; attempt <= ATTEMPTS; attempt++) {
    try {
      const response = await fetch(getStoredApiUrl(), {
        method: 'POST',
        body: JSON.stringify({ action: 'recalculate', dryRun }),
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        redirect: 'follow',
      });
      json = JSON.parse(await response.text());
      break;
    } catch {
      if (attempt === ATTEMPTS) {
        return { ok: false, ...empty, message: `連線失敗，已重試 ${ATTEMPTS} 次，請稍後再試` };
      }
      await new Promise((r) => setTimeout(r, 400 * attempt));
    }
  }

  try {
    if (!json) return { ok: false, ...empty, message: '沒有取得結果' };

    if (json.status !== 'success') {
      return { ok: false, ...empty, message: String(json.message || '重新計算失敗') };
    }

    const totals = (Array.isArray(json.totals) ? json.totals : []).map(
      (t: Record<string, unknown>) => ({
        userId: String(t.userId ?? ''),
        name: String(t.name ?? t.userId ?? ''),
        from: Number(t.from) || 0,
        to: Number(t.to) || 0,
      })
    );
    const orphans = (Array.isArray(json.orphans) ? json.orphans : []).map(
      (o: Record<string, unknown>) => ({
        userId: String(o.userId ?? ''),
        sum: Number(o.sum) || 0,
      })
    );

    return {
      ok: true,
      dryRun: !!json.dryRun,
      balanceRowsChanged: Number(json.balanceRowsChanged) || 0,
      totals,
      orphans,
    };
  } catch {
    // 這裡不做 no-cors 後備：重算必須讀得到結果，讀不到就不能當成功
    return { ok: false, ...empty, message: '連線失敗或回應無法解析，請稍後再試一次' };
  }
}

/** 舊版 Apps Script 不會回傳這個欄位，當作「沒有登記任何裝置」處理 */
export function parseTrustedDevices(raw: unknown): TrustedDevice[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .map((item) => {
      const d = (item || {}) as Record<string, unknown>;
      return {
        credentialId: String(d.credentialId ?? ''),
        label: String(d.label ?? '家長裝置'),
        registeredAt: String(d.registeredAt ?? ''),
      };
    })
    .filter((d) => d.credentialId !== '');
}

export interface DeviceResult {
  ok: boolean;
  devices: TrustedDevice[];
  code?: string;
  message?: string;
}

/**
 * 登記／移除受信任裝置。
 *
 * 兩者都要附上家長密碼由伺服器驗證 —— 否則任何人都能直接打 API
 * 把兩個名額佔掉，或把你的手機踢掉。
 *
 * 這兩個動作都是冪等的（重複登記同一支只會更新標籤），回應遺失時可安全重試。
 */
async function deviceAction(
  action: 'registerDevice' | 'removeDevice',
  payload: Record<string, unknown>
): Promise<DeviceResult> {
  const ATTEMPTS = 3;

  for (let attempt = 1; attempt <= ATTEMPTS; attempt++) {
    try {
      const response = await fetch(getStoredApiUrl(), {
        method: 'POST',
        body: JSON.stringify({ action, ...payload }),
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        redirect: 'follow',
      });

      const json = JSON.parse(await response.text());
      const devices = parseTrustedDevices(json.devices);

      if (json.status === 'success') return { ok: true, devices };
      return {
        ok: false,
        devices,
        code: typeof json.code === 'string' ? json.code : undefined,
        message: String(json.message || '操作失敗'),
      };
    } catch {
      if (attempt === ATTEMPTS) {
        return { ok: false, devices: [], message: `連線失敗，已重試 ${ATTEMPTS} 次` };
      }
      await new Promise((r) => setTimeout(r, 400 * attempt));
    }
  }

  return { ok: false, devices: [], message: '操作失敗' };
}

export function registerTrustedDevice(
  credentialId: string,
  label: string,
  password: string
): Promise<DeviceResult> {
  return deviceAction('registerDevice', { credentialId, label, password });
}

export function removeTrustedDevice(
  credentialId: string,
  password: string
): Promise<DeviceResult> {
  return deviceAction('removeDevice', { credentialId, password });
}

/**
 * 家長密碼的雜湊；空字串代表試算表沒有設定密碼。
 *
 * 新版 Apps Script 直接給 adminPasswordHash，回應裡沒有密碼本身。
 * 舊版還會回傳明文密碼，這時在這裡算成雜湊 —— 前端要能同時對付新舊兩版，
 * 因為 GAS 是手動部署的，兩邊不會同時更新。
 */
function resolveAdminPasswordHash(data: RawSheetResponse, users: CleanUser[]): string {
  if (typeof data.adminPasswordHash === 'string') return data.adminPasswordHash.trim().toLowerCase();
  const admin = users.find((u) => u.isAdmin);
  return admin?.password ? hashPassword(admin.password) : '';
}

/**
 * @param fresh 略過伺服器端快取，強制重讀試算表。
 *              平常開啟用快取（快很多）；按下重新整理、或需要確認剛才的寫入時才用 true。
 * @param options.allHistory 回傳完整歷史而不只本週。核對「補登上週的那筆到底寫進去沒有」時必須用，
 *              否則那筆本來就不在本週的回應裡，會被誤判成沒寫入。
 */
export async function fetchSheetData(
  fresh = false,
  options: { allHistory?: boolean } = {}
): Promise<{
  tasks: CleanTask[];
  /** 已去掉密碼欄 —— 明文密碼不留在記憶體裡 */
  users: CleanUser[];
  records: CleanRecord[];
  audit: SheetAudit | null;
  trustedDevices: TrustedDevice[];
  /**
   * 這次回應到底有沒有帶裝置名單這個欄位。
   * 用來區分「伺服器說名單是空的」與「伺服器根本沒有這個功能」——
   * 後者發生在 GAS 被回退到舊版部署時，若當成空名單處理，
   * 會把所有裝置默默地解除授權。
   */
  hasDeviceRegistry: boolean;
  maxTrustedDevices: number;
  /** 家長密碼的雜湊；空字串代表試算表沒有設定密碼 */
  adminPasswordHash: string;
}> {
  const base = getStoredApiUrl();
  const params = [options.allHistory ? 'range=all' : '', fresh ? 'fresh=1' : ''].filter(Boolean);
  const url = params.length ? `${base}${base.includes('?') ? '&' : '?'}${params.join('&')}` : base;

  // Apps Script 的 /exec 會 302 轉到 googleusercontent.com，那一跳約有兩成機率回 404。
  // 這是 Google 端的間歇性問題，不是網址或權限錯誤，所以重試即可 ——
  // GET 沒有副作用，重試絕對安全。
  const ATTEMPTS = 4;
  let data: RawSheetResponse | null = null;
  let lastStatus = 0;

  for (let attempt = 1; attempt <= ATTEMPTS; attempt++) {
    try {
      const res = await fetch(url, {
        method: 'GET',
        headers: { Accept: 'application/json' },
        redirect: 'follow',
      });
      lastStatus = res.status;
      if (!res.ok) throw new Error(`HTTP ${res.status}`);

      // 轉址失敗時會回 HTML，這行會丟出例外，一樣進到重試
      data = (await res.json()) as RawSheetResponse;
      break;
    } catch {
      if (attempt === ATTEMPTS) {
        throw new Error(
          lastStatus
            ? `連線失敗 (HTTP ${lastStatus})：已重試 ${ATTEMPTS} 次。請檢查網路，或到設定確認 API 網址。`
            : `連線失敗：已重試 ${ATTEMPTS} 次。請檢查網路連線。`
        );
      }
      await new Promise((r) => setTimeout(r, 400 * attempt));
    }
  }

  if (!data) throw new Error('連線失敗：沒有取得資料');
  const tasks = parseCleanTasks(data['任務與配分表']);
  const users = parseCleanUsers(data['使用者資料與餘額']);
  const records = parseCleanRecords(
    (data['積分明細/點數存摺'] as RawRecord[]) || (data['點數存摺'] as RawRecord[]),
    users
  );

  return {
    tasks,
    users: users.map(({ password: _password, ...rest }) => rest),
    records,
    audit: parseAudit(data.audit),
    trustedDevices: parseTrustedDevices(data.trustedDevices),
    hasDeviceRegistry: Array.isArray(data.trustedDevices),
    // 伺服器沒回報時退回 2，與後端的 MAX_TRUSTED_DEVICES 一致
    maxTrustedDevices: Number(data.maxTrustedDevices) || 2,
    adminPasswordHash: resolveAdminPasswordHash(data, users),
  };
}

// Local Storage helpers for seamless offline and instant updates
const STORAGE_KEY_LOGS = 'weekend_points_local_logs_v1';
const STORAGE_KEY_USERS = 'weekend_points_local_users_v1';

export function getLocalLogs(): CleanRecord[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY_LOGS);
    return raw ? JSON.parse(raw) : [];
  } catch {
    return [];
  }
}

export function saveLocalLogs(logs: CleanRecord[]) {
  try {
    localStorage.setItem(STORAGE_KEY_LOGS, JSON.stringify(logs));
  } catch {
    // ignore
  }
}

export function getLocalUsersOverride(): Record<string, number> {
  try {
    const raw = localStorage.getItem(STORAGE_KEY_USERS);
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
}

export function saveLocalUsersOverride(map: Record<string, number>) {
  try {
    localStorage.setItem(STORAGE_KEY_USERS, JSON.stringify(map));
  } catch {
    // ignore
  }
}

/* ─────────────── 首次繪製用的快取 ───────────────
 * 讀 Google Sheet 要 2.5~3 秒，而且時間全花在 Apps Script 執行，縮小傳輸量沒用。
 * 所以改成：開啟時先用上次的資料立刻畫出畫面，背景再去抓新的。
 */

const STORAGE_KEY_TASKS_CACHE = 'weekend_points_cache_tasks_v1';
const STORAGE_KEY_USERS_CACHE = 'weekend_points_cache_users_v1';
const STORAGE_KEY_DEVICES_CACHE = 'weekend_points_cache_devices_v1';

export function saveCachedTasks(tasks: CleanTask[]) {
  try {
    localStorage.setItem(STORAGE_KEY_TASKS_CACHE, JSON.stringify(tasks));
  } catch {
    // ignore
  }
}

export function getCachedTasks(): CleanTask[] | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY_TASKS_CACHE);
    const parsed = raw ? JSON.parse(raw) : null;
    return Array.isArray(parsed) && parsed.length > 0 ? parsed : null;
  } catch {
    return null;
  }
}

/**
 * 快取使用者資料，但**不包含密碼** ——
 * 密碼只留在記憶體，不落地到 localStorage，避免小孩用開發者工具翻出來。
 * 代價是資料還沒抓回來之前無法驗證家長密碼，這由 hasFreshData 擋住。
 */
export function saveCachedUsers(users: CleanUser[]) {
  try {
    const withoutPassword = users.map(({ password: _password, ...rest }) => rest);
    localStorage.setItem(STORAGE_KEY_USERS_CACHE, JSON.stringify(withoutPassword));
  } catch {
    // ignore
  }
}

export function getCachedUsers(): CleanUser[] | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY_USERS_CACHE);
    const parsed = raw ? JSON.parse(raw) : null;
    return Array.isArray(parsed) && parsed.length > 0 ? parsed : null;
  } catch {
    return null;
  }
}

/**
 * 快取受信任裝置名單。
 *
 * 不快取的話，開 App 的前 2~3 秒（以及整個離線期間）名單都是空的，
 * 指紋按鈕就不會出現 —— 等於這個功能在最需要的時候用不了。
 *
 * 安全上沒有變差：名單本來就是 doGet 公開回傳的，而且光有 credentialId
 * 也按不出指紋 —— 私鑰在手機的安全晶片裡，偽造 localStorage 只會拿到 NotAllowedError。
 */
export function saveCachedTrustedDevices(devices: TrustedDevice[], max: number) {
  try {
    localStorage.setItem(STORAGE_KEY_DEVICES_CACHE, JSON.stringify({ devices, max }));
  } catch {
    // ignore
  }
}

export function getCachedTrustedDevices(): { devices: TrustedDevice[]; max: number } | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY_DEVICES_CACHE);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { devices?: unknown; max?: unknown };
    const devices = parseTrustedDevices(parsed?.devices);
    const max = Number(parsed?.max);
    return { devices, max: Number.isFinite(max) && max > 0 ? max : 2 };
  } catch {
    return null;
  }
}

/** 待送清單（utils/outbox.ts）刻意不清 —— 那是還沒寫進試算表的登記，清掉就遺失了 */
export function clearLocalData() {
  try {
    localStorage.removeItem(STORAGE_KEY_LOGS);
    localStorage.removeItem(STORAGE_KEY_DEVICES_CACHE);
    localStorage.removeItem(STORAGE_KEY_USERS);
    localStorage.removeItem(STORAGE_KEY_TASKS_CACHE);
    localStorage.removeItem(STORAGE_KEY_USERS_CACHE);
    localStorage.removeItem(PASSWORD_HASH_KEY);
    // 明文的自訂密碼也要清：只清雜湊的話，解鎖仍會沿用這組舊密碼
    localStorage.removeItem(PARENT_PASSWORD_OVERRIDE_KEY);
  } catch {
    // ignore
  }
}

/* ─────────────── 台北時間 ───────────────
 * 日期邊界一律以台北時間計算，不用瀏覽器時區 ——
 * 後端（Apps Script，時區 Asia/Taipei）也是這樣切「本週」的。
 * 手機時區若不是台北（出國、或系統設定跑掉），用本機時區算會與後端差好幾個小時，
 * 本週明細就會多列或漏列，補登的日期也會差一天。
 */

// 台灣沒有日光節約時間，固定 UTC+8，不需要時區資料庫
const TAIPEI_OFFSET_MS = 8 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

/** 某個時刻在台北的年月日時分秒（month 為 1~12，weekday 0 = 星期日） */
export function taipeiParts(d: Date = new Date()) {
  const t = new Date(d.getTime() + TAIPEI_OFFSET_MS);
  return {
    year: t.getUTCFullYear(),
    month: t.getUTCMonth() + 1,
    day: t.getUTCDate(),
    hours: t.getUTCHours(),
    minutes: t.getUTCMinutes(),
    seconds: t.getUTCSeconds(),
    weekday: t.getUTCDay(),
  };
}

/** 台北時間的年月日時分秒所對應的時刻（month 為 1~12；day 超出範圍會自動進退位） */
export function fromTaipei(year: number, month: number, day: number, h = 0, m = 0, s = 0): Date {
  return new Date(Date.UTC(year, month - 1, day, h, m, s) - TAIPEI_OFFSET_MS);
}

/** 某個時刻在台北是哪一天，格式 YYYY-MM-DD（date input 需要） */
export function taipeiDateISO(d: Date): string {
  const p = taipeiParts(d);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${p.year}-${pad(p.month)}-${pad(p.day)}`;
}

/** 台北的今天，格式 YYYY-MM-DD */
export function todayTaipeiISO(): string {
  return taipeiDateISO(new Date());
}

/**
 * 解析試算表的時間。
 * 儲存格是日期格式時，伺服器回傳 ISO 字串（帶時區，直接解析即可）；
 * 是純文字時則是「2026/09/23 16:05:08」這種不帶時區的寫法 —— 那是台北時間，
 * 交給 new Date() 會被當成瀏覽器時區。
 */
export function parseSheetTime(raw: string): Date {
  const m = String(raw)
    .trim()
    .match(/^(\d{4})[/-](\d{1,2})[/-](\d{1,2})(?:[ T](\d{1,2}):(\d{2})(?::(\d{2}))?)?$/);
  if (m) {
    return fromTaipei(+m[1], +m[2], +m[3], +(m[4] ?? 0), +(m[5] ?? 0), +(m[6] ?? 0));
  }
  return new Date(raw);
}

/* ─────────────── 本週區間（星期六 ~ 下星期日，共 9 天，台北時間） ─────────────── */

export interface WeekRange {
  start: Date;  // 台北時間星期六 00:00:00（這週一的前兩天）
  end: Date;    // 台北時間下個星期一 00:00:00（不含）
}

/**
 * 取得 ref 所屬那一週的區間：上週六 ~ 這週日，共 9 天，每週一 00:00 換新的一週（與後端 weekRange_() 一致）。
 *
 * 前後兩個週末都放進來，是因為週六、週日的紀錄常要事後修改：
 * 只顯示到週六的話，週日一到就看不到、也刪不了前一天的紀錄。
 * 所以每個週末會在前後兩週各出現一次，這只影響顯示，點數是一路累計的，不會算兩次。
 */
export function getWeekRange(ref: Date = new Date()): WeekRange {
  const p = taipeiParts(ref);
  // weekday 0 = 星期日；換算成「離這週一幾天」，星期日是 6
  const sinceMonday = (p.weekday + 6) % 7;
  const start = fromTaipei(p.year, p.month, p.day - sinceMonday - 2);
  const end = new Date(start.getTime() + 9 * DAY_MS);
  return { start, end };
}

/**
 * 判斷一筆紀錄是否落在指定週內。
 * 時間格式無法解析時一律保留 —— 寧可多顯示，也不要讓資料悄悄消失。
 */
export function isInWeek(timestamp: string, range: WeekRange): boolean {
  const t = parseSheetTime(timestamp).getTime();
  if (isNaN(t)) return true;
  return t >= range.start.getTime() && t < range.end.getTime();
}

/** 顯示用標籤，例如：12/19（六）– 12/27（日） */
export function formatWeekLabel(range: WeekRange): string {
  const f = (d: Date) => {
    const p = taipeiParts(d);
    return `${p.month}/${p.day}`;
  };
  return `${f(range.start)}（六）– ${f(new Date(range.end.getTime() - DAY_MS))}（日）`;
}

// Convert points to weekend screen time (default rule based on T05: 10 points = 30 min, meaning 1 point = 3 minutes)
/**
 * 從配分表最便宜的兌換項目推算「1 點 = 幾分鐘」。
 *
 * 名稱裡的時間是唯一的來源（例如「兌換30分鐘手機時間」＝ -10 點 → 3 分鐘/點），
 * 所以家長在試算表調整兌換方案，畫面就會跟著變 —— 這是 note.md 承諾的行為。
 * 推算不出來（沒有兌換項目、或名稱沒寫時間）才退回 3。
 */
export function getMinutesPerPoint(tasks: CleanTask[]): number {
  const rates = tasks
    .filter((t) => t.category.includes('兌換') && t.points < 0)
    .sort((a, b) => Math.abs(a.points) - Math.abs(b.points))
    .map((t) => {
      const hourMatch = t.name.match(/(\d+(?:\.\d+)?)\s*小時/);
      const minMatch = t.name.match(/(\d+)\s*分鐘/);
      let minutes = 0;
      if (hourMatch) minutes += Number(hourMatch[1]) * 60;
      if (minMatch) minutes += Number(minMatch[1]);
      const cost = Math.abs(t.points);
      return minutes > 0 && cost > 0 ? minutes / cost : NaN;
    })
    .filter((v) => Number.isFinite(v) && v > 0);

  return rates.length > 0 ? rates[0] : 3;
}

export function pointsToTime(
  points: number,
  minutesPerPoint = 3
): { minutes: number; text: string; hours: number; remainingMins: number } {
  const safePoints = Math.max(0, points);
  const rate = Number.isFinite(minutesPerPoint) && minutesPerPoint > 0 ? minutesPerPoint : 3;
  const minutes = Math.round(safePoints * rate);
  const hours = Math.floor(minutes / 60);
  const remainingMins = minutes % 60;

  let text = '';
  if (hours > 0 && remainingMins > 0) {
    text = `${hours} 小時 ${remainingMins} 分鐘`;
  } else if (hours > 0) {
    text = `${hours} 小時`;
  } else {
    text = `${remainingMins} 分鐘`;
  }

  return { minutes, text, hours, remainingMins };
}

export interface WriteRecordResult {
  /** false 代表伺服器明確拒絕 */
  success: boolean;
  /**
   * 伺服器是否明確回覆成功。
   *
   * false 表示「不知道寫進去了沒有」——Apps Script 的轉址約有兩成機率掉回應，
   * 但那時資料其實常常已經寫入。這種情況**絕對不能當成失敗**，
   * 否則使用者會重送而產生重複紀錄；正確做法是回頭讀試算表確認。
   */
  confirmed: boolean;
  /** 伺服器依試算表現值算出的權威餘額，只有 confirmed 時才有 */
  newBalance?: number;
  /**
   * 伺服器順手修正了幾列存摺的餘額快照。大於 0 代表這筆是補登、排到了中間，
   * 其他列的「餘額」都變了 —— 畫面必須整份重讀才會跟試算表一致。
   */
  snapshotsResynced?: number;
  logId?: string;
  message?: string;
  code?: string;
  isMissingDoPost?: boolean;
}

/**
 * Sends a newly created record to Google Apps Script doPost to append row in sheet
 * and update the user's current points balance.
 */
export async function writeRecordToGoogleSheet(
  record: CleanRecord,
  newBalance: number
): Promise<WriteRecordResult> {
  const apiUrl = getStoredApiUrl();
  const dateObj = record.timestamp ? new Date(record.timestamp) : new Date();

  // 格式 YYYY/MM/DD HH:mm:ss。試算表與後端都是台北時間，這裡也必須用台北時間寫，
  // 不能用瀏覽器時區 —— 否則手機時區不對時，這筆會被歸到錯的日期甚至錯的週。
  const pad = (n: number) => String(n).padStart(2, '0');
  const tp = taipeiParts(isNaN(dateObj.getTime()) ? new Date() : dateObj);
  const formattedTime = `${tp.year}/${pad(tp.month)}/${pad(tp.day)} ${pad(tp.hours)}:${pad(tp.minutes)}:${pad(tp.seconds)}`;

  const payload = {
    action: 'addLog',
    logId: record.id,
    timestamp: formattedTime,
    userId: record.userId,
    userName: record.userName,
    taskName: record.taskName,
    // 伺服器靠 category 判斷是否為兌換（兌換不得透支）
    category: record.category,
    points: record.points,
    note: record.note || '',
    newBalance: newBalance,
  };

  try {
    const response = await fetch(apiUrl, {
      method: 'POST',
      body: JSON.stringify(payload),
      headers: {
        'Content-Type': 'text/plain;charset=utf-8',
      },
      redirect: 'follow',
    });

    const responseText = await response.text();
    if (responseText.includes('找不到以下指令碼函式：doPost')) {
      return {
        success: false,
        confirmed: true,
        isMissingDoPost: true,
        message: 'Google Apps Script 尚未部署 doPost 函式',
      };
    }

    try {
      const json = JSON.parse(responseText);

      if (json.status === 'success' || json.success) {
        return {
          success: true,
          confirmed: true,
          // 伺服器是讀試算表現值算出來的，比前端自己加減可靠
          newBalance: typeof json.newBalance === 'number' ? json.newBalance : undefined,
          snapshotsResynced: Number(json.snapshotsResynced) || 0,
          logId: typeof json.logId === 'string' ? json.logId : undefined,
          message: '已成功寫入 Google Sheet！',
        };
      }

      // 伺服器明確拒絕（例如兌換點數不足）——必須回報失敗，不能當成成功
      if (json.status === 'error') {
        return {
          success: false,
          confirmed: true,
          code: json.code,
          message: json.message || '寫入 Google Sheet 失敗',
        };
      }
    } catch {
      // 回應不是 JSON（多半是轉址失敗的 HTML）——寫入可能已經完成，無法判斷
    }

    return { success: true, confirmed: false };
  } catch (err: unknown) {
    // 連線層失敗時這裡**不重送**。第一次請求可能已經寫進去、只是回應在回程遺失。
    // 回報「不確定」，由呼叫端（App 的待送清單）依 logId 回讀試算表核對，確定沒有才用同一個 logId 重送。
    // （伺服器雖然也會用 LogID 去重，但「先看再送」不必賭那一層一定有部署。）
    const errorMsg = err instanceof Error ? err.message : '連線失敗';
    return { success: false, confirmed: false, message: errorMsg };
  }
}

export interface DeleteRecordResult {
  /** 伺服器明確回覆已刪除（或早就刪過了） */
  success: boolean;
  /** false 代表收不到回覆、不知道刪了沒有。刪除是冪等的，直接重送即可 */
  confirmed: boolean;
  /** 刪除後那個孩子的總分；孩子不在使用者表時沒有 */
  newBalance?: number;
  code?: string;
  message?: string;
}

/**
 * 刪除存摺裡的一筆（伺服器只在那列標記刪除時間，不真的刪列）。
 *
 * 伺服器端是冪等的：已經刪過的再送一次也回成功、不會多扣分，
 * 所以這裡不必像登記那樣先回讀核對，收不到回覆就交給待送清單重送。
 */
export async function deleteRecordInGoogleSheet(logId: string): Promise<DeleteRecordResult> {
  let responseText: string;
  try {
    const response = await fetch(getStoredApiUrl(), {
      method: 'POST',
      body: JSON.stringify({ action: 'deleteLog', logId }),
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      redirect: 'follow',
    });
    responseText = await response.text();
  } catch (err: unknown) {
    return { success: false, confirmed: false, message: err instanceof Error ? err.message : '連線失敗' };
  }

  try {
    const json = JSON.parse(responseText);
    if (json.status === 'success') {
      // 舊版 Apps Script 不認得 deleteLog，會當成登記處理，又因為 LogID 已存在而回「成功」——
      // 其實什麼都沒刪。新版一定會帶 deleted: true
      if (json.deleted !== true) {
        return {
          success: false,
          confirmed: true,
          code: 'UNSUPPORTED',
          message: '試算表的程式還沒更新，暫時不能刪除',
        };
      }
      return {
        success: true,
        confirmed: true,
        newBalance: typeof json.newBalance === 'number' ? json.newBalance : undefined,
      };
    }
    if (json.status === 'error') {
      return {
        success: false,
        confirmed: true,
        code: typeof json.code === 'string' ? json.code : undefined,
        message: String(json.message || '試算表拒絕刪除'),
      };
    }
  } catch {
    // 回應不是 JSON（多半是轉址失敗的 HTML）——可能已經刪了，無法判斷
  }
  return { success: false, confirmed: false };
}

/**
 * 把家長密碼寫進試算表（使用者資料與餘額 → ADM 那列）。
 *
 * **只有伺服器明確回覆 success 才算成功**，其餘（回應遺失、不是 JSON、伺服器回報錯誤）
 * 一律回失敗 —— 否則本機與試算表的密碼會無聲分叉。
 * 寫同一組密碼幾次結果都一樣（冪等），所以回應遺失時可以安全重試。
 *
 * 伺服器會驗 oldPassword，否則任何人直接打 API 就能改掉家長密碼。
 */
export async function updateParentPasswordInGoogleSheet(
  newPassword: string,
  oldPassword: string
): Promise<{ success: boolean; message?: string }> {
  const payload = {
    action: 'updatePassword',
    userId: 'ADM',
    newPassword: newPassword,
    oldPassword: oldPassword,
  };

  const ATTEMPTS = 3;
  for (let attempt = 1; attempt <= ATTEMPTS; attempt++) {
    try {
      const response = await fetch(getStoredApiUrl(), {
        method: 'POST',
        body: JSON.stringify(payload),
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        redirect: 'follow',
      });
      const json = JSON.parse(await response.text());

      if (json.status === 'success' || json.success === true) {
        return { success: true, message: 'Google Sheet 密碼已同步更新！' };
      }
      // 伺服器明確拒絕，重試也不會變，直接回報
      return { success: false, message: String(json.message || '試算表拒絕更新密碼') };
    } catch {
      if (attempt === ATTEMPTS) {
        return { success: false, message: `無法確認試算表已更新（已重試 ${ATTEMPTS} 次），請稍後再試` };
      }
      await new Promise((r) => setTimeout(r, 400 * attempt));
    }
  }
  return { success: false, message: '同步更新至 Google Sheet 失敗' };
}

/**
 * 新增自訂項目到「任務與配分表」。
 *
 * 只有伺服器明確回覆 success 才算成功。
 * addTask 不是冪等的（每次都會編一個新號碼），所以**不重送**：
 * 回應遺失時回報「無法確認」，請使用者重新整理看一下，而不是再按一次產生重複項目。
 */
export async function addNewTaskToGoogleSheet(task: {
  category: string;
  name: string;
  points: number;
  note?: string;
}): Promise<{ success: boolean; taskId?: string; message?: string }> {
  // 不在前端編號：前端不知道試算表現在編到幾號，一律由伺服器接續產生
  const payload = {
    action: 'addTask',
    category: task.category,
    taskName: task.name,
    points: task.points,
    note: task.note || '',
  };

  let responseText: string;
  try {
    const response = await fetch(getStoredApiUrl(), {
      method: 'POST',
      body: JSON.stringify(payload),
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      redirect: 'follow',
    });
    responseText = await response.text();
  } catch {
    return {
      success: false,
      message: '連線中斷，無法確認是否已新增。請先按重新整理確認，不要直接再送一次',
    };
  }

  try {
    const json = JSON.parse(responseText);
    if (json.status === 'success' || json.success === true) {
      return {
        success: true,
        taskId: typeof json.taskId === 'string' ? json.taskId : undefined,
        message: '自訂項目已新增至任務與配分表！',
      };
    }
    return { success: false, message: String(json.message || '試算表拒絕新增項目') };
  } catch {
    return {
      success: false,
      message: '收到無法辨識的回應，無法確認是否已新增。請先按重新整理確認，不要直接再送一次',
    };
  }
}
