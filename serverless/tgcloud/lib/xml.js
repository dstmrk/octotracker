// Parser XML in streaming (port di internal/scraper/xmlstream.go): costruisce
// solo i sottoalberi scelti da `capture` e li passa completi a `onTree`.
const ENT = { lt: '<', gt: '>', amp: '&', apos: "'", quot: '"' };
const NAME = /^[A-Za-z_:\u0080-\uffff][\w:.\-\u0080-\uffff]*$/;
const TAG = /^([^\s=<>"'/]+)((?:\s+[^\s=<>"'/]+\s*=\s*(?:"[^<"]*"|'[^<']*'))*)\s*(\/?)$/;

export class XmlError extends Error {}

function decode(s) {
  if (!s.includes('&')) return s;
  return s.replace(/&([^;&]*;)?/g, (m, body) => {
    const name = body?.slice(0, -1);
    if (name && ENT[name]) return ENT[name];
    const n = name && /^#(?:x([0-9a-fA-F]+)|(\d+))$/.exec(name);
    if (!n) throw new XmlError(`entità non valida: ${m}`);
    return String.fromCodePoint(n[1] ? parseInt(n[1], 16) : Number(n[2]));
  });
}

export class XmlScanner {
  constructor(capture, onTree) {
    this.capture = capture; this.onTree = onTree;
    this.buf = ''; this.stack = []; this.build = []; this.rootSeen = false;
  }

  feed(chunk) {
    const b = this.buf + chunk;
    let i = 0;
    for (;;) {
      const lt = b.indexOf('<', i);
      if (lt < 0) break;
      let end, skip;
      if (b.startsWith('<!--', lt)) { end = b.indexOf('-->', lt + 4); skip = 3; }
      else if (b.startsWith('<![CDATA[', lt)) { end = b.indexOf(']]>', lt + 9); skip = 3; }
      else if (b.startsWith('<?', lt)) { end = b.indexOf('?>', lt + 2); skip = 2; }
      else if (b.startsWith('<!DOCTYPE', lt)) { end = this.#doctypeEnd(b, lt); skip = 1; }
      // Un marcatore <! ancora spezzato tra due blocchi: aspetta altri dati.
      else if (b.startsWith('<!', lt)) {
        if (b.length - lt >= 9) throw new XmlError('marcatore non valido');
        end = -1;
      } else { end = b.indexOf('>', lt); skip = 1; }
      if (end < 0) break;
      if (lt > i) this.#text(decode(b.slice(i, lt)));
      const body = b.slice(lt, end);
      if (body.startsWith('<![CDATA[')) this.#text(body.slice(9));
      else if (body.startsWith('</')) this.#close(body.slice(2).trim());
      else if (body.startsWith('<!DOCTYPE')) {
        if (body.includes('ENTITY')) throw new XmlError('dichiarazioni ENTITY non ammesse');
      } else if (!/^<[!?]/.test(body)) this.#open(body.slice(1));
      i = end + skip;
    }
    this.buf = b.slice(i);
  }

  finish() {
    if (this.buf.includes('<')) throw new XmlError('documento troncato');
    if (this.buf) this.#text(decode(this.buf));
    if (this.stack.length) throw new XmlError(`<${this.stack.at(-1)}> non chiuso`);
    if (!this.rootSeen) throw new XmlError('nessun elemento radice');
  }

  #doctypeEnd(b, from) {
    for (let i = from, depth = 0; i < b.length; i++) {
      if (b[i] === '<') depth++;
      else if (b[i] === '>' && --depth === 0) return i;
    }
    return -1;
  }

  #open(body) {
    const m = TAG.exec(body);
    if (!m || !NAME.test(m[1])) throw new XmlError(`tag non valido: <${body.slice(0, 40)}>`);
    if (!this.stack.length) {
      if (this.rootSeen) throw new XmlError('più di un elemento radice');
      this.rootSeen = true;
    }
    this.stack.push(m[1]);
    const tag = m[1].slice(m[1].indexOf(':') + 1);
    const parent = this.build.at(-1);
    if (parent || this.capture(tag, this.stack.length)) {
      const el = { tag, text: null, children: [] };
      parent?.children.push(el);
      this.build.push(el);
    }
    if (m[3]) this.#close(m[1]);
  }

  #close(name) {
    if (this.stack.pop() !== name) throw new XmlError(`chiusura inattesa: </${name}>`);
    const el = this.build.pop();
    if (el && !this.build.length) this.onTree(el);
  }

  #text(s) {
    if (!this.stack.length) {
      if (s.replace(/[ \t\r\n\ufeff]/g, '')) throw new XmlError('testo fuori dalla radice');
      return;
    }
    const el = this.build.at(-1);
    if (s && el && !el.children.length) el.text = (el.text ?? '') + s;
  }
}
