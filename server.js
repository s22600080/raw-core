// RAW-CORE 서버 (의존성 없음, Node 18+)  →  node server.js
const http = require('http');
const fs = require('fs');
const path = require('path');
const { loadStore, sync, callClaude } = require('./collector');

const PORT = process.env.PORT || 3000;
const PUBLIC = path.join(__dirname, 'public');
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json' };

function send(res, code, obj) {
  res.writeHead(code, { 'content-type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(obj));
}
function readBody(req, limit = 64 * 1024) {
  return new Promise((resolve, reject) => {
    let n = 0;
    const chunks = [];
    req.on('data', (c) => {
      n += c.length;
      if (n > limit) { reject(new Error('too large')); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => {
      try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}')); } catch (e) { reject(e); }
    });
  });
}

const CHAT_SYSTEM = `당신은 대학생의 공고 이해를 돕는 어시스턴트다. 아래 [공고 원문]만을 근거로 한국어로 간결하게 답한다.
- 원문에 없는 내용은 추측하지 말고 "원문에는 나와 있지 않습니다"라고 말한 뒤, 어디에서 확인하면 되는지 제안한다.
- 지원 가능 여부를 물으면 [사용자 프로필]과 원문 조건을 하나씩 대조해 근거와 함께 답한다.
- 용어 설명은 원문 맥락에 맞춰 짧게 한다. 강조는 **굵게**만 사용한다.`;

async function handleChat(req, res) {
  let body;
  try { body = await readBody(req); } catch (e) { return send(res, 400, { error: '잘못된 요청입니다' }); }
  const item = loadStore().items.find((i) => i.id === body.itemId);
  if (!item) return send(res, 404, { error: '공고를 찾을 수 없습니다' });
  const q = String(body.question || '').slice(0, 1000).trim();
  if (!q) return send(res, 400, { error: '질문이 비어 있습니다' });
  if (!process.env.ANTHROPIC_API_KEY) {
    return send(res, 503, { error: 'ANTHROPIC_API_KEY 환경변수가 설정되지 않아 AI 답변을 쓸 수 없습니다.' });
  }
  const hist = (Array.isArray(body.history) ? body.history : [])
    .slice(-8)
    .filter((m) => (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string')
    .map((m) => ({ role: m.role, content: m.content.slice(0, 2000) }));
  while (hist.length && hist[0].role !== 'user') hist.shift();
  const system = `${CHAT_SYSTEM}\n\n[사용자 프로필]\n${JSON.stringify(body.profile || {})}\n\n[공고 원문]\n제목: ${item.title}\n출처: ${item.source}\n마감: ${item.deadline || '상시/미기재'}\n\n${item.body}`;
  try {
    const answer = await callClaude({ system, messages: [...hist, { role: 'user', content: q }], maxTokens: 800 });
    send(res, 200, { answer });
  } catch (e) {
    send(res, 502, { error: 'AI 호출 실패: ' + e.message });
  }
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  try {
    if (url.pathname === '/api/feed' && req.method === 'GET') {
      const s = loadStore();
      return send(res, 200, { lastSync: s.lastSync, ai: !!process.env.ANTHROPIC_API_KEY, items: s.items });
    }
    if (url.pathname === '/api/sync' && req.method === 'POST') return send(res, 200, await sync());
    if (url.pathname === '/api/chat' && req.method === 'POST') return await handleChat(req, res);
    if (req.method !== 'GET') return send(res, 405, { error: 'method not allowed' });

    const rel = url.pathname === '/' ? 'index.html' : decodeURIComponent(url.pathname).replace(/^\/+/, '');
    const file = path.normalize(path.join(PUBLIC, rel));
    if (!file.startsWith(PUBLIC + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) {
      res.writeHead(404); return res.end('Not found');
    }
    res.writeHead(200, { 'content-type': MIME[path.extname(file)] || 'application/octet-stream' });
    fs.createReadStream(file).pipe(res);
  } catch (e) {
    send(res, 500, { error: e.message });
  }
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`RAW-CORE  http://localhost:${PORT}`);
  console.log(process.env.ANTHROPIC_API_KEY ? 'AI: 활성' : 'AI: 비활성 (ANTHROPIC_API_KEY 미설정 → 채팅 불가, 수집은 휴리스틱)');
});
