// Writes one of our pages as a folder that can be published as a private claude.ai page.
import fs from 'node:fs';
import path from 'node:path';
import { ROOT } from './home.mjs';

/** files: { 'name in the page': path on disk or a Buffer }. old: files of an earlier version that may go. */
export function writePage(dir, { name, title, about, data, main, files, head = '', old }) {
  const out = path.resolve(dir),
    index = path.join(out, 'index.html'),
    mark = `<script>window.${name} = `,
    all = [];
  if (
    fs.existsSync(out) &&
    fs.readdirSync(out).length &&
    !(fs.existsSync(index) && fs.readFileSync(index, 'utf8').includes(mark))
  )
    throw new Error(`${dir} already holds other files, name a new folder`);
  for (const w of ['Bold', 'Medium']) files[`Bricolage-${w}.ttf`] = path.join(ROOT, 'assets', 'fonts', `Bricolage-${w}.ttf`);
  for (const [as, from] of Object.entries(files)) {
    const to = path.join(out, as);
    fs.mkdirSync(path.dirname(to), { recursive: true });
    if (Buffer.isBuffer(from)) fs.writeFileSync(to, from);
    else if (path.resolve(from) !== to) fs.copyFileSync(from, to);
    all.push({ as, path: to });
  }
  if (old) for (const f of fs.readdirSync(out)) if (old.test(f) && !files[f]) fs.rmSync(path.join(out, f));
  fs.writeFileSync(
    index,
    `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><title>${title}</title>
<meta name="claude:search" content="${about}">
<meta name="viewport" content="width=device-width">
<style>@font-face{font-family:Bric;src:url(Bricolage-Bold.ttf);font-weight:700}@font-face{font-family:Bric;src:url(Bricolage-Medium.ttf);font-weight:500}body{margin:0}</style>${head}</head><body>
${mark}${JSON.stringify(data).replace(/</g, '\\u003c')};</script>
<script type="module">import main from './${main}'; await main();</script>
</body></html>
`,
  );
  return { ok: true, folder: out, files: [{ as: 'index.html', path: index }, ...all], capabilities: { comments: {} } };
}
