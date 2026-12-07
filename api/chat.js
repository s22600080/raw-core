const { loadStore } = require('../lib/store');
const { callClaude } = require('../lib/claude');
const { check } = require('../lib/auth');

const SYSTEM = `당신은 대학생의 공고 이해를 돕는 어시스턴트다. 아래 [공고 원문]만을 근거로 한국어로 간결하게 답한다.
- 원문에 없는 내용은 추측하지 말고 "원문에는 나와 있지 않습니다"라고 말한 뒤, 어디에서 확인하면 되는지 제안한다.
- 지원 가능 여부를 물으면 [사용자 프로필]과 원문 조건을 하나씩 대조해 근거와 함께 답한다.
- 용어 설명은 원문 맥락에 맞춰 짧게 한다. 강조는 **굵게**만 사용한다.`;

module.exports = async (req, res) => {
  if (req.method !== 'POST') return res.status(405).json({ error: 'method not allowed' });
  if (!check(req, res)) return;
  if (!process.env.ANTHROPIC_API_KEY) {
    return res.status(503).json({ error: 'ANTHROPIC_API_KEY 환경변수가 설정되지 않아 AI 답변을 쓸 수 없습니다.' });
  }
  const body = req.body && typeof req.body === 'object' ? req.body : {};
  const q = String(body.question || '').slice(0, 1000).trim();
  if (!q) return res.status(400).json({ error: '질문이 비어 있습니다' });

  let item;
  try { item = (await loadStore()).items.find((i) => i.id === body.itemId); }
  catch (e) { return res.status(500).json({ error: '저장소 오류: ' + e.message }); }
  if (!item) return res.status(404).json({ error: '공고를 찾을 수 없습니다' });

  const hist = (Array.isArray(body.history) ? body.history : [])
    .slice(-8)
    .filter((m) => m && (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string')
    .map((m) => ({ role: m.role, content: m.content.slice(0, 2000) }));
  while (hist.length && hist[0].role !== 'user') hist.shift();

  const profile = JSON.stringify(body.profile || {}).slice(0, 2000);
  const system = `${SYSTEM}\n\n[사용자 프로필]\n${profile}\n\n[공고 원문]\n제목: ${item.title}\n출처: ${item.source}\n마감: ${item.deadline || '상시/미기재'}\n\n${item.body}`;
  try {
    const answer = await callClaude({ system, messages: [...hist, { role: 'user', content: q }], maxTokens: 800 });
    res.status(200).json({ answer });
  } catch (e) {
    res.status(502).json({ error: 'AI 호출 실패: ' + e.message });
  }
};
