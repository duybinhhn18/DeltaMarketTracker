window.MarketAnalytics = (function () {
  const DAY_MS = 24 * 60 * 60 * 1000;
  const PRICE_JUMP_ALERT_THRESHOLD = 1000;

  // Ngưỡng phân loại độ tin cậy (khớp hiển thị App: 38-57 mẫu & 4m -> Trung bình)
  const CONFIDENCE_RULES = {
    HIGH_TOTAL_SAMPLES: 60,
    HIGH_HOUR_SAMPLES: 5,
    MEDIUM_TOTAL_SAMPLES: 15,
    MEDIUM_HOUR_SAMPLES: 2,
  };

  const WEEKDAY_LABELS = {
    1: "T2",
    2: "T3",
    3: "T4",
    4: "T5",
    5: "T6",
    6: "T7",
    7: "CN",
  };

  function formatNumber(n) {
    const num = Number(n) || 0;
    return Math.round(num).toLocaleString("en-US");
  }

  function toIsoDayOfWeek(date) {
    const d = date.getDay();
    return d === 0 ? 7 : d;
  }

  function weekdayLabel(isoDow) {
    return WEEKDAY_LABELS[isoDow] || "T2";
  }

  function formatDateKey(ts) {
    const d = new Date(ts);
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, "0");
    const day = String(d.getDate()).padStart(2, "0");
    return `${y}-${m}-${day}`;
  }

  function formatDayMonth(dateObjOrKey) {
    if (typeof dateObjOrKey === "string") {
      const parts = dateObjOrKey.split("-");
      return parts.length === 3 ? `${parts[2]}/${parts[1]}` : dateObjOrKey;
    }
    const d = String(dateObjOrKey.getDate()).padStart(2, "0");
    const m = String(dateObjOrKey.getMonth() + 1).padStart(2, "0");
    return `${d}/${m}`;
  }

  function formatHourMin(ts) {
    const d = new Date(ts);
    const hh = String(d.getHours()).padStart(2, "0");
    const mm = String(d.getMinutes()).padStart(2, "0");
    return `${hh}:${mm}`;
  }

  function formatDateTime(ts) {
    const d = new Date(ts);
    return `${formatDayMonth(d)} ${formatHourMin(ts)}`;
  }

  function formatFullDateTime(ts) {
    const d = new Date(ts);
    const dow = weekdayLabel(toIsoDayOfWeek(d));
    return `${dow} • ${formatDateTime(ts)}`;
  }

  function calculateFeeProfitMetrics(buyPrice, sellPrice, feePercent) {
    const buy = Math.max(0, Number(buyPrice) || 0);
    const sell = Math.max(0, Number(sellPrice) || 0);
    const feeRate = Math.min(Math.max(Number(feePercent) || 14, 0), 99) / 100;
    const keepRatio = 1 - feeRate;

    const breakEvenSellPrice = buy > 0 ? Math.ceil(buy / keepRatio) : 0;
    const netRevenue = sell * keepRatio;
    const netProfitPerUnit = buy > 0 ? netRevenue - buy : 0;
    const roiPercent = buy > 0 ? (netProfitPerUnit / buy) * 100 : 0;

    return {
      breakEvenSellPrice,
      netProfitPerUnit,
      roiPercent,
    };
  }

  function buildHourlySummary(records) {
    const map = new Map();
    for (const r of records) {
      const h = Math.min(23, Math.max(0, Number(r.hourOfDay) || 0));
      if (!map.has(h)) map.set(h, []);
      map.get(h).push(r.price);
    }
    const result = [];
    for (const [hour, prices] of map.entries()) {
      const min = Math.min(...prices);
      const max = Math.max(...prices);
      const exactAvg = prices.reduce((a, b) => a + b, 0) / prices.length;
      result.push({
        hour,
        min,
        avg: Math.round(exactAvg),
        exactAvg,
        max,
        count: prices.length,
      });
    }
    return result.sort((a, b) => a.hour - b.hour);
  }

  function buildWeekdaySummary(records) {
    const map = new Map();
    for (const r of records) {
      const dow = Math.min(
        7,
        Math.max(
          1,
          Number(r.dayOfWeek) || toIsoDayOfWeek(new Date(r.timestamp)),
        ),
      );
      if (!map.has(dow)) map.set(dow, []);
      map.get(dow).push(r.price);
    }
    const result = [];
    for (let dow = 1; dow <= 7; dow++) {
      const prices = map.get(dow);
      if (!prices || prices.length === 0) continue;
      const min = Math.min(...prices);
      const max = Math.max(...prices);
      const avg = Math.round(prices.reduce((a, b) => a + b, 0) / prices.length);
      result.push({
        day: weekdayLabel(dow),
        dow,
        min,
        avg,
        max,
        count: prices.length,
      });
    }
    return result;
  }

  function computeHourlyPeakAndBottom(records) {
    const hourly = buildHourlySummary(records);
    if (hourly.length < 2) {
      const only = hourly[0] || null;
      return {
        hasValidPeakAndBottom: false,
        bestBuyHour: only ? only.hour : 0,
        bestSellHour: only ? only.hour : 0,
        buyAvg: only ? only.exactAvg : 0,
        sellAvg: only ? only.exactAvg : 0,
        buyAvgRounded: only ? only.avg : 0,
        sellAvgRounded: only ? only.avg : 0,
        buySampleCount: only ? only.count : 0,
        sellSampleCount: only ? only.count : 0,
      };
    }

    // Ưu tiên chọn khung giờ có >= 2 mẫu nếu đủ dữ liệu để tránh 1 lần quét nhiễu làm sai đỉnh/đáy
    const reliableHours = hourly.filter((h) => h.count >= 2);
    const pool = reliableHours.length >= 2 ? reliableHours : hourly;

    let minItem = pool[0];
    let maxItem = pool[0];
    for (const item of pool) {
      if (item.exactAvg < minItem.exactAvg) minItem = item;
      if (item.exactAvg > maxItem.exactAvg) maxItem = item;
    }

    return {
      hasValidPeakAndBottom: minItem.hour !== maxItem.hour,
      bestBuyHour: minItem.hour,
      bestSellHour: maxItem.hour,
      buyAvg: minItem.exactAvg,
      sellAvg: maxItem.exactAvg,
      buyAvgRounded: minItem.avg,
      sellAvgRounded: maxItem.avg,
      buySampleCount: minItem.count,
      sellSampleCount: maxItem.count,
    };
  }

  function evaluateConfidence(totalSamples, buySamples, sellSamples) {
    const minHourSamples = Math.min(buySamples, sellSamples);
    if (
      totalSamples >= CONFIDENCE_RULES.HIGH_TOTAL_SAMPLES &&
      minHourSamples >= CONFIDENCE_RULES.HIGH_HOUR_SAMPLES
    ) {
      return { level: "HIGH", label: "Cao", rank: 3 };
    }
    if (
      totalSamples >= CONFIDENCE_RULES.MEDIUM_TOTAL_SAMPLES &&
      minHourSamples >= CONFIDENCE_RULES.MEDIUM_HOUR_SAMPLES
    ) {
      return { level: "MEDIUM", label: "Trung bình", rank: 2 };
    }
    return { level: "LOW", label: "Thấp", rank: 1 };
  }

  function buildAmmoSummaries(allRecords, feePercent) {
    const groups = new Map();
    for (const r of allRecords) {
      const key = r.ammoName;
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(r);
    }

    const list = [];
    for (const [ammoName, recs] of groups.entries()) {
      recs.sort((a, b) => b.timestamp - a.timestamp);
      const latest = recs[0];
      const prev = recs[1] || null;
      const prices = recs.map((x) => x.price);
      const minPrice = Math.min(...prices);
      const maxPrice = Math.max(...prices);
      const avgPrice = Math.round(
        prices.reduce((a, b) => a + b, 0) / prices.length,
      );
      const delta = prev ? latest.price - prev.price : 0;
      const caliber = recs.find((x) => x.caliber)?.caliber || "";

      const watchHint = computeHourlyPeakAndBottom(recs);
      const buyRef = watchHint.hasValidPeakAndBottom
        ? watchHint.buyAvg
        : minPrice;
      const sellRef = watchHint.hasValidPeakAndBottom
        ? watchHint.sellAvg
        : maxPrice;

      const metricsCfg = calculateFeeProfitMetrics(buyRef, sellRef, feePercent);
      const metrics13 = calculateFeeProfitMetrics(buyRef, sellRef, 13);
      const metrics14 = calculateFeeProfitMetrics(buyRef, sellRef, 14);

      const confidence = evaluateConfidence(
        recs.length,
        watchHint.buySampleCount,
        watchHint.sellSampleCount,
      );
      const needsCheck =
        prev !== null && Math.abs(delta) >= PRICE_JUMP_ALERT_THRESHOLD;

      list.push({
        ammoName,
        caliber,
        latestPrice: latest.price,
        latestTimestamp: latest.timestamp,
        delta,
        minPrice,
        maxPrice,
        avgPrice,
        recordCount: recs.length,
        watchHint,
        confidence,
        needsCheck,
        breakEvenPrice: metricsCfg.breakEvenSellPrice,
        netSpreadProfit: Math.round(metricsCfg.netProfitPerUnit),
        roiPercent: metricsCfg.roiPercent,
        profit13: Math.round(metrics13.netProfitPerUnit),
        roi13: metrics13.roiPercent,
        profit14: Math.round(metrics14.netProfitPerUnit),
        roi14: metrics14.roiPercent,
      });
    }
    return list;
  }

  function analyzeMarketRange(allRecords, rangeDays, feePercent) {
    const cutoff = Date.now() - rangeDays * DAY_MS;
    const filtered = allRecords.filter((r) => r.timestamp >= cutoff);
    const summaries = buildAmmoSummaries(filtered, feePercent);

    // Xếp hạng giống App: ưu tiên độ tin cậy (Cao -> Trung bình -> Thấp), rồi tới ROI giảm dần
    const ranked = summaries
      .filter((s) => s.recordCount >= 2 && s.watchHint.hasValidPeakAndBottom)
      .sort((a, b) => {
        if (b.confidence.rank !== a.confidence.rank) {
          return b.confidence.rank - a.confidence.rank;
        }
        if (b.roiPercent !== a.roiPercent) {
          return b.roiPercent - a.roiPercent;
        }
        return b.netSpreadProfit - a.netSpreadProfit;
      });

    const profitableCount = ranked.filter((s) => s.roiPercent > 0).length;
    const needsCheckCount = ranked.filter((s) => s.needsCheck).length;
    const reliableCount = ranked.filter((s) => s.confidence.rank >= 2).length;
    const avgRoi =
      ranked.length > 0
        ? ranked.reduce((acc, s) => acc + s.roiPercent, 0) / ranked.length
        : 0;

    return {
      totalRecords: filtered.length,
      distinctCount: summaries.length,
      rankedCount: ranked.length,
      profitableCount,
      needsCheckCount,
      reliableCount,
      avgRoi,
      ranked,
    };
  }

  function buildTimelineData(recordsAsc, specificDateKey) {
    const filtered = specificDateKey
      ? recordsAsc.filter((r) => formatDateKey(r.timestamp) === specificDateKey)
      : recordsAsc.slice();

    if (filtered.length === 0) {
      const today = new Date();
      today.setHours(0, 0, 0, 0);
      const startMs = today.getTime();
      return {
        recordsAsc: [],
        startMillis: startMs,
        endMillis: startMs + DAY_MS,
        dayBoundaries: [
          {
            key: formatDateKey(startMs),
            label: formatDayMonth(today),
            startMs,
          },
        ],
        isSingleDayMode: true,
      };
    }

    const firstDate = new Date(filtered[0].timestamp);
    firstDate.setHours(0, 0, 0, 0);
    const lastDate = new Date(filtered[filtered.length - 1].timestamp);
    lastDate.setHours(0, 0, 0, 0);

    const startMillis = firstDate.getTime();
    const endDate = new Date(lastDate.getTime());
    endDate.setDate(endDate.getDate() + 1);
    const endMillis = endDate.getTime();

    const dayBoundaries = [];
    const cursor = new Date(firstDate.getTime());
    while (cursor.getTime() <= lastDate.getTime()) {
      const ms = cursor.getTime();
      dayBoundaries.push({
        key: formatDateKey(ms),
        label: formatDayMonth(cursor),
        startMs: ms,
      });
      cursor.setDate(cursor.getDate() + 1);
    }

    return {
      recordsAsc: filtered,
      startMillis,
      endMillis,
      dayBoundaries,
      isSingleDayMode: dayBoundaries.length <= 1,
    };
  }

  return {
    DAY_MS,
    formatNumber,
    toIsoDayOfWeek,
    weekdayLabel,
    formatDateKey,
    formatDayMonth,
    formatHourMin,
    formatDateTime,
    formatFullDateTime,
    calculateFeeProfitMetrics,
    buildHourlySummary,
    buildWeekdaySummary,
    computeWatchHint: computeHourlyPeakAndBottom,
    buildAmmoSummaries,
    analyzeMarketRange,
    buildTimelineData,
  };
})();
