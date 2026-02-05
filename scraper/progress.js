export function createProgress(total) {
  let done = 0;
  const start = Date.now();

  return {
    tick() {
      done++;
      const elapsed = (Date.now() - start) / 1000;
      const rate = done / elapsed;
      const eta = ((total - done) / rate).toFixed(1);

      process.stdout.write(
        `\r${done}/${total} (${((done / total) * 100).toFixed(
          1
        )}%) ETA ${eta}s`
      );
    }
  };
}