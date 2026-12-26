window.MarketAnalytics = (function () {
  const DAY_MS = 24 * 60 * 60 * 1000;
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
    const d = date.getDay(); // 0 = CN, 1 = T2 ... 6 = T7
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
      const avg = Math.round(prices.reduce((a, b) => a + b, 0) / prices.length);
      result.push({ hour, min, avg, max, count: prices.length });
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

  function computeWatchHint(records) {
    const hourly = buildHourlySummary(records);
    if (hourly.length < 2) {
      return { hasValidPeakAndBottom: false, bestBuyHour: 0, bestSellHour: 0 };
    }
    let minItem = hourly[0];
    let maxItem = hourly[0];
    for (const item of hourly) {
      if (item.avg < minItem.avg) minItem = item;
      if (item.avg > maxItem.avg) maxItem = item;
    }
    return {
      hasValidPeakAndBottom: minItem.hour !== maxItem.hour,
      bestBuyHour: minItem.hour,
      bestSellHour: maxItem.hour,
      minAvg: minItem.avg,
      maxAvg: maxItem.avg,
    };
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
      const metrics = calculateFeeProfitMetrics(minPrice, maxPrice, feePercent);
      const caliber = recs.find((x) => x.caliber)?.caliber || "";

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
        netSpreadProfit: Math.round(metrics.netProfitPerUnit),
        roiPercent: metrics.roiPercent,
        watchHint: computeWatchHint(recs),
      });
    }
    return list;
  }

  function analyzeMarketRange(allRecords, rangeDays, feePercent) {
    const cutoff = Date.now() - rangeDays * DAY_MS;
    const filtered = allRecords.filter((r) => r.timestamp >= cutoff);
    const summaries = buildAmmoSummaries(filtered, feePercent);

    const ranked = summaries
      .filter((s) => s.recordCount >= 2)
      .sort((a, b) => b.roiPercent - a.roiPercent);

    const profitableCount = ranked.filter((s) => s.roiPercent > 0).length;
    const bestItem = ranked[0] || null;
    const avgRoi =
      ranked.length > 0
        ? ranked.reduce((acc, s) => acc + s.roiPercent, 0) / ranked.length
        : 0;

    return {
      totalRecords: filtered.length,
      distinctCount: summaries.length,
      profitableCount,
      bestItem,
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
    computeWatchHint,
    buildAmmoSummaries,
    analyzeMarketRange,
    buildTimelineData,
  };
})();
