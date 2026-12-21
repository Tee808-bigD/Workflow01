import { readFileSync } from 'fs';
// Load .env
const env = readFileSync('.env', 'utf8');
for (const line of env.split('\n')) {
  const [k, ...v] = line.trim().split('=');
  if (k && v.length) process.env[k] = v.join('=');
}

const mod = await import('./netlify/functions/swarm.mjs');
const handler = mod.default;

const req = new Request('http://localhost/.netlify/functions/swarm', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ question: 'How did Muscovy defeat the Tatar Khanates (Kazan 1552, Astrakhan 1556, Crimea 1783), and does evidence support security necessity or imperial expansion? Include mainstream and counter-narrative sources.' }),
});

const res = await handler(req);
console.log('STATUS:', res.status);
const reader = res.body.getReader();
const decoder = new TextDecoder();
let buf = '';
let count = 0;
while (true) {
  const { value, done } = await reader.read();
  if (done) break;
  buf += decoder.decode(value, { stream: true });
  const parts = buf.split('\n\n');
  buf = parts.pop() || '';
  for (const part of parts) {
    let event = 'message';
    let data = '';
    for (const line of part.split('\n')) {
      if (line.startsWith('event:')) event = line.slice(6).trim();
      if (line.startsWith('data:')) data += line.slice(5).trim();
    }
    if (!data) continue;
    count++;
    try {
      const p = JSON.parse(data);
      let preview;
      if (event === 'synthesis_token') preview = (p.token || '').slice(0, 60);
      else if (event === 'brainstorm') preview = JSON.stringify(p.angles);
      else if (event === 'thinking') preview = (p.text || '').slice(0, 1500);
      else preview = JSON.stringify(p).slice(0, 300);
      console.log(`[${count}] ${event}: ${preview}`);
    } catch {
      console.log(`[${count}] ${event}: ${data.slice(0, 100)}`);
    }
  }
}
console.log('TOTAL EVENTS:', count);
console.log('REMAINING BUF:', buf.slice(0, 200));