const crypto = require('crypto');

const h = (s) => crypto.createHash('sha256').update(String(s)).digest();

// SITE_PASSWORD 가 설정돼 있으면 모든 API 가 x-access-key 헤더를 요구한다.
function check(req, res) {
  const pw = process.env.SITE_PASSWORD;
  if (!pw) return true;
  const got = req.headers['x-access-key'] || '';
  if (crypto.timingSafeEqual(h(got), h(pw))) return true;
  res.status(401).json({ error: '접근 비밀번호가 필요합니다', authRequired: true });
  return false;
}

// Vercel Cron 은 CRON_SECRET 이 설정돼 있으면 Authorization: Bearer <secret> 을 붙여 호출한다.
function isCron(req) {
  const s = process.env.CRON_SECRET;
  return !!s && crypto.timingSafeEqual(h(req.headers.authorization || ''), h(`Bearer ${s}`));
}

module.exports = { check, isCron };
