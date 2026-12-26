window.SupabaseClient = (function () {
  const PAGE_SIZE = 1000;
  const MAX_PAGES = 20;
  const DEDUP_WINDOW_MS = 120000;

  function getClientConfig() {
    const cfg = window.APP_CONFIG;
    const baseUrl = (cfg.SUPABASE_URL || "").trim().replace(/\/+$/, "");
    const key = (cfg.SUPABASE_PUBLISHABLE_KEY || "").trim();

    if (!baseUrl || !key || key === "DAN_PUBLISHABLE_KEY_CUA_BAN_VAO_DAY") {
      throw new Error(
        "Chưa cấu hình SUPABASE_PUBLISHABLE_KEY trong assets/js/config.js",
      );
    }

    const headers = {
      apikey: key,
      Accept: "application/json",
    };
    if (key.startsWith("eyJ")) {
      headers.Authorization = `Bearer ${key}`;
    }
    return { baseUrl, headers };
  }

  function deduplicateRecords(records) {
    if (!Array.isArray(records) || records.length <= 1) return records || [];

    const asc = records.slice().sort((a, b) => {
      if (a.timestamp !== b.timestamp) return a.timestamp - b.timestamp;
      if (a.price !== b.price) return a.price - b.price;
      return String(a.id).localeCompare(String(b.id));
    });

    const lastByAmmo = new Map();
    const cleaned = [];

    for (const rec of asc) {
      const key = String(rec.ammoName || "")
        .trim()
        .toLowerCase();
      if (!key) continue;
      const prev = lastByAmmo.get(key);
      if (
        prev &&
        prev.price === rec.price &&
        Math.abs(rec.timestamp - prev.timestamp) <= DEDUP_WINDOW_MS
      ) {
        continue;
      }
      lastByAmmo.set(key, rec);
      cleaned.push(rec);
    }

    return cleaned.sort((a, b) => b.timestamp - a.timestamp);
  }

  /**
   * Lấy dấu mốc cập nhật mới nhất của bảng giá & bảng phân tích (rất nhẹ ~300 bytes)
   * để tự nhận diện ngay khi Admin vừa upload/xóa dữ liệu trên Database.
   */
  async function fetchServerVersion() {
    const { baseUrl, headers } = getClientConfig();
    const recEndpoint = `${baseUrl}/rest/v1/ammo_price_records?select=updated_at&order=updated_at.desc&limit=1`;
    const snapEndpoint = `${baseUrl}/rest/v1/market_analytics_snapshot?select=updated_at&order=updated_at.desc&limit=1`;

    const [recResp, snapResp] = await Promise.all([
      fetch(recEndpoint, { method: "GET", headers, cache: "no-store" }),
      fetch(snapEndpoint, { method: "GET", headers, cache: "no-store" }).catch(
        () => null,
      ),
    ]);

    if (!recResp.ok) {
      const errText = await recResp.text().catch(() => "");
      throw new Error(
        `Supabase HTTP ${recResp.status}: ${errText.slice(0, 140)}`,
      );
    }

    const recRows = await recResp.json().catch(() => []);
    const snapRows =
      snapResp && snapResp.ok ? await snapResp.json().catch(() => []) : [];

    const recTs =
      Array.isArray(recRows) && recRows[0] && recRows[0].updated_at
        ? String(recRows[0].updated_at)
        : "";
    const snapTs =
      Array.isArray(snapRows) && snapRows[0] && snapRows[0].updated_at
        ? String(snapRows[0].updated_at)
        : "";

    if (!recTs && !snapTs) return "EMPTY";
    return `${recTs}|${snapTs}`;
  }

  async function fetchAllRecords(lookbackDays = 30) {
    const { baseUrl, headers } = getClientConfig();
    const cutoffMs = Date.now() - lookbackDays * 24 * 60 * 60 * 1000;
    const bySyncId = new Map();
    let offset = 0;

    for (let page = 0; page < MAX_PAGES; page++) {
      const queryParts = [
        "select=sync_id,ammo_name,caliber,price,timestamp_ms,hour_of_day,day_of_week",
        "is_deleted=eq.false",
        `timestamp_ms=gte.${cutoffMs}`,
        "order=timestamp_ms.desc,sync_id.desc",
        `limit=${PAGE_SIZE}`,
        `offset=${offset}`,
      ];
      const endpoint = `${baseUrl}/rest/v1/ammo_price_records?${queryParts.join("&")}`;

      const resp = await fetch(endpoint, {
        method: "GET",
        headers,
        cache: "no-store",
      });
      if (!resp.ok) {
        const errText = await resp.text().catch(() => "");
        throw new Error(
          `Supabase HTTP ${resp.status}: ${errText.slice(0, 140)}`,
        );
      }

      const rows = await resp.json();
      for (const r of rows) {
        if (!r.ammo_name || !r.sync_id) continue;
        bySyncId.set(r.sync_id, {
          id: r.sync_id,
          ammoName: String(r.ammo_name).trim(),
          caliber: r.caliber ? String(r.caliber) : "",
          price: Math.max(0, Number(r.price) || 0),
          timestamp: Number(r.timestamp_ms) || 0,
          hourOfDay: Number(r.hour_of_day) || 0,
          dayOfWeek: Number(r.day_of_week) || 1,
        });
      }

      if (rows.length < PAGE_SIZE) break;
      offset += PAGE_SIZE;
    }

    return deduplicateRecords(Array.from(bySyncId.values()));
  }

  async function fetchAnalyticsSnapshots() {
    const { baseUrl, headers } = getClientConfig();
    const queryParts = [
      "select=range_key,range_label,sort_order,payload,updated_at",
      "order=sort_order.asc",
    ];
    const endpoint = `${baseUrl}/rest/v1/market_analytics_snapshot?${queryParts.join("&")}`;

    const resp = await fetch(endpoint, {
      method: "GET",
      headers,
      cache: "no-store",
    });
    if (!resp.ok) {
      return [];
    }

    const rows = await resp.json();
    if (!Array.isArray(rows)) return [];

    return rows
      .filter((r) => r && r.range_key && r.payload)
      .map((r) => ({
        rangeKey: String(r.range_key),
        rangeLabel: String(r.range_label || r.range_key),
        sortOrder: Number(r.sort_order) || 0,
        payload:
          typeof r.payload === "string" ? JSON.parse(r.payload) : r.payload,
        updatedAt: r.updated_at || null,
      }));
  }

  return {
    fetchServerVersion,
    fetchAllRecords,
    fetchAnalyticsSnapshots,
    deduplicateRecords,
  };
})();

