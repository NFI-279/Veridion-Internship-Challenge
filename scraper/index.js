// Reads domains from the parquet file and runs four passes to maximize logo coverage before exporting results to JSON and CSV.

import parquet from 'parquetjs-lite';
import { fetchHTML } from './fetcher.js';
import { parser } from './parser.js';
import { downloadLogo, downloadFaviconDirect, downloadFromExternalServices } from './downloader.js';
import fs from 'fs';
import path from 'path';
import { createObjectCsvWriter } from 'csv-writer';
import puppeteer from 'puppeteer';

const BATCH_SIZE = 30;
const CONF_THRESHOLD = 25;
const FETCH_CONCURRENCY = 10;
const DOWNLOAD_CONCURRENCY = 5;
const FAVICON_CONCURRENCY = 20;
const EXTERNAL_CONCURRENCY = 15;
const PUPPETEER_CONCURRENCY = 3;

const OUTPUT_JSON = './output/logos_metadata.json';
const OUTPUT_CSV  = './output/logos_metadata.csv';

fs.mkdirSync(path.dirname(OUTPUT_JSON), { recursive: true });

const reader = await parquet.ParquetReader.openFile('../data/logos.snappy.parquet');
const cursor = reader.getCursor(['domain']);
const total = getTotalRows(reader);

let batch = [], completed = 0;
const startTime = Date.now();
const metadata = [];
const successDomains = new Set();

function logProgress() {
  const elapsed = (Date.now() - startTime) / 1000;
  const speed = completed / elapsed;
  const percent = total ? ((completed / total) * 100).toFixed(1) : '?';
  const eta = total && speed > 0 ? Math.round((total - completed) / speed) : '?';
  process.stdout.write(
    `\rProgress: ${completed}/${total ?? '?'} (${percent}%) | Speed: ${speed.toFixed(2)} sites/s | ETA: ${eta}s`
  );
}

async function processBatch(batchItems) {
  const fetchTasks = batchItems.map(record => () => fetchHTML(`https://${record.domain}`));
  const results = await runWithConcurrency(fetchTasks, FETCH_CONCURRENCY);

  const downloadTasks = [];
  for (let i = 0; i < results.length; i++) {
    completed++;
    const result = results[i];
    const domain = batchItems[i].domain;

    if (result.success) {
      const parsed = parser({ html: result.html, domain, baseUrl: result.finalUrl || `https://${domain}` });
      if (parsed && parsed.confidence >= CONF_THRESHOLD) {
        downloadTasks.push(async () => {
          const dl = await downloadLogo(parsed);
          if (dl) successDomains.add(domain);
          return dl;
        });
      }
    }
    logProgress();
  }

  const downloads = await runWithConcurrency(downloadTasks, DOWNLOAD_CONCURRENCY);
  downloads.forEach(d => { if (d) metadata.push(d); });
}

function getTotalRows(readerInstance) {
  const meta = readerInstance?.metadata;
  if (typeof meta?.num_rows === 'number') return meta.num_rows;
  const rowGroups = meta?.row_groups;
  if (!Array.isArray(rowGroups)) return null;
  return rowGroups.reduce((sum, g) => sum + (g.num_rows || 0), 0) || null;
}

async function runWithConcurrency(tasks, limit) {
  const results = [];
  let index = 0;
  async function worker() {
    while (index < tasks.length) {
      const current = index++;
      results[current] = await tasks[current]();
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, tasks.length) }, () => worker()));
  return results;
}

// Pass 1 : fetch each site's HTML and extract a logo URL from the page
console.log('[Pass 1] Fetching and parsing HTML...');
const allDomains = [];
let record;
while ((record = await cursor.next())) {
  allDomains.push(record.domain);
  batch.push(record);
  if (batch.length >= BATCH_SIZE) {
    await processBatch(batch);
    batch = [];
  }
}
if (batch.length) await processBatch(batch);
await reader.close();
console.log(`\n[Pass 1 done] ${successDomains.size}/${allDomains.length} domains`);

// Pass 2 : for sites that failed we're going to try common favicon paths directly
let failedDomains = allDomains.filter(d => !successDomains.has(d));
console.log(`[Pass 2] Direct favicon for ${failedDomains.length} domains...`);
let p2done = 0, p2found = 0;
await runWithConcurrency(failedDomains.map(domain => async () => {
  const dl = await downloadFaviconDirect(domain);
  p2done++;
  if (p2done % 200 === 0 || p2done === failedDomains.length)
    process.stdout.write(`\r[Pass 2] ${p2done}/${failedDomains.length} | found: ${p2found}`);
  if (dl) { p2found++; metadata.push(dl); successDomains.add(domain); }
}), FAVICON_CONCURRENCY);
console.log(`\n[Pass 2 done] +${p2found}. Total: ${successDomains.size}/${allDomains.length}`);

