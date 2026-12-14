// 저장소 추상화
//  - redis  : Upstash Redis REST (Vercel Marketplace 연동 시 환경변수 자동 주입)  ← 배포용
//  - memory : Vercel인데 Redis가 없을 때. 예시 데이터만 보여주고 수집 결과는 저장 불가
//  - file   : 로컬 개발 (data/items.json)
const fs = require('fs');
const path = require('path');
const seed = require('../data/seed.json');

const KEY = 'rawcore:items:v1';
const LOCK = 'rawcore:lock';
const FILE = path.join(__dirname, '..', 'data', 'items.json');
const MAX_ITEMS = 120;

const url = () => process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL;
const token = () => process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN;

function mode() {
  if (url() && token()) return 'redis';
  if (process.env.VERCEL) return 'memory';
  return 'file';
}
const persistent = () => mode() !== 'memory';

async function redis(cmd) {
  const r = await fetch(url(), {
    method: 'POST',
    headers: { Authorization: `Bearer ${token()}`, 'content-type': 'application/json' },
    body: JSON.stringify(cmd),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || j.error) throw new Error('Redis: ' + (j.error || r.status));
  return j.result;
}

function dayOffset(n) {
  const d = new Date(Date.now() + 9 * 3600e3); // KST 기준 날짜
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

function buildSeed() {
  const items = seed.map((s) => {
    const { deadlineIn, collectedAgoMin, ...rest } = s;
    return {
      ...rest,
      deadline: deadlineIn == null ? null : dayOffset(deadlineIn),
      collectedAt: new Date(Date.now() - (collectedAgoMin || 0) * 60000).toISOString(),
    };
  });
  return { lastSync: new Date().toISOString(), items };
}

async function loadStore() {
  const m = mode();
  if (m === 'memory') return buildSeed();
  if (m === 'redis') {
    const raw = await redis(['GET', KEY]);
    if (raw) {
      try { return JSON.parse(raw); } catch (e) { /* 손상 → 재생성 */ }
    }
    const s = buildSeed();
    await saveStore(s);
    return s;
  }
  try {
    const s = JSON.parse(fs.readFileSync(FILE, 'utf8').replace(/^\uFEFF/, ''));
    if (Array.isArray(s.items)) return s;
  } catch (e) {
    if (e.code !== 'ENOENT') {
      // 손상된 파일은 지우지 않고 옆에 보존한 뒤 예시 데이터로 재생성한다.
      try { fs.renameSync(FILE, `${FILE}.corrupt-${Date.now()}`); } catch (e2) {}
    }
  }
  const s = buildSeed();
  await saveStore(s);
  return s;
}

async function saveStore(store) {
  store.items = store.items.slice(0, MAX_ITEMS);
  const m = mode();
  if (m === 'memory') return false;
  if (m === 'redis') { await redis(['SET', KEY, JSON.stringify(store)]); return true; }
  fs.mkdirSync(path.dirname(FILE), { recursive: true });
  fs.writeFileSync(FILE + '.tmp', JSON.stringify(store, null, 2));
  fs.renameSync(FILE + '.tmp', FILE);
  return true;
}

// 동시 실행 방지 (redis: 분산 락, 그 외: 프로세스 내 플래그)
let localLock = false;
async function acquireLock() {
  if (mode() === 'redis') return (await redis(['SET', LOCK, '1', 'NX', 'EX', '120'])) === 'OK';
  if (localLock) return false;
  localLock = true;
  return true;
}
async function releaseLock() {
  if (mode() === 'redis') await redis(['DEL', LOCK]).catch(() => {});
  localLock = false;
}

module.exports = { loadStore, saveStore, acquireLock, releaseLock, mode, persistent };
