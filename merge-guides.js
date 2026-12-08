// Combines several XMLTV guides (.xml or .xml.gz) into one guide.xml.
//
// Usage: node merge-guides.js <output.xml> <guide1> [guide2] ...
//
// Guides are read in the order given. If two guides list the same channel id,
// the first guide that has it wins and the later guide's programmes for that
// channel are dropped, so times never double up. Missing files are skipped.
// The files are streamed, so large guides don't run out of memory.

const fs = require('fs');
const zlib = require('zlib');
const os = require('os');
const path = require('path');

const [outFile, ...inputs] = process.argv.slice(2);
if (!outFile || !inputs.length) {
  console.error('Usage: node merge-guides.js <output.xml> <guide1> [guide2] ...');
  process.exit(1);
}

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'merge-'));
const chFd = fs.openSync(path.join(tmp, 'channels'), 'w');
const prFd = fs.openSync(path.join(tmp, 'programmes'), 'w');
const owner = new Map(); // channel id -> index of the guide that supplies it

function isGzip(file) {
  const fd = fs.openSync(file, 'r');
  const b = Buffer.alloc(2);
  fs.readSync(fd, b, 0, 2, 0);
  fs.closeSync(fd);
  return b[0] === 0x1f && b[1] === 0x8b;
}

async function readGuide(file, n) {
  let stream = fs.createReadStream(file);
  if (isGzip(file)) stream = stream.pipe(zlib.createGunzip());
  stream.setEncoding('utf8');
  let buf = '';
  let channels = 0, programmes = 0, dropped = 0;

  const take = (el, isChannel) => {
    el = el.replace(/\s*\r?\n\s*/g, ' '); // one element per line
    const id = (el.match(isChannel ? /\sid="([^"]*)"/ : /\schannel="([^"]*)"/) || [])[1];
    if (id === undefined) return;
    if (!owner.has(id)) owner.set(id, n);
    if (owner.get(id) !== n) { dropped++; return; }
    if (isChannel) { fs.writeSync(chFd, '  ' + el + '\n'); channels++; }
    else { fs.writeSync(prFd, '  ' + el + '\n'); programmes++; }
  };

  for await (const chunk of stream) {
    buf += chunk;
    let pos = 0;
    for (;;) {
      const c = buf.indexOf('<channel', pos), p = buf.indexOf('<programme', pos);
      const start = c < 0 ? p : p < 0 ? c : Math.min(c, p);
      if (start < 0) { pos = Math.max(pos, buf.length - 12); break; }
      const isChannel = start === c;
      const tagEnd = buf.indexOf('>', start);
      if (tagEnd < 0) { pos = start; break; }
      let end;
      if (buf[tagEnd - 1] === '/') end = tagEnd + 1; // self-closing element
      else {
        const close = isChannel ? '</channel>' : '</programme>';
        const e = buf.indexOf(close, tagEnd);
        if (e < 0) { pos = start; break; }
        end = e + close.length;
      }
      take(buf.slice(start, end), isChannel);
      pos = end;
    }
    buf = buf.slice(pos);
  }
  console.log(`${path.basename(file)}: ${channels} channels, ${programmes} programmes added` +
    (dropped ? `, ${dropped} entries skipped (channel already supplied by an earlier guide)` : ''));
}

(async () => {
  for (let i = 0; i < inputs.length; i++) {
    if (!fs.existsSync(inputs[i]) || fs.statSync(inputs[i]).size === 0) {
      console.log(`${inputs[i]}: missing, skipped`);
      continue;
    }
    try { await readGuide(inputs[i], i); }
    catch (e) { console.log(`${inputs[i]}: could not be read (${e.message}), skipped what was left of it`); }
  }
  fs.closeSync(chFd);
  fs.closeSync(prFd);

  const out = fs.createWriteStream(outFile);
  out.write('<?xml version="1.0" encoding="UTF-8"?>\n<tv generator-info-name="my-epg">\n');
  for (const part of ['channels', 'programmes']) {
    await new Promise((resolve, reject) => {
      const r = fs.createReadStream(path.join(tmp, part));
      r.on('error', reject).on('end', resolve);
      r.pipe(out, { end: false });
    });
  }
  out.end('</tv>\n');
  await new Promise(r => out.on('finish', r));
  fs.rmSync(tmp, { recursive: true, force: true });
  console.log(`Combined guide: ${owner.size} channels`);
})().catch(e => { console.error(e); process.exit(1); });
