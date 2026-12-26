window.APP_CONFIG = {
  SUPABASE_URL: "https://tbachytfipysrlrqtypa.supabase.co",
  SUPABASE_PUBLISHABLE_KEY: "sb_publishable_m_Qw9mUsi6CtMPtDH7SeCw_9c-OXl0C",

  // Kiểm tra nhẹ xem Database có vừa cập nhật không (mỗi 30 giây khi đang mở tab)
  VERSION_CHECK_INTERVAL_MS: 30 * 1000,

  // Đồng bộ dự phòng định kỳ mỗi 30 phút
  AUTO_SYNC_INTERVAL_MS: 30 * 60 * 1000,

  // Cache kết quả dự đoán AI 30 phút trong trình duyệt
  AI_CACHE_TTL_MS: 30 * 60 * 1000,

  // Phạm vi lịch sử giá tải về
  LOOKBACK_DAYS: 30,
};
