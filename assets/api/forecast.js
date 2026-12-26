module.exports = async function handler(req, res) {
    res.setHeader("Content-Type", "application/json; charset=utf-8");

    if (req.method !== "POST") {
        return res.status(405).json({ error: "Method Not Allowed" });
    }

    const apiKey = (process.env.GEMINI_API_KEY || "").trim();
    const modelName = (process.env.GEMINI_MODEL || "gemini-2.5-flash").trim();

    if (!apiKey) {
        return res.status(503).json({
            error: "Tính năng Dự đoán AI đang tạm bảo trì (chưa cấu hình GEMINI_API_KEY trên Vercel)."
        });
    }

    try {
        const body = typeof req.body === "string" ? JSON.parse(req.body) : (req.body || {});
        const { ammoName, currentPrice, currentHour, currentDayOfWeek, hourlySummary, weekdaySummary, recentPoints } = body;

        if (!ammoName || !currentPrice) {
            return res.status(400).json({ error: "Thiếu dữ liệu giá đạn để phân tích." });
        }

        const prompt = buildForecastPrompt({
            ammoName,
            currentPrice,
            currentHour,
            currentDayOfWeek,
            hourlySummary,
            weekdaySummary,
            recentPoints
        });

        const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(modelName)}:generateContent?key=${encodeURIComponent(apiKey)}`;

        const geminiResp = await fetch(url, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
                contents: [{ role: "user", parts: [{ text: prompt }] }],
                generationConfig: {
                    temperature: 0.25,
                    responseMimeType: "application/json"
                }
            })
        });

        const rawJson = await geminiResp.json();
        if (!geminiResp.ok) {
            const msg = rawJson?.error?.message || `Gemini HTTP ${geminiResp.status}`;
            return res.status(502).json({ error: msg });
        }

        const text = rawJson?.candidates?.[0]?.content?.parts?.[0]?.text || "";
        const cleaned = text.replace(/^```json\s*/i, "").replace(/```\s*$/i, "").trim();
        const parsed = JSON.parse(cleaned);

        return res.status(200).json({
            ...parsed,
            generatedAtMillis: Date.now()
        });
    } catch (err) {
        return res.status(500).json({
            error: "Lỗi phân tích AI: " + (err.message || "Không xác định")
        });
    }
};

function buildForecastPrompt(data) {
    const hNow = Number(data.currentHour ?? 0);
    const h1 = (hNow + 1) % 24;
    const h3 = (hNow + 3) % 24;
    const h6 = (hNow + 6) % 24;
    const pad = (h) => `${String(h).padStart(2, "0")}:00`;

    return `Bạn là chuyên gia phân tích thị trường đạn game Delta Force (phí bán sàn 13%-14%).
Dựa trên lịch sử giá 30 ngày của loại đạn "${data.ammoName}":
- Giá hiện tại: ${data.currentPrice} (giờ hiện tại: ${pad(hNow)}, thứ: ${data.currentDayOfWeek})
- Thống kê theo giờ (0..23): ${JSON.stringify(data.hourlySummary || [])}
- Thống kê theo thứ (1=T2..7=CN): ${JSON.stringify(data.weekdaySummary || [])}
- Các điểm giá gần nhất: ${JSON.stringify((data.recentPoints || []).slice(-18))}

Hãy trả về ĐÚNG 1 JSON hợp lệ (tiếng Việt ngắn gọn, súc tích) theo cấu trúc sau:
{
  "summary": "Nhận định ngắn hạn 1-2 câu về xu hướng sắp tới",
  "horizons": [
    { "hoursAhead": 1, "targetHourLabel": "${pad(h1)}", "direction": "UP|DOWN|FLAT", "predictedPrice": 0, "changePercent": 0.0, "confidence": 75, "reason": "Lý do ngắn <=15 từ" },
    { "hoursAhead": 3, "targetHourLabel": "${pad(h3)}", "direction": "UP|DOWN|FLAT", "predictedPrice": 0, "changePercent": 0.0, "confidence": 70, "reason": "Lý do ngắn <=15 từ" },
    { "hoursAhead": 6, "targetHourLabel": "${pad(h6)}", "direction": "UP|DOWN|FLAT", "predictedPrice": 0, "changePercent": 0.0, "confidence": 65, "reason": "Lý do ngắn <=15 từ" }
  ],
  "weeklySummary": "Chiến lược mua/bán tổng quát trong tuần (1-2 câu)",
  "weekdayAdvice": [
    { "dayLabel": "T2", "action": "BUY|SELL|HOLD", "avgPrice": 0, "bestHourHint": "VD: 03h-06h", "reason": "Lý do ngắn" },
    { "dayLabel": "T3", "action": "BUY|SELL|HOLD", "avgPrice": 0, "bestHourHint": "", "reason": "" },
    { "dayLabel": "T4", "action": "BUY|SELL|HOLD", "avgPrice": 0, "bestHourHint": "", "reason": "" },
    { "dayLabel": "T5", "action": "BUY|SELL|HOLD", "avgPrice": 0, "bestHourHint": "", "reason": "" },
    { "dayLabel": "T6", "action": "BUY|SELL|HOLD", "avgPrice": 0, "bestHourHint": "", "reason": "" },
    { "dayLabel": "T7", "action": "BUY|SELL|HOLD", "avgPrice": 0, "bestHourHint": "", "reason": "" },
    { "dayLabel": "CN", "action": "BUY|SELL|HOLD", "avgPrice": 0, "bestHourHint": "", "reason": "" }
  ]
}`;
}