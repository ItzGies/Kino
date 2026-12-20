#!/usr/bin/env node
'use strict';
// a stand-in thumb.js: argv = [starts file, '--serve' | args]. --serve answers 'ok' with 8 bytes, others with an error; each
// start adds a byte to the starts file (the helper gets only the proxy env, so the path comes as an argument)
require('fs').appendFileSync(process.argv[2], 'x');
if (process.argv[3] !== '--serve') { process.stdout.write(Buffer.alloc(8, 7)); process.exit(0); }
let buf = ''; process.stdin.setEncoding('utf8');
process.stdin.on('data', (c) => { buf += c; let i; while ((i = buf.indexOf('\n')) >= 0) { const m = JSON.parse(buf.slice(0, i)); buf = buf.slice(i + 1);
  setTimeout(() => { if (m.args[0] === 'ok') process.stdout.write(Buffer.concat([Buffer.from(JSON.stringify({ n: m.n, bytes: 8 }) + '\n'), Buffer.alloc(8, m.n)])); else process.stdout.write(JSON.stringify({ n: m.n, error: 'no picture' }) + '\n'); }, 20 * (3 - m.n % 3)); } });
process.stdin.on('end', () => process.exit(0));
