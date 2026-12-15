import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';

const SITE = 'https://www.worshipwordvideo.org';
const host = 'www.worshipwordvideo.org';
const key = 'b2b960d2c713e3e71a89a4f6e34345d1';

const submitAll = process.argv.includes('--all');
const daysArgIdx = process.argv.indexOf('--days');
const daysWindow = daysArgIdx >= 0 && process.argv[daysArgIdx + 1]
  ? Math.max(0, Number(process.argv[daysArgIdx + 1]) || 0)
  : 0;

const allUrls = JSON.parse(await readFile(resolve(process.cwd(), 'public/seo-urls.json'), 'utf8'));

let urlList = allUrls;
if (!submitAll) {
  try {
    const manifest = JSON.parse(
      await readFile(resolve(process.cwd(), 'src/data/seoLastModified.json'), 'utf8'),
    );
    const cutoff = new Date();
    cutoff.setUTCHours(0, 0, 0, 0);
    cutoff.setUTCDate(cutoff.getUTCDate() - daysWindow);
    const cutoffIso = cutoff.toISOString().slice(0, 10);
    const validSet = new Set(allUrls);
    const changed = Object.entries(manifest)
      .filter(([, entry]) => typeof entry?.lastModified === 'string' && entry.lastModified >= cutoffIso)
      .map(([path]) => `${SITE}${path}`)
      .filter((url) => validSet.has(url));
    urlList = changed;
  } catch {
    urlList = allUrls;
  }
}

if (urlList.length === 0) {
  console.log('No newly modified URLs to submit to IndexNow (pass --all to force a full submission).');
  process.exit(0);
}

const response = await fetch('https://api.indexnow.org/IndexNow', {
  method: 'POST',
  headers: { 'content-type': 'application/json; charset=utf-8' },
  body: JSON.stringify({
    host,
    key,
    keyLocation: `https://${host}/indexnow-key.txt`,
    urlList,
  }),
});

if (!response.ok) {
  throw new Error(`IndexNow submission failed: ${response.status} ${await response.text()}`);
}

console.log(`Submitted ${urlList.length} ${submitAll ? 'total' : 'recently changed'} public URLs to IndexNow (${response.status}).`);
