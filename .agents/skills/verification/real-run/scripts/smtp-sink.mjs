// A tiny SMTP server for sandbox runs: accepts every mail and appends one
// JSON line {at, body} per message to a file. Usage: node smtp-sink.mjs <file> [port]
import { createServer } from 'node:net';
import { appendFileSync } from 'node:fs';

const [file, port = '1025'] = process.argv.slice(2);
if (!file) {
  console.error('usage: node smtp-sink.mjs <file> [port]');
  process.exit(2);
}

// Undo quoted-printable soft line breaks and =XX escapes so links are readable.
const decode = (raw) =>
  raw
    .replace(/=\r\n/g, '')
    .replace(/=([0-9A-F]{2})/g, (_, hex) =>
      String.fromCharCode(parseInt(hex, 16)),
    );

createServer((socket) => {
  let buffer = '';
  let inData = false;
  socket.on('error', () => {});
  socket.write('220 sink ESMTP\r\n');
  socket.on('data', (chunk) => {
    buffer += chunk.toString('latin1');
    for (;;) {
      if (inData) {
        const end = buffer.indexOf('\r\n.\r\n');
        if (end < 0) return;
        appendFileSync(
          file,
          JSON.stringify({
            at: Date.now(),
            body: decode(buffer.slice(0, end)),
          }) + '\n',
        );
        buffer = buffer.slice(end + 5);
        inData = false;
        socket.write('250 queued\r\n');
        continue;
      }
      const eol = buffer.indexOf('\r\n');
      if (eol < 0) return;
      const command = buffer.slice(0, 4).toUpperCase();
      buffer = buffer.slice(eol + 2);
      if (command === 'DATA') {
        inData = true;
        socket.write('354 go\r\n');
      } else if (command === 'QUIT') {
        socket.end('221 bye\r\n');
      } else {
        socket.write('250 ok\r\n');
      }
    }
  });
}).listen(Number(port), '127.0.0.1');
