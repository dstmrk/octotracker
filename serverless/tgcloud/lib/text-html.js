// Ricostruisce l'HTML di un messaggio da testo ed entità (port di
// internal/handlers/rateupdate/texthtml.go): serve a modificare una notifica
// senza perderne la formattazione. Gli offset delle entità sono in unità
// UTF-16, come gli indici delle stringhe JavaScript.

const escape = (s) => s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
  .replaceAll('"', '&quot;').replaceAll("'", '&#x27;');

const tag = (name) => (s) => `<${name}>${s}</${name}>`;
const plain = (s) => s;

const WRAP = {
  bold: tag('b'),
  italic: tag('i'),
  code: tag('code'),
  underline: tag('u'),
  strikethrough: tag('s'),
  blockquote: tag('blockquote'),
  expandable_blockquote: (s) => `<blockquote expandable>${s}</blockquote>`,
  spoiler: (s) => `<span class="tg-spoiler">${s}</span>`,
  text_link: (s, e) => `<a href="${e.url ?? ''}">${s}</a>`,
  text_mention: (s, e) => (e.user ? `<a href="tg://user?id=${e.user.id}">${s}</a>` : s),
  pre: (s, e) => (e.language ? `<pre><code class="${e.language}">${s}</code></pre>` : `<pre>${s}</pre>`),
  custom_emoji: (s, e) => `<tg-emoji emoji-id="${e.custom_emoji_id ?? ''}">${s}</tg-emoji>`,
  bot_command: plain, cashtag: plain, email: plain, hashtag: plain, mention: plain, phone_number: plain, url: plain,
};

/** Converte text, che nel messaggio inizia a offset, con le entità che contiene. */
function toHtml(text, entities, offset) {
  const slice = (from, to) => text.slice(Math.max(from, 0), Math.max(to, from, 0));
  const done = new Set();
  let html = '';
  let last = 0;
  for (const e of entities) {
    if (done.has(e)) continue;
    const nested = entities.filter((n) => n !== e && n.offset >= e.offset && n.offset + n.length <= e.offset + e.length);
    nested.forEach((n) => done.add(n));
    const from = e.offset - offset;
    const inner = slice(from, from + e.length);
    html += escape(slice(last, from)) + WRAP[e.type](nested.length ? toHtml(inner, nested, e.offset) : escape(inner), e);
    last = from + e.length;
  }
  return html + escape(slice(last, text.length));
}

export function textHtml(msg) {
  if (!msg?.text) throw new Error('messaggio della notifica senza testo');
  const entities = (msg.entities ?? []).filter((e) => Object.hasOwn(WRAP, e.type)).sort((a, b) => a.offset - b.offset);
  return toHtml(msg.text, entities, 0);
}
