// Adds extra playlists (e.g. Roku) to the end of your playlist.
//
// Usage: node merge-playlists.js <base.m3u> <output.m3u> <Label=file.m3u>...
//
// Each extra channel goes into a group named "<Label>: <its own group>",
// e.g. "Roku: Sports", so it stays separate from the main channels.
// Channels whose stream address is already in the playlist are skipped, and
// tvg-ids listed in exclude.txt (next to this script) are left out too.

const fs = require('fs');
const path = require('path');

const [baseFile, outFile, ...extras] = process.argv.slice(2);
if (!baseFile || !outFile) {
  console.error('Usage: node merge-playlists.js <base.m3u> <output.m3u> <Label=file.m3u>...');
  process.exit(1);
}

const exclude = new Set();
const excludeFile = path.join(__dirname, 'exclude.txt');
if (fs.existsSync(excludeFile)) {
  for (const line of fs.readFileSync(excludeFile, 'utf8').split(/\r?\n/)) {
    const id = line.trim();
    if (id && !id.startsWith('#')) exclude.add(id);
  }
}

// Split a playlist into its header and channel entries (each a list of lines)
function parse(text) {
  const lines = text.split(/\r?\n/);
  const header = lines[0] && lines[0].startsWith('#EXTM3U') ? lines.shift() : '#EXTM3U';
  const entries = [];
  let block = null;
  for (const line of lines) {
    if (line.startsWith('#EXTINF')) block = [line];
    else if (block) {
      block.push(line);
      if (line.trim() && !line.startsWith('#')) { entries.push(block); block = null; }
    }
  }
  return { header, entries };
}

const base = parse(fs.readFileSync(baseFile, 'utf8'));
const seen = new Set(base.entries.map(b => b[b.length - 1].trim()));
const out = [base.header];
for (const b of base.entries) out.push(...b);

for (const arg of extras) {
  const i = arg.indexOf('=');
  const label = arg.slice(0, i), file = arg.slice(i + 1);
  if (!fs.existsSync(file)) { console.log(`${label}: not downloaded, skipped`); continue; }
  let added = 0, dupes = 0, excluded = 0;
  for (const b of parse(fs.readFileSync(file, 'utf8')).entries) {
    const url = b[b.length - 1].trim();
    const id = (b[0].match(/tvg-id="([^"]*)"/) || [])[1] || '';
    if (exclude.has(id)) { excluded++; continue; }
    if (seen.has(url)) { dupes++; continue; }
    seen.add(url);
    const own = (b[0].match(/group-title="([^"]*)"/) || [])[1];
    const group = own ? `${label}: ${own}` : label;
    b[0] = /group-title="[^"]*"/.test(b[0])
      ? b[0].replace(/group-title="[^"]*"/, `group-title="${group}"`)
      : b[0].replace(/^(#EXTINF:[^ ,]*)/, `$1 group-title="${group}"`);
    out.push(...b);
    added++;
  }
  console.log(`${label}: added ${added}, already in playlist ${dupes}, excluded ${excluded}`);
}

fs.writeFileSync(outFile, out.join('\n') + '\n');
