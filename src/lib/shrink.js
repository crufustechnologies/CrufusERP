/** Makes a photo / scan / PDF smaller until it fits the limit the school has set for that document */
const os = require('os'), path = require('path'), crypto = require('crypto'), fs = require('fs/promises');
const { promisify } = require('util');
const run = promisify(require('child_process').execFile);
const sharp = require('sharp');
const { E } = require('./errors');
sharp.cache(false); sharp.concurrency(1); // several clerks may upload at once on a small server

const SIDES = [2400, 2000, 1600, 1300, 1100, 900, 700, 550, 420], QUALITY = [82, 70, 58, 46];
async function image(buf, max) {
  let img; try { const m = await sharp(buf).metadata(); img = Math.max(m.width, m.height); } catch { throw E.bad('The picture is damaged. Take it again.'); }
  try {
    for (const side of SIDES.filter((s, i) => s < img || i === 0 || SIDES[i - 1] >= img)) for (const quality of QUALITY) {
      const out = await sharp(buf).rotate().resize(side, side, { fit: 'inside', withoutEnlargement: true }).flatten({ background: '#fff' }).jpeg({ quality, mozjpeg: true }).toBuffer();
      if (out.length <= max) return out;
    }
  } catch { throw E.bad('The picture is damaged. Take it again.'); }
  return null;
}
/** PDF needs the free program Ghostscript on the server (apt install ghostscript) */
async function pdf(buf, max) {
  const base = path.join(os.tmpdir(), `erp-${crypto.randomUUID()}`), from = `${base}.pdf`, to = `${base}-out.pdf`;
  try {
    await fs.writeFile(from, buf);
    for (const dpi of [150, 110, 80, 60]) {
      await run(process.env.GS_PATH || 'gs', ['-dSAFER', '-dBATCH', '-dNOPAUSE', '-dQUIET', '-sDEVICE=pdfwrite', '-dCompatibilityLevel=1.5', '-dPDFSETTINGS=/ebook', ...['Color', 'Gray'].flatMap((c) => [`-dDownsample${c}Images=true`, `-d${c}ImageResolution=${dpi}`, `-d${c}ImageDownsampleThreshold=1.0`]), `-sOutputFile=${to}`, from], { timeout: 40000 });
      const out = await fs.readFile(to); if (out.length <= max) return out;
    }
    return null;
  } catch (e) {
    if (e.code === 'ENOENT') throw E.bad('This PDF is bigger than allowed and this server cannot reduce PDF files. Upload a photo (JPG) or a smaller PDF.');
    throw E.bad('This PDF could not be reduced. Upload a photo (JPG) or a smaller PDF.');
  } finally { await Promise.all([fs.rm(from, { force: true }), fs.rm(to, { force: true })]); }
}
const size = (b) => (b >= 1024 * 1024 ? `${Math.round((b / 1048576) * 10) / 10} MB` : `${Math.ceil(b / 1024)} KB`);
/** -> { buf, mime, ext, reduced_from } */
async function fitDocument(buf, mime, ext, { minKb, maxKb, name }) {
  if (minKb && buf.length < minKb * 1024) throw E.bad(`${name}: the file is only ${size(buf.length)}, at least ${size(minKb * 1024)} is needed. Take a clearer photo.`);
  if (buf.length <= maxKb * 1024) return { buf, mime, ext };
  const out = mime === 'application/pdf' ? await pdf(buf, maxKb * 1024) : await image(buf, maxKb * 1024);
  if (!out) throw E.bad(`${name}: the file (${size(buf.length)}) could not be made as small as ${size(maxKb * 1024)}. Upload a smaller one or raise the limit.`);
  return { buf: out, ...(mime === 'application/pdf' ? { mime, ext } : { mime: 'image/jpeg', ext: 'jpg' }), reduced_from: buf.length };
}
module.exports = { fitDocument, size };
