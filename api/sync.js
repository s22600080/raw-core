const { loadStore, persistent } = require('../lib/store');
const { sync } = require('../lib/collector');
const { check, isCron } = require('../lib/auth');

const MIN_INTERVAL_MS = 5 * 60 * 1000; // 사용자 수동 동기화 최소 간격

module.exports = async (req, res) => {
  const cron = isCron(req);               // Vercel Cron: GET + Bearer CRON_SECRET
  if (!cron) {
    if (req.method !== 'POST') return res.status(405).json({ error: 'method not allowed' });
    if (!check(req, res)) return;
    try {
      if (!persistent()) throw new Error('skip throttle');
      const s = await loadStore();
      const age = Date.now() - new Date(s.lastSync).getTime();
      if (age < MIN_INTERVAL_MS) return res.status(200).json({ added: 0, errors: [], sources: -1, throttled: true });
    } catch (e) { /* 저장소 오류는 sync 단계에서 보고 */ }
  }
  res.status(200).json(await sync());
};
