// A tiny mail sink for sandbox runs, in place of Mailpit. It accepts every mail
// over SMTP, appends one JSON line {at, body} per message to a file, and
// answers the two Mailpit HTTP calls the browser flow test makes:
//   GET /api/v1/messages      newest first, with From, To and Subject
//   GET /api/v1/message/{ID}  the same plus Text and HTML
// Usage: node smtp-sink.mjs <file> [smtp-port] [http-port]   (1025 and 8025)
import { createServer } from 'node:net';
import { createServer as createHttpServer } from 'node:http';
import { appendFileSync } from 'node:fs';

const [file, smtpPort = '1025', httpPort = '8025'] = process.argv.slice(2);
if (!file) {
  console.error('usage: node smtp-sink.mjs <file> [smtp-port] [http-port]');
  process.exit(2);
}

// Undo quoted-printable soft line breaks and =XX escapes so links are readable.
const decode = (raw) =>
  raw
    .replace(/=\r\n/g, '')
    .replace(/=([0-9A-F]{2})/g, (_, hex) =>
      String.fromCharCode(parseInt(hex, 16)),
    );

const split = (raw) => {
  const at = raw.indexOf('\r\n\r\n');
  return at < 0 ? [raw, ''] : [raw.slice(0, at), raw.slice(at + 4)];
};
const headersOf = (block) =>
  Object.fromEntries(
    block
      .replace(/\r\n[ \t]+/g, ' ')
      .split('\r\n')
      .map((line) => [
        line.slice(0, line.indexOf(':')).toLowerCase(),
        line.slice(line.indexOf(':') + 1).trim(),
      ]),
  );
const addresses = (value = '') =>
  [
    ...value.matchAll(/(?:"?([^",<]*)"?\s*)?<([^>]+)>|([^\s,<>]+@[^\s,<>]+)/g),
  ].map((m) => ({ Name: (m[1] ?? '').trim(), Address: m[2] ?? m[3] }));
const content = (headers, body) =>
  /quoted-printable/i.test(headers['content-transfer-encoding'] ?? '')
    ? decode(body)
    : /base64/i.test(headers['content-transfer-encoding'] ?? '')
      ? Buffer.from(body, 'base64').toString('utf8')
      : body;

// The text and HTML bodies of a (possibly multipart) message.
function bodies(headers, body) {
  const type = headers['content-type'] ?? 'text/plain';
  const boundary = /boundary="?([^";]+)"?/i.exec(type)?.[1];
  if (boundary === undefined) {
    return /text\/html/i.test(type)
      ? { Text: '', HTML: content(headers, body) }
      : { Text: content(headers, body), HTML: '' };
  }
  const found = { Text: '', HTML: '' };
  for (const part of body.split(`--${boundary}`)) {
    const [block, inner] = split(part.replace(/^\r\n/, ''));
    const partHeaders = headersOf(block);
    const nested = bodies(partHeaders, inner);
    found.Text ||= nested.Text;
    found.HTML ||= nested.HTML;
  }
  return found;
}

function summarize(raw, id, at) {
  const [block, body] = split(raw);
  const headers = headersOf(block);
  return {
    ID: id,
    From: addresses(headers.from)[0] ?? { Name: '', Address: '' },
    To: addresses(headers.to),
    Subject: headers.subject ?? '',
    Created: new Date(at).toISOString(),
    Size: raw.length,
    ...bodies(headers, body),
  };
}

const messages = [];
const withoutBodies = ({ Text, HTML, ...summary }) => summary;

createHttpServer((request, response) => {
  const reply = (status, payload) => {
    response.writeHead(status, { 'content-type': 'application/json' });
    response.end(JSON.stringify(payload));
  };
  const { pathname } = new URL(request.url ?? '/', 'http://sink');
  const one = /^\/api\/v1\/message\/([^/]+)$/.exec(pathname);

  if (request.method === 'GET' && pathname === '/api/v1/messages') {
    const newest = [...messages].reverse().map(withoutBodies);
    reply(200, {
      total: messages.length,
      unread: messages.length,
      count: newest.length,
      messages_count: messages.length,
      start: 0,
      tags: [],
      messages: newest,
    });
  } else if (request.method === 'GET' && one) {
    const message = messages.find((m) => m.ID === one[1]);
    message ? reply(200, message) : reply(404, { Error: 'Not found' });
  } else {
    reply(404, { Error: 'Not found' });
  }
}).listen(Number(httpPort), '127.0.0.1');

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
        const raw = buffer.slice(0, end);
        const at = Date.now();
        appendFileSync(file, JSON.stringify({ at, body: decode(raw) }) + '\n');
        messages.push(summarize(raw, String(messages.length + 1), at));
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
}).listen(Number(smtpPort), '127.0.0.1');
