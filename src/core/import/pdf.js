'use strict';

/**
 * Texto de um PDF, em linhas, sem dependência nenhuma.
 *
 * Por que não uma biblioteca: o app roda no Mac e no Windows, e a regra do projeto é que
 * nada seja só de um dos dois. O `pdftotext` existe no Mac pelo Homebrew e não existe no PC;
 * o pdf.js seria a primeira dependência de runtime do app. O Mercado Pago e o Sicoob só
 * liberam o extrato em PDF, e os PDFs de banco são do tipo mais simples que
 * existe — gerados por relatório, sem formulário, sem imagem de texto. Este leitor cobre
 * isso e nada além: quando encontrar algo que não sabe ler, ele PARA com erro, em vez de
 * devolver um texto pela metade que viraria lançamento faltando sem ninguém perceber.
 *
 * O que ele sabe:
 *   - objetos soltos e tabela xref clássica (PDF 1.3/1.4 — os três bancos de);
 *   - FlateDecode, pelo zlib do próprio Node;
 *   - criptografia padrão sem senha de abertura: RC4 (o Mercado Pago usa 40 bits) e AES-128;
 *   - fontes com ToUnicode (BNB e Mercado Pago, Identity-H) e fontes simples sem ela (Sicoob);
 *   - posição de cada pedaço de texto, para remontar linhas e colunas.
 *
 * O que ele NÃO sabe, e recusa dizendo: object streams (PDF 1.5+), senha de abertura, e
 * qualquer filtro além de Flate.
 */

const zlib = require('node:zlib');
const crypto = require('node:crypto');

class ErroDePdf extends Error {
  constructor(mensagem) {
    super(mensagem);
    this.name = 'ErroDePdf';
  }
}

/* ───────────────────────── objetos ───────────────────────── */

const BRANCO = new Set([0x00, 0x09, 0x0a, 0x0c, 0x0d, 0x20]);
const DELIM = new Set([0x28, 0x29, 0x3c, 0x3e, 0x5b, 0x5d, 0x7b, 0x7d, 0x2f, 0x25]);

class Ref {
  constructor(num, gen) {
    this.num = num;
    this.gen = gen;
  }
}
class Nome {
  constructor(n) {
    this.n = n;
  }
}
/** Operador de content stream (Tj, BT, cm…) — só aparece no parser de conteúdo. */
class Op {
  constructor(o) {
    this.o = o;
  }
}

/**
 * Leitor de tokens sobre um Buffer. Serve tanto para os objetos do arquivo quanto para os
 * content streams: a sintaxe é a mesma, o content stream só acrescenta operadores.
 */
class Leitor {
  constructor(buf, pos = 0) {
    this.b = buf;
    this.p = pos;
  }

  pular() {
    const b = this.b;
    while (this.p < b.length) {
      const c = b[this.p];
      if (BRANCO.has(c)) this.p++;
      else if (c === 0x25) {
        while (this.p < b.length && b[this.p] !== 0x0a && b[this.p] !== 0x0d) this.p++;
      } else break;
    }
  }

  palavra() {
    const b = this.b;
    const ini = this.p;
    while (this.p < b.length && !BRANCO.has(b[this.p]) && !DELIM.has(b[this.p])) this.p++;
    return b.toString('latin1', ini, this.p);
  }

