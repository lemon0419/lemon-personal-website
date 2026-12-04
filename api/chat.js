// Vercel Edge Function: 代理数字分身的 AI 请求到 WorkBuddy 云服务。
// 作用：浏览器从任意域名（如 Vercel）调用同域的 /api/chat，
// 由本函数在服务端（无浏览器 Origin，不被 CORS 拦截）转发到 WorkBuddy LLM 通道，
// 再把 SSE 流式响应原样透传回浏览器。
export const config = { runtime: 'edge' };

const UPSTREAM = 'https://qiaonan-site.app.workbuddy.host/.cloud/llm/chat/completions';
// 公开的 publishable key（本就下发到前端，非密钥），用于 keyless LLM 通道鉴权
const ACCESS_KEY = process.env.WB_ACCESS_KEY || 'wbpk_cZhSJ9Rcfwi8UuBZtKGnfL_JaFL8mo3yMZ6woecbY0AR607HaekHzrW';

export default async function handler(req) {
  if (req.method !== 'POST') {
    return new Response('Method Not Allowed', { status: 405 });
  }

  let body;
  try {
    body = await req.json();
  } catch (e) {
    return new Response(JSON.stringify({ error: 'invalid_body' }), {
      status: 400,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  const payload = {
    model: body.model || 'auto',
    messages: Array.isArray(body.messages) ? body.messages : [],
    stream: true,
    temperature: typeof body.temperature === 'number' ? body.temperature : 0.85,
    conversationId:
      body.conversationId ||
      (typeof crypto !== 'undefined' && crypto.randomUUID
        ? crypto.randomUUID()
        : `chat-${Date.now()}`),
  };

  try {
    const upstream = await fetch(UPSTREAM, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Wb-Webapp-Access-Key': ACCESS_KEY,
      },
      body: JSON.stringify(payload),
    });

    if (!upstream.ok || !upstream.body) {
      let detail = '';
      try {
        detail = await upstream.text();
      } catch (e) {
        /* ignore */
      }
      return new Response(
        JSON.stringify({ error: 'upstream_failed', status: upstream.status, detail: detail.slice(0, 500) }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }

    return new Response(upstream.body, {
      status: 200,
      headers: {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform',
        'X-Accel-Buffering': 'no',
      },
    });
  } catch (err) {
    return new Response(
      JSON.stringify({ error: 'proxy_error', message: String(err && err.message ? err.message : err) }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
  }
}
