// Gives playlist channels that have no listings a guide match by name.
//
// Usage: node match-names.js <guide.xml> <playlist.m3u> [report.txt]
//
// For every playlist channel whose tvg-id is blank or has no programmes in
// the guide, the channel name is compared with the guide's display names
// (ignoring case, punctuation, "HD"/"SD", and tags like "(1080p)" or
// "[Geo-blocked]"). The channel's tvg-id is changed to the guide's id only
// when the match is unambiguous:
//   - exactly one guide channel with programmes has that name, and
//   - if the playlist id shows a country (e.g. ".uk"), the guide id shows
//     the same country (channels with a blank tvg-id can match any guide id).
// The playlist is rewritten in place; the report lists every match made.

const fs = require('fs');
const readline = require('readline');

const [guideFile, playlistFile, reportFile] = process.argv.slice(2);
if (!guideFile || !playlistFile) {
  console.error('Usage: node match-names.js <guide.xml> <playlist.m3u> [report.txt]');
  process.exit(1);
}

const unxml = s => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"')
  .replace(/&apos;/g, "'").replace(/&#(\d+);/g, (_, n) => String.fromCharCode(n)).replace(/&amp;/g, '&');

const norm = s => unxml(s)
  .replace(/[\(\[][^\)\]]*[\)\]]/g, ' ')     // (1080p), [Geo-blocked], (East)…
  .toLowerCase()
  .replace(/&/g, ' and ')
  .normalize('NFD').replace(/[̀-ͯ]/g, '')
  .replace(/[^a-z0-9]+/g, ' ')
  .replace(/\b(hd|sd|fhd|uhd|4k)\b/g, ' ')
  .replace(/\s+/g, '')
  .trim();

const countryOf = id => {
  const m = (id || '').match(/\.([a-z]{2})\d*(@|$)/i);  // .us, .uk, .us2 …
  return m ? m[1].toLowerCase().replace('gb', 'uk') : null;
};

async function main() {
  // 1. Read the guide: names of each channel, and which channels have programmes
  const names = new Map();   // id -> [display names]
  const hasProg = new Set();
  const rl = readline.createInterface({ input: fs.createReadStream(guideFile), crlfDelay: Infinity });
  for await (const line of rl) {
    if (line.includes('<channel ')) {
      const id = (line.match(/<channel\s[^>]*\bid="([^"]*)"/) || [])[1];
      if (!id) continue;
      const list = [...line.matchAll(/<display-name[^>]*>([^<]*)<\/display-name>/g)].map(m => m[1]);
      names.set(unxml(id), list);
    } else if (line.includes('<programme ')) {
      const id = (line.match(/\schannel="([^"]*)"/) || [])[1];
      if (id) hasProg.add(unxml(id));
    }
  }

  const byName = new Map(); // normalised name -> Set of guide ids (with programmes)
  for (const [id, list] of names) {
    if (!hasProg.has(id)) continue;
    for (const n of new Set(list.map(norm))) {
      if (!n) continue;
      if (!byName.has(n)) byName.set(n, new Set());
      byName.get(n).add(id);
    }
  }

  // 2. Go through the playlist
  const lines = fs.readFileSync(playlistFile, 'utf8').split(/\r?\n/);
  const report = [];
  let without = 0, matched = 0, ambiguous = 0;
  for (let i = 0; i < lines.length; i++) {
    const inf = lines[i];
    if (!inf.startsWith('#EXTINF')) continue;
    const id = (inf.match(/tvg-id="([^"]*)"/) || [])[1] || '';
    if (id && hasProg.has(id)) continue;
    without++;
    const title = inf.split(',').slice(1).join(',').trim();
    const tvgName = (inf.match(/tvg-name="([^"]*)"/) || [])[1] || '';
    let candidates = null;
    for (const n of [norm(title), norm(tvgName)]) {
      if (n && byName.has(n)) { candidates = [...byName.get(n)]; break; }
    }
    if (!candidates) continue;
    const myCountry = countryOf(id);
    if (myCountry) candidates = candidates.filter(g => countryOf(g) === myCountry);
    if (candidates.length !== 1) { if (candidates.length > 1) ambiguous++; continue; }
    const g = candidates[0];
    lines[i] = /tvg-id="[^"]*"/.test(inf)
      ? inf.replace(/tvg-id="[^"]*"/, `tvg-id="${g.replace(/"/g, '')}"`)
      : inf.replace(/^(#EXTINF:[^ ,]*)/, `$1 tvg-id="${g.replace(/"/g, '')}"`);
    matched++;
    report.push(`${title}\t${id || '(no id)'} -> ${g}`);
  }

  fs.writeFileSync(playlistFile, lines.join('\n'));
  if (reportFile) {
    fs.writeFileSync(reportFile, `# Channels given a guide by name match (${matched})\n# name\told tvg-id -> guide id\n` +
      report.sort((a, b) => a.localeCompare(b)).join('\n') + '\n');
  }
  console.log(`Playlist channels without listings: ${without}`);
  console.log(`Matched by name: ${matched}`);
  console.log(`Skipped because the name fits more than one guide channel: ${ambiguous}`);
}

main().catch(e => { console.error(e); process.exit(1); });
