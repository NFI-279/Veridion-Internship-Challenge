import * as cheerio from 'cheerio';
import { URL } from 'url';

function normalizeUrl(src, baseUrl) {
  try { return new URL(src, baseUrl).href; } 
  catch { return null; }
}

function extractFromSrcset(srcset, baseUrl) {
  if (!srcset) return null;
  const first = srcset
    .split(',')
    .map(part => part.trim().split(' ')[0])
    .filter(Boolean)[0];
  return first ? normalizeUrl(first, baseUrl) : null;
}

function scoreCandidate(c, domain) {
  let score = 0;
  const d = domain.split('.')[0].toLowerCase();

  if (c.type === 'icon') score += 30;
  if (c.type === 'svg') score += 10;
  if (c.type === 'meta') score += 20;
  if (c.type === 'img') score += 10;

  if (c.src && /logo|brand/i.test(c.src)) score += 25;
  if (c.src && /favicon/i.test(c.src)) score += 15;
  if (c.alt && c.alt.toLowerCase().includes(d)) score += 20;
  if (c.className && /logo|brand/i.test(c.className)) score += 15;

  if (c.width && c.height) {
    if (c.width >= 50 && c.width <= 400) score += 10;
    if (c.height >= 20 && c.height <= 200) score += 10;
  }

  return Math.min(score, 100);
}

export function parser({ html, domain, baseUrl }) {
  const $ = cheerio.load(html);
  const candidates = [];

  // IMG tags
  $('img').each((_, el) => {
    const src = normalizeUrl($(el).attr('src'), baseUrl) || extractFromSrcset($(el).attr('srcset'), baseUrl);
    if (!src) return;
    candidates.push({
      type: 'img',
      src,
      alt: $(el).attr('alt') || '',
      className: $(el).attr('class') || '',
      width: Number($(el).attr('width')) || null,
      height: Number($(el).attr('height')) || null
    });
  });

  // Link icons/favicons
  $('link[rel~="icon"]').each((_, el) => {
    const src = normalizeUrl($(el).attr('href'), baseUrl);
    if (!src) return;
    candidates.push({ type: 'icon', src });
  });

  $('link[rel~="apple-touch-icon"]').each((_, el) => {
    const src = normalizeUrl($(el).attr('href'), baseUrl);
    if (!src) return;
    candidates.push({ type: 'icon', src });
  });

  // Meta-based images
  $('meta[property="og:image"], meta[name="twitter:image"], meta[name="msapplication-TileImage"]').each((_, el) => {
    const src = normalizeUrl($(el).attr('content'), baseUrl);
    if (!src) return;
    candidates.push({ type: 'meta', src });
  });

  $('link[rel="mask-icon"]').each((_, el) => {
    const src = normalizeUrl($(el).attr('href'), baseUrl);
    if (!src) return;
    candidates.push({ type: 'icon', src });
  });

  const fallbackFavicon = normalizeUrl('/favicon.ico', baseUrl);
  if (fallbackFavicon) {
    candidates.push({ type: 'icon', src: fallbackFavicon });
  }

  // Inline SVG placeholders (skip download)
  // and only if we have no concrete URL candidates.
  if (!candidates.length && $('svg').length > 0) {
    candidates.push({ type: 'svg', src: `${baseUrl}#inline-svg` });
  }

  // Score and pick best candidate
  const scored = candidates
    .map(c => ({ ...c, score: scoreCandidate(c, domain) }))
    .filter(c => c.score >= 40)
    .sort((a, b) => b.score - a.score);

  if (!scored.length) return null;

  const best = scored[0];
  return {
    domain,
    url: best.src,
    confidence: best.score,
    weak: best.score < 70,
    type: best.type
  };
}