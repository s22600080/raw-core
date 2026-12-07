const { loadStore, mode, persistent } = require('../lib/store');
const { check } = require('../lib/auth');

module.exports = async (req, res) => {
  if (req.method !== 'GET') return res.status(405).json({ error: 'method not allowed' });
  if (!check(req, res)) return;
  try {
    const s = await loadStore();
    res.setHeader('cache-control', 'no-store');
    res.status(200).json({
      lastSync: s.lastSync,
      ai: !!process.env.ANTHROPIC_API_KEY,
      persistent: persistent(),
      storage: mode(),
      items: s.items,
    });
  } catch (e) {
    res.status(500).json({ error: '저장소 오류: ' + e.message });
  }
};
