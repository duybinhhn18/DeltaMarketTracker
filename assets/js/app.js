(function () {
  const STORAGE_KEYS = {
    FEE: "dmt_market_fee_v1",
    STARRED: "dmt_starred_ammos_v1",
    AI_PREFIX: "dmt_ai_forecast_v1_",
  };

  const CONFIDENCE_RANK = { HIGH: 2, MEDIUM: 1, LOW: 0 };
  const AUTO_UPDATE_DEBOUNCE_MS = 2500;
  const FOCUS_CHECK_THROTTLE_MS = 5000;

  const A = window.MarketAnalytics;
  const CFG = window.APP_CONFIG;

  const appState = {
    allRecords: [],
    analyticsSnapshots: [],
    serverVersion: "",
    lastSyncMs: 0,
    cachedAtMs: 0,
    isShowingCache: false,
    nextSyncMs: 0,
    isSyncing: false,
    activeTab: "prices",
    previousTab: "prices",
    searchQuery: "",
    filterMode: "all",
    sortMode: "latest",
    analyticsDays: 7,
    analyticsRangeKey: "DAYS_7",
    analyticsFilter: "all",
    marketFee: loadMarketFee(),
    starredSet: loadStarredSet(),

    currentAmmoName: null,
    detailRangeDays: 30,
    detailSpecificDate: null,
    detailTimeline: null,
    selectedPointIndex: null,
    detailLatestPrice: 0,
    detailMinPrice: 0,
    detailMaxPrice: 0,
    aiLoading: false,
  };

  let chartInstance = null;
  let autoSyncTimer = null;
  let versionCheckTimer = null;
  let pendingAutoSyncTimer = null;
  let isCheckingVersion = false;
  let lastVersionCheckMs = 0;
  let toastTimer = null;

  const el = {};

  function cacheDom() {
    const ids = [
      "topHeader",
      "backBtn",
      "headerTitle",
      "headerSub",
      "mobileReloadBtn",
      "helpBtn",
      "pcSyncDot",
      "pcSyncText",
      "pcReloadBtn",
      "view-prices",
      "view-analytics",
      "view-settings",
      "view-detail",
      "searchInput",
      "clearSearchBtn",
      "sortSelect",
      "totalAmmoBadge",
      "lastUpdateInline",
      "ammoListContainer",
      "analyticsTitle",
      "analyticsFeeBadge",
      "analyticsRangeRow",
      "analyticsFilterRow",
      "analyticsKpiGrid",
      "analyticsRankingContainer",
      "feeDisplayValue",
      "feeSlider",
      "settingsRecordCount",
      "settingsCacheStatus",
      "settingsLastSync",
      "settingsNextSync",
      "settingsReloadBtn",
      "settingsClearCacheBtn",
      "detailAmmoName",
      "detailAmmoMeta",
      "detailStarBtn",
      "detailWatchBanner",
      "statMin",
      "statAvg",
      "statMax",
      "statLatest",
      "chartTitle",
      "detailRangeRow",
      "detailDayChips",
      "inspectBanner",
      "stepPrevBtn",
      "stepNextBtn",
      "clearInspectBtn",
      "inspectTime",
      "inspectPrice",
      "inspectDiff",
      "priceChartCanvas",
      "chartMinLegend",
      "chartMaxLegend",
      "historyTitle",
      "detailHistoryList",
      "aiRefreshBtn",
      "aiForecastContainer",
      "aiErrorText",
      "calcBuyPrice",
      "calcQty",
      "calcPresetChips",
      "presetLatestBtn",
      "presetMinBtn",
      "calcTotalCapital",
      "calcBe13",
      "calcPeakLbl13",
      "calcProfit13",
      "calcRoi13",
      "calcBe14",
      "calcPeakLbl14",
      "calcProfit14",
      "calcRoi14",
      "helpModal",
      "closeHelpBtn",
      "okHelpBtn",
      "toastBox",
    ];
    ids.forEach((id) => {
      el[id] = document.getElementById(id);
    });
  }

  function escapeHtml(str) {
    return String(str ?? "").replace(/[&<>"']/g, (ch) => {
      if (ch === "&") return "&" + "amp;";
      if (ch === "<") return "&" + "lt;";
      if (ch === ">") return "&" + "gt;";
      if (ch === '"') return "&" + "quot;";
      return "&" + "#39;";
    });
  }

  function loadMarketFee() {
    const saved = parseFloat(localStorage.getItem(STORAGE_KEYS.FEE) || "14.0");
    return Number.isFinite(saved) && saved >= 13 && saved <= 14 ? saved : 14.0;
  }

  function saveMarketFee(val) {
    const clamped = Math.round(Math.min(14, Math.max(13, val)) * 10) / 10;
    appState.marketFee = clamped;
    localStorage.setItem(STORAGE_KEYS.FEE, clamped.toFixed(1));
  }

  function loadStarredSet() {
    try {
      const raw = JSON.parse(
        localStorage.getItem(STORAGE_KEYS.STARRED) || "[]",
      );
      return new Set(Array.isArray(raw) ? raw : []);
    } catch (_) {
      return new Set();
    }
  }

  function saveStarredSet() {
    localStorage.setItem(
      STORAGE_KEYS.STARRED,
      JSON.stringify(Array.from(appState.starredSet)),
    );
  }

  function starKey(name) {
    return String(name || "")
      .trim()
      .toLowerCase();
  }

  function toggleStar(ammoName) {
    const key = starKey(ammoName);
    if (appState.starredSet.has(key)) {
      appState.starredSet.delete(key);
      showToast(`Đã bỏ theo dõi ${ammoName}`);
    } else {
      appState.starredSet.add(key);
      showToast(`★ Đã theo dõi ${ammoName}`);
    }
    saveStarredSet();
    renderPriceList();
    if (appState.currentAmmoName === ammoName) {
      renderDetailHeaderOnly();
    }
  }

  function showToast(message) {
    if (!el.toastBox) return;
    el.toastBox.textContent = message;
    el.toastBox.classList.remove("hidden");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      el.toastBox.classList.add("hidden");
    }, 3200);
  }

  // ================= NẠP CACHE TỨC THÌ & TỰ ĐỘNG PHÁT HIỆN DB CẬP NHẬT =================
  async function hydrateFromCache() {
    if (!window.LocalRecordCache) return;
    const cached = await window.LocalRecordCache.load();
    if (
      cached &&
      cached.records.length > 0 &&
      appState.allRecords.length === 0
    ) {
      appState.allRecords = cached.records;
      appState.analyticsSnapshots = cached.analyticsSnapshots || [];
      appState.serverVersion = cached.serverVersion || "";
      appState.cachedAtMs = cached.savedAtMs;
      appState.lastSyncMs = cached.savedAtMs;
      appState.isShowingCache = true;
      ensureValidAnalyticsRangeKey();
      renderAllVisibleViews();
      updateSyncIndicators(
        cached.savedAtMs
          ? `Đệm ${A.formatHourMin(cached.savedAtMs)} • Đang kiểm tra mới...`
          : "Đang kiểm tra dữ liệu mới...",
        "busy",
      );
    }
  }

  function ensureValidAnalyticsRangeKey() {
    if (appState.analyticsSnapshots.length === 0) return;
    const exists = appState.analyticsSnapshots.some(
      (s) => s.rangeKey === appState.analyticsRangeKey,
    );
    if (!exists) {
      const pref = appState.analyticsSnapshots.find(
        (s) => s.rangeKey === "DAYS_7",
      );
      appState.analyticsRangeKey = pref
        ? pref.rangeKey
        : appState.analyticsSnapshots[0].rangeKey;
    }
  }

  /**
   * Kiểm tra dấu mốc updated_at mới nhất từ Supabase (~300 bytes).
   * Chỉ tải lại dữ liệu khi phát hiện Database vừa thay đổi.
   */
  async function checkForDatabaseUpdate({
    isInitial = false,
    forceCheck = false,
  } = {}) {
    if (appState.isSyncing || isCheckingVersion) return;
    if (!isInitial && document.visibilityState !== "visible") return;
    if (typeof navigator !== "undefined" && navigator.onLine === false) return;

    const now = Date.now();
    if (
      !isInitial &&
      !forceCheck &&
      now - lastVersionCheckMs < FOCUS_CHECK_THROTTLE_MS
    ) {
      return;
    }

    isCheckingVersion = true;
    lastVersionCheckMs = now;

    try {
      const liveVersion = await window.SupabaseClient.fetchServerVersion();

      // Dữ liệu đang xem đã trùng khớp 100% với bản mới nhất trên Database
      if (
        appState.serverVersion &&
        liveVersion === appState.serverVersion &&
        appState.allRecords.length > 0
      ) {
        if (isInitial || appState.isShowingCache) {
          appState.isShowingCache = false;
          appState.lastSyncMs = Date.now();
          appState.nextSyncMs = appState.lastSyncMs + CFG.AUTO_SYNC_INTERVAL_MS;
          updateSyncIndicators(
            `Mới nhất ${A.formatHourMin(appState.lastSyncMs)}`,
            "ok",
          );
        }
        return;
      }

      // Phát hiện Database vừa có bản cập nhật mới
      if (isInitial || appState.allRecords.length === 0) {
        await syncData(false, { autoDetected: false });
      } else {
        // Đợi nhẹ 2.5s để Admin đẩy xong hết các lô + gói phân tích rồi mới kéo 1 lần
        updateSyncIndicators("Phát hiện DB mới...", "busy");
        clearTimeout(pendingAutoSyncTimer);
        pendingAutoSyncTimer = setTimeout(() => {
          syncData(false, { autoDetected: true });
        }, AUTO_UPDATE_DEBOUNCE_MS);
      }
    } catch (err) {
      if (isInitial && appState.allRecords.length > 0) {
        updateSyncIndicators(
          `Ngoại tuyến (lưu tạm ${A.formatHourMin(appState.cachedAtMs || appState.lastSyncMs)})`,
          "err",
        );
      } else if (isInitial) {
        syncData(false, { autoDetected: false });
      }
    } finally {
      isCheckingVersion = false;
    }
  }

  async function syncData(isManual = false, options = {}) {
    if (appState.isSyncing) return;
    clearTimeout(pendingAutoSyncTimer);
    appState.isSyncing = true;

    const autoDetected = Boolean(options.autoDetected);
    const busyLabel = autoDetected
      ? "Đang nhận dữ liệu mới..."
      : appState.allRecords.length > 0
        ? "Đang làm mới dữ liệu..."
        : "Đang tải dữ liệu...";
    updateSyncIndicators(busyLabel, "busy");

    try {
      // Chụp phiên bản trước khi tải: nếu Admin vẫn đang đẩy thêm lô trong lúc tải,
      // vòng kiểm tra kế tiếp sẽ tự nhận diện và tải nốt phần còn lại.
      const versionBeforePull =
        await window.SupabaseClient.fetchServerVersion().catch(() => "");

      const [records, snapshots] = await Promise.all([
        window.SupabaseClient.fetchAllRecords(CFG.LOOKBACK_DAYS),
        window.SupabaseClient.fetchAnalyticsSnapshots().catch(() => []),
      ]);

      const now = Date.now();
      appState.allRecords = records;
      if (Array.isArray(snapshots)) {
        appState.analyticsSnapshots = snapshots;
      }
      if (versionBeforePull) {
        appState.serverVersion = versionBeforePull;
      }
      appState.lastSyncMs = now;
      appState.cachedAtMs = now;
      appState.isShowingCache = false;
      appState.nextSyncMs = now + CFG.AUTO_SYNC_INTERVAL_MS;
      ensureValidAnalyticsRangeKey();

      if (window.LocalRecordCache) {
        window.LocalRecordCache.save(
          records,
          appState.analyticsSnapshots,
          now,
          appState.serverVersion,
        );
      }

      updateSyncIndicators(`Cập nhật ${A.formatHourMin(now)}`, "ok");
      scheduleAutoSync();
      renderAllVisibleViews();

      if (isManual) {
        showToast(
          `Đã cập nhật ${A.formatNumber(records.length)} bản ghi mới nhất`,
        );
      } else if (autoDetected) {
        showToast(
          `↻ Database vừa cập nhật — đã tự động tải ${A.formatNumber(records.length)} bản ghi mới`,
        );
      }
    } catch (err) {
      console.error("Supabase sync error:", err);
      if (appState.allRecords.length > 0) {
        updateSyncIndicators(
          `Ngoại tuyến (lưu tạm ${A.formatHourMin(appState.cachedAtMs || appState.lastSyncMs)})`,
          "err",
        );
        if (isManual) {
          showToast("Không thể kết nối DB — đang hiển thị dữ liệu lưu tạm");
        }
      } else {
        updateSyncIndicators("Lỗi kết nối DB", "err");
        showToast(err.message || "Không thể tải dữ liệu từ Database");
        renderPriceList();
      }
    } finally {
      appState.isSyncing = false;
    }
  }

  function scheduleAutoSync() {
    clearInterval(autoSyncTimer);
    autoSyncTimer = setInterval(() => {
      if (document.visibilityState === "visible") {
        syncData(false, { autoDetected: false });
      }
    }, CFG.AUTO_SYNC_INTERVAL_MS);
  }

  function startVersionWatcher() {
    const intervalMs = Math.max(
      10000,
      Number(CFG.VERSION_CHECK_INTERVAL_MS) || 30000,
    );
    clearInterval(versionCheckTimer);
    versionCheckTimer = setInterval(() => {
      checkForDatabaseUpdate({ isInitial: false, forceCheck: false });
    }, intervalMs);
  }

  function updateSyncIndicators(text, status) {
    if (el.pcSyncText) el.pcSyncText.textContent = text;
    if (el.pcSyncDot) {
      el.pcSyncDot.classList.remove("busy", "err");
      if (status === "busy") el.pcSyncDot.classList.add("busy");
      if (status === "err") el.pcSyncDot.classList.add("err");
    }
    if (el.mobileReloadBtn) {
      el.mobileReloadBtn.classList.toggle("spinning", status === "busy");
    }
    if (el.lastUpdateInline) {
      if (appState.isShowingCache && appState.cachedAtMs) {
        el.lastUpdateInline.textContent = `Dữ liệu lưu tạm (${A.formatDateTime(appState.cachedAtMs)})`;
      } else if (appState.lastSyncMs) {
        el.lastUpdateInline.textContent = `Cập nhật: ${A.formatDateTime(appState.lastSyncMs)}`;
      } else {
        el.lastUpdateInline.textContent = text;
      }
    }
    if (appState.activeTab !== "detail" && el.headerSub) {
      if (appState.isShowingCache && appState.cachedAtMs) {
        el.headerSub.textContent = `Đang xem lưu tạm (${A.formatHourMin(appState.cachedAtMs)}) • Tự nhận diện DB mới`;
      } else if (appState.lastSyncMs) {
        el.headerSub.textContent = `Cập nhật lúc ${A.formatHourMin(appState.lastSyncMs)} • Tự động khi DB thay đổi`;
      }
    }
    renderSettingsInfo();
  }

  // ================= ĐIỀU HƯỚNG TAB & TRANG CHI TIẾT =================
  function switchTab(tabName) {
    appState.activeTab = tabName;
    appState.currentAmmoName = null;

    document
      .querySelectorAll(".view-section")
      .forEach((sec) => sec.classList.remove("active"));
    const target = el[`view-${tabName}`];
    if (target) target.classList.add("active");

    document.querySelectorAll(".nav-btn, .mnav-btn").forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.tab === tabName);
    });

    el.backBtn.classList.add("hidden");
    el.helpBtn.classList.toggle("hidden", tabName !== "settings");

    const titles = {
      prices: "DeltaMarketTracker",
      analytics: "Phân tích thị trường",
      settings: "Cài đặt",
    };
    el.headerTitle.textContent = titles[tabName] || "DeltaMarketTracker";
    el.headerSub.textContent = appState.lastSyncMs
      ? `Cập nhật lúc ${A.formatHourMin(appState.lastSyncMs)} • Tự động khi DB thay đổi`
      : "Tự động cập nhật khi Database thay đổi";

    renderAllVisibleViews();
    window.scrollTo({ top: 0, behavior: "instant" });
  }

  function openAmmoDetail(ammoName) {
    if (appState.activeTab !== "detail") {
      appState.previousTab = appState.activeTab;
    }
    appState.activeTab = "detail";
    appState.currentAmmoName = ammoName;
    appState.detailRangeDays = 30;
    appState.detailSpecificDate = null;
    appState.selectedPointIndex = null;

    document
      .querySelectorAll(".view-section")
      .forEach((sec) => sec.classList.remove("active"));
    el["view-detail"].classList.add("active");

    el.backBtn.classList.remove("hidden");
    el.helpBtn.classList.add("hidden");
    el.headerTitle.textContent = ammoName;
    el.headerSub.textContent = "Biểu đồ & Máy tính lợi nhuận";

    renderDetailView(true);
    window.scrollTo({ top: 0, behavior: "instant" });
  }

  function renderAllVisibleViews() {
    renderSettingsInfo();
    if (appState.activeTab === "prices") renderPriceList();
    if (appState.activeTab === "analytics") renderAnalyticsView();
    if (appState.activeTab === "detail" && appState.currentAmmoName) {
      renderDetailView(false);
    }
  }

  // ================= TAB 1: BẢNG GIÁ =================
  function renderPriceList() {
    const summaries = A.buildAmmoSummaries(
      appState.allRecords,
      appState.marketFee,
    );
    const q = appState.searchQuery.trim().toLowerCase();

    let filtered = summaries.filter((item) => {
      if (
        appState.filterMode === "starred" &&
        !appState.starredSet.has(starKey(item.ammoName))
      ) {
        return false;
      }
      if (!q) return true;
      return (
        item.ammoName.toLowerCase().includes(q) ||
        item.caliber.toLowerCase().includes(q)
      );
    });

    filtered.sort((a, b) => {
      const aStar = appState.starredSet.has(starKey(a.ammoName)) ? 1 : 0;
      const bStar = appState.starredSet.has(starKey(b.ammoName)) ? 1 : 0;
      if (appState.sortMode === "latest") {
        if (bStar !== aStar) return bStar - aStar;
        return b.latestTimestamp - a.latestTimestamp;
      }
      if (appState.sortMode === "price_desc")
        return b.latestPrice - a.latestPrice;
      if (appState.sortMode === "price_asc")
        return a.latestPrice - b.latestPrice;
      if (appState.sortMode === "spread_desc") {
        if (b.confidence.rank !== a.confidence.rank)
          return b.confidence.rank - a.confidence.rank;
        return b.roiPercent - a.roiPercent;
      }
      if (appState.sortMode === "name_asc")
        return a.ammoName.localeCompare(b.ammoName);
      return 0;
    });

    el.totalAmmoBadge.textContent = `${filtered.length} / ${summaries.length} loại đạn`;

    if (filtered.length === 0) {
      el.ammoListContainer.innerHTML = `
                <div class="empty-state">
                    ${
                      appState.isSyncing
                        ? "Đang tải bảng giá từ Supabase Database..."
                        : appState.allRecords.length === 0
                          ? "Chưa có dữ liệu trên Database hoặc chưa cấu hình Publishable Key."
                          : "Không tìm thấy loại đạn phù hợp."
                    }
                </div>
            `;
      return;
    }

    el.ammoListContainer.innerHTML = filtered
      .map((item) => {
        const isStar = appState.starredSet.has(starKey(item.ammoName));
        const deltaClass =
          item.delta > 0
            ? "text-green"
            : item.delta < 0
              ? "text-red"
              : "text-muted";
        const deltaText =
          item.delta === 0
            ? "Không đổi"
            : `${item.delta > 0 ? "+" : ""}${A.formatNumber(item.delta)}`;
        const roiClass = item.roiPercent > 0 ? "text-green" : "text-muted";

        return `
                <article class="ammo-card" data-ammo="${escapeHtml(item.ammoName)}">
                    <div class="ammo-card-top">
                        <div style="min-width:0; flex:1">
                            <div class="ammo-name">${escapeHtml(item.ammoName)}</div>
                            <div class="ammo-meta">
                                ${item.caliber ? `${escapeHtml(item.caliber)} • ` : ""}${A.formatDateTime(item.latestTimestamp)} • ${item.recordCount} lần
                            </div>
                        </div>
                        <div class="ammo-price-col">
                            <div class="ammo-price">${A.formatNumber(item.latestPrice)}</div>
                            <div class="ammo-delta ${deltaClass}">${deltaText}</div>
                        </div>
                        <button class="star-btn ${isStar ? "starred" : ""}" data-star-ammo="${escapeHtml(item.ammoName)}" title="Theo dõi">
                            ${isStar ? "★" : "☆"}
                        </button>
                    </div>
                    <div class="ammo-card-bottom">
                        <span>Đáy: <strong class="text-green">${A.formatNumber(item.minPrice)}</strong></span>
                        <span>Đỉnh: <strong class="text-amber">${A.formatNumber(item.maxPrice)}</strong></span>
                        <span>ROI TB: <strong class="${roiClass}">${item.roiPercent >= 0 ? "+" : ""}${item.roiPercent.toFixed(1)}%</strong></span>
                    </div>
                </article>
            `;
      })
      .join("");
  }

  // ================= TAB 2: PHÂN TÍCH (ƯU TIÊN 1:1 GÓI TÍNH SẴN TỪ APP ADMIN) =================
  function buildAnalyticsModelFromAdminSnapshot(snap) {
    const payload = snap.payload || {};
    const rawItems = Array.isArray(payload.ammoItems) ? payload.ammoItems : [];
    const fee = appState.marketFee;

    const mapped = rawItems.map((it) => {
      const buyAvg = Number(it.bestBuyAvgPrice) || 0;
      const sellAvg = Number(it.bestSellAvgPrice) || 0;
      const metricsCfg = A.calculateFeeProfitMetrics(buyAvg, sellAvg, fee);
      const fee13 =
        it.fee13 || A.calculateFeeProfitMetrics(buyAvg, sellAvg, 13);
      const fee14 =
        it.fee14 || A.calculateFeeProfitMetrics(buyAvg, sellAvg, 14);
      const confLevel = String(it.confidence || "LOW");
      const confLabel =
        it.confidenceLabel ||
        (confLevel === "HIGH"
          ? "Cao"
          : confLevel === "MEDIUM"
            ? "Trung bình"
            : "Ít dữ liệu");

      return {
        ammoName: String(it.ammoName || ""),
        caliber: String(it.caliber || ""),
        totalSamples: Number(it.totalSamples) || 0,
        latestPrice: Number(it.latestPrice) || 0,
        bestBuyHour: Number(it.bestBuyHour) || 0,
        bestBuyAvgRounded: Math.round(buyAvg),
        bestBuySampleCount: Number(it.bestBuySampleCount) || 0,
        bestSellHour: Number(it.bestSellHour) || 0,
        bestSellAvgRounded: Math.round(sellAvg),
        bestSellSampleCount: Number(it.bestSellSampleCount) || 0,
        confidenceLevel: confLevel,
        confidenceLabel: confLabel,
        confidenceRank: CONFIDENCE_RANK[confLevel] ?? 0,
        breakEvenPrice: metricsCfg.breakEvenSellPrice,
        netProfitExact: metricsCfg.netProfitPerUnit,
        netProfitRounded: Math.round(metricsCfg.netProfitPerUnit),
        roiPercent: metricsCfg.roiPercent,
        profit13: Math.round(
          Number(fee13.netProfit ?? fee13.netProfitPerUnit) || 0,
        ),
        roi13: Number(fee13.roiPct ?? fee13.roiPercent) || 0,
        profit14: Math.round(
          Number(fee14.netProfit ?? fee14.netProfitPerUnit) || 0,
        ),
        roi14: Number(fee14.roiPct ?? fee14.roiPercent) || 0,
        jumpDiff: Number(it.jumpDiff) || 0,
        previousPrice: Number(it.previousPrice) || 0,
        needsCheck: Boolean(it.needsCheck),
        warnings: Array.isArray(it.warnings) ? it.warnings : [],
      };
    });

    mapped.sort((a, b) => {
      const aProf = a.netProfitExact > 0 ? 1 : 0;
      const bProf = b.netProfitExact > 0 ? 1 : 0;
      if (bProf !== aProf) return bProf - aProf;
      if (b.confidenceRank !== a.confidenceRank)
        return b.confidenceRank - a.confidenceRank;
      if (b.roiPercent !== a.roiPercent) return b.roiPercent - a.roiPercent;
      return b.totalSamples - a.totalSamples;
    });

    const profitableCount = mapped.filter((x) => x.netProfitExact > 0).length;
    const needsCheckCount = mapped.filter((x) => x.needsCheck).length;
    const reliableCount = mapped.filter((x) => x.confidenceRank >= 1).length;
    const avgRoi =
      mapped.length > 0
        ? mapped.reduce((acc, x) => acc + x.roiPercent, 0) / mapped.length
        : 0;

    return {
      fromAdminSnapshot: true,
      rangeLabel: snap.rangeLabel,
      computedAtMillis:
        Number(payload.computedAtMillis) ||
        (snap.updatedAt ? Date.parse(snap.updatedAt) : 0),
      totalRecords: Number(payload.totalRecords) || 0,
      rankedCount: mapped.length,
      profitableCount,
      needsCheckCount,
      reliableCount,
      avgRoi,
      items: mapped,
    };
  }

  function buildFallbackAnalyticsModel() {
    const report = A.analyzeMarketRange(
      appState.allRecords,
      appState.analyticsDays,
      appState.marketFee,
    );
    const mapped = report.ranked.map((s) => ({
      ammoName: s.ammoName,
      caliber: s.caliber,
      totalSamples: s.recordCount,
      latestPrice: s.latestPrice,
      bestBuyHour: s.watchHint.bestBuyHour,
      bestBuyAvgRounded: s.watchHint.buyAvgRounded,
      bestBuySampleCount: s.watchHint.buySampleCount,
      bestSellHour: s.watchHint.bestSellHour,
      bestSellAvgRounded: s.watchHint.sellAvgRounded,
      bestSellSampleCount: s.watchHint.sellSampleCount,
      confidenceLevel: s.confidence.level,
      confidenceLabel: s.confidence.label,
      confidenceRank: s.confidence.rank - 1,
      breakEvenPrice: s.breakEvenPrice,
      netProfitExact: s.netSpreadProfit,
      netProfitRounded: s.netSpreadProfit,
      roiPercent: s.roiPercent,
      profit13: s.profit13,
      roi13: s.roi13,
      profit14: s.profit14,
      roi14: s.roi14,
      jumpDiff: s.delta,
      previousPrice: s.latestPrice - s.delta,
      needsCheck: s.needsCheck,
      warnings: [],
    }));

    return {
      fromAdminSnapshot: false,
      rangeLabel: `${appState.analyticsDays} ngày`,
      computedAtMillis: 0,
      totalRecords: report.totalRecords,
      rankedCount: mapped.length,
      profitableCount: report.profitableCount,
      needsCheckCount: report.needsCheckCount,
      reliableCount: report.reliableCount,
      avgRoi: report.avgRoi,
      items: mapped,
    };
  }

  function renderAnalyticsView() {
    const feeText = appState.marketFee.toFixed(1);
    el.analyticsFeeBadge.textContent = `Phí: ${feeText}%`;

    let model;
    if (appState.analyticsSnapshots.length > 0) {
      ensureValidAnalyticsRangeKey();
      el.analyticsRangeRow.innerHTML = appState.analyticsSnapshots
        .map(
          (s) => `
                <button class="chip ${s.rangeKey === appState.analyticsRangeKey ? "active" : ""}" data-range-key="${escapeHtml(s.rangeKey)}">
                    ${escapeHtml(s.rangeLabel)}
                </button>
            `,
        )
        .join("");

      const activeSnap =
        appState.analyticsSnapshots.find(
          (s) => s.rangeKey === appState.analyticsRangeKey,
        ) || appState.analyticsSnapshots[0];
      model = buildAnalyticsModelFromAdminSnapshot(activeSnap);
    } else {
      el.analyticsRangeRow.innerHTML = [7, 14, 30]
        .map(
          (d) => `
                <button class="chip ${appState.analyticsDays === d ? "active" : ""}" data-days="${d}">${d} ngày</button>
            `,
        )
        .join("");
      model = buildFallbackAnalyticsModel();
    }

    const subEl = el.analyticsTitle.nextElementSibling;
    el.analyticsTitle.textContent = `Thống kê lợi nhuận sau thuế (${model.rankedCount} loại)`;
    if (subEl) {
      subEl.textContent = model.fromAdminSnapshot
        ? `Đồng bộ trực tiếp kết quả tính từ App Admin${model.computedAtMillis ? ` (${A.formatDateTime(model.computedAtMillis)})` : ""}`
        : "Đang tính tạm trên trình duyệt (Admin cần bấm Đẩy toàn bộ trên App để đồng bộ 1:1)";
    }

    el.analyticsFilterRow.innerHTML = `
            <button class="chip ${appState.analyticsFilter === "all" ? "active" : ""}" data-af="all">Tất cả (${model.rankedCount})</button>
            <button class="chip ${appState.analyticsFilter === "check" ? "active" : ""}" data-af="check">Cần kiểm tra (${model.needsCheckCount})</button>
            <button class="chip ${appState.analyticsFilter === "profitable" ? "active" : ""}" data-af="profitable">Có lãi (${model.profitableCount})</button>
            <button class="chip ${appState.analyticsFilter === "reliable" ? "active" : ""}" data-af="reliable">Tin cậy Cao/TB (${model.reliableCount})</button>
        `;

    el.analyticsKpiGrid.innerHTML = `
            <div class="kpi-card">
                <div class="kpi-val text-cyan">${A.formatNumber(model.rankedCount)}</div>
                <div class="kpi-lbl">Loại đạn (${escapeHtml(model.rangeLabel)})</div>
            </div>
            <div class="kpi-card">
                <div class="kpi-val text-green">${model.profitableCount}</div>
                <div class="kpi-lbl">Đạn có lãi sau phí > 0%</div>
            </div>
            <div class="kpi-card">
                <div class="kpi-val text-amber">${model.needsCheckCount}</div>
                <div class="kpi-lbl">Cần kiểm tra (lệch ≥ 1k)</div>
            </div>
            <div class="kpi-card">
                <div class="kpi-val">${A.formatNumber(model.totalRecords)}</div>
                <div class="kpi-lbl">Tổng bản ghi</div>
            </div>
        `;

    let displayList = model.items;
    if (appState.analyticsFilter === "check") {
      displayList = displayList.filter((s) => s.needsCheck);
    } else if (appState.analyticsFilter === "profitable") {
      displayList = displayList.filter((s) => s.netProfitExact > 0);
    } else if (appState.analyticsFilter === "reliable") {
      displayList = displayList.filter((s) => s.confidenceRank >= 1);
    }

    if (displayList.length === 0) {
      el.analyticsRankingContainer.innerHTML = `
                <div class="empty-state">Không có loại đạn nào thuộc bộ lọc này trong khoảng "${escapeHtml(model.rangeLabel)}".</div>
            `;
      return;
    }

    el.analyticsRankingContainer.innerHTML = displayList
      .map((item) => {
        const pos = item.netProfitExact > 0;
        const profitCls = pos ? "text-green" : "text-red";
        const buyH = `${String(item.bestBuyHour).padStart(2, "0")}:00`;
        const sellH = `${String(item.bestSellHour).padStart(2, "0")}:00`;
        const pSign = item.netProfitRounded > 0 ? "+" : "";
        const rSign = item.roiPercent >= 0 ? "+" : "";
        const p13Sign = item.profit13 > 0 ? "+" : "";
        const p14Sign = item.profit14 > 0 ? "+" : "";

        const warningsHtml =
          item.warnings.length > 0
            ? `<div class="warning-box">${item.warnings.map((w) => `<div>⚠ ${escapeHtml(w)}</div>`).join("")}</div>`
            : "";

        return `
                <article class="analytics-row ${item.needsCheck ? "anomaly-card" : ""}" data-ammo="${escapeHtml(item.ammoName)}">
                    <div class="section-head-row" style="align-items:flex-start">
                        <div style="min-width:0; flex:1">
                            <div class="ammo-name">${escapeHtml(item.ammoName)}</div>
                            <div class="ammo-meta">
                                ${item.caliber ? `${escapeHtml(item.caliber)} • ` : ""}${item.totalSamples} mẫu • Mới nhất: ${A.formatNumber(item.latestPrice)}
                            </div>
                        </div>
                        <div class="badge-group">
                            ${item.needsCheck ? `<span class="jump-pill">Lệch ≥ 1k</span>` : ""}
                            <span class="conf-badge ${escapeHtml(item.confidenceLevel)}">
                                ${escapeHtml(item.confidenceLabel)}
                            </span>
                        </div>
                    </div>

                    <div class="analytics-metrics-box">
                        <div class="am-col">
                            <span class="am-label text-green">🕒 Giờ mua</span>
                            <span class="am-main">${buyH}</span>
                            <span class="am-sub">TB ${A.formatNumber(item.bestBuyAvgRounded)} (${item.bestBuySampleCount}m)</span>
                        </div>
                        <div class="am-col">
                            <span class="am-label text-amber">🕒 Giờ bán</span>
                            <span class="am-main">${sellH}</span>
                            <span class="am-sub">TB ${A.formatNumber(item.bestSellAvgRounded)} (${item.bestSellSampleCount}m)</span>
                        </div>
                        <div class="am-col right">
                            <span class="am-label">Lãi sau phí ${feeText}%</span>
                            <span class="am-main ${profitCls}">${pSign}${A.formatNumber(item.netProfitRounded)}</span>
                            <span class="am-sub ${profitCls}">ROI ${rSign}${item.roiPercent.toFixed(1)}%</span>
                        </div>
                    </div>

                    <div class="analytics-foot-row">
                        <span>Hòa vốn: <strong style="color:var(--text)">${A.formatNumber(item.breakEvenPrice)}</strong></span>
                        <span>13%: ${p13Sign}${A.formatNumber(item.profit13)} (${item.roi13.toFixed(1)}%) | 14%: ${p14Sign}${A.formatNumber(item.profit14)} (${item.roi14.toFixed(1)}%)</span>
                    </div>

                    ${
                      item.needsCheck
                        ? `
                        <div class="anomaly-tag">
                            ⚠ Lệch ${item.jumpDiff > 0 ? "tăng" : "giảm"} ${A.formatNumber(Math.abs(item.jumpDiff))} vs lần trước (${A.formatNumber(item.previousPrice)})
                        </div>
                    `
                        : ""
                    }

                    ${warningsHtml}
                </article>
            `;
      })
      .join("");
  }

  // ================= TAB 3: CÀI ĐẶT =================
  function renderSettingsInfo() {
    el.feeSlider.value = appState.marketFee.toFixed(1);
    el.feeDisplayValue.textContent = `${appState.marketFee.toFixed(1)}%`;
    el.settingsRecordCount.textContent = A.formatNumber(
      appState.allRecords.length,
    );
    el.settingsCacheStatus.textContent = appState.cachedAtMs
      ? `Đã lưu (${A.formatDateTime(appState.cachedAtMs)})`
      : "Chưa lưu";
    el.settingsLastSync.textContent = appState.lastSyncMs
      ? A.formatDateTime(appState.lastSyncMs)
      : "Chưa đồng bộ";
    el.settingsNextSync.textContent = "Tự động khi DB đổi (check 30s)";
  }

  // ================= TRANG CHI TIẾT ĐẠN =================
  function getRecordsForCurrentAmmo() {
    if (!appState.currentAmmoName) return [];
    return appState.allRecords
      .filter((r) => r.ammoName === appState.currentAmmoName)
      .sort((a, b) => b.timestamp - a.timestamp);
  }

  function renderDetailHeaderOnly() {
    const recs = getRecordsForCurrentAmmo();
    if (recs.length === 0) return;
    const isStar = appState.starredSet.has(starKey(appState.currentAmmoName));
    el.detailStarBtn.textContent = isStar ? "★" : "☆";
    el.detailStarBtn.classList.toggle("starred", isStar);

    if (isStar) {
      const hint = A.computeWatchHint(recs);
      el.detailWatchBanner.classList.remove("hidden");
      el.detailWatchBanner.textContent = hint.hasValidPeakAndBottom
        ? `★ Đang theo dõi • Khung giờ mua rẻ ~${String(hint.bestBuyHour).padStart(2, "0")}:00 • Khung giờ bán đỉnh ~${String(hint.bestSellHour).padStart(2, "0")}:00`
        : "★ Đang theo dõi • Cần ít nhất 2 khung giờ dữ liệu để gợi ý đỉnh/đáy";
    } else {
      el.detailWatchBanner.classList.add("hidden");
    }
  }

  function renderDetailView(resetBuyPrice) {
    const recsDesc = getRecordsForCurrentAmmo();
    const ammoName = appState.currentAmmoName;
    if (!ammoName) return;

    const latest = recsDesc[0] || null;
    const prices = recsDesc.map((r) => r.price);
    const minP = prices.length ? Math.min(...prices) : 0;
    const maxP = prices.length ? Math.max(...prices) : 0;
    const avgP = prices.length
      ? Math.round(prices.reduce((a, b) => a + b, 0) / prices.length)
      : 0;
    const latestP = latest ? latest.price : 0;
    const caliber = recsDesc.find((r) => r.caliber)?.caliber || "";

    appState.detailLatestPrice = latestP;
    appState.detailMinPrice = minP;
    appState.detailMaxPrice = maxP;

    const cutoff = Date.now() - appState.detailRangeDays * A.DAY_MS;
    const rangeAsc = recsDesc.filter((r) => r.timestamp >= cutoff).reverse();

    const availableDateKeysDesc = [];
    const seenDates = new Set();
    for (let i = rangeAsc.length - 1; i >= 0; i--) {
      const k = A.formatDateKey(rangeAsc[i].timestamp);
      if (!seenDates.has(k)) {
        seenDates.add(k);
        availableDateKeysDesc.push(k);
      }
    }

    if (
      appState.detailSpecificDate &&
      !seenDates.has(appState.detailSpecificDate)
    ) {
      appState.detailSpecificDate = null;
    }

    const timeline = A.buildTimelineData(rangeAsc, appState.detailSpecificDate);
    appState.detailTimeline = timeline;

    if (
      appState.selectedPointIndex !== null &&
      appState.selectedPointIndex >= timeline.recordsAsc.length
    ) {
      appState.selectedPointIndex = null;
    }

    el.detailAmmoName.textContent = ammoName;
    el.detailAmmoMeta.textContent = `${caliber ? `${caliber} • ` : ""}${recsDesc.length} lần quét • ${availableDateKeysDesc.length} ngày (${appState.detailRangeDays}N)`;
    el.statMin.textContent = A.formatNumber(minP);
    el.statAvg.textContent = A.formatNumber(avgP);
    el.statMax.textContent = A.formatNumber(maxP);
    el.statLatest.textContent = A.formatNumber(latestP);
    renderDetailHeaderOnly();

    el.chartTitle.textContent = appState.detailSpecificDate
      ? `Biểu đồ ngày ${A.formatDayMonth(appState.detailSpecificDate)}`
      : `Biểu đồ biến động theo từng ngày & giờ (${appState.detailRangeDays} ngày)`;

    el.detailRangeRow.querySelectorAll(".chip").forEach((c) => {
      c.classList.toggle(
        "active",
        Number(c.dataset.days) === appState.detailRangeDays &&
          !appState.detailSpecificDate,
      );
    });

    if (availableDateKeysDesc.length > 1) {
      el.detailDayChips.classList.remove("hidden");
      el.detailDayChips.innerHTML =
        `<button class="chip ${!appState.detailSpecificDate ? "active" : ""}" data-date="">Tất cả (${availableDateKeysDesc.length} ngày)</button>` +
        availableDateKeysDesc
          .map((dk) => {
            const parts = dk.split("-").map(Number);
            const dObj = new Date(parts[0], parts[1] - 1, parts[2]);
            const dow = A.weekdayLabel(A.toIsoDayOfWeek(dObj));
            return `<button class="chip ${appState.detailSpecificDate === dk ? "active" : ""}" data-date="${dk}">${dow} ${A.formatDayMonth(dk)}</button>`;
          })
          .join("");
    } else {
      el.detailDayChips.classList.add("hidden");
      el.detailDayChips.innerHTML = "";
    }

    let rangeMinRec = null;
    let rangeMaxRec = null;
    for (const rec of timeline.recordsAsc) {
      if (!rangeMinRec || rec.price < rangeMinRec.price) rangeMinRec = rec;
      if (!rangeMaxRec || rec.price > rangeMaxRec.price) rangeMaxRec = rec;
    }

    el.chartMinLegend.textContent = rangeMinRec
      ? `● Đáy: ${A.formatDateTime(rangeMinRec.timestamp)} (${A.formatNumber(rangeMinRec.price)})`
      : "";
    el.chartMaxLegend.textContent = rangeMaxRec
      ? `● Đỉnh: ${A.formatDateTime(rangeMaxRec.timestamp)} (${A.formatNumber(rangeMaxRec.price)})`
      : "";

    renderInspectBanner();

    requestAnimationFrame(() => {
      if (!chartInstance) {
        chartInstance = window.PriceTimelineChart.create(
          el.priceChartCanvas,
          (idx) => {
            selectChartPoint(idx);
          },
        );
      }
      chartInstance.update({
        data: timeline,
        minRecordId: rangeMinRec ? rangeMinRec.id : null,
        maxRecordId: rangeMaxRec ? rangeMaxRec.id : null,
        selectedIndex: appState.selectedPointIndex,
      });
    });

    if (resetBuyPrice) {
      el.calcBuyPrice.value = latestP > 0 ? String(latestP) : "";
    }
    recalcProfit();

    el.historyTitle.textContent = `Lịch sử quét gần đây (${recsDesc.length} bản ghi)`;
    el.detailHistoryList.innerHTML = recsDesc
      .slice(0, 120)
      .map(
        (r) => `
            <div class="history-item">
                <div>
                    <div style="font-size:13px">${escapeHtml(A.formatFullDateTime(r.timestamp))}</div>
                    <div class="ammo-meta">${escapeHtml(r.ammoName)}</div>
                </div>
                <strong class="text-amber" style="font-size:15px">${A.formatNumber(r.price)}</strong>
            </div>
        `,
      )
      .join("");

    renderAiSectionFromCache();
  }

  function selectChartPoint(index) {
    const tl = appState.detailTimeline;
    if (!tl || tl.recordsAsc.length === 0) return;
    const clamped = Math.min(tl.recordsAsc.length - 1, Math.max(0, index));
    appState.selectedPointIndex = clamped;

    const rec = tl.recordsAsc[clamped];
    el.calcBuyPrice.value = String(rec.price);
    recalcProfit();

    renderInspectBanner();
    if (chartInstance) {
      chartInstance.update({ selectedIndex: clamped });
    }
  }

  function renderInspectBanner() {
    const tl = appState.detailTimeline;
    const idx = appState.selectedPointIndex;
    if (!tl || idx === null || idx < 0 || idx >= tl.recordsAsc.length) {
      el.inspectBanner.classList.add("hidden");
      return;
    }
    const rec = tl.recordsAsc[idx];
    const prev = idx > 0 ? tl.recordsAsc[idx - 1] : null;

    el.inspectBanner.classList.remove("hidden");
    el.inspectTime.textContent = A.formatFullDateTime(rec.timestamp);
    el.inspectPrice.textContent = A.formatNumber(rec.price);
    el.stepPrevBtn.disabled = idx <= 0;
    el.stepNextBtn.disabled = idx >= tl.recordsAsc.length - 1;

    if (prev) {
      const diff = rec.price - prev.price;
      el.inspectDiff.className =
        "inspect-diff " +
        (diff > 0 ? "text-green" : diff < 0 ? "text-red" : "text-muted");
      el.inspectDiff.textContent = `So với lần quét trước: ${diff > 0 ? "+" : ""}${A.formatNumber(diff)}`;
    } else {
      el.inspectDiff.className = "inspect-diff text-muted";
      el.inspectDiff.textContent = "Điểm quét đầu tiên trong khoảng đang xem";
    }
  }

  // ================= MÁY TÍNH LỢI NHUẬN NHANH =================
  function recalcProfit() {
    const buyPrice = Math.max(0, parseFloat(el.calcBuyPrice.value) || 0);
    const qty = Math.max(0, parseInt(el.calcQty.value, 10) || 0);
    const peak = appState.detailMaxPrice;

    el.calcTotalCapital.textContent = A.formatNumber(buyPrice * qty);

    const m13 = A.calculateFeeProfitMetrics(buyPrice, peak, 13);
    const m14 = A.calculateFeeProfitMetrics(buyPrice, peak, 14);

    const total13 = Math.round(m13.netProfitPerUnit * qty);
    const total14 = Math.round(m14.netProfitPerUnit * qty);

    el.calcBe13.textContent = A.formatNumber(m13.breakEvenSellPrice);
    el.calcPeakLbl13.textContent = `Lãi nếu bán đỉnh (${A.formatNumber(peak)})`;
    el.calcProfit13.textContent = `${total13 > 0 ? "+" : ""}${A.formatNumber(total13)}`;
    el.calcProfit13.className = `fee-big ${total13 > 0 ? "text-green" : "text-red"}`;
    el.calcRoi13.textContent = `${m13.netProfitPerUnit >= 0 ? "+" : ""}${Math.round(m13.netProfitPerUnit)}/viên • ROI ${m13.roiPercent >= 0 ? "+" : ""}${m13.roiPercent.toFixed(1)}%`;
    el.calcRoi13.className = `fee-sub ${total13 > 0 ? "text-green" : "text-red"}`;

    el.calcBe14.textContent = A.formatNumber(m14.breakEvenSellPrice);
    el.calcPeakLbl14.textContent = `Lãi nếu bán đỉnh (${A.formatNumber(peak)})`;
    el.calcProfit14.textContent = `${total14 > 0 ? "+" : ""}${A.formatNumber(total14)}`;
    el.calcProfit14.className = `fee-big ${total14 > 0 ? "text-green" : "text-red"}`;
    el.calcRoi14.textContent = `${m14.netProfitPerUnit >= 0 ? "+" : ""}${Math.round(m14.netProfitPerUnit)}/viên • ROI ${m14.roiPercent >= 0 ? "+" : ""}${m14.roiPercent.toFixed(1)}%`;
    el.calcRoi14.className = `fee-sub ${total14 > 0 ? "text-green" : "text-red"}`;
  }

  // ================= DỰ ĐOÁN TĂNG GIẢM AI =================
  function getAiCacheKey(ammoName) {
    return STORAGE_KEYS.AI_PREFIX + starKey(ammoName);
  }

  function readAiCache(ammoName) {
    try {
      const raw = JSON.parse(
        localStorage.getItem(getAiCacheKey(ammoName)) || "null",
      );
      if (!raw || !raw.generatedAtMillis) return null;
      if (Date.now() - raw.generatedAtMillis > CFG.AI_CACHE_TTL_MS) return null;
      return { ...raw, fromCache: true };
    } catch (_) {
      return null;
    }
  }

  function writeAiCache(ammoName, forecast) {
    try {
      localStorage.setItem(getAiCacheKey(ammoName), JSON.stringify(forecast));
    } catch (_) {}
  }

  function renderAiSectionFromCache() {
    el.aiErrorText.classList.add("hidden");
    el.aiErrorText.textContent = "";
    if (!appState.currentAmmoName) return;

    const cached = readAiCache(appState.currentAmmoName);
    if (cached) {
      renderAiForecastResult(cached);
    } else {
      el.aiRefreshBtn.classList.add("hidden");
      el.aiForecastContainer.innerHTML = `
                <button class="btn-primary full-width" id="aiRequestBtn">
                    ✦ Phân tích AI: 1h • 3h • 6h & T2 – CN
                </button>
            `;
      const btn = document.getElementById("aiRequestBtn");
      if (btn) btn.addEventListener("click", () => requestAiForecast(false));
    }
  }

  async function requestAiForecast(forceRefresh = false) {
    if (appState.aiLoading || !appState.currentAmmoName) return;
    const ammoName = appState.currentAmmoName;
    const recsDesc = getRecordsForCurrentAmmo();
    if (recsDesc.length === 0) {
      showToast("Chưa có dữ liệu giá để dự đoán");
      return;
    }

    if (!forceRefresh) {
      const cached = readAiCache(ammoName);
      if (cached) {
        renderAiForecastResult(cached);
        return;
      }
    }

    appState.aiLoading = true;
    el.aiErrorText.classList.add("hidden");
    el.aiRefreshBtn.classList.add("hidden");
    el.aiForecastContainer.innerHTML = `
            <div class="ai-loading">
                <div class="spinner"></div>
                <span>AI đang phân tích lịch sử 30 ngày theo giờ và thứ trong tuần...</span>
            </div>
        `;

    try {
      const now = new Date();
      const payload = {
        ammoName,
        currentPrice: recsDesc[0].price,
        currentHour: now.getHours(),
        currentDayOfWeek: A.weekdayLabel(A.toIsoDayOfWeek(now)),
        hourlySummary: A.buildHourlySummary(recsDesc),
        weekdaySummary: A.buildWeekdaySummary(recsDesc),
        recentPoints: recsDesc
          .slice(0, 18)
          .reverse()
          .map((r) => ({
            t: A.formatDateTime(r.timestamp),
            p: r.price,
          })),
      };

      const resp = await fetch("/api/forecast", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });

      const json = await resp.json().catch(() => ({}));
      if (!resp.ok) {
        throw new Error(
          json.error || `Không thể gọi dịch vụ AI (HTTP ${resp.status})`,
        );
      }

      writeAiCache(ammoName, json);
      if (appState.currentAmmoName === ammoName) {
        renderAiForecastResult({ ...json, fromCache: false });
      }
    } catch (err) {
      if (appState.currentAmmoName === ammoName) {
        renderAiSectionFromCache();
        el.aiErrorText.textContent =
          err.message || "Lỗi phân tích AI. Vui lòng thử lại sau.";
        el.aiErrorText.classList.remove("hidden");
      }
    } finally {
      appState.aiLoading = false;
    }
  }

  function renderAiForecastResult(data) {
    el.aiRefreshBtn.classList.remove("hidden");
    const horizons = Array.isArray(data.horizons) ? data.horizons : [];
    const weekdays = Array.isArray(data.weekdayAdvice)
      ? data.weekdayAdvice
      : [];

    const dirInfo = (dir) => {
      if (dir === "UP") return { label: "↗ Tăng", cls: "text-green" };
      if (dir === "DOWN") return { label: "↘ Giảm", cls: "text-red" };
      return { label: "→ Đi ngang", cls: "text-amber" };
    };

    const actionLabel = (act) => {
      if (act === "BUY") return { text: "MUA", cls: "text-green" };
      if (act === "SELL") return { text: "BÁN", cls: "text-amber" };
      return { text: "GIỮ", cls: "text-muted" };
    };

    const horizonsHtml = horizons
      .map((h) => {
        const d = dirInfo(h.direction);
        const pct = Number(h.changePercent) || 0;
        return `
                <div class="ai-col">
                    <div class="ai-col-h">+${escapeHtml(h.hoursAhead)}h (${escapeHtml(h.targetHourLabel)})</div>
                    <div class="ai-col-dir ${d.cls}">${d.label}</div>
                    <div class="ai-col-price">${A.formatNumber(h.predictedPrice)}</div>
                    <div class="ai-col-pct ${d.cls}">${pct >= 0 ? "+" : ""}${pct.toFixed(1)}% • ${escapeHtml(h.confidence)}%</div>
                </div>
            `;
      })
      .join("");

    const reasonsHtml = horizons
      .map(
        (h) =>
          `<div class="ai-bullet">• +${escapeHtml(h.hoursAhead)}h (${escapeHtml(h.targetHourLabel)}): ${escapeHtml(h.reason)}</div>`,
      )
      .join("");

    const weekdaysHtml = weekdays
      .map((w) => {
        const act = actionLabel(w.action);
        return `
                <div class="weekday-row">
                    <div class="weekday-badge ${escapeHtml(w.action)}">${escapeHtml(w.dayLabel)}</div>
                    <div style="flex:1; min-width:0">
                        <div style="font-size:11.5px">
                            <strong class="${act.cls}">${act.text}</strong>
                            ${w.avgPrice > 0 ? `<span> • TB ${A.formatNumber(w.avgPrice)}</span>` : ""}
                            ${w.bestHourHint ? `<span class="text-cyan"> • ${escapeHtml(w.bestHourHint)}</span>` : ""}
                        </div>
                        <div class="ai-bullet">${escapeHtml(w.reason)}</div>
                    </div>
                </div>
            `;
      })
      .join("");

    const updatedText = data.generatedAtMillis
      ? A.formatDateTime(data.generatedAtMillis)
      : "";
    el.aiForecastContainer.innerHTML = `
            <div class="ai-horizons">${horizonsHtml}</div>
            <div class="ai-box">
                <div class="ai-summary">${escapeHtml(data.summary)}</div>
                <div class="divider-soft"></div>
                ${reasonsHtml}
            </div>
            <div class="ai-box">
                <div style="font-size:12.5px; font-weight:700" class="text-amber">📅 Tư vấn theo thứ trong tuần (T2 – CN)</div>
                <div class="ai-summary">${escapeHtml(data.weeklySummary)}</div>
                <div class="divider-soft"></div>
                ${weekdaysHtml}
                <div class="ai-bullet" style="margin-top:4px">
                    Cập nhật lúc ${escapeHtml(updatedText)}${data.fromCache ? " • Bộ nhớ đệm (cache 30p)" : ""}
                </div>
            </div>
        `;
  }

  // ================= GẮN SỰ KIỆN =================
  function bindEvents() {
    document.querySelectorAll(".nav-btn, .mnav-btn").forEach((btn) => {
      btn.addEventListener("click", () => switchTab(btn.dataset.tab));
    });

    el.backBtn.addEventListener("click", () =>
      switchTab(appState.previousTab || "prices"),
    );

    const triggerManualSync = () => syncData(true, { autoDetected: false });
    el.pcReloadBtn.addEventListener("click", triggerManualSync);
    el.mobileReloadBtn.addEventListener("click", triggerManualSync);
    el.settingsReloadBtn.addEventListener("click", triggerManualSync);

    el.settingsClearCacheBtn.addEventListener("click", async () => {
      if (window.LocalRecordCache) {
        await window.LocalRecordCache.clear();
      }
      appState.cachedAtMs = 0;
      appState.serverVersion = "";
      renderSettingsInfo();
      showToast("Đã xóa bộ nhớ đệm trên trình duyệt");
    });

    el.searchInput.addEventListener("input", () => {
      appState.searchQuery = el.searchInput.value;
      el.clearSearchBtn.classList.toggle("hidden", !appState.searchQuery);
      renderPriceList();
    });

    el.clearSearchBtn.addEventListener("click", () => {
      appState.searchQuery = "";
      el.searchInput.value = "";
      el.clearSearchBtn.classList.add("hidden");
      renderPriceList();
    });

    document.querySelectorAll("[data-filter]").forEach((btn) => {
      btn.addEventListener("click", () => {
        appState.filterMode = btn.dataset.filter;
        document
          .querySelectorAll("[data-filter]")
          .forEach((b) =>
            b.classList.toggle(
              "active",
              b.dataset.filter === appState.filterMode,
            ),
          );
        renderPriceList();
      });
    });

    el.sortSelect.addEventListener("change", () => {
      appState.sortMode = el.sortSelect.value;
      renderPriceList();
    });

    el.ammoListContainer.addEventListener("click", (e) => {
      const starBtn = e.target.closest("[data-star-ammo]");
      if (starBtn) {
        e.stopPropagation();
        toggleStar(starBtn.dataset.starAmmo);
        return;
      }
      const card = e.target.closest("[data-ammo]");
      if (card) openAmmoDetail(card.dataset.ammo);
    });

    el.analyticsRangeRow.addEventListener("click", (e) => {
      const keyChip = e.target.closest("[data-range-key]");
      if (keyChip) {
        appState.analyticsRangeKey = keyChip.dataset.rangeKey;
        renderAnalyticsView();
        return;
      }
      const daysChip = e.target.closest("[data-days]");
      if (daysChip) {
        appState.analyticsDays = Number(daysChip.dataset.days);
        renderAnalyticsView();
      }
    });

    el.analyticsFilterRow.addEventListener("click", (e) => {
      const chip = e.target.closest("[data-af]");
      if (!chip) return;
      appState.analyticsFilter = chip.dataset.af;
      renderAnalyticsView();
    });

    el.analyticsRankingContainer.addEventListener("click", (e) => {
      const row = e.target.closest("[data-ammo]");
      if (row) openAmmoDetail(row.dataset.ammo);
    });

    el.feeSlider.addEventListener("input", () => {
      saveMarketFee(parseFloat(el.feeSlider.value));
      renderSettingsInfo();
    });

    el.detailStarBtn.addEventListener("click", () => {
      if (appState.currentAmmoName) toggleStar(appState.currentAmmoName);
    });

    el.detailRangeRow.addEventListener("click", (e) => {
      const chip = e.target.closest("[data-days]");
      if (!chip) return;
      appState.detailRangeDays = Number(chip.dataset.days);
      appState.detailSpecificDate = null;
      appState.selectedPointIndex = null;
      renderDetailView(false);
    });

    el.detailDayChips.addEventListener("click", (e) => {
      const chip = e.target.closest("[data-date]");
      if (!chip) return;
      const d = chip.dataset.date || null;
      appState.detailSpecificDate =
        appState.detailSpecificDate === d ? null : d;
      appState.selectedPointIndex = null;
      renderDetailView(false);
    });

    el.stepPrevBtn.addEventListener("click", () => {
      if (appState.selectedPointIndex !== null)
        selectChartPoint(appState.selectedPointIndex - 1);
    });

    el.stepNextBtn.addEventListener("click", () => {
      if (appState.selectedPointIndex !== null)
        selectChartPoint(appState.selectedPointIndex + 1);
    });

    el.clearInspectBtn.addEventListener("click", () => {
      appState.selectedPointIndex = null;
      renderInspectBanner();
      if (chartInstance) chartInstance.update({ selectedIndex: null });
    });

    el.calcBuyPrice.addEventListener("input", recalcProfit);
    el.calcQty.addEventListener("input", recalcProfit);

    el.presetLatestBtn.addEventListener("click", () => {
      if (appState.detailLatestPrice > 0) {
        el.calcBuyPrice.value = String(appState.detailLatestPrice);
        recalcProfit();
      }
    });

    el.presetMinBtn.addEventListener("click", () => {
      if (appState.detailMinPrice > 0) {
        el.calcBuyPrice.value = String(appState.detailMinPrice);
        recalcProfit();
      }
    });

    el.calcPresetChips.addEventListener("click", (e) => {
      const qBtn = e.target.closest("[data-qty]");
      if (!qBtn) return;
      el.calcQty.value = qBtn.dataset.qty;
      recalcProfit();
    });

    el.aiRefreshBtn.addEventListener("click", () => requestAiForecast(true));

    el.helpBtn.addEventListener("click", () =>
      el.helpModal.classList.remove("hidden"),
    );
    const closeHelp = () => el.helpModal.classList.add("hidden");
    el.closeHelpBtn.addEventListener("click", closeHelp);
    el.okHelpBtn.addEventListener("click", closeHelp);
    el.helpModal.addEventListener("click", (e) => {
      if (e.target === el.helpModal) closeHelp();
    });

    // Kiểm tra ngay khi người dùng quay lại tab, mở lại cửa sổ hoặc vừa có mạng lại
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "visible") {
        checkForDatabaseUpdate({ isInitial: false, forceCheck: true });
      }
    });

    window.addEventListener("focus", () => {
      checkForDatabaseUpdate({ isInitial: false, forceCheck: false });
    });

    window.addEventListener("online", () => {
      checkForDatabaseUpdate({ isInitial: false, forceCheck: true });
    });
  }

  async function init() {
    cacheDom();
    renderSettingsInfo();
    bindEvents();

    await hydrateFromCache();
    scheduleAutoSync();
    startVersionWatcher();

    if (appState.allRecords.length > 0 && appState.serverVersion) {
      checkForDatabaseUpdate({ isInitial: true, forceCheck: true });
    } else {
      syncData(false, { autoDetected: false });
    }
  }

  document.addEventListener("DOMContentLoaded", init);
})();
