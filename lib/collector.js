// 수집기: sources.json 의 RSS/Atom → 구조화(Claude 또는 휴리스틱) → 저장소
const crypto = require('crypto');
const sourcesAll = require('../sources.json');
const { loadStore, saveStore, acquireLock, releaseLock, persistent } = require('./store');
const { callClaude } = require('./claude');

const MAX_BODY = 6000;        // 저장소 용량(Upstash 값 크기) 때문에 본문 상한
const MAX_NEW_PER_SYNC = 12;  // 서버리스 실행시간 제한 대비
const CONCURRENCY = 4;

/* ───── 텍스트 유틸 ───── */
const ENT = { '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#39;': "'", '&nbsp;': ' ' };
function decode(s) {
  return s
    .replace(/&(amp|lt|gt|quot|nbsp|#39);/g, (m) => ENT[m])
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(+n));
}
function htmlToText(html) {
  const text = stripMarkup(html);
  return /<\/?[a-z][^>]*>/i.test(text) ? stripMarkup(text) : text;
}
function stripMarkup(html) {
  return decode(
    html
      .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
      .replace(/<(script|style|noscript)[\s\S]*?<\/\1>/gi, '')
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<\/(p|div|li|tr|h[1-6]|table|ul|ol)>/gi, '\n')
      .replace(/<li[^>]*>/gi, '- ')
      .replace(/<[^>]+>/g, '')
  )
    .replace(/[ \t ]+/g, ' ')
    .replace(/\n\s*\n\s*\n+/g, '\n\n')
    .trim();
}
const tag = (b, n) => (b.match(new RegExp(`<${n}[^>]*>([\\s\\S]*?)</${n}>`, 'i')) || [, ''])[1];

function parseFeed(xml) {
  const blocks = xml.match(/<item[\s>][\s\S]*?<\/item>|<entry[\s>][\s\S]*?<\/entry>/gi) || [];
  return blocks.map((b) => {
    let link = htmlToText(tag(b, 'link')).trim();
    if (!link) { const m = b.match(/<link[^>]*href="([^"]+)"/i); link = m ? decode(m[1]) : ''; }
    return {
      title: htmlToText(tag(b, 'title')).trim(),
      url: link,
      body: htmlToText(tag(b, 'content:encoded') || tag(b, 'content') || tag(b, 'description') || tag(b, 'summary')),
    };
  });
}

async function fetchText(url, ms = 12000) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), ms);
  try {
    const r = await fetch(url, { signal: ctrl.signal, headers: { 'user-agent': 'RAW-CORE/1.0' } });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    return await r.text();
  } finally { clearTimeout(t); }
}

/* ───── 구조화 ───── */
const SYSTEM = `당신은 대학생용 공고 수집기의 구조화 엔진이다. 공고 원문을 읽고 JSON 객체 하나만 출력한다(설명·코드펜스 금지).
스키마:
{
 "category": "job"|"scholar"|"benefit"|"notice",
 "deadline": "YYYY-MM-DD"|null,   // 신청/지원 마감일. 상시/없음이면 null. 원문에 없으면 절대 추측하지 말고 null
 "mf": {
   "grades": ["1","2","3","4","grad"],  // 지원 가능 학년. 제한 없으면 전부. 원문에 근거 없으면 전부
   "minGpa": 0,                         // 4.5 만점 환산 최소 평점, 없으면 0
   "maxIncome": 99,                     // 소득분위 상한(구간 숫자), 제한 없으면 99
   "jobs": [],                          // "backend","ai","frontend","mobile","data" 중 해당(취업 공고만)
   "skills": [],                        // 소문자 기술스택 키워드
   "kws": [],                           // 핵심 키워드 1~4개
   "benefits": []                       // 혜택 공고만: "transport","food","sw","culture"
 },
 "terms": [],      // 원문에 '그대로' 등장하는 어려운 용어 최대 5개
 "quickQs": []     // 지원자가 물을 만한 질문 3개(한국어)
}
원문에 없는 조건을 만들어내지 않는다.`;

function heuristic(raw) {
  const t = `${raw.title}\n${raw.body}`;
  let category = 'notice';
  if (/채용|인턴|공채|모집 직군|개발자/.test(t)) category = 'job';
  else if (/장학/.test(t)) category = 'scholar';
  else if (/할인|혜택|지원금|바우처|무료/.test(t)) category = 'benefit';
  let deadline = null;
  const m = t.match(/(?:마감|까지|~)[^\d]{0,12}(20\d{2})[.\-/ ]+(\d{1,2})[.\-/ ]+(\d{1,2})/);
  if (m) deadline = `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`;
  return {
    category, deadline,
    mf: { grades: ['1', '2', '3', '4', 'grad'], minGpa: 0, maxIncome: 99, jobs: [], skills: [], kws: [], benefits: [] },
    terms: [], quickQs: [],
  };
}