// Pass 3 : query external services (Clearbit, Google, DuckDuckGo) that have pre-indexed favicons and logos
failedDomains = allDomains.filter(d => !successDomains.has(d));
console.log(`[Pass 3] External services for ${failedDomains.length} domains...`);
let p3done = 0, p3found = 0;
await runWithConcurrency(failedDomains.map(domain => async () => {
  const dl = await downloadFromExternalServices(domain);
  p3done++;
  if (p3done % 200 === 0 || p3done === failedDomains.length)
    process.stdout.write(`\r[Pass 3] ${p3done}/${failedDomains.length} | found: ${p3found}`);
  if (dl) { p3found++; metadata.push(dl); successDomains.add(domain); }
}), EXTERNAL_CONCURRENCY);
console.log(`\n[Pass 3 done] +${p3found}. Total: ${successDomains.size}/${allDomains.length}`);

// Pass 4 : headless browser for whatever remains — renders JavaScript so we can find logos that only appear after the page has loaded
failedDomains = allDomains.filter(d => !successDomains.has(d));
console.log(`[Pass 4] Puppeteer for ${failedDomains.length} remaining domains...`);

async function scrapeWithPuppeteer(browser, domain) {
  let page = null;
  try {
    page = await browser.newPage();
    await page.setUserAgent('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36');
    await page.setViewport({ width: 1280, height: 800 });

    // Skip fonts, media, stylesheets because I only care about the DOM and images
    await page.setRequestInterception(true);
    page.on('request', req => {
      if (['font', 'media', 'stylesheet'].includes(req.resourceType())) req.abort();
      else req.continue();
    });

    await page.goto(`https://${domain}`, { waitUntil: 'domcontentloaded', timeout: 15000 });
    await new Promise(r => setTimeout(r, 1500));

    const logoUrl = await page.evaluate((domain) => {
      const d = domain.split('.')[0].toLowerCase();

      function score(src, alt, cls) {
        if (!src || src.startsWith('data:')) return -1;
        let s = 0;
        if (/logo|brand/i.test(src)) s += 30;
        if (/logo|brand/i.test(cls)) s += 20;
        if (alt && alt.toLowerCase().includes(d)) s += 20;
        if (/favicon/i.test(src)) s += 10;
        return s;
      }

      let best = null, bestScore = -1;

      for (const img of document.querySelectorAll('img')) {
        const src = img.src || img.getAttribute('data-src') || img.getAttribute('data-lazy-src');
        const s = score(src, img.alt || '', img.className || '');
        if (s > bestScore) { bestScore = s; best = src; }
      }

      for (const link of document.querySelectorAll('link[rel*="icon"]')) {
        const src = link.href;
        if (!src) continue;
        const s = score(src, '', '') + 15;
        if (s > bestScore) { bestScore = s; best = src; }
      }

      // Last chance - grab whatever image is in the header/nav area
      if (!best) {
        const headerImg = document.querySelector('header img, nav img, .header img, .navbar img, #header img');
        if (headerImg && headerImg.src && !headerImg.src.startsWith('data:')) best = headerImg.src;
      }

      return best;
    }, domain);

    if (!logoUrl) return null;
    return await downloadLogo({ url: logoUrl, domain, confidence: 40, type: 'img' });
  } catch (_) {
    return null;
  } finally {
    if (page) await page.close().catch(() => {});
  }
}

let p4done = 0, p4found = 0;
if (failedDomains.length > 0) {
  const browser = await puppeteer.launch({
    headless: 'new',
    args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage', '--disable-gpu']
  });

  await runWithConcurrency(failedDomains.map(domain => async () => {
    const dl = await scrapeWithPuppeteer(browser, domain);
    p4done++;
    if (p4done % 50 === 0 || p4done === failedDomains.length)
      process.stdout.write(`\r[Pass 4] ${p4done}/${failedDomains.length} | found: ${p4found}`);
    if (dl) { p4found++; metadata.push(dl); successDomains.add(domain); }
  }), PUPPETEER_CONCURRENCY);

  await browser.close();
}
console.log(`\n[Pass 4 done] +${p4found}. Total: ${successDomains.size}/${allDomains.length}`);

const coverage = ((successDomains.size / allDomains.length) * 100).toFixed(1);
console.log(`\n========================================`);
console.log(`FINAL: ${successDomains.size}/${allDomains.length} (${coverage}%)`);
console.log(`========================================`);

fs.writeFileSync(OUTPUT_JSON, JSON.stringify(metadata, null, 2));
const csvWriter = createObjectCsvWriter({
  path: OUTPUT_CSV,
  header: [
    { id: 'domain',     title: 'domain' },
    { id: 'filename',   title: 'file' },
    { id: 'confidence', title: 'confidence' },
    { id: 'weak',       title: 'weak' }
  ]
});
await csvWriter.writeRecords(metadata);
console.log('Metadata exported to JSON & CSV');
process.exit(0);