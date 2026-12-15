'use strict';
const { test } = require('node:test');
const assert = require('node:assert');
const { spawn } = require('node:child_process');
const path = require('node:path');
const { TOOLS, handle } = require('../index.js');

const call = (name, args) => {
  const r = handle({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } });
  assert.strictEqual(r.result.isError, false, JSON.stringify(r));
  return r.result.structuredContent;
};

const docs = [
  { id: 'shipping', title: 'Shipping policy', text: 'Standard shipping takes three to five business days. Express shipping arrives within two business days. Orders placed before noon ship the same day.' },
  { id: 'returns', title: 'Returns policy', text: 'You can return unused items within thirty days for a full refund. Refunds are issued to the original payment method within seven days.' },
];

test('tools/list exposes six documented read-only tools', () => {
  const r = handle({ jsonrpc: '2.0', id: 1, method: 'tools/list' });
  assert.strictEqual(r.result.tools.length, 6);
  assert.strictEqual(TOOLS.length, 6);
  for (const t of r.result.tools) {
    assert.ok(t.description.length > 40, t.name);
    assert.strictEqual(t.annotations.readOnlyHint, true);
  }
});

test('answer_question returns cited extractive answer', () => {
  const out = call('answer_question', { documents: docs, question: 'How long does standard shipping take?' });
  assert.strictEqual(out.answered, true);
  assert.match(out.answer, /shipping/i);
  assert.ok(out.citations.length >= 1);
  assert.strictEqual(out.citations[0].docId, 'shipping');
  assert.match(out.note, /answerdesk-demo\.pages\.dev/);
});

test('answer_question refuses to guess and recommends handoff', () => {
  const out = call('answer_question', { documents: docs, question: 'What is the capital of Mongolia?' });
  assert.strictEqual(out.answered, false);
  assert.strictEqual(out.handoffRecommended, true);
  assert.ok(out.fallback.length > 10);
});

test('search, chunk and FAQ CSV parsing', () => {
  const s = call('search_knowledge_base', { documents: docs, query: 'refund return days', k: 2 });
  assert.ok(s.results.length >= 1);
  assert.strictEqual(s.results[0].docId, 'returns');
  const c = call('chunk_document', { document: { id: 'd1', title: 'Long', text: 'First paragraph here.\n\n' + 'Second sentence follows. '.repeat(40) }, maxChars: 200 });
  assert.ok(c.chunkCount >= 2);
  const f = call('parse_faq_csv', { csv: 'question,answer\n"Do you ship abroad?","Yes, to 40 countries, in 7 days."\nOpening hours,9 to 5 weekdays' });
  assert.strictEqual(f.faqCount, 2);
  assert.match(f.faqs[0].answer, /40 countries/);
  const viaFaq = call('answer_question', { faqCsv: 'question,answer\nOpening hours,We are open 9 to 5 on weekdays.', question: 'What are your opening hours?' });
  assert.strictEqual(viaFaq.answered, true);
});

test('analyze_conversations and check_coverage', () => {
  const a = call('analyze_conversations', { log: [
    { question: 'Shipping time?', answered: true, confidence: 0.9 },
    { question: 'Shipping time?', answered: true, confidence: 0.8 },
    { question: 'Gift wrapping?', answered: false, confidence: 0.05 },
  ] });
  assert.strictEqual(a.total, 3);
  assert.strictEqual(a.deflectionRate, 0.667);
  assert.strictEqual(a.gapQueue.length, 1);
  const cov = call('check_coverage', { documents: docs, questions: ['How long does shipping take?', 'Do you offer gift wrapping?'] });
  assert.strictEqual(cov.questionCount, 2);
  assert.ok(cov.answered >= 1);
  assert.ok(cov.coverageRate > 0 && cov.coverageRate <= 1);
});

test('stdio protocol smoke: initialize + tools/list', async () => {
  const proc = spawn(process.execPath, [path.join(__dirname, '..', 'index.js')], { stdio: ['pipe', 'pipe', 'pipe'] });
  const lines = [];
  proc.stdout.setEncoding('utf8');
  proc.stdout.on('data', d => lines.push(...d.split('\n').filter(Boolean)));
  proc.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18' } }) + '\n');
  proc.stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) + '\n');
  proc.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list' }) + '\n');
  await new Promise(r => setTimeout(r, 800));
  proc.kill();
  const msgs = lines.map(l => JSON.parse(l));
  assert.strictEqual(msgs[0].result.serverInfo.name, 'answerdesk-mcp');
  assert.match(msgs[0].result.instructions, /no generative LLM/i);
  assert.strictEqual(msgs[1].result.tools.length, 6);
});
