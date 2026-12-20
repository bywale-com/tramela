// Minimal ISO-BMFF (MP4/MOV) reader: duration from moov/mvhd, dimensions from
// the first video track's tkhd. No ffmpeg dependency (PRD v0.3 E8).

function boxes(buf, start, end) {
  const out = [];
  let p = start;
  while (p + 8 <= end) {
    let size = buf.readUInt32BE(p);
    const type = buf.toString('latin1', p + 4, p + 8);
    let header = 8;
    if (size === 1) {
      if (p + 16 > end) break;
      size = Number(buf.readBigUInt64BE(p + 8));
      header = 16;
    } else if (size === 0) {
      size = end - p;
    }
    if (size < header || p + size > end) break;
    out.push({ type, start: p, body: p + header, end: p + size });
    p += size;
  }
  return out;
}

/** Returns { container, duration_s, width, height } or throws Error with a user-facing message. */
export function probeMp4(buf) {
  if (buf.length < 16) throw new Error('file is too small to be a video');
  const top = boxes(buf, 0, buf.length);
  const ftyp = top.find((b) => b.type === 'ftyp');
  if (!ftyp) throw new Error('not an MP4/MOV file (no ftyp box)');
  const brand = buf.toString('latin1', ftyp.body, ftyp.body + 4);
  const moov = top.find((b) => b.type === 'moov');
  if (!moov) throw new Error('video is incomplete (no moov box)');
  const inner = boxes(buf, moov.body, moov.end);
  const mvhd = inner.find((b) => b.type === 'mvhd');
  if (!mvhd) throw new Error('video has no duration header');
  const v = buf.readUInt8(mvhd.body);
  let timescale, duration;
  if (v === 1) {
    timescale = buf.readUInt32BE(mvhd.body + 20);
    duration = Number(buf.readBigUInt64BE(mvhd.body + 24));
  } else {
    timescale = buf.readUInt32BE(mvhd.body + 12);
    duration = buf.readUInt32BE(mvhd.body + 16);
  }
  if (!timescale) throw new Error('video has an invalid timescale');
  let width = null, height = null;
  for (const trak of inner.filter((b) => b.type === 'trak')) {
    const tb = boxes(buf, trak.body, trak.end);
    const mdia = tb.find((b) => b.type === 'mdia');
    const hdlr = mdia && boxes(buf, mdia.body, mdia.end).find((b) => b.type === 'hdlr');
    const handler = hdlr ? buf.toString('latin1', hdlr.body + 8, hdlr.body + 12) : '';
    const tkhd = tb.find((b) => b.type === 'tkhd');
    if (handler === 'vide' && tkhd) {
      const tv = buf.readUInt8(tkhd.body);
      const off = tkhd.body + (tv === 1 ? 88 : 76);
      width = Math.round(buf.readUInt32BE(off) / 65536);
      height = Math.round(buf.readUInt32BE(off + 4) / 65536);
      break;
    }
  }
  return { container: brand.trim() === 'qt' ? 'mov' : 'mp4', duration_s: Math.round((duration / timescale) * 1000) / 1000, width, height };
}

/** Image type from magic bytes. */
export function sniffImage(buf) {
  if (buf.length >= 8 && buf.readUInt32BE(0) === 0x89504e47) return 'image/png';
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  if (buf.length >= 12 && buf.toString('latin1', 0, 4) === 'RIFF' && buf.toString('latin1', 8, 12) === 'WEBP') return 'image/webp';
  return null;
}
