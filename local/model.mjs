// Talks to whatever serves the model, in the language most of them share (chat completions).
// Everything that can go wrong comes back as a ModelError that says what kind of trouble it is.
import http from 'node:http';
import https from 'node:https';

export class ModelError extends Error { constructor(kind, message, more = {}) { super(message); this.kind = kind; Object.assign(this, more); } }
const wait = (ms, signal) => new Promise((done, fail) => { const t = setTimeout(done, ms); signal?.addEventListener('abort', () => { clearTimeout(t); fail(new ModelError('stopped', 'Stopped.')); }, { once: true }); });
const parse = (s) => { try { return JSON.parse(s); } catch { return null; } };

// What a server says when a chat is too long, and the numbers in it when it gives them.
function trouble(status, text) {
  const o = parse(text), e = o?.error ?? o, said = String(typeof e === 'string' ? e : e?.message ?? o?.message ?? text ?? '').slice(0, 600);
  if (/context.{0,20}(size|length|window|limit)|exceed_context|too many tokens|maximum context|prompt is too long|input.{0,20}too (long|large)|exceeds? the (available )?context/i.test(said + ' ' + (e?.type ?? ''))) {
    const n = [...said.replace(/(?<=\d),(?=\d{3})/g, '').matchAll(/\d{3,}/g)].map((m) => Number(m[0])), limit = e?.n_ctx ?? Number(/(?:context (?:length|size|window)(?: is| of)?|n_ctx\s*[=:]?|maximum of)\D{0,12}(\d{3,})/i.exec(said.replace(/(?<=\d),(?=\d{3})/g, ''))?.[1] ?? 0); return new ModelError('long', 'The chat got too long for this model.', { limit: limit || (n.length === 2 ? Math.min(...n) : 0), used: e?.n_prompt_tokens ?? (n.length >= 2 ? Math.max(...n) : 0) });
  }
  if (/does not support tools|tools? (param|is|are)? ?(requires?|not supported)|--jinja|tool.{0,30}not supported|template.{0,40}tools?/i.test(said)) return new ModelError('tools', said);
  if (/image.{0,40}(not supported|unsupported|mmproj)|does not support (images|vision)/i.test(said)) return new ModelError('pictures', said);
  if (status === 503 || /loading model/i.test(said)) return new ModelError('loading', 'The model is still loading.'); if (status === 429) return new ModelError('busy', 'The model is busy.');
  if (status === 401 || status === 403) return new ModelError('key', 'The model’s server didn’t let SI in. Check its key.'); if (status === 404) return new ModelError('missing', said || 'That model isn’t there any more.');
  return new ModelError(status >= 500 ? 'server' : 'refused', said || 'The model’s server had a problem.', { status });
}