function sanitize(s, raw) {
  const base = heuristic(raw);
  if (!s || typeof s !== 'object') return base;
  const arr = (x) => (Array.isArray(x) ? x.filter((v) => typeof v === 'string').slice(0, 12) : []);
  const mf = s.mf || {};
  const grades = arr(mf.grades).filter((g) => ['1', '2', '3', '4', 'grad'].includes(g));
  return {
    category: ['job', 'scholar', 'benefit', 'notice'].includes(s.category) ? s.category : base.category,
    deadline: typeof s.deadline === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s.deadline) ? s.deadline : null,
    mf: {
      grades: grades.length ? grades : base.mf.grades,
      minGpa: Number.isFinite(+mf.minGpa) ? Math.max(0, Math.min(4.5, +mf.minGpa)) : 0,
      maxIncome: Number.isFinite(+mf.maxIncome) ? +mf.maxIncome : 99,
      jobs: arr(mf.jobs), skills: arr(mf.skills).map((x) => x.toLowerCase()),
      kws: arr(mf.kws), benefits: arr(mf.benefits),
    },
    terms: arr(s.terms).filter((t) => raw.body.includes(t)).slice(0, 5),
    quickQs: arr(s.quickQs).slice(0, 3),
  };
}

async function structure(raw) {
  if (!process.env.ANTHROPIC_API_KEY) return heuristic(raw);
  try {
    const out = await callClaude({
      system: SYSTEM,
      messages: [{ role: 'user', content: `제목: ${raw.title}\n\n원문:\n${raw.body}` }],
    });
    return sanitize(JSON.parse(out.slice(out.indexOf('{'), out.lastIndexOf('}') + 1)), raw);
  } catch (e) { return heuristic(raw); }
}

async function pool(list, n, fn) {
  const out = new Array(list.length);
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(n, list.length) }, async () => {
    while (i < list.length) { const k = i++; out[k] = await fn(list[k]); }
  }));
  return out;
}

/* ───── 수집 ───── */
async function sync() {
  const result = { added: 0, errors: [], sources: 0 };
  const sources = sourcesAll.filter((s) => s.enabled);
  result.sources = sources.length;
  if (!sources.length) return result;
  if (!persistent()) {
    result.errors.push('저장소(Upstash Redis)가 연결되지 않아 수집 결과를 저장할 수 없습니다');
    return result;
  }
  if (!(await acquireLock())) { result.errors.push('이미 동기화 중입니다'); return result; }
  try {
    const store = await loadStore();
    const seen = new Set(store.items.map((i) => i.id));
    const fresh = [];

    for (const src of sources) {
      try {
        const entries = parseFeed(await fetchText(src.url)).slice(0, src.limit || 20);
        for (const e of entries) {
          if (!e.url || !e.title) continue;
          const id = crypto.createHash('sha1').update(e.url).digest('hex').slice(0, 10);
          if (seen.has(id)) continue;
          seen.add(id);
          fresh.push({ id, src, e });
        }
      } catch (err) { result.errors.push(`${src.name}: ${err.message}`); }
    }

    const batch = fresh.slice(0, MAX_NEW_PER_SYNC);
    const built = await pool(batch, CONCURRENCY, async ({ id, src, e }) => {
      let body = e.body;
      if (src.fetchBody) {
        try { body = htmlToText(await fetchText(e.url)) || body; } catch (_) {}
      }
      body = body.slice(0, MAX_BODY);
      if (!body) return null;
      const st = await structure({ title: e.title, body });
      return { id, title: e.title, source: src.name, url: e.url, collectedAt: new Date().toISOString(), body, ...st, category: src.category || st.category };
    });
    const items = built.filter(Boolean);
    store.items = [...items, ...store.items];
    store.lastSync = new Date().toISOString();
    await saveStore(store);
    result.added = items.length;
    if (fresh.length > batch.length) result.errors.push(`새 공고 ${fresh.length}건 중 ${batch.length}건만 처리했습니다. 다음 동기화에서 이어집니다`);
  } catch (err) {
    result.errors.push(err.message);
  } finally {
    await releaseLock();
  }
  return result;
}

module.exports = { sync };
