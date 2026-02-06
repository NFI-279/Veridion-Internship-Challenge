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

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 10000);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: {
        'User-Agent': 'Mozilla/5.0 (compatible; VeridionInternshipBot/1.0)'
      }
    });
    if (!res.ok) return null;

    const buffer = Buffer.from(await res.arrayBuffer());
    const contentType = res.headers.get('content-type') || '';

    const ext =
     resolveExtensionFromContentType(contentType) ||
      resolveExtensionFromUrl(url) ||
      'png';
    
    const filename = normalizeFilename(domain, confidence < 70, ext);
    const filePath = path.join(OUTPUT_DIR, filename);
    fs.writeFileSync(filePath, buffer);

    return { filename, domain, confidence, weak: confidence < 70 };
  } catch (err) {
    console.error(`[Downloader] Failed: ${url} (${domain})`);
    return null;
  } finally{
    clearTimeout(timeoutId);
  }
}

function resolveExtensionFromUrl(rawUrl) {
  try {
    const pathname = new URL(rawUrl).pathname.toLowerCase();
    if (pathname.endsWith('.svg')) return 'svg';
    if (pathname.endsWith('.webp')) return 'webp';
    if (pathname.endsWith('.jpg') || pathname.endsWith('.jpeg')) return 'jpg';
    if (pathname.endsWith('.png')) return 'png';
  } catch (err) {
    return null;
  }
  return null;
}

function resolveExtensionFromContentType(contentType) {
  if (contentType.includes('image/svg+xml')) return 'svg';
  if (contentType.includes('image/webp')) return 'webp';
  if (contentType.includes('image/jpeg') || contentType.includes('image/jpg')) return 'jpg';
  if (contentType.includes('image/png')) return 'png';
  if (contentType.includes('image/x-icon') || contentType.includes('image/vnd.microsoft.icon')) {
    return 'ico';
  }
  return null;
}