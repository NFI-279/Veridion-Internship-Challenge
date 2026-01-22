import parquet from 'parquetjs-lite';
import path from 'path';
import { fetchRawHTML } from './fetcher.js';

let reader = await parquet.ParquetReader.openFile('../data/logos.snappy.parquet');
let cursor = reader.getCursor(['domain']);

let record = null;
while (record = await cursor.next()) {
  console.log(record);
  let link = "https://" + record.domain;
  await fetchRawHTML(link);
}

await reader.close();