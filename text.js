// Turns Claude's writing into page elements. Everything is added as text, never as HTML.
const el = (tag, ...kids) => { const e = document.createElement(tag); e.append(...kids); return e; };
function inline(into, text) {
  const rule = /(`+)([\s\S]+?)\1|\*\*([\s\S]+?)\*\*|(?<![\w*])\*(?!\s)([^*\n]+?)\*(?!\w)|(?<!\w)_(?!\s)([^_\n]+?)_(?!\w)|\[([^\]\n]+)\]\(([^)\s]+)\)|(https?:\/\/[^\s<>()]+[^\s<>().,;:!?'"])/g; let at = 0;
  for (const m of text.matchAll(rule)) {
    into.append(text.slice(at, m.index)); at = m.index + m[0].length;
    if (m[2] != null) into.append(el('code', m[2].trim())); else if (m[3] != null) { const b = el('strong'); inline(b, m[3]); into.append(b); } else if (m[4] ?? m[5]) into.append(el('em', m[4] ?? m[5]));
    else { const url = m[7] ?? m[8], a = el('a', m[6] ?? url); if (/^https?:\/\//.test(url)) { a.href = url; a.target = '_blank'; a.rel = 'noreferrer'; into.append(a); } else { const f = el('button', m[6]); f.type = 'button'; f.className = 'file'; f.dataset.file = decodeURI(url.replace(/%(?![0-9a-f]{2})/gi, '%25')); into.append(f); } }
  }
  into.append(text.slice(at)); return into;
}
export function write(text) {
  const out = document.createDocumentFragment(), lines = text.replace(/\r/g, '').split('\n'); let i = 0;
  const cells = (l) => l.trim().replace(/^\||\|$/g, '').split(/(?<!\\)\|/).map((c) => c.trim().replaceAll('\\|', '|'));
  while (i < lines.length) {
    const l = lines[i]; let m;
    if (!l.trim()) { i++; continue; }
    if ((m = /^\s*(`{3,}|~{3,})/.exec(l))) { const code = []; for (i++; i < lines.length && !lines[i].trim().startsWith(m[1]); i++) code.push(lines[i]); i++; out.append(el('pre', el('code', code.join('\n')))); continue; }
    if ((m = /^(#{1,6})\s+(.*)/.exec(l))) { out.append(inline(el(m[1].length < 3 ? 'h3' : 'h4'), m[2])); i++; continue; }
    if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(l)) { out.append(el('hr')); i++; continue; }
    if (l.includes('|') && /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/.test(lines[i + 1] ?? '')) { const t = el('table'), head = el('tr', ...cells(l).map((c) => inline(el('th'), c))); t.append(el('thead', head)); const b = el('tbody'); for (i += 2; i < lines.length && lines[i].includes('|'); i++) b.append(el('tr', ...cells(lines[i]).map((c) => inline(el('td'), c)))); t.append(b); const box = el('div', t); box.className = 'wide'; out.append(box); continue; }
    if ((m = /^(\s*)([-*+]|\d+[.)])\s+/.exec(l))) {
      const stack = [{ deep: m[1].length, list: el(/\d/.test(m[2]) ? 'ol' : 'ul') }]; if (/\d/.test(m[2])) stack[0].list.start = parseInt(m[2], 10); out.append(stack[0].list); let last = null;
      for (; i < lines.length; i++) {
        const x = /^(\s*)([-*+]|\d+[.)])\s+(.*)/.exec(lines[i]);
        if (x) { const deep = x[1].length; while (stack.length > 1 && deep < stack.at(-1).deep) stack.pop(); if (deep > stack.at(-1).deep + 1 && last) { const list = el(/\d/.test(x[2]) ? 'ol' : 'ul'); last.append(list); stack.push({ deep, list }); } last = inline(el('li'), x[3]); stack.at(-1).list.append(last); }
        else if (lines[i].trim() && /^\s{2,}/.test(lines[i]) && last) { last.append(' '); inline(last, lines[i].trim()); } else if (lines[i].trim() || !/^\s*([-*+]|\d+[.)])\s/.test(lines[i + 1] ?? '')) break;
      } continue;
    }
    if (/^\s*>/.test(l)) { const q = []; for (; i < lines.length && /^\s*>/.test(lines[i]); i++) q.push(lines[i].replace(/^\s*>\s?/, '')); const b = el('blockquote'); b.append(write(q.join('\n'))); out.append(b); continue; }
    const p = []; for (; i < lines.length && lines[i].trim() && !/^\s*(`{3,}|~{3,}|#{1,6}\s|>|[-*+]\s|\d+[.)]\s)/.test(lines[i]); i++) p.push(lines[i]); if (!p.length) p.push(lines[i++]);
    const e = el('p'); p.forEach((x, k) => { if (k) e.append(el('br')); inline(e, x); }); out.append(e);
  }
  return out;
}
