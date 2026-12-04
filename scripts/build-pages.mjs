import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const publicDir = path.join(root, 'public');
const docsDir = path.join(root, 'docs');

rmSync(docsDir, { recursive: true, force: true });
mkdirSync(docsDir, { recursive: true });
cpSync(publicDir, docsDir, { recursive: true });

function walk(dir) {
  const entries = [];
  for (const name of readdirSync(dir)) {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) entries.push(...walk(full));
    else entries.push(full);
  }
  return entries;
}

const assetPattern = /(["'`])\/(pieces|icons|boards|sounds|data|bots)\//g;
for (const file of walk(docsDir)) {
  const ext = path.extname(file).toLowerCase();
  if (!['.html', '.js', '.css', '.webmanifest', '.json'].includes(ext)) continue;
  let text = readFileSync(file, 'utf8');
  if (ext === '.css') {
    text = text.replace(/url\('\/(boards|icons|pieces|sounds|data)\//g, "url('../$1/");
  }
  if (ext === '.js' || ext === '.html') {
    text = text.replace(assetPattern, '$1$2/');
  }
  if (ext === '.html') {
    text = text
      .replace(/href="\/(css|icons|pieces|manifest)/g, 'href="$1')
      .replace(/src="\/(js|icons|pieces)/g, 'src="$1');
  }
  if (file.endsWith('index.html')) {
    text = text.replace(
      '<script type="module" src="js/app.js"></script>',
      '<script>window.GAMBIT_STATIC = true;</script>\n    <script type="module" src="js/app.js"></script>',
    );
  }
  if (file.endsWith('manifest.webmanifest')) {
    try {
      const manifest = JSON.parse(text);
      manifest.start_url = './';
      manifest.scope = './';
      if (Array.isArray(manifest.icons)) {
        for (const icon of manifest.icons) {
          if (typeof icon.src === 'string' && icon.src.startsWith('/')) icon.src = icon.src.slice(1);
        }
      }
      text = JSON.stringify(manifest, null, 2) + '\n';
    } catch {
      /* leave it */
    }
  }
  writeFileSync(file, text);
}

writeFileSync(path.join(docsDir, '.nojekyll'), '');
console.log('Built GitHub Pages app in docs/');
