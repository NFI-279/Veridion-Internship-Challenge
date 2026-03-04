// Handles all image fetching and conversion to PNG & is called by index.js for each logo candidate found by parser.js

import fs from 'fs';
import path from 'path';
import fetch from 'node-fetch';
import sharp from 'sharp';

const OUTPUT_DIR = './output/logos';
fs.mkdirSync(OUTPUT_DIR, { recursive: true });

function normalizeFilename(domain, isWeak) {
  const safe = domain.replace(/\./g, '_');
  return `${safe}${isWeak ? '__weak' : ''}.png`;
}

// Check magic bytes to confirm the buffer is an image and not an HTML error page
function looksLikeImage(buffer) {
  if (buffer.length < 4) return false;
  if (buffer[0] === 0x89 && buffer[1] === 0x50) return true; // PNG
  if (buffer[0] === 0xFF && buffer[1] === 0xD8) return true; // JPEG
  if (buffer[0] === 0x47 && buffer[1] === 0x49) return true; // GIF
  if (buffer[0] === 0x52 && buffer[1] === 0x49) return true; // WEBP
  if (buffer[0] === 0x00 && buffer[1] === 0x00 && buffer[2] === 0x01) return true; // ICO
  const start = buffer.slice(0, 128).toString('utf8').trimStart();
  if (start.includes('<svg') || start.includes('<?xml')) return true;
  return false;
}

async function convertWithSharp(buffer, filePath) {
  try { await sharp(buffer).png().toFile(filePath); return true; } catch (_) {}
  try { await sharp(buffer, { failOnError: false }).png().toFile(filePath); return true; } catch (_) {}
  try {
    const str = buffer.slice(0, 128).toString('utf8').trimStart();
    if (str.includes('<svg') || str.includes('<?xml')) {
      await sharp(buffer, { density: 150, failOnError: false }).png().toFile(filePath);
      return true;
    }
  } catch (_) {}
  // If it's already a valid PNG we write it directly rather than re-encoding
  if (buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4E && buffer[3] === 0x47) {
    try { fs.writeFileSync(filePath, buffer); return true; } catch (_) {}
  }
  try { await sharp(buffer, { failOnError: false }).toFormat('png').toFile(filePath); return true; } catch (_) {}
  try {
    await sharp(buffer, { failOnError: false })
      .resize(128, 128, { fit: 'inside', withoutEnlargement: true })
      .png().toFile(filePath);
    return true;
  } catch (_) {}
  return false;
}

async function fetchBuffer(url, domain, timeoutMs = 10000) {
  const controller = new AbortController();
  const tid = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
        'Accept': 'image/avif,image/webp,image/apng,image/svg+xml,image/*,*/*;q=0.8',
        'Referer': domain ? `https://${domain}/` : undefined
      }
    });
    clearTimeout(tid);
    if (!res.ok) return null;
    const ct = res.headers.get('content-type') || '';
    if (ct.includes('text/html')) return null;
    return Buffer.from(await res.arrayBuffer());
  } catch (_) {
    clearTimeout(tid);
    return null;
  }
}

async function saveBuffer(buffer, domain, confidence, skipSizeCheck = false) {
  if (!buffer) return null;
  if (!looksLikeImage(buffer)) return null;
  if (!skipSizeCheck && buffer.length < 200) return null;
  if (buffer.length < 50) return null;

  const isWeak = confidence < 70;
  const baseName = normalizeFilename(domain, isWeak);
  const filePath = path.join(OUTPUT_DIR, baseName);
  if (fs.existsSync(filePath)) return null;

  const ok = await convertWithSharp(buffer, filePath);
  if (!ok) return null;
  return { filename: baseName, domain, confidence, weak: isWeak };
}

export async function downloadLogo({ url, domain, confidence, type }) {
  if (!url) return null;
  if (type === 'svg' && url.includes('#inline-svg')) return null;
  const buffer = await fetchBuffer(url, domain);
  return saveBuffer(buffer, domain, confidence);
}

export async function downloadFaviconDirect(domain) {
  const urls = [
    `https://${domain}/favicon.ico`,
    `https://${domain}/favicon.png`,
    `https://${domain}/apple-touch-icon.png`,
    `https://${domain}/apple-touch-icon-precomposed.png`,
    `https://www.${domain}/favicon.ico`,
  ];
  for (const url of urls) {
    const buffer = await fetchBuffer(url, domain, 8000);
    const dl = await saveBuffer(buffer, domain, 30);
    if (dl) return dl;
  }
  return null;
}

export async function downloadFromExternalServices(domain) {
  // Clearbit returns a ~43 byte placeholder GIF for unknown domains so we skip small responses
  const clearbit = await fetchBuffer(`https://logo.clearbit.com/${domain}`, domain);
  if (clearbit && clearbit.length > 200) {
    const dl = await saveBuffer(clearbit, domain, 60);
    if (dl) return dl;
  }

  // Google's favicon service ; skipSizeCheck because valid favicons can be small
  const google = await fetchBuffer(`https://www.google.com/s2/favicons?domain=${domain}&sz=256`, domain);
  if (google) {
    const dl = await saveBuffer(google, domain, 40, true);
    if (dl) return dl;
  }

  const gstatic = await fetchBuffer(
    `https://t1.gstatic.com/faviconV2?client=SOCIAL&type=FAVICON&fallback_opts=TYPE,SIZE,URL&url=https://${domain}&size=128`,
    domain
  );
  if (gstatic) {
    const dl = await saveBuffer(gstatic, domain, 40, true);
    if (dl) return dl;
  }

  const ddg = await fetchBuffer(`https://icons.duckduckgo.com/ip3/${domain}.ico`, domain);
  if (ddg && ddg.length > 100) {
    const dl = await saveBuffer(ddg, domain, 35, true);
    if (dl) return dl;
  }

  const favicone = await fetchBuffer(`https://favicone.com/${domain}?s=128`, domain);
  if (favicone && favicone.length > 100) {
    const dl = await saveBuffer(favicone, domain, 30, true);
    if (dl) return dl;
  }

  return null;
}