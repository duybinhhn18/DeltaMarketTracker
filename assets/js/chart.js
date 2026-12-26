window.PriceTimelineChart = (function () {
  const PAD = { left: 58, right: 16, top: 22, bottom: 32 };
  const COLOR_GREEN = "#1ED760";
  const COLOR_AMBER = "#F5B041";
  const COLOR_CYAN = "#4FC3F7";
  const COLOR_GRID = "#2B3442";
  const COLOR_AXIS = "#455266";
  const COLOR_TEXT = "#9BA7B4";
  const COLOR_VALUE = "#E6EDF3";
  const COLOR_BG_DARK = "#0F1318";

  function create(canvas, onSelectIndex) {
    const ctx = canvas.getContext("2d");
    let state = {
      data: null,
      minRecordId: null,
      maxRecordId: null,
      selectedIndex: null,
    };
    let isDragging = false;

    function getCssSize() {
      const rect = canvas.getBoundingClientRect();
      return {
        width: Math.max(rect.width, 1),
        height: Math.max(rect.height, 1),
      };
    }

    function findNearestIndex(clientX) {
      if (!state.data || state.data.recordsAsc.length === 0) return null;
      const rect = canvas.getBoundingClientRect();
      const touchX = clientX - rect.left;
      const chartW = Math.max(rect.width - PAD.left - PAD.right, 1);
      const span = Math.max(state.data.endMillis - state.data.startMillis, 1);

      let bestIdx = 0;
      let bestDist = Infinity;
      state.data.recordsAsc.forEach((rec, idx) => {
        const frac = Math.min(
          1,
          Math.max(0, (rec.timestamp - state.data.startMillis) / span),
        );
        const px = PAD.left + frac * chartW;
        const d = Math.abs(touchX - px);
        if (d < bestDist) {
          bestDist = d;
          bestIdx = idx;
        }
      });
      return bestIdx;
    }

    function handlePointer(e) {
      const idx = findNearestIndex(e.clientX);
      if (idx !== null && typeof onSelectIndex === "function") {
        onSelectIndex(idx);
      }
    }

    canvas.addEventListener("pointerdown", (e) => {
      isDragging = true;
      try {
        canvas.setPointerCapture(e.pointerId);
      } catch (_) {}
      handlePointer(e);
    });

    canvas.addEventListener("pointermove", (e) => {
      if (!isDragging) return;
      handlePointer(e);
    });

    const stopDrag = () => {
      isDragging = false;
    };
    canvas.addEventListener("pointerup", stopDrag);
    canvas.addEventListener("pointercancel", stopDrag);

    function drawRoundRect(x, y, w, h, r) {
      ctx.beginPath();
      ctx.moveTo(x + r, y);
      ctx.lineTo(x + w - r, y);
      ctx.quadraticCurveTo(x + w, y, x + w, y + r);
      ctx.lineTo(x + w, y + h - r);
      ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
      ctx.lineTo(x + r, y + h);
      ctx.quadraticCurveTo(x, y + h, x, y + h - r);
      ctx.lineTo(x, y + r);
      ctx.quadraticCurveTo(x, y, x + r, y);
      ctx.closePath();
    }

    function render() {
      const { width, height } = getCssSize();
      const dpr = window.devicePixelRatio || 1;
      const targetW = Math.round(width * dpr);
      const targetH = Math.round(height * dpr);
      if (canvas.width !== targetW || canvas.height !== targetH) {
        canvas.width = targetW;
        canvas.height = targetH;
      }

      ctx.save();
      ctx.scale(dpr, dpr);
      ctx.clearRect(0, 0, width, height);

      const data = state.data;
      if (!data || data.recordsAsc.length === 0) {
        ctx.fillStyle = COLOR_TEXT;
        ctx.font = "13px sans-serif";
        ctx.textAlign = "center";
        ctx.fillText(
          "Chưa có dữ liệu giá trong khoảng thời gian này.",
          width / 2,
          height / 2,
        );
        ctx.restore();
        return;
      }

      const chartW = Math.max(width - PAD.left - PAD.right, 1);
      const chartH = Math.max(height - PAD.top - PAD.bottom, 1);
      const timeSpan = Math.max(data.endMillis - data.startMillis, 1);

      const prices = data.recordsAsc.map((r) => r.price);
      const rawMin = Math.min(...prices);
      const rawMax = Math.max(...prices);
      const spread = Math.max(rawMax - rawMin, rawMax * 0.12, 10);
      const yMin = Math.max(0, rawMin - spread * 0.18);
      const yMax = rawMax + spread * 0.18;
      const yRange = Math.max(yMax - yMin, 1);

      // 1. Dải nền xen kẽ phân biệt từng ngày
      if (!data.isSingleDayMode && data.dayBoundaries.length > 1) {
        const totalDays = data.dayBoundaries.length;
        for (let i = 0; i < totalDays; i++) {
          if (i % 2 === 1) {
            const dStart = data.dayBoundaries[i].startMs;
            const dEnd =
              i + 1 < totalDays
                ? data.dayBoundaries[i + 1].startMs
                : data.endMillis;
            const x1 =
              PAD.left +
              Math.min(1, Math.max(0, (dStart - data.startMillis) / timeSpan)) *
                chartW;
            const x2 =
              PAD.left +
              Math.min(1, Math.max(0, (dEnd - data.startMillis) / timeSpan)) *
                chartW;
            ctx.fillStyle = "rgba(255, 255, 255, 0.03)";
            ctx.fillRect(x1, PAD.top, Math.max(0, x2 - x1), chartH);
          }
        }
      }

      // 2. Lưới ngang & trục Y
      const ySteps = 3;
      ctx.font = "11px sans-serif";
      ctx.textAlign = "right";
      ctx.textBaseline = "middle";
      for (let i = 0; i <= ySteps; i++) {
        const frac = i / ySteps;
        const y = PAD.top + chartH * (1 - frac);
        const val = Math.round(yMin + yRange * frac);

        ctx.beginPath();
        ctx.strokeStyle = i === 0 ? COLOR_AXIS : COLOR_GRID;
        ctx.lineWidth = i === 0 ? 1.2 : 1;
        ctx.setLineDash(i === 0 ? [] : [5, 4]);
        ctx.moveTo(PAD.left, y);
        ctx.lineTo(PAD.left + chartW, y);
        ctx.stroke();

        ctx.fillStyle = COLOR_TEXT;
        ctx.fillText(window.MarketAnalytics.formatNumber(val), PAD.left - 8, y);
      }

      ctx.setLineDash([]);
      ctx.beginPath();
      ctx.strokeStyle = COLOR_AXIS;
      ctx.lineWidth = 1.2;
      ctx.moveTo(PAD.left, PAD.top);
      ctx.lineTo(PAD.left, PAD.top + chartH);
      ctx.stroke();

      // 3. Trục X (giờ nếu 1 ngày, ngày dd/MM nếu nhiều ngày)
      ctx.textAlign = "center";
      ctx.textBaseline = "top";
      if (data.isSingleDayMode) {
        const ticks = [0, 4, 8, 12, 16, 20, 24];
        for (const h of ticks) {
          const x = PAD.left + (h / 24) * chartW;
          ctx.beginPath();
          ctx.strokeStyle = "rgba(43, 52, 66, 0.7)";
          ctx.lineWidth = 1;
          ctx.setLineDash([4, 4]);
          ctx.moveTo(x, PAD.top);
          ctx.lineTo(x, PAD.top + chartH);
          ctx.stroke();

          ctx.fillStyle = COLOR_TEXT;
          ctx.fillText(`${h}h`, x, PAD.top + chartH + 8);
        }
      } else {
        const totalDays = data.dayBoundaries.length;
        const maxLabels = Math.max(3, Math.floor(chartW / 68));
        const step = Math.max(1, Math.ceil(totalDays / maxLabels));
        data.dayBoundaries.forEach((b, idx) => {
          const x =
            PAD.left +
            Math.min(
              1,
              Math.max(0, (b.startMs - data.startMillis) / timeSpan),
            ) *
              chartW;
          if (idx > 0) {
            ctx.beginPath();
            ctx.strokeStyle = "rgba(43, 52, 66, 0.75)";
            ctx.lineWidth = 1;
            ctx.setLineDash([4, 4]);
            ctx.moveTo(x, PAD.top);
            ctx.lineTo(x, PAD.top + chartH);
            ctx.stroke();
          }
          if (idx % step === 0 || idx === totalDays - 1) {
            const nextMs =
              idx + 1 < totalDays
                ? data.dayBoundaries[idx + 1].startMs
                : data.endMillis;
            const xNext =
              PAD.left +
              Math.min(1, Math.max(0, (nextMs - data.startMillis) / timeSpan)) *
                chartW;
            const cx = Math.min(
              PAD.left + chartW - 18,
              Math.max(PAD.left + 18, (x + xNext) / 2),
            );
            ctx.fillStyle = COLOR_TEXT;
            ctx.fillText(b.label, cx, PAD.top + chartH + 8);
          }
        });
      }
      ctx.setLineDash([]);

      // 4. Tọa độ điểm dữ liệu
      const points = data.recordsAsc.map((rec) => {
        const xf = Math.min(
          1,
          Math.max(0, (rec.timestamp - data.startMillis) / timeSpan),
        );
        const yf = Math.min(1, Math.max(0, (rec.price - yMin) / yRange));
        return {
          rec,
          x: PAD.left + xf * chartW,
          y: PAD.top + chartH * (1 - yf),
        };
      });

      // 5. Đường giá + gradient nền
      if (points.length >= 2) {
        const grad = ctx.createLinearGradient(0, PAD.top, 0, PAD.top + chartH);
        grad.addColorStop(0, "rgba(30, 215, 96, 0.28)");
        grad.addColorStop(1, "rgba(30, 215, 96, 0.02)");

        ctx.beginPath();
        ctx.moveTo(points[0].x, points[0].y);
        for (let i = 1; i < points.length; i++) {
          ctx.lineTo(points[i].x, points[i].y);
        }
        ctx.lineTo(points[points.length - 1].x, PAD.top + chartH);
        ctx.lineTo(points[0].x, PAD.top + chartH);
        ctx.closePath();
        ctx.fillStyle = grad;
        ctx.fill();

        ctx.beginPath();
        ctx.moveTo(points[0].x, points[0].y);
        for (let i = 1; i < points.length; i++) {
          ctx.lineTo(points[i].x, points[i].y);
        }
        ctx.strokeStyle = COLOR_GREEN;
        ctx.lineWidth = 2.4;
        ctx.lineCap = "round";
        ctx.lineJoin = "round";
        ctx.stroke();
      }

      // 6. Thanh gióng ngang & dọc (Crosshair) khi chọn điểm
      const selIdx = state.selectedIndex;
      if (selIdx !== null && selIdx >= 0 && selIdx < points.length) {
        const pt = points[selIdx];

        ctx.save();
        ctx.strokeStyle = "rgba(79, 195, 247, 0.85)";
        ctx.lineWidth = 1.4;
        ctx.setLineDash([6, 4]);

        ctx.beginPath();
        ctx.moveTo(pt.x, PAD.top);
        ctx.lineTo(pt.x, PAD.top + chartH);
        ctx.stroke();

        ctx.beginPath();
        ctx.moveTo(PAD.left, pt.y);
        ctx.lineTo(PAD.left + chartW, pt.y);
        ctx.stroke();
        ctx.restore();

        // Nhãn giá trục Y
        ctx.font = "bold 10.5px sans-serif";
        const yText = window.MarketAnalytics.formatNumber(pt.rec.price);
        const yW = Math.min(PAD.left - 6, ctx.measureText(yText).width + 12);
        const yH = 20;
        const yLeft = Math.max(2, PAD.left - yW - 4);
        const yTop = Math.min(
          PAD.top + chartH - yH / 2,
          Math.max(PAD.top - 4, pt.y - yH / 2),
        );

        ctx.fillStyle = COLOR_CYAN;
        drawRoundRect(yLeft, yTop, yW, yH, 5);
        ctx.fill();

        ctx.fillStyle = COLOR_BG_DARK;
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillText(yText, yLeft + yW / 2, yTop + yH / 2 + 0.5);

        // Nhãn ngày/giờ trục X
        const xText = data.isSingleDayMode
          ? window.MarketAnalytics.formatHourMin(pt.rec.timestamp)
          : window.MarketAnalytics.formatDateTime(pt.rec.timestamp);
        const xW = ctx.measureText(xText).width + 14;
        const xH = 20;
        const xLeft = Math.min(
          PAD.left + chartW - xW,
          Math.max(PAD.left, pt.x - xW / 2),
        );
        const xTop = PAD.top + chartH + 5;

        ctx.fillStyle = COLOR_CYAN;
        drawRoundRect(xLeft, xTop, xW, xH, 5);
        ctx.fill();

        ctx.fillStyle = COLOR_BG_DARK;
        ctx.fillText(xText, xLeft + xW / 2, xTop + xH / 2 + 0.5);
      }

      // 7. Vẽ các chấm dữ liệu
      points.forEach((pt, idx) => {
        const isSel = selIdx === idx;
        const isMin = pt.rec.id === state.minRecordId;
        const isMax = pt.rec.id === state.maxRecordId;
        const dotColor = isSel
          ? COLOR_CYAN
          : isMax
            ? COLOR_AMBER
            : isMin
              ? COLOR_GREEN
              : COLOR_CYAN;

        if (isSel) {
          ctx.beginPath();
          ctx.arc(pt.x, pt.y, 10, 0, Math.PI * 2);
          ctx.fillStyle = "rgba(79, 195, 247, 0.28)";
          ctx.fill();

          ctx.beginPath();
          ctx.arc(pt.x, pt.y, 6, 0, Math.PI * 2);
          ctx.fillStyle = COLOR_BG_DARK;
          ctx.fill();

          ctx.beginPath();
          ctx.arc(pt.x, pt.y, 4.2, 0, Math.PI * 2);
          ctx.fillStyle = "#FFFFFF";
          ctx.fill();

          ctx.beginPath();
          ctx.arc(pt.x, pt.y, 2.5, 0, Math.PI * 2);
          ctx.fillStyle = dotColor;
          ctx.fill();
        } else {
          const outer = points.length > 35 && !isMin && !isMax ? 3.2 : 4.5;
          const inner = points.length > 35 && !isMin && !isMax ? 2.0 : 3.0;

          ctx.beginPath();
          ctx.arc(pt.x, pt.y, outer, 0, Math.PI * 2);
          ctx.fillStyle = COLOR_BG_DARK;
          ctx.fill();

          ctx.beginPath();
          ctx.arc(pt.x, pt.y, inner, 0, Math.PI * 2);
          ctx.fillStyle = dotColor;
          ctx.fill();
        }

        const showStaticLabel =
          selIdx === null && (isMin || isMax || points.length <= 5);
        if (showStaticLabel || isSel) {
          const lblY = Math.max(PAD.top + 10, pt.y - (isSel ? 13 : 10));
          const lblX = Math.min(
            PAD.left + chartW - 22,
            Math.max(PAD.left + 22, pt.x),
          );
          ctx.font = "bold 11px sans-serif";
          ctx.fillStyle = COLOR_VALUE;
          ctx.textAlign = "center";
          ctx.textBaseline = "bottom";
          ctx.fillText(
            window.MarketAnalytics.formatNumber(pt.rec.price),
            lblX,
            lblY,
          );
        }
      });

      ctx.restore();
    }

    const resizeObserver =
      typeof ResizeObserver !== "undefined"
        ? new ResizeObserver(() => render())
        : null;
    if (resizeObserver) resizeObserver.observe(canvas);
    window.addEventListener("resize", render);

    return {
      update(nextState) {
        state = { ...state, ...nextState };
        render();
      },
      render,
    };
  }

  return { create };
})();
