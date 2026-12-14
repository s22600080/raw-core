// RAW-CORE 수집기: sources.json의 RSS/Atom 소스를 가져와 구조화한 뒤 data/items.json에 저장한다.
// - ANTHROPIC_API_KEY 가 있으면 Claude로 분류/조건 추출, 없으면 키워드 휴리스틱으로 대체.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const DATA_DIR = path.join(__dirname, 'data');
const ITEMS_FILE = path.join(DATA_DIR, 'items.json');
const SEED_FILE = path.join(DATA_DIR, 'seed.json');
const SOURCES_FILE = path.join(__dirname, 'sources.json');
const MODEL = process.env.RAWCORE_MODEL || 'claude-sonnet-5-5';
const MAX_BODY = 12000;

/* ───── 저장소 ───── */
function dayOffset(n) {
  const d = new Date();
  d.setDate(d.getDate() + n);
  const p = (x) => String(x).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

function readJson(file) {
  return JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
}

function loadStore() {
  if (!fs.existsSync(ITEMS_FILE)) initFromSeed();
  try {
    const s = readJson(ITEMS_FILE);
    if (!Array.isArray(s.items)) throw new Error('bad store');
    return s;
  } catch (e) {
    fs.renameSync(ITEMS_FILE, `${ITEMS_FILE}.corrupt-${Date.now()}`);
    initFromSeed();
    return readJson(ITEMS_FILE);
  }
}

function saveStore(store) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const tmp = ITEMS_FILE + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(store, null, 2));
  fs.renameSync(tmp, ITEMS_FILE);
}

function initFromSeed() {
  const seed = readJson(SEED_FILE);
  const now = new Date().toISOString();
  const items = seed.map((s) => {
    const { deadlineIn, collectedAgoMin, ...rest } = s;
    return {
      ...rest,
      deadline: deadlineIn == null ? null : dayOffset(deadlineIn),
      collectedAt: new Date(Date.now() - (collectedAgoMin || 0) * 60000).toISOString(),
    };
  });
  saveStore({ lastSync: now, items });
}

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
    .replace(/[ \t ]+/g, ' ')
    .replace(/\n\s*\n\s*\n+/g, '\n\n')
    .trim();
}
function tag(block, name) {
  const m = block.match(new RegExp(`<${name}[^>]*>([\\s\\S]*?)</${name}>`, 'i'));
  return m ? m[1] : '';
}

function parseFeed(xml) {
  const blocks = xml.match(/<item[\s>][\s\S]*?<\/item>|<entry[\s>][\s\S]*?<\/entry>/gi) || [];
  return blocks.map((b) => {
    let link = htmlToText(tag(b, 'link')).trim();
    if (!link) {
      const m = b.match(/<link[^>]*href="([^"]+)"/i);
      link = m ? decode(m[1]) : '';
    }
    return {
      title: htmlToText(tag(b, 'title')).trim(),
      url: link,
      date: htmlToText(tag(b, 'pubDate') || tag(b, 'updated') || tag(b, 'published')).trim(),
      body: htmlToText(tag(b, 'content:encoded') || tag(b, 'content') || tag(b, 'description') || tag(b, 'summary')),
    };
  });
}

async function fetchText(url, ms = 15000) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), ms);
  try {
    const r = await fetch(url, { signal: ctrl.signal, headers: { 'user-agent': 'RAW-CORE/1.0' } });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    return await r.text();
  } finally {
    clearTimeout(t);
  }
}

/* ───── 구조화 (LLM / 휴리스틱) ───── */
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

async function callClaude({ system, messages, maxTokens = 1024 }) {
  const key = process.env.ANTHROPIC_API_KEY;
  if (!key) throw new Error('NO_KEY');
  const r = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-api-key': key, 'anthropic-version': '2023-06-01' },
    body: JSON.stringify({ model: MODEL, max_tokens: maxTokens, system, messages }),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j?.error?.message || `Claude API ${r.status}`);
  return (j.content || []).filter((c) => c.type === 'text').map((c) => c.text).join('');
}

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
    category,
    deadline,
    mf: { grades: ['1', '2', '3', '4', 'grad'], minGpa: 0, maxIncome: 99, jobs: [], skills: [], kws: [], benefits: [] },
    terms: [],
    quickQs: [],
  };
}

function sanitizeStruct(s, raw) {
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
      jobs: arr(mf.jobs),
      skills: arr(mf.skills).map((x) => x.toLowerCase()),
      kws: arr(mf.kws),
      benefits: arr(mf.benefits),
    },
    terms: arr(s.terms).filter((t) => raw.body.includes(t)).slice(0, 5),
    quickQs: arr(s.quickQs).slice(0, 3),
  };
}

async function structure(raw) {
  if (!process.env.ANTHROPIC_API_KEY) return { ...heuristic(raw), _mode: 'heuristic' };
  try {
    const out = await callClaude({
      system: SYSTEM,
      messages: [{ role: 'user', content: `제목: ${raw.title}\n\n원문:\n${raw.body.slice(0, MAX_BODY)}` }],
    });
    const json = out.slice(out.indexOf('{'), out.lastIndexOf('}') + 1);
    return { ...sanitizeStruct(JSON.parse(json), raw), _mode: 'llm' };
  } catch (e) {
    return { ...heuristic(raw), _mode: 'heuristic' };
  }
}

/* ───── 수집 ───── */
let running = false;

async function sync() {
  if (running) return { added: 0, errors: ['이미 동기화 중입니다'], skipped: true };
  running = true;
  const result = { added: 0, errors: [], sources: 0 };
  try {
    let sources = [];
    try {
      sources = readJson(SOURCES_FILE).filter((s) => s.enabled);
    } catch (e) {
      result.errors.push('sources.json 을 읽을 수 없습니다');
    }
    const store = loadStore();
    const seen = new Set(store.items.map((i) => i.id));
    for (const src of sources) {
      result.sources++;
      try {
        const xml = await fetchText(src.url);
        const entries = parseFeed(xml).slice(0, src.limit || 20);
        for (const e of entries) {
          if (!e.url || !e.title) continue;
          const id = crypto.createHash('sha1').update(e.url).digest('hex').slice(0, 10);
          if (seen.has(id)) continue;
          let body = e.body;
          if (src.fetchBody) {
            try {
              body = htmlToText(await fetchText(e.url)) || body;
            } catch (_) {}
          }
          body = body.slice(0, MAX_BODY);
          if (!body) continue;
          const st = await structure({ title: e.title, body });
          store.items.unshift({
            id,
            title: e.title,
            source: src.name,
            url: e.url,
            collectedAt: new Date().toISOString(),
            body,
            ...st,
            category: src.category || st.category,
          });
          seen.add(id);
          result.added++;
        }
      } catch (err) {
        result.errors.push(`${src.name}: ${err.message}`);
      }
    }
    store.items = store.items.slice(0, 500);
    store.lastSync = new Date().toISOString();
    saveStore(store);
  } finally {
    running = false;
  }
  return result;
}

if (require.main === module) {
  sync().then((r) => console.log(JSON.stringify(r, null, 2)));
}

module.exports = { loadStore, saveStore, sync, callClaude };