/**
 * Lưu bộ nhớ đệm bảng giá + gói phân tích + dấu mốc serverVersion vào IndexedDB (fallback localStorage).
 */
window.LocalRecordCache = (function () {
  const DB_NAME = "DeltaMarketTrackerCacheDB";
  const DB_VERSION = 1;
  const STORE_NAME = "snapshots";
  const SNAPSHOT_KEY = "latest_ammo_records_v2";
  const LS_FALLBACK_KEY = "dmt_records_cache_fallback_v2";

  function openDb() {
    return new Promise((resolve, reject) => {
      if (typeof indexedDB === "undefined") {
        reject(new Error("IndexedDB không khả dụng"));
        return;
      }
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () =>
        reject(req.error || new Error("Không mở được IndexedDB"));
    });
  }

  function packRecords(records) {
    return records.map((r) => [
      r.id,
      r.ammoName,
      r.caliber,
      r.price,
      r.timestamp,
      r.hourOfDay,
      r.dayOfWeek,
    ]);
  }

  function unpackRecords(packed) {
    if (!Array.isArray(packed)) return [];
    const raw = packed.map((row) => ({
      id: row[0],
      ammoName: row[1],
      caliber: row[2] || "",
      price: Number(row[3]) || 0,
      timestamp: Number(row[4]) || 0,
      hourOfDay: Number(row[5]) || 0,
      dayOfWeek: Number(row[6]) || 1,
    }));
    return window.SupabaseClient
      ? window.SupabaseClient.deduplicateRecords(raw)
      : raw;
  }

  async function save(records, analyticsSnapshots, savedAtMs, serverVersion) {
    const cleanRecords = window.SupabaseClient
      ? window.SupabaseClient.deduplicateRecords(records)
      : records;
    const payload = {
      savedAtMs: savedAtMs || Date.now(),
      serverVersion: String(serverVersion || ""),
      packed: packRecords(cleanRecords),
      analyticsSnapshots: Array.isArray(analyticsSnapshots)
        ? analyticsSnapshots
        : [],
    };
    try {
      const db = await openDb();
      await new Promise((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, "readwrite");
        tx.objectStore(STORE_NAME).put(payload, SNAPSHOT_KEY);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
      db.close();
      return true;
    } catch (_) {
      try {
        localStorage.setItem(LS_FALLBACK_KEY, JSON.stringify(payload));
        return true;
      } catch (__) {
        return false;
      }
    }
  }

  async function load() {
    try {
      const db = await openDb();
      const data = await new Promise((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, "readonly");
        const req = tx.objectStore(STORE_NAME).get(SNAPSHOT_KEY);
        req.onsuccess = () => resolve(req.result || null);
        req.onerror = () => reject(req.error);
      });
      db.close();
      if (data && Array.isArray(data.packed)) {
        return {
          records: unpackRecords(data.packed),
          analyticsSnapshots: Array.isArray(data.analyticsSnapshots)
            ? data.analyticsSnapshots
            : [],
          savedAtMs: Number(data.savedAtMs) || 0,
          serverVersion: String(data.serverVersion || ""),
        };
      }
    } catch (_) {}

    try {
      const raw = JSON.parse(localStorage.getItem(LS_FALLBACK_KEY) || "null");
      if (raw && Array.isArray(raw.packed)) {
        return {
          records: unpackRecords(raw.packed),
          analyticsSnapshots: Array.isArray(raw.analyticsSnapshots)
            ? raw.analyticsSnapshots
            : [],
          savedAtMs: Number(raw.savedAtMs) || 0,
          serverVersion: String(raw.serverVersion || ""),
        };
      }
    } catch (_) {}

    return null;
  }

  async function clear() {
    try {
      const db = await openDb();
      await new Promise((resolve) => {
        const tx = db.transaction(STORE_NAME, "readwrite");
        tx.objectStore(STORE_NAME).delete(SNAPSHOT_KEY);
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
      });
      db.close();
    } catch (_) {}
    try {
      localStorage.removeItem(LS_FALLBACK_KEY);
    } catch (_) {}
  }

  return { save, load, clear };
})();
