window.APP_CONFIG = {
  SUPABASE_URL: "https://tbachytfipysrlrqtypa.supabase.co",
  // Dán Publishable key (sb_publishable_...) — chỉ có quyền đọc nhờ RLS
  SUPABASE_PUBLISHABLE_KEY: "sb_publishable_m_Qw9mUsi6CtMPtDH7SeCw_9c-OXl0C",

  // Tự động cập nhật mỗi 30 phút
  AUTO_SYNC_INTERVAL_MS: 30 * 60 * 1000,

  // Cache kết quả dự đoán AI 30 phút trong trình duyệt để tiết kiệm quota
  AI_CACHE_TTL_MS: 30 * 60 * 1000,

  // Mặc định tải lịch sử 30 ngày gần nhất để tối ưu băng thông Supabase Free
  LOOKBACK_DAYS: 30,
};