  /** Um valor. `comOps` liga o modo content stream: palavra desconhecida vira Op. */
  valor(comOps = false) {
    this.pular();
    const b = this.b;
    if (this.p >= b.length) return undefined;
    const c = b[this.p];

    if (c === 0x2f) {
      this.p++;
      // nomes podem ter #xx — raros em extrato, mas custam uma linha
      return new Nome(this.palavra().replace(/#([0-9a-fA-F]{2})/g, (_, h) => String.fromCharCode(parseInt(h, 16))));
    }
    if (c === 0x28) return this.literal();
    if (c === 0x3c) {
      if (b[this.p + 1] === 0x3c) {
        this.p += 2;
        return this.dicionario(comOps);
      }
      return this.hex();
    }
    if (c === 0x5b) {
      this.p++;
      const arr = [];
      for (;;) {
        this.pular();
        if (b[this.p] === 0x5d) {
          this.p++;
          return arr;
        }
        if (this.p >= b.length) throw new ErroDePdf('array sem fim');
        arr.push(this.valor(comOps));
      }
    }
    if (c === 0x5d || c === 0x3e || c === 0x7b || c === 0x7d) {
      this.p++;
      return comOps ? new Op(String.fromCharCode(c)) : undefined;
    }

    const w = this.palavra();
    if (!w) {
      this.p++;
      return undefined;
    }
    if (/^[+-]?(\d+\.?\d*|\.\d+)$/.test(w)) {
      const n = Number(w);
      // "12 0 R" — só nos objetos do arquivo; em content stream não existe referência
      if (!comOps && /^\d+$/.test(w)) {
        const salvo = this.p;
        this.pular();
        const w2 = this.palavra();
        if (/^\d+$/.test(w2)) {
          this.pular();
          if (this.b[this.p] === 0x52 && (this.p + 1 >= b.length || BRANCO.has(b[this.p + 1]) || DELIM.has(b[this.p + 1]))) {
            this.p++;
            return new Ref(n, Number(w2));
          }
        }
        this.p = salvo;
      }
      return n;
    }
    if (w === 'true') return true;
    if (w === 'false') return false;
    if (w === 'null') return null;
    return comOps ? new Op(w) : new Op(w);
  }

  dicionario(comOps) {
    const d = {};
    for (;;) {
      this.pular();
      if (this.b[this.p] === 0x3e && this.b[this.p + 1] === 0x3e) {
        this.p += 2;
        return d;
      }
      if (this.p >= this.b.length) throw new ErroDePdf('dicionário sem fim');
      const k = this.valor(comOps);
      if (!(k instanceof Nome)) throw new ErroDePdf('chave de dicionário inválida');
      d[k.n] = this.valor(comOps);
    }
  }

  /** String literal → Buffer de bytes crus (a decodificação depende da fonte). */
  literal() {
    const b = this.b;
    this.p++;
    const out = [];
    let nivel = 1;
    while (this.p < b.length) {
      const c = b[this.p++];
      if (c === 0x5c) {
        const e = b[this.p++];
        const mapa = { 0x6e: 10, 0x72: 13, 0x74: 9, 0x62: 8, 0x66: 12 };
        if (mapa[e] !== undefined) out.push(mapa[e]);
        else if (e >= 0x30 && e <= 0x37) {
          let oct = e - 0x30;
          for (let i = 0; i < 2 && b[this.p] >= 0x30 && b[this.p] <= 0x37; i++) oct = oct * 8 + (b[this.p++] - 0x30);
          out.push(oct & 0xff);
        } else if (e === 0x0d) {
          if (b[this.p] === 0x0a) this.p++;
        } else if (e !== 0x0a) out.push(e);
      } else if (c === 0x28) {
        nivel++;
        out.push(c);
      } else if (c === 0x29) {
        if (--nivel === 0) break;
        out.push(c);
      } else out.push(c);
    }
    return Buffer.from(out);
  }

  hex() {
    const b = this.b;
    this.p++;
    let s = '';
    while (this.p < b.length && b[this.p] !== 0x3e) {
      const c = b[this.p++];
      if (!BRANCO.has(c)) s += String.fromCharCode(c);
    }
    this.p++;
    if (s.length % 2) s += '0';
    return Buffer.from(s, 'hex');
  }
}

/* ───────────────────────── criptografia ───────────────────────── */

const PREENCHIMENTO = Buffer.from(
  '28bf4e5e4e758a4164004e56fffa01082e2e00b6d0683e802f0ca9fe6453697a',
  'hex',
);

/** RC4 à mão: o OpenSSL 3 do Node não oferece mais esse algoritmo. */
function rc4(chave, dados) {
  const s = new Uint8Array(256);
  for (let i = 0; i < 256; i++) s[i] = i;
  for (let i = 0, j = 0; i < 256; i++) {
    j = (j + s[i] + chave[i % chave.length]) & 0xff;
    [s[i], s[j]] = [s[j], s[i]];
  }
  const out = Buffer.alloc(dados.length);
  for (let k = 0, i = 0, j = 0; k < dados.length; k++) {
    i = (i + 1) & 0xff;
    j = (j + s[i]) & 0xff;
    [s[i], s[j]] = [s[j], s[i]];
    out[k] = dados[k] ^ s[(s[i] + s[j]) & 0xff];
  }
  return out;
}

const md5 = (...partes) => crypto.createHash('md5').update(Buffer.concat(partes)).digest();

/**
 * A chave do arquivo, com a senha de abertura vazia (algoritmo 2 da especificação).
 * Extrato de banco vem criptografado só para impedir edição — abre sem senha. Se a senha
 * vazia não confere com /U, o PDF pede senha de verdade, e isso não é para este leitor.
 */
function chaveDoArquivo(enc, id0) {
  const v = enc.V || 0;
  const r = enc.R || 2;
  if (enc.Filter?.n !== 'Standard' || r > 4) {
    throw new ErroDePdf('PDF com proteção que este leitor não abre. Exporte o extrato de novo, sem senha.');
  }
  const n = r === 2 ? 5 : (enc.Length || 40) / 8;
  const p = Buffer.alloc(4);
  p.writeInt32LE(enc.P);
  const extra = r >= 4 && enc.EncryptMetadata === false ? [Buffer.from([255, 255, 255, 255])] : [];
  let k = md5(PREENCHIMENTO, enc.O, p, id0, ...extra).subarray(0, n);
  if (r >= 3) for (let i = 0; i < 50; i++) k = md5(k).subarray(0, n);

  // confere a senha vazia contra /U — sem isso, chave errada viraria texto lixo em silêncio
  let u;
  if (r === 2) u = rc4(k, PREENCHIMENTO);
  else {
    u = rc4(k, md5(PREENCHIMENTO, id0));
    for (let i = 1; i <= 19; i++) u = rc4(Buffer.from(k.map((x) => x ^ i)), u);
  }
  const confere = r === 2 ? u.equals(enc.U.subarray(0, 32)) : u.subarray(0, 16).equals(enc.U.subarray(0, 16));
  if (!confere) throw new ErroDePdf('o PDF pede senha para abrir. Exporte o extrato de novo, sem senha.');

  const aes = v === 4 && Object.values(enc.CF || {}).some((f) => f?.CFM?.n === 'AESV2');
  return { k, aes };
}

function decifrador(cripto) {
  if (!cripto) return null;
  return (dados, num, gen) => {
    const sufixo = Buffer.from([num & 0xff, (num >> 8) & 0xff, (num >> 16) & 0xff, gen & 0xff, (gen >> 8) & 0xff]);
    const partes = [cripto.k, sufixo];
    if (cripto.aes) partes.push(Buffer.from('sAlT'));
    const k = md5(...partes).subarray(0, Math.min(cripto.k.length + 5, 16));
    if (!cripto.aes) return rc4(k, dados);
    if (dados.length < 32) return Buffer.alloc(0);
    const d = crypto.createDecipheriv('aes-128-cbc', k, dados.subarray(0, 16));
    return Buffer.concat([d.update(dados.subarray(16)), d.final()]);
  };
}

/** Decifra as strings de um objeto já lido, no lugar. */
function decifrarStrings(v, f, num, gen) {
  if (Buffer.isBuffer(v)) return f(v, num, gen);
  if (Array.isArray(v)) return v.map((x) => decifrarStrings(x, f, num, gen));
  if (v && typeof v === 'object' && !(v instanceof Ref) && !(v instanceof Nome) && !(v instanceof Op)) {
    for (const k of Object.keys(v)) v[k] = decifrarStrings(v[k], f, num, gen);
  }
  return v;
}

/* ───────────────────────── documento ───────────────────────── */

class Documento {
  constructor(buf) {
    if (buf.toString('latin1', 0, 5) !== '%PDF-') throw new ErroDePdf('o arquivo não é um PDF');
    this.b = buf;
    this.objs = new Map();
    this.cache = new Map();
    this.indexar();
    const trailer = this.trailer();
    this.raiz = trailer.Root;
    const enc = trailer.Encrypt ? this.r(trailer.Encrypt) : null;
    this.encNum = trailer.Encrypt instanceof Ref ? trailer.Encrypt.num : -1;
    this.dec = enc ? decifrador(chaveDoArquivo(enc, (trailer.ID || [])[0] || Buffer.alloc(0))) : null;
    // o dicionário de criptografia foi lido em claro e ficou no cache; o resto ainda não
    for (const k of [...this.cache.keys()]) if (k !== this.encNum) this.cache.delete(k);
  }

  /**
   * Acha cada "N G obj" pelo próprio texto, sem confiar na tabela xref. Os geradores de
   * relatório de banco escrevem offsets certos, mas um arquivo salvo de novo por outro
   * programa costuma ter a tabela torta — e o objeto continua lá. Se o mesmo número
   * aparece duas vezes (atualização incremental), vale o último.
   */
  indexar() {
    const txt = this.b.toString('latin1');
    const re = /(?:^|[\r\n\s])(\d+)\s+(\d+)\s+obj\b/g;
    let m;
    while ((m = re.exec(txt))) this.objs.set(Number(m[1]), { gen: Number(m[2]), pos: re.lastIndex });
    if (/\/Type\s*\/ObjStm/.test(txt)) {
      throw new ErroDePdf('PDF em formato compactado (1.5+) que este leitor ainda não lê. Mande o arquivo para eu ver.');
    }
  }

  trailer() {
    const txt = this.b.toString('latin1');
    const i = txt.lastIndexOf('trailer');
    if (i === -1) throw new ErroDePdf('PDF sem trailer — formato que este leitor ainda não lê.');
    const l = new Leitor(this.b, i + 7);
    return l.valor();
  }

  /** Resolve uma referência (ou devolve o próprio valor). */
  r(v) {
    if (!(v instanceof Ref)) return v;
    return this.obj(v.num).valor;
  }

  obj(num) {
    if (this.cache.has(num)) return this.cache.get(num);
    const e = this.objs.get(num);
    if (!e) return { valor: null };
    const l = new Leitor(this.b, e.pos);
    let valor = l.valor();
    let stream = null;
    l.pular();
    if (valor && typeof valor === 'object' && this.b.toString('latin1', l.p, l.p + 6) === 'stream') {
      let ini = l.p + 6;
      if (this.b[ini] === 0x0d) ini++;
      if (this.b[ini] === 0x0a) ini++;
      let len = valor.Length;
      if (len instanceof Ref) {
        // Length indireto: não dá para resolver antes de terminar de ler este objeto
        // se ele for o próximo — lê direto, é só um número
        len = this.r(len);
      }
      let fim = typeof len === 'number' ? ini + len : -1;
      if (fim < 0 || this.b.toString('latin1', fim, fim + 20).indexOf('endstream') === -1) {
        fim = this.b.indexOf('endstream', ini, 'latin1');
        while (fim > ini && (this.b[fim - 1] === 0x0a || this.b[fim - 1] === 0x0d)) fim--;
      }
      stream = this.b.subarray(ini, fim);
    }
    if (this.dec && num !== this.encNum) {
      valor = decifrarStrings(valor, this.dec, num, e.gen);
      if (stream) stream = this.dec(stream, num, e.gen);
    }
    const o = { valor, stream };
    this.cache.set(num, o);
    return o;
  }

  /** Os bytes de um stream, já descompactados. */
  dados(ref) {
    const o = ref instanceof Ref ? this.obj(ref.num) : null;
    if (!o || !o.stream) return Buffer.alloc(0);
    let filtros = this.r(o.valor.Filter);
    if (!filtros) return o.stream;
    if (!Array.isArray(filtros)) filtros = [filtros];
    let d = o.stream;
    for (const f of filtros) {
      const nome = this.r(f).n;
      if (nome !== 'FlateDecode') throw new ErroDePdf(`compressão ${nome} que este leitor não conhece`);
      try {
        d = zlib.inflateSync(d);
      } catch {
        // stream sem o final do zlib: muito gerador corta o checksum — o conteúdo está inteiro
        d = zlib.inflateSync(d, { finishFlush: zlib.constants.Z_SYNC_FLUSH });
      }
    }
    return d;
  }

  paginas() {
    const out = [];
    const visitar = (ref, herdado) => {
      const n = this.r(ref);
      if (!n) return;
      const res = n.Resources !== undefined ? n.Resources : herdado;
      const tipo = this.r(n.Type)?.n;
      if (tipo === 'Pages' || n.Kids) {
        for (const k of this.r(n.Kids) || []) visitar(k, res);
      } else out.push({ no: n, recursos: this.r(res) || {} });
    };
    visitar(this.r(this.raiz).Pages, null);
    return out;
  }
}

/* ───────────────────────── fontes ───────────────────────── */

/** CP1252 nas posições 0x80–0x9F, onde ela difere do latin1. */
const WIN_ANSI_80 =
  '€\u0081‚ƒ„…†‡ˆ‰Š‹Œ\u008DŽ\u008F\u0090‘’“”•–—˜™š›œ\u009DžŸ';

/**
 * MacRoman de 0x80 a 0xFF. O extrato do Sicoob sai do app do celular pelo "imprimir em
 * PDF" do iPhone, que declara /MacRomanEncoding — lido como CP1252, o "É" vira "ƒ".
 */
const MAC_ROMAN_80 =
  'ÄÅÇÉÑÖÜáàâäãåçéèêëíìîïñóòôöõúùûü†°¢£§•¶ß®©™´¨≠ÆØ∞±≤≥¥µ∂∑∏π∫ªºΩæø¿¡¬√ƒ≈∆«»…\u00a0ÀÃÕŒœ–—“”‘’÷◊ÿŸ⁄€‹›ﬁﬂ‡·‚„‰ÂÊÁËÈÍÎÏÌÓÔ\uf8ffÒÚÛÙıˆ˜¯˘˙˚¸˝˛ˇ';

/** Os nomes de glifo que um extrato em português usa — o resto cai no código. */
const GLIFOS = {
  space: ' ', exclam: '!', quotedbl: '"', numbersign: '#', dollar: '$', percent: '%', ampersand: '&',
  quotesingle: "'", parenleft: '(', parenright: ')', asterisk: '*', plus: '+', comma: ',', hyphen: '-',
  period: '.', slash: '/', colon: ':', semicolon: ';', less: '<', equal: '=', greater: '>', question: '?',
  at: '@', bracketleft: '[', backslash: '\\', bracketright: ']', underscore: '_', bar: '|',
  zero: '0', one: '1', two: '2', three: '3', four: '4', five: '5', six: '6', seven: '7', eight: '8', nine: '9',
  Aacute: 'Á', Agrave: 'À', Acircumflex: 'Â', Atilde: 'Ã', Ccedilla: 'Ç', Eacute: 'É', Ecircumflex: 'Ê',
  Iacute: 'Í', Oacute: 'Ó', Ocircumflex: 'Ô', Otilde: 'Õ', Uacute: 'Ú', aacute: 'á', agrave: 'à',
  acircumflex: 'â', atilde: 'ã', ccedilla: 'ç', eacute: 'é', ecircumflex: 'ê', iacute: 'í', oacute: 'ó',
  ocircumflex: 'ô', otilde: 'õ', uacute: 'ú', ordfeminine: 'ª', ordmasculine: 'º', degree: '°',
  endash: '–', emdash: '—', bullet: '•', quoteright: '’', quoteleft: '‘',
};

function glifo(nome) {
  if (GLIFOS[nome]) return GLIFOS[nome];
  if (/^[A-Za-z]$/.test(nome)) return nome;
  const u = /^uni([0-9A-Fa-f]{4})$/.exec(nome);
  if (u) return String.fromCharCode(parseInt(u[1], 16));
  return '';
}

/** Lê um CMap ToUnicode: quantos bytes por código e o que cada código vira. */
function lerCMap(buf) {
  const txt = buf.toString('latin1');
  const mapa = new Map();
  let largura = 1;
  const hexStr = (h) => {
    const b = Buffer.from(h.length % 2 ? `${h}0` : h, 'hex');
    let s = '';
    for (let i = 0; i + 1 < b.length; i += 2) s += String.fromCharCode((b[i] << 8) | b[i + 1]);
    return s;
  };
  for (const bloco of txt.matchAll(/begincodespacerange([\s\S]*?)endcodespacerange/g)) {
    const m = /<([0-9a-fA-F]+)>/.exec(bloco[1]);
    if (m) largura = Math.max(1, m[1].length / 2);
  }
  for (const bloco of txt.matchAll(/beginbfchar([\s\S]*?)endbfchar/g)) {
    for (const m of bloco[1].matchAll(/<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]*)>/g)) {
      mapa.set(parseInt(m[1], 16), hexStr(m[2]));
    }
  }
  for (const bloco of txt.matchAll(/beginbfrange([\s\S]*?)endbfrange/g)) {
    for (const m of bloco[1].matchAll(/<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>\s*(<[0-9a-fA-F]*>|\[[^\]]*\])/g)) {
      const a = parseInt(m[1], 16);
      const z = parseInt(m[2], 16);
      if (m[3].startsWith('[')) {
        const itens = [...m[3].matchAll(/<([0-9a-fA-F]*)>/g)].map((x) => hexStr(x[1]));
        for (let c = a; c <= z && c - a < itens.length; c++) mapa.set(c, itens[c - a]);
      } else {
        const base = hexStr(m[3].slice(1, -1));
        for (let c = a; c <= z; c++) {
          mapa.set(c, base.slice(0, -1) + String.fromCharCode(base.charCodeAt(base.length - 1) + (c - a)));
        }
      }
    }
  }
  return { mapa, largura };
}

/** Prepara uma fonte: decodificar bytes em texto e medir a largura de cada código. */
function prepararFonte(doc, ref) {
  const f = doc.r(ref) || {};
  const sub = doc.r(f.Subtype)?.n;
  const fonte = { largura: 1, mapa: null, tabela: null, larguras: new Map(), padrao: 500 };

  if (f.ToUnicode) {
    const cm = lerCMap(doc.dados(f.ToUnicode));
    fonte.mapa = cm.mapa;
    fonte.largura = cm.largura;
  }
  if (sub === 'Type0') {
    fonte.largura = 2; // Identity-H: dois bytes por código, sempre
    const desc = doc.r((doc.r(f.DescendantFonts) || [])[0]) || {};
    fonte.padrao = doc.r(desc.DW) ?? 1000;
    const w = doc.r(desc.W) || [];
    for (let i = 0; i < w.length; ) {
      const a = doc.r(w[i]);
      const b = doc.r(w[i + 1]);
      if (Array.isArray(b)) {
        b.forEach((x, k) => fonte.larguras.set(a + k, doc.r(x)));
        i += 2;
      } else {
        const v = doc.r(w[i + 2]);
        for (let c = a; c <= b; c++) fonte.larguras.set(c, v);
        i += 3;
      }
    }
  } else {
    const primeiro = doc.r(f.FirstChar) ?? 0;
    (doc.r(f.Widths) || []).forEach((x, k) => fonte.larguras.set(primeiro + k, doc.r(x)));
    // Sem ToUnicode, o byte é o caractere na codificação da fonte. O Sicoob não declara
    // nenhuma: nesse caso a especificação manda a codificação padrão da fonte, que para
    // TrueType de relatório é na prática a do Windows (CP1252).
    if (!fonte.mapa) {
      const enc = doc.r(f.Encoding);
      const nomeEnc = enc instanceof Nome ? enc.n : doc.r(enc?.BaseEncoding)?.n;
      const tabela = [];
      for (let c = 0; c < 256; c++) {
        if (nomeEnc === 'MacRomanEncoding' && c >= 0x80) tabela[c] = MAC_ROMAN_80[c - 0x80];
        else tabela[c] = c >= 0x80 && c <= 0x9f ? WIN_ANSI_80[c - 0x80] : String.fromCharCode(c);
      }
      const dif = enc && typeof enc === 'object' && !(enc instanceof Nome) ? doc.r(enc.Differences) : null;
      if (dif) {
        let c = 0;
        for (const x of dif) {
          const v = doc.r(x);
          if (typeof v === 'number') c = v;
          else if (v instanceof Nome) tabela[c++] = glifo(v.n) || tabela[c - 1];
        }
      }
      fonte.tabela = tabela;
    }
  }
  return fonte;
}

/** Bytes de uma string de texto → [{ texto, codigo }] conforme a fonte. */
function decodificar(fonte, bytes) {
  const out = [];
  for (let i = 0; i + fonte.largura - 1 < bytes.length; i += fonte.largura) {
    const codigo = fonte.largura === 2 ? (bytes[i] << 8) | bytes[i + 1] : bytes[i];
    let texto;
    if (fonte.mapa) texto = fonte.mapa.get(codigo) ?? '';
    else texto = fonte.tabela ? fonte.tabela[codigo] : String.fromCharCode(codigo);
    out.push({ texto, codigo });
  }
  return out;
}

/* ───────────────────────── conteúdo ───────────────────────── */

const mult = (a, b) => [
  a[0] * b[0] + a[1] * b[2],
  a[0] * b[1] + a[1] * b[3],
  a[2] * b[0] + a[3] * b[2],
  a[2] * b[1] + a[3] * b[3],
  a[4] * b[0] + a[5] * b[2] + b[4],
  a[4] * b[1] + a[5] * b[3] + b[5],
];

/**
 * Percorre um content stream e devolve cada pedaço de texto com a posição na página.
 * Só o estado que posiciona texto é seguido; cor, traço e imagem são ignorados.
 */
function pedacos(doc, conteudo, recursos, ctmInicial, saida, profundidade = 0) {
  if (profundidade > 8) return;
  const fontes = doc.r(recursos.Font) || {};
  const xobjs = doc.r(recursos.XObject) || {};
  const preparadas = new Map();
  const fonteDe = (nome) => {
    if (!preparadas.has(nome)) preparadas.set(nome, prepararFonte(doc, fontes[nome]));
    return preparadas.get(nome);
  };

  let ctm = ctmInicial;
  const pilha = [];
  let tm = [1, 0, 0, 1, 0, 0];
  let tlm = tm;
  let fonte = null;
  let tam = 0;
  let tc = 0;
  let tw = 0;
  let th = 1;
  let tl = 0;
  let ops = [];

  const mostrar = (bytes) => {
    if (!fonte) return;
    const m = mult([tam * th, 0, 0, tam, 0, 0], mult(tm, ctm));
    const glifos = decodificar(fonte, bytes);
    let avanco = 0;
    let texto = '';
    for (const g of glifos) {
      texto += g.texto;
      const w = (fonte.larguras.get(g.codigo) ?? fonte.padrao) / 1000;
      avanco += (w * tam + tc + (g.texto === ' ' && fonte.largura === 1 ? tw : 0)) * th;
    }
    const escala = Math.hypot(m[2], m[3]) / (tam || 1) || 1;
    saida.push({
      x: m[4],
      y: m[5],
      fim: m[4] + avanco * escala * Math.hypot(ctm[0], ctm[1]) / (Math.hypot(ctm[0], ctm[1]) || 1),
      tam: Math.hypot(m[2], m[3]),
      texto,
    });
    tm = mult([1, 0, 0, 1, avanco, 0], tm);
  };

  const l = new Leitor(conteudo);
  for (;;) {
    const v = l.valor(true);
    if (v === undefined) {
      if (l.p >= conteudo.length) break;
      continue;
    }
    if (!(v instanceof Op)) {
      ops.push(v);
      continue;
    }
    const a = ops;
    ops = [];
    switch (v.o) {
      case 'q':
        pilha.push(ctm);
        break;
      case 'Q':
        if (pilha.length) ctm = pilha.pop();
        break;
      case 'cm':
        ctm = mult(a.slice(-6), ctm);
        break;
      case 'BT':
        tm = tlm = [1, 0, 0, 1, 0, 0];
        break;
      case 'Tf':
        fonte = a[0] instanceof Nome ? fonteDe(a[0].n) : null;
        tam = a[1];
        break;
      case 'Tc':
        tc = a[0];
        break;
      case 'Tw':
        tw = a[0];
        break;
      case 'Tz':
        th = a[0] / 100;
        break;
      case 'TL':
        tl = a[0];
        break;
      case 'Td':
        tm = tlm = mult([1, 0, 0, 1, a[0], a[1]], tlm);
        break;
      case 'TD':
        tl = -a[1];
        tm = tlm = mult([1, 0, 0, 1, a[0], a[1]], tlm);
        break;
      case 'Tm':
        tm = tlm = a.slice(-6);
        break;
      case 'T*':
        tm = tlm = mult([1, 0, 0, 1, 0, -tl], tlm);
        break;
      case 'Tj':
        if (Buffer.isBuffer(a[0])) mostrar(a[0]);
        break;
      case "'":
        tm = tlm = mult([1, 0, 0, 1, 0, -tl], tlm);
        if (Buffer.isBuffer(a[0])) mostrar(a[0]);
        break;
      case '"':
        tw = a[0];
        tc = a[1];
        tm = tlm = mult([1, 0, 0, 1, 0, -tl], tlm);
        if (Buffer.isBuffer(a[2])) mostrar(a[2]);
        break;
      case 'TJ':
        for (const x of a[0] || []) {
          if (Buffer.isBuffer(x)) mostrar(x);
          else if (typeof x === 'number') tm = mult([1, 0, 0, 1, (-x / 1000) * tam * th, 0], tm);
        }
        break;
      case 'Do': {
        const xo = xobjs[a[0]?.n];
        const o = xo instanceof Ref ? doc.obj(xo.num) : null;
        if (o && doc.r(o.valor.Subtype)?.n === 'Form') {
          const matriz = doc.r(o.valor.Matrix) || [1, 0, 0, 1, 0, 0];
          pedacos(doc, doc.dados(xo), doc.r(o.valor.Resources) || recursos, mult(matriz, ctm), saida, profundidade + 1);
        }
        break;
      }
      case 'BI': {
        // imagem embutida: pula até EI sem interpretar os bytes
        const fim = conteudo.indexOf('EI', l.p, 'latin1');
        l.p = fim === -1 ? conteudo.length : fim + 2;
        break;
      }
      default:
    }
  }
}

/**
 * Junta os pedaços em linhas e colunas.
 *
 * Linha: pedaços com a mesma altura (tolerância de 40% do corpo da letra — relatório de
 * banco às vezes desce o valor meio ponto em relação à descrição). Coluna: um vão maior que
 * o corpo da letra separa células; um vão menor é só um espaço. É a separação em células que
 * deixa cada leitor de banco pegar "a coluna do valor" sem adivinhar onde termina o nome.
 */
function montarLinhas(itens) {
  // Espaço desenhado como pedaço próprio CONTA: o resumo do BNB põe cada letra
  // e cada espaço num Tj separado, com as letras quase encostadas. Descartar o pedaço " "
  // grudava as palavras ("Períododoextrato") e o banco deixava de ser reconhecido.
  const validos = itens.filter((i) => i.texto);
  validos.sort((a, b) => b.y - a.y || a.x - b.x);
  const linhas = [];
  for (const it of validos) {
    const tol = Math.max(1.5, it.tam * 0.4);
    const linha = linhas.find((l) => Math.abs(l.y - it.y) <= tol);
    if (linha) linha.itens.push(it);
    else linhas.push({ y: it.y, itens: [it] });
  }
  linhas.sort((a, b) => b.y - a.y);
  return linhas.map((l) => {
    l.itens.sort((a, b) => a.x - b.x);
    const celulas = [];
    let atual = null;
    for (const it of l.itens) {
      const branco = !it.texto.trim();
      const vao = atual ? it.x - atual.fim : Infinity;
      if (atual && vao < it.tam * 1.0) {
        atual.texto += (vao > it.tam * 0.15 && !/\s$/.test(atual.texto) && !/^\s/.test(it.texto) ? ' ' : '') + it.texto;
        atual.fim = Math.max(atual.fim, it.fim);
      } else if (!branco) {
        atual = { x: it.x, fim: it.fim, texto: it.texto };
        celulas.push(atual);
      }
    }
    for (const c of celulas) c.texto = c.texto.replace(/\s+/g, ' ').trim();
    return { y: l.y, celulas: celulas.filter((c) => c.texto), texto: celulas.map((c) => c.texto).join('  ').trim() };
  });
}

/**
 * O texto do PDF, página por página: `[{ pagina, linhas: [{ y, celulas, texto }] }]`.
 * `celulas` vem da esquerda para a direita, com o `x` de cada uma.
 */
function lerPdf(buf) {
  const doc = new Documento(buf);
  return doc.paginas().map((p, i) => {
    let conteudo = doc.r(p.no.Contents);
    const refs = Array.isArray(conteudo) ? conteudo : [p.no.Contents];
    const partes = refs.map((r) => doc.dados(r));
    conteudo = Buffer.concat(partes.flatMap((b) => [b, Buffer.from('\n')]));
    const itens = [];
    pedacos(doc, conteudo, p.recursos, [1, 0, 0, 1, 0, 0], itens);
    return { pagina: i + 1, linhas: montarLinhas(itens) };
  });
}

/** Todas as linhas de todas as páginas, em ordem de leitura. */
function linhasDoPdf(buf) {
  return lerPdf(buf).flatMap((p) => p.linhas.map((l) => ({ ...l, pagina: p.pagina })));
}

module.exports = { lerPdf, linhasDoPdf, ErroDePdf, rc4, lerCMap };
