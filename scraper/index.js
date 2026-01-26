import parquet from 'parquetjs-lite';
import { fetchHTML } from './fetcher.js';
import { parser } from './parser.js';

let reader = await parquet.ParquetReader.openFile('../data/logos.snappy.parquet');
let cursor = reader.getCursor(['domain']);

const batchSize = 10;
let batch = [];

let record = null;
while (record = await cursor.next()) {
  
  console.log(record);
  batch.push(record);

  if (batch.length === batchSize) {
    const results = await Promise.all(batch.map(r => fetchHTML("https://" + r.domain)));

    results.forEach((result, index) => {
      if (!result.success) return;

      const domain = batch[index].domain;
      const baseUrl = "https://" + domain;

      parser({ html: result.html, domain, baseUrl });
    });

    batch = []; // clear batch after processing
  }                                     
}


if (batch.length > 0) {
  const results = await Promise.all(batch.map(r => fetchHTML("https://" + r.domain)));

  results.forEach((result, index) => {
      if (!result.success) return;

      const domain = batch[index].domain;
      const baseUrl = "https://" + domain;

      parser({ html: result.html, domain, baseUrl });
    });
}

await reader.close();