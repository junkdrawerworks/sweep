// A small PDF writer: one or more pages of lines, shapes and text, in Helvetica (one of the fonts every PDF reader
// has, so nothing is embedded). Enough for the one-page sheet; no library, and the file it makes is plain ASCII.
//
// Drawings come in as a list of items in points (1/72 inch), y downwards as in SVG, so the sheet's on-screen SVG and
// its PDF are drawn from the same list:
//   { t: 'poly', pts, close, fill, stroke, width, dash, join }   { t: 'line', a, b, stroke, width, dash, cap }
//   { t: 'rect', x, y, w, h, fill, stroke, width }                { t: 'text', x, y, s, size, bold, fill, anchor, angle }
// Colours are '#rrggbb'. A text item's (x, y) is its baseline; anchor is start, middle or end along its angle (degrees,
// clockwise, as SVG turns).

// Glyph widths (1/1000 em) for WinAnsi codes 32 to 255, from Adobe's metrics for the standard fonts.
const W_REG = '278,278,355,556,556,889,667,191,333,333,389,584,278,333,278,278,556,556,556,556,556,556,556,556,556,556,278,278,584,584,584,556,1015,667,667,722,722,667,611,778,722,278,500,667,556,833,722,778,667,778,722,667,611,722,667,944,667,667,611,278,278,278,469,556,333,556,556,500,556,556,278,556,556,222,222,500,222,833,556,556,556,556,333,500,278,556,500,722,500,500,500,334,260,334,584,350,556,350,222,556,333,1000,556,556,333,1000,667,333,1000,350,611,350,350,222,222,333,333,350,556,1000,333,1000,500,333,944,350,500,667,278,333,556,556,556,556,260,556,333,737,370,556,584,333,737,333,400,584,333,333,333,556,537,278,333,333,365,556,834,834,834,611,667,667,667,667,667,667,1000,722,667,667,667,667,278,278,278,278,722,722,778,778,778,778,778,584,778,722,722,722,722,667,667,611,556,556,556,556,556,556,889,500,556,556,556,556,278,278,278,278,556,556,556,556,556,556,556,584,611,556,556,556,556,500,556,500';
const W_BOLD = '278,333,474,556,556,889,722,238,333,333,389,584,278,333,278,278,556,556,556,556,556,556,556,556,556,556,333,333,584,584,584,611,975,722,722,722,722,667,611,778,722,278,556,722,611,833,722,778,667,778,722,667,611,722,667,944,667,667,611,333,278,333,584,556,333,556,611,556,611,556,333,611,611,278,278,556,278,889,611,611,611,611,389,556,333,611,556,778,556,556,500,389,280,389,584,350,556,350,278,556,500,1000,556,556,333,1000,667,333,1000,350,611,350,350,278,278,500,500,350,556,1000,333,1000,556,333,944,350,500,667,278,333,556,556,556,556,280,556,333,737,370,556,584,333,737,333,400,584,333,333,333,611,556,278,333,333,365,556,834,834,834,611,722,722,722,722,722,722,1000,722,667,667,667,667,278,278,278,278,722,722,778,778,778,778,778,584,778,722,722,722,722,667,667,611,556,556,556,556,556,556,889,556,556,556,556,556,278,278,278,278,611,611,611,611,611,611,611,584,611,611,611,611,611,556,611,556';
const widths = s => s.split(',').map(Number);
const WIDTHS = { regular: widths(W_REG), bold: widths(W_BOLD) };

// The characters WinAnsi puts at 0x80 to 0x9F; 0xA0 to 0xFF are Latin-1's own.
const HIGH = { 0x20ac: 0x80, 0x201a: 0x82, 0x0192: 0x83, 0x201e: 0x84, 0x2026: 0x85, 0x2020: 0x86, 0x2021: 0x87,
  0x02c6: 0x88, 0x2030: 0x89, 0x0160: 0x8a, 0x2039: 0x8b, 0x0152: 0x8c, 0x017d: 0x8e, 0x2018: 0x91, 0x2019: 0x92,
  0x201c: 0x93, 0x201d: 0x94, 0x2022: 0x95, 0x2013: 0x96, 0x2014: 0x97, 0x02dc: 0x98, 0x2122: 0x99, 0x0161: 0x9a,
  0x203a: 0x9b, 0x0153: 0x9c, 0x017e: 0x9e, 0x0178: 0x9f };
// Sweep writes feet and inches with primes, which Helvetica hasn't got: on paper they're the plain ' and ".
const SWAP = { 0x2032: 0x27, 0x2033: 0x22, 0x2212: 0x2d, 0x2009: 0x20, 0x202f: 0x20 };

// A string as WinAnsi codes; anything the font can't show becomes '?'.
export function winAnsi(s) {
  const out = [];
  for (const ch of String(s)) {
    let c = ch.codePointAt(0);
    if (SWAP[c]) c = SWAP[c];
    if (c === 0x09 || c === 0x0a || c === 0x0d) c = 0x20;
    if (c >= 0x20 && c <= 0x7e) out.push(c);
    else if (c >= 0xa0 && c <= 0xff) out.push(c);
    else if (HIGH[c]) out.push(HIGH[c]);
    else out.push(0x3f);
  }
  return out;
}

// How wide a string is in Helvetica at a size, in points.
export function textWidth(s, size, bold = false) {
  const w = WIDTHS[bold ? 'bold' : 'regular'];
  let sum = 0;
  for (const c of winAnsi(s)) sum += w[c - 32] ?? 556;
  return (sum / 1000) * size;
}

// A PDF string literal, all ASCII: ( ) and \ escaped, everything past 0x7E as an octal escape.
function literal(s) {
  let out = '(';
  for (const c of winAnsi(s)) {
    if (c === 0x28 || c === 0x29 || c === 0x5c) out += '\\' + String.fromCharCode(c);
    else if (c > 0x7e) out += '\\' + c.toString(8).padStart(3, '0');
    else out += String.fromCharCode(c);
  }
  return out + ')';
}

const n = v => {
  const r = Math.round(v * 100) / 100;
  return Object.is(r, -0) ? '0' : String(r);
};
const rgb = hex => {
  const m = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex || '');
  if (!m) return '0 0 0';
  return [m[1], m[2], m[3]].map(h => n(parseInt(h, 16) / 255)).join(' ');
};

// One page's drawing as PDF content operators. H is the page height: PDF counts y upwards from the bottom.
export function contentOf(items, H) {
  const L = [];
  const Y = y => n(H - y);
  const pen = it => {
    L.push(`${rgb(it.stroke)} RG`, `${n(it.width ?? 1)} w`);
    L.push(it.dash ? `[${it.dash.map(n).join(' ')}] 0 d` : '[] 0 d');
    L.push(`${{ round: 1, square: 2 }[it.cap] ?? 0} J`, `${{ round: 1, bevel: 2 }[it.join] ?? 0} j`);
  };
  for (const it of items) {
    if (it.t === 'line') {
      pen(it);
      L.push(`${n(it.a[0])} ${Y(it.a[1])} m ${n(it.b[0])} ${Y(it.b[1])} l S`);
    } else if (it.t === 'poly' || it.t === 'rect') {
      const pts = it.t === 'rect' ? [[it.x, it.y], [it.x + it.w, it.y], [it.x + it.w, it.y + it.h], [it.x, it.y + it.h]] : it.pts;
      if (!pts || pts.length < 2) continue;
      const close = it.t === 'rect' || it.close !== false;
      if (it.fill) L.push(`${rgb(it.fill)} rg`);
      if (it.stroke) pen(it);
      L.push(pts.map((p, i) => `${n(p[0])} ${Y(p[1])} ${i ? 'l' : 'm'}`).join(' ') + (close ? ' h' : ''));
      L.push(it.fill && it.stroke ? 'B' : it.fill ? 'f' : it.stroke ? 'S' : 'n');
    } else if (it.t === 'text') {
      const size = it.size || 10;
      const a = ((it.angle || 0) * Math.PI) / 180;
      const k = it.anchor === 'middle' ? 0.5 : it.anchor === 'end' ? 1 : 0;
      const w = textWidth(it.s, size, it.bold);
      const x = it.x - Math.cos(a) * w * k, y = it.y - Math.sin(a) * w * k;
      const c = Math.cos(-a), s = Math.sin(-a);
      L.push('BT', `${rgb(it.fill)} rg`, `/${it.bold ? 'F2' : 'F1'} ${n(size)} Tf`,
        `${n(c)} ${n(s)} ${n(-s)} ${n(c)} ${n(x)} ${Y(y)} Tm`, `${literal(it.s)} Tj`, 'ET');
    }
  }
  return L.join('\n');
}

// A whole PDF file. pages: [{ width, height, items }]. Returns the file as a string of ASCII characters (each one byte).
export function pdfFile(pages, { title = 'Sweep', date = new Date() } = {}) {
  const objs = []; // object bodies, numbered from 1
  const add = body => { objs.push(body); return objs.length; };
  const catalog = add(null), tree = add(null);
  const font = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>');
  const bold = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>');
  const kids = [];
  for (const p of pages) {
    const stream = contentOf(p.items, p.height);
    const content = add(`<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`);
    kids.push(add(`<< /Type /Page /Parent ${tree} 0 R /MediaBox [0 0 ${n(p.width)} ${n(p.height)}] /Resources << /Font << /F1 ${font} 0 R /F2 ${bold} 0 R >> >> /Contents ${content} 0 R >>`));
  }
  objs[catalog - 1] = `<< /Type /Catalog /Pages ${tree} 0 R >>`;
  objs[tree - 1] = `<< /Type /Pages /Kids [${kids.map(k => `${k} 0 R`).join(' ')}] /Count ${kids.length} >>`;
  const d = date;
  const pad = v => String(v).padStart(2, '0');
  const stamp = `D:${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}${pad(d.getUTCSeconds())}Z`;
  const info = add(`<< /Title ${literal(title)} /Producer (Sweep, sweep.junkdrawer.works) /CreationDate (${stamp}) >>`);
  let out = '%PDF-1.4\n%Sweep\n'; // all ASCII, so each character is one byte and the offsets below are byte offsets
  const offsets = [];
  objs.forEach((body, i) => { offsets.push(out.length); out += `${i + 1} 0 obj\n${body}\nendobj\n`; });
  const xref = out.length;
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n`;
  for (const o of offsets) out += `${String(o).padStart(10, '0')} 00000 n \n`;
  out += `trailer\n<< /Size ${objs.length + 1} /Root ${catalog} 0 R /Info ${info} 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return out;
}

// The file as bytes, for a Blob.
export function pdfBytes(pages, opts) {
  const s = pdfFile(pages, opts);
  const b = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) b[i] = s.charCodeAt(i);
  return b;
}
