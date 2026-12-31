// Ends this process when the one that started it is gone: the other end of stdin closes then.
process.stdin
  .resume()
  .on('end', () => process.exit(1))
  .unref();
