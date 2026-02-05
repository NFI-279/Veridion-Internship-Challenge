import parquet from 'parquetjs-lite';
import { fetchHTML } from './fetcher.js';
import { parser } from './parser.js';
import { downloadLogo } from './downloader.js';
import fs from 'fs';
import path from 'path';
import { createObjectCsvWriter } from 'csv-writer';

const BATCH_SIZE = 30;
const CONF_THRESHOLD = 40;
const DOWNLOAD_CONCURRENCY = 5;

const OUTPUT_JSON = './output/logos_metadata.json';
const OUTPUT_CSV = './output/logos_metadata.csv';
fs.mkdirSync(path.dirname(OUTPUT_JSON), { recursive: true });

const reader = await parquet.ParquetReader.openFile('../data/logos.snappy.parquet');
const cursor = reader.getCursor(['domain']);

// Count total for progress
let total = 0, record;
while (record = await cursor.next()) total++;
await reader.close();

// Reopen for processing
const reader2 = await parquet.ParquetReader.openFile('../data/logos.snappy.parquet');
const cursor2 = reader2.getCursor(['domain']);

let batch = [], completed = 0;
const startTime = Date.now();
const metadata = [];

function logProgress() {
  const elapsed = (Date.now() - startTime) / 1000;
  const speed = completed / elapsed;
  const percent = ((completed / total) * 100).toFixed(1);
  const remaining = total - completed;
  const eta = speed > 0 ? Math.round(remaining / speed) : 0;
  process.stdout.write(
    `\rProgress: ${completed}/${total} (${percent}%) | Speed: ${speed.toFixed(2)} sites/s | ETA: ${eta}s`
  );
}

async function processBatch(batch) {
  const results = await Promise.all(batch.map(r => fetchHTML(`https://${r.domain}`)));
  const downloadTasks = [];

  for (let i = 0; i < results.length; i++) {
    completed++;
    const result = results[i];
    const domain = batch[i].domain;

    if (result.success) {
      const parsed = parser({ html: result.html, domain, baseUrl: `https://${domain}` });
      if (parsed && parsed.confidence >= CONF_THRESHOLD) {
        downloadTasks.push(() => downloadLogo(parsed));
      }
    }

    logProgress();
  }

  const downloads = await runWithConcurrency(downloadTasks, DOWNLOAD_CONCURRENCY);
  downloads.forEach(d => { if (d) metadata.push(d); });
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

  const workers = Array.from(
    { length: Math.min(limit, tasks.length) },
    () => worker()
  );
  await Promise.all(workers);
  return results;
}

while (record = await cursor2.next()) {
  batch.push(record);
  if (batch.length >= BATCH_SIZE) {
    await processBatch(batch);
    batch = [];
  }
}

// leftover
if (batch.length) await processBatch(batch);
await reader2.close();
console.log('\nDone.');

// Exporting metadata
fs.writeFileSync(OUTPUT_JSON, JSON.stringify(metadata, null, 2));

const csvWriter = createObjectCsvWriter({
  path: OUTPUT_CSV,
  header: [
    { id: 'domain', title: 'domain' },
    { id: 'filename', title: 'file' },
    { id: 'confidence', title: 'confidence' },
    { id: 'weak', title: 'weak' }
  ]
});
await csvWriter.writeRecords(metadata);

console.log(`Metadata exported to JSON & CSV`);