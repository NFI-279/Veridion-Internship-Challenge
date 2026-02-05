import fs from 'fs';
import path from 'path';
import fetch from 'node-fetch';

const OUTPUT_DIR = './output/logos';
fs.mkdirSync(OUTPUT_DIR, { recursive: true });

function normalizeFilename(domain, isWeak, ext) {
  const safe = domain.replace(/\./g, '_');
  return `${safe}${isWeak ? '__weak' : ''}.${ext}`;
}

export async function downloadLogo({ url, domain, confidence, type }) {
  if (!url || type === 'svg') return null; // skip inline SVG

  try {
    const res = await fetch(url, { timeout: 10000 });
    if (!res.ok) return null;

    const buffer = Buffer.from(await res.arrayBuffer());

    const ext =
      url.endsWith('.svg') ? 'svg' :
      url.endsWith('.webp') ? 'webp' :
      url.endsWith('.jpg') || url.endsWith('.jpeg') ? 'jpg' :
      'png';

    const filename = normalizeFilename(domain, confidence < 70, ext);
    const filePath = path.join(OUTPUT_DIR, filename);
    fs.writeFileSync(filePath, buffer);

    return { filename, domain, confidence, weak: confidence < 70 };
  } catch (err) {
    console.error(`[Downloader] Failed: ${url} (${domain})`);
    return null;
  }
}