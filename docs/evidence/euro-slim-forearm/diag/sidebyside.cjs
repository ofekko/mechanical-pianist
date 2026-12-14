// node sidebyside.cjs <dir> <name> : robot | before (main) | after, three 960x540 panels with captions
const sharp = require('sharp');
const [dir, name, outDir = dir, kinds = 'robot-' + name + ',before-' + name + '-high,after-' + name + '-high', labels = 'Robot,Before (main afbf0df),After (this PR)'] = process.argv.slice(2);
(async () => {
  const files = kinds.split(','), caps = labels.split(',');
  const panels = [];
  for (let i = 0; i < files.length; i++) {
    const svg = Buffer.from('<svg width="960" height="540"><rect x="0" y="0" width="960" height="30" fill="#000" fill-opacity="0.55"/><text x="12" y="21" font-family="sans-serif" font-size="18" fill="#fff">' + caps[i] + '</text></svg>');
    panels.push({ input: await sharp(dir + '/' + files[i] + '.jpg').composite([{ input: svg }]).toBuffer(), left: i * 960, top: 0 });
  }
  await sharp({ create: { width: 960 * files.length, height: 540, channels: 3, background: '#000' } }).composite(panels).jpeg({ quality: 88 }).toFile(outDir + '/' + name + '-robot-before-after.jpg');
})();
