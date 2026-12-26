window.SupabaseClient = (function () {
    const PAGE_SIZE = 1000;
    const MAX_PAGES = 20;

    async function fetchAllRecords(lookbackDays = 30) {
        const cfg = window.APP_CONFIG;
        const baseUrl = (cfg.SUPABASE_URL || "").trim().replace(/\/+$/, "");
        const key = (cfg.SUPABASE_PUBLISHABLE_KEY || "").trim();

        if (!baseUrl || !key || key === "DAN_PUBLISHABLE_KEY_CUA_BAN_VAO_DAY") {
            throw new Error("Chưa cấu hình SUPABASE_PUBLISHABLE_KEY trong assets/js/config.js");
        }

        const cutoffMs = Date.now() - lookbackDays * 24 * 60 * 60 * 1000;
        const headers = {
            apikey: key,
            Accept: "application/json"
        };
        if (key.startsWith("eyJ")) {
            headers.Authorization = `Bearer ${key}`;
        }

        const records = [];
        let offset = 0;

        for (let page = 0; page < MAX_PAGES; page++) {
            const endpoint =
                `${baseUrl}/rest/v1/ammo_price_records` +
                `?select=sync_id,ammo_name,caliber,price,timestamp_ms,hour_of_day,day_of_week` +
                `&is_deleted=eq.false` +
                `×tamp_ms=gte.${cutoffMs}` +
                `&order=timestamp_ms.desc` +
                `&limit=${PAGE_SIZE}&offset=${offset}`;

            const resp = await fetch(endpoint, { method: "GET", headers });
            if (!resp.ok) {
                const errText = await resp.text().catch(() => "");
                throw new Error(`Supabase HTTP ${resp.status}: ${errText.slice(0, 140)}`);
            }

            const rows = await resp.json();
            for (const r of rows) {
                if (!r.ammo_name) continue;
                records.push({
                    id: r.sync_id,
                    ammoName: String(r.ammo_name).trim(),
                    caliber: r.caliber ? String(r.caliber) : "",
                    price: Math.max(0, Number(r.price) || 0),
                    timestamp: Number(r.timestamp_ms) || 0,
                    hourOfDay: Number(r.hour_of_day) || 0,
                    dayOfWeek: Number(r.day_of_week) || 1
                });
            }

            if (rows.length < PAGE_SIZE) break;
            offset += PAGE_SIZE;
        }

        return records;
    }

    return { fetchAllRecords };
})();