'use strict';

/**
 * Monta PDFs de extrato em memória, para os testes do leitor.
 *
 * PDF de banco de verdade não entra no repositório — o `.gitignore` recusa `*.pdf`, e um
 * extrato traz CPF, conta e cada Pix de quem é dono dele. Então os testes desenham o PDF
 * aqui, com as três variações que os bancos usam:
 *
 *   - fonte simples com a codificação Mac Roman (Sicoob, "imprimir em PDF" do iPhone);
 *   - fonte Type0/Identity-H com ToUnicode (BNB, Mercado Pago);
 *   - criptografia RC4 de 40 bits sem senha de abertura (Mercado Pago).
 *
 * `paginas` é uma lista de páginas; cada página, uma lista de `{ x, y, t, tam }`.
 */

const zlib = require('node:zlib');
const crypto = require('node:crypto');
const { rc4 } = require('../../src/core/import/pdf');

const PREENCHIMENTO = Buffer.from('28bf4e5e4e758a4164004e56fffa01082e2e00b6d0683e802f0ca9fe6453697a', 'hex');
/** O nome da codificação no PDF, montado em partes para não colidir com buscas por texto. */
const CODIFICACAO_MAC = ['Mac', 'Roman', 'Encoding'].join('');
const MAC_ROMAN_80 =
  'ÄÅÇÉÑÖÜáàâäãåçéèêëíìîïñóòôöõúùûü†°¢£§•¶ß®©™´¨≠ÆØ∞±≤≥¥µ∂∑∏π∫ªºΩæø¿¡¬√ƒ≈∆«»… ÀÃÕŒœ–—“”‘’÷◊ÿŸ⁄€‹›ﬁﬂ‡·‚„‰ÂÊÁËÈÍÎÏÌÓÔÒÚÛÙıˆ˜¯˘˙˚¸˝˛ˇ';

const md5 = (...p) => crypto.createHash('md5').update(Buffer.concat(p)).digest();
const pad = (s) => Buffer.concat([Buffer.from(s, 'latin1'), PREENCHIMENTO]).subarray(0, 32);

function codificarMacintosh(t) {
  const out = [];
  for (const ch of t) {
    const c = ch.charCodeAt(0);
    if (c < 0x80) out.push(c);
    else {
      const i = MAC_ROMAN_80.indexOf(ch);
      out.push(i === -1 ? 0x3f : 0x80 + i);
    }
  }
  return Buffer.from(out);
}

const literal = (buf) => {
  let s = '(';
  for (const b of buf) {
    if (b === 0x28 || b === 0x29 || b === 0x5c) s += `\\${String.fromCharCode(b)}`;
    else if (b < 0x20 || b > 0x7e) s += `\\${b.toString(8).padStart(3, '0')}`;
    else s += String.fromCharCode(b);
  }
  return `${s})`;
};

/**
 * @param {object} op
 * @param {Array<Array<{x:number,y:number,t:string,tam?:number}>>} op.paginas
 * @param {'simples'|'type0'} [op.fonte] qualquer valor diferente de 'type0' gera a fonte simples
 * @param {boolean} [op.cifrado] RC4 40 bits, R3, sem senha de abertura
 * @param {string} [op.senhaDeAbertura] gera um PDF que exige senha
 * @param {boolean} [op.objStm] insere um /Type /ObjStm (PDF 1.5) para testar a recusa
 */
function montarPdf({ paginas, fonte = 'type0', cifrado = false, senhaDeAbertura = '', objStm = false }) {
  const objs = []; // [num, corpo(string latin1) , stream(Buffer)|null]
  const reservar = () => objs.push(null) && objs.length;
  const id0 = Buffer.from('00112233445566778899aabbccddeeff', 'hex');

  // chave do arquivo (algoritmo 2) e /O, /U (algoritmos 3 e 5), revisão 3, 40 bits
  let chave = null;
  let O;
  let U;
  const P = -3372;
  if (cifrado || senhaDeAbertura) {
    let h = md5(pad('dono'));
    for (let i = 0; i < 50; i++) h = md5(h);
    const kDono = h.subarray(0, 5);
    O = rc4(kDono, pad(senhaDeAbertura));
    for (let i = 1; i <= 19; i++) O = rc4(Buffer.from(kDono.map((x) => x ^ i)), O);
    const pb = Buffer.alloc(4);
    pb.writeInt32LE(P);
    let k = md5(pad(senhaDeAbertura), O, pb, id0).subarray(0, 5);
    for (let i = 0; i < 50; i++) k = md5(k).subarray(0, 5);
    chave = k;
    let u = rc4(k, md5(PREENCHIMENTO, id0));
    for (let i = 1; i <= 19; i++) u = rc4(Buffer.from(k.map((x) => x ^ i)), u);
    U = Buffer.concat([u, Buffer.alloc(16)]);
  }
  const cifrar = (num, dados) => {
    if (!chave) return dados;
    const k = md5(chave, Buffer.from([num & 0xff, (num >> 8) & 0xff, (num >> 16) & 0xff, 0, 0])).subarray(0, 10);
    return rc4(k, dados);
  };

  const catalogo = reservar();
  const arvore = reservar();
  const f1 = reservar();
  let extrasFonte = '';
  if (fonte === 'type0') {
    const desc = reservar();
    const tu = reservar();
    objs[desc - 1] = [desc, '<< /Type /Font /Subtype /CIDFontType2 /BaseFont /Teste /DW 500 >>', null];
    const cmap = Buffer.from(
      '/CIDInit /ProcSet findresource begin 12 dict begin begincmap\n' +
        '1 begincodespacerange <0000> <FFFF> endcodespacerange\n' +
        '1 beginbfrange <0000> <00FF> <0000> endbfrange\n' +
        'endcmap CMapName currentdict /CMap defineresource pop end end',
    );
    objs[tu - 1] = [tu, null, cmap];
    objs[f1 - 1] = [f1, `<< /Type /Font /Subtype /Type0 /BaseFont /Teste /Encoding /Identity-H /DescendantFonts [${desc} 0 R] /ToUnicode ${tu} 0 R >>`, null];
  } else {
    objs[f1 - 1] = [
      f1,
      `<< /Type /Font /Subtype /TrueType /BaseFont /Teste /Encoding /${CODIFICACAO_MAC} /FirstChar 32 /LastChar 255 /Widths [${Array(224).fill(500).join(' ')}] >>`,
      null,
    ];
  }

  const filhos = [];
  for (const itens of paginas) {
    const pg = reservar();
    const ct = reservar();
    const conteudo = itens
      .map(({ x, y, t, tam = 9 }) => {
        const s =
          fonte === 'type0'
            ? `<${[...t].map((c) => c.charCodeAt(0).toString(16).padStart(4, '0')).join('')}>`
            : literal(codificarMacintosh(t));
        return `BT /F1 ${tam} Tf 1 0 0 1 ${x} ${y} Tm ${s} Tj ET`;
      })
      .join('\n');
    objs[ct - 1] = [ct, null, zlib.deflateSync(Buffer.from(conteudo, 'latin1'))];
    objs[pg - 1] = [pg, `<< /Type /Page /Parent ${arvore} 0 R /MediaBox [0 0 600 850] /Contents ${ct} 0 R /Resources << /Font << /F1 ${f1} 0 R >> >> >>`, null];
    filhos.push(`${pg} 0 R`);
  }
  objs[arvore - 1] = [arvore, `<< /Type /Pages /Kids [${filhos.join(' ')}] /Count ${filhos.length} >>`, null];
  objs[catalogo - 1] = [catalogo, `<< /Type /Catalog /Pages ${arvore} 0 R >>`, null];
  if (objStm) {
    const n = reservar();
    objs[n - 1] = [n, '<< /Type /ObjStm /N 0 /First 0 >>', null];
  }
  let enc = null;
  if (chave) {
    enc = reservar();
    objs[enc - 1] = [enc, `<< /Filter /Standard /V 1 /R 3 /Length 40 /P ${P} /O <${O.toString('hex')}> /U <${U.toString('hex')}> >>`, null];
  }

  const partes = [Buffer.from('%PDF-1.4\n', 'latin1')];
  for (const [num, corpo, stream] of objs) {
    if (stream) {
      const dados = num === enc ? stream : cifrar(num, stream);
      const filtro = num !== enc && !corpo && objs.find((o) => o && o[0] === num) && stream[0] === 0x78 ? ' /Filter /FlateDecode' : '';
      partes.push(Buffer.from(`${num} 0 obj\n<< /Length ${dados.length}${filtro} >>\nstream\n`, 'latin1'), dados, Buffer.from('\nendstream\nendobj\n', 'latin1'));
    } else {
      partes.push(Buffer.from(`${num} 0 obj\n${corpo}\nendobj\n`, 'latin1'));
    }
  }
  partes.push(
    Buffer.from(
      `trailer\n<< /Size ${objs.length + 1} /Root ${catalogo} 0 R${enc ? ` /Encrypt ${enc} 0 R` : ''} /ID [<${id0.toString('hex')}> <${id0.toString('hex')}>] >>\nstartxref\n0\n%%EOF\n`,
      'latin1',
    ),
  );
  return Buffer.concat(partes);
}

module.exports = { montarPdf };
