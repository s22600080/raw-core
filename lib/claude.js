const MODEL = process.env.RAWCORE_MODEL || 'claude-sonnet-5-5';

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

module.exports = { callClaude };