export class Model {
  constructor({ url, key = '', id = '', options = {} }) { Object.assign(this, { url: String(url).replace(/\/+$/, '').replace(/\/v1$/, ''), key, id, options }); this.info = null; }
  #open(path, body, signal) {
    return new Promise((done, fail) => {
      const u = new URL(this.url + path), data = body && JSON.stringify(body), req = (u.protocol === 'https:' ? https : http).request(u, { method: body ? 'POST' : 'GET', agent: false, signal, headers: { ...(data ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(data) } : {}), ...(this.key ? { Authorization: `Bearer ${this.key}` } : {}) } }, done);
      req.on('error', (e) => fail(signal?.aborted ? new ModelError('stopped', 'Stopped.') : new ModelError('gone', 'The model isn’t running, or it stopped.', { cause: e }))); req.end(data);
    });
  }
  async #json(path, signal, ms) { const s = AbortSignal.any([AbortSignal.timeout(ms), ...(signal ? [signal] : [])]); try { const res = await this.#open(path, null, s); let t = ''; res.setEncoding('utf8'); for await (const d of res) t += d; return { status: res.statusCode, data: parse(t), text: t }; } catch (e) { if (signal?.aborted) throw e; return null; } }

  // How long a chat it takes, whether it sees pictures, and its name. SI's own engine knows; other servers are asked in the ways they answer.
  async about(signal) {
    const own = await this.#json(`/si/model?id=${encodeURIComponent(this.id)}`, signal, 900_000); if (own?.status === 200 && own.data?.context) return (this.info = { ...own.data, own: true }); if (own && own.status >= 500) throw new ModelError('server', own.data?.error?.message ?? 'The model didn’t start.');
    const [props, list] = await Promise.all([this.#json('/props', signal, 3000), this.#json('/v1/models', signal, 8000)]), all = list?.data?.data ?? []; if (!list && !props) throw new ModelError('gone', 'The model isn’t running, or it stopped.');
    if (!this.id && all.length) this.id = all[0].id; const m = all.find((x) => x.id === this.id) ?? (all.length === 1 ? all[0] : {}), p = props?.data;
    return (this.info = { id: this.id, name: String(this.id).split(/[\\/]/).pop().replace(/\.gguf$/i, ''), context: this.options.context || p?.default_generation_settings?.n_ctx || m.meta?.n_ctx || m.max_model_len || m.context_length || 8192, vision: !!(p?.modalities?.vision ?? this.options.vision), answer: this.options.answer ?? 0 });
  }
  async list(signal) { return (await this.#json('/v1/models', signal, 8000))?.data?.data ?? []; }

  // One answer. `hear({ text })` and `hear({ think })` get the words as they come.
  async chat({ messages, tools, most, signal, hear = () => { }, quiet = false, warm = false, patience = 600_000 }) {
    const o = this.options, body = { model: this.id, messages, stream: true, stream_options: { include_usage: true }, max_tokens: most, ...(tools?.length ? { tools, tool_choice: 'auto' } : {}), ...(warm ? { temperature: Math.max(0.8, o.temperature ?? 0) } : o.temperature != null ? { temperature: o.temperature } : {}), ...(o.topP != null ? { top_p: o.topP } : {}), ...(o.repeat != null ? { repeat_penalty: o.repeat } : {}), ...(quiet ? { chat_template_kwargs: { enable_thinking: false } } : {}) };
    let res; for (let n = 0, end = Date.now() + patience; ; n++) {
      try { res = await this.#open('/v1/chat/completions', body, signal); if (res.statusCode !== 200) { let t = ''; res.setEncoding('utf8'); for await (const d of res) t += d; throw trouble(res.statusCode, t); } break; } catch (e) {
        const e2 = e instanceof ModelError ? e : signal?.aborted ? new ModelError('stopped', 'Stopped.') : new ModelError('gone', 'The model isn’t running, or it stopped.'); if (['loading', 'busy'].includes(e2.kind) ? Date.now() > end : !(e2.kind === 'gone' && n < 3)) throw e2; await wait(e2.kind === 'gone' ? 400 * 2 ** n : 1000, signal);
      }
    }
    const out = { text: '', think: '', calls: [], finish: '', usage: null }; let rest = '', over = false, late; const calls = new Map(), stall = () => { clearTimeout(late); late = setTimeout(() => res.destroy(new Error('stalled')), patience); };
    const take = (d) => {
      if (d.error) throw trouble(d.error.code ?? 500, JSON.stringify(d)); if (d.usage) out.usage = d.usage; if (d.timings?.cache_n != null && out.usage) out.usage.cached = d.timings.cache_n; const c = d.choices?.[0]; if (!c) return; const m = c.delta ?? c.message ?? {}; if (c.finish_reason) out.finish = c.finish_reason;
      const think = m.reasoning_content ?? m.reasoning; if (typeof think === 'string' && think) { out.think += think; hear({ think }); } if (typeof m.content === 'string' && m.content) { out.text += m.content; hear({ text: m.content }); }
      for (const t of m.tool_calls ?? []) { let k = t.index ?? (t.id && ![...calls.values()].some((x) => x.id === t.id) ? calls.size : Math.max(0, calls.size - 1)); if (t.id && calls.get(k)?.id && calls.get(k).id !== t.id) k = [...calls].find(([, x]) => x.id === t.id)?.[0] ?? calls.size; const x = calls.get(k) ?? { id: '', name: '', args: '' }; calls.set(k, x); if (t.id) x.id = t.id; if (t.function?.name) x.name = x.name || t.function.name; const a = t.function?.arguments; if (a != null) x.args += typeof a === 'string' ? a : JSON.stringify(a); hear({ call: x }); }
    };
    try {
      res.setEncoding('utf8'); stall(); if (/json/.test(res.headers['content-type'] ?? '')) { let t = ''; for await (const d of res) t += d; const o2 = parse(t); if (!o2) throw new ModelError('server', 'The model’s server sent something SI can’t read.'); take(o2); over = true; } // a server that doesn't stream
      else for await (const d of res) { stall(); rest += d; const l = rest.split('\n'); rest = l.pop(); for (const x of l) { const t = x.trim(), data = /^(?:data|error):\s?(.*)$/.exec(t)?.[1]; if (!data) continue; if (data === '[DONE]') { over = true; continue; } const o2 = parse(data); if (o2) take(t.startsWith('error:') ? { error: o2.error ?? o2 } : o2); } }
    } catch (e) { if (signal?.aborted) throw new ModelError('stopped', 'Stopped.'); if (e instanceof ModelError) throw e; if (e?.enough) out.finish = 'enough'; else out.dropped = true; } finally { clearTimeout(late); if (!res.complete) res.destroy(); }
    if (!over && !out.finish) out.dropped = true; out.calls = [...calls.values()]; return out;
  }
}
// Thrown by a listener to stop an answer early and keep what came so far.
export const enough = () => Object.assign(new Error('enough'), { enough: true });
