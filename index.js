#!/usr/bin/env node
'use strict';
/**
 * AnswerDesk MCP server (free, MIT).
 * Support knowledge-base tools for AI assistants: extractive cited answers,
 * TF-IDF search, document chunking, FAQ CSV parsing, conversation analytics
 * and coverage checks over documents you pass in.
 * Honest limits: retrieval-based and extractive — no generative LLM and no
 * new wording. Production generative answers run on the buyer's own LLM API
 * key in the AnswerDesk rental: https://answerdesk-demo.pages.dev
 * (from $199/mo, 14-day paid pilot credited to month one).
 * Zero dependencies; stdio JSON-RPC transport. Logs go to stderr only.
 */
const core = require('./lib/core.js');

const FUNNEL = 'Need a hosted support widget, human handoff lead capture, analytics, a gap queue and multi-tenant hosting for a whole team? AnswerDesk rental: https://answerdesk-demo.pages.dev (from $199/mo, 14-day paid pilot credited to month one). Generative answers there run on your own LLM API key.';

const documentsSchema = {
  type: 'array',
  description: 'Knowledge-base documents. Text is chunked and indexed locally; nothing is uploaded.',
  items: {
    type: 'object',
    properties: {
      id: { type: 'string', description: 'Optional stable document id.' },
      title: { type: 'string', description: 'Document title (also searched).' },
      source: { type: 'string', description: 'Optional source label, e.g. help-center.' },
      text: { type: 'string', description: 'Plain document text.' },
    },
    required: ['text'],
  },
};
const faqCsvSchema = { type: 'string', description: 'Alternatively/additionally, FAQ CSV text with question,answer columns.' };
const RO = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false };

const TOOLS = [
  {
    name: 'answer_question',
    description: 'Answer one support question from documents (and/or FAQ CSV) with an extractive quoted answer, source citations and a confidence score. Retrieval only — no LLM generates wording. Below the confidence threshold it refuses to guess and recommends human handoff.',
    inputSchema: { type: 'object', properties: {
      documents: documentsSchema, faqCsv: faqCsvSchema,
      question: { type: 'string', description: 'The customer question.' },
      threshold: { type: 'number', description: 'Optional confidence threshold 0-1 (default 0.18).' },
    }, required: ['question'] },
    annotations: RO,
    run: ({ documents, faqCsv, question, threshold }) => {
      const { index } = core.indexFrom(documents, faqCsv);
      return { ...core.answerQuestion(index, question, threshold), note: FUNNEL };
    },
  },
  {
    name: 'search_knowledge_base',
    description: 'Search documents (and/or FAQ CSV) with TF-IDF ranking and return the top matching chunks with scores, titles and sources. Useful for grounding an assistant answer in your own help content without any API key.',
    inputSchema: { type: 'object', properties: {
      documents: documentsSchema, faqCsv: faqCsvSchema,
      query: { type: 'string', description: 'Search query.' },
      k: { type: 'number', description: 'Max results (default 3).' },
    }, required: ['query'] },
    annotations: RO,
    run: ({ documents, faqCsv, query, k }) => {
      const { docs, chunks, index } = core.indexFrom(documents, faqCsv);
      const results = core.search(index, query, k || 3).map(r => ({
        chunkId: r.chunk.id, docId: r.chunk.docId, title: r.chunk.title,
        source: r.chunk.source, score: +r.score.toFixed(3), text: r.chunk.text,
      }));
      return { documentCount: docs.length, chunkCount: chunks.length, results };
    },
  },
  {
    name: 'chunk_document',
    description: 'Split one document into retrieval chunks on paragraph/sentence boundaries (default max 600 chars) and report chunk ids, sizes and text, so you can inspect exactly what a knowledge base would index.',
    inputSchema: { type: 'object', properties: {
      document: { type: 'object', properties: {
        id: { type: 'string' }, title: { type: 'string' },
        source: { type: 'string' }, text: { type: 'string' },
      }, required: ['text'] },
      maxChars: { type: 'number', description: 'Maximum characters per chunk (default 600).' },
    }, required: ['document'] },
    annotations: RO,
    run: ({ document, maxChars }) => {
      const doc = { id: document.id || 'doc-1', title: document.title || 'Untitled', source: document.source || 'manual', text: document.text || '' };
      const chunks = core.chunkDocument(doc, maxChars || 600);
      return { chunkCount: chunks.length, chunks: chunks.map(c => ({ ...c, chars: c.text.length })) };
    },
  },
  {
    name: 'parse_faq_csv',
    description: 'Parse FAQ CSV text (question,answer columns, quoted fields supported) into structured question/answer pairs ready to index, reporting how many usable rows were found.',
    inputSchema: { type: 'object', properties: {
      csv: { type: 'string', description: 'FAQ CSV text with a question,answer header row.' },
    }, required: ['csv'] },
    annotations: RO,
    run: ({ csv }) => {
      const faqs = core.parseFaqCsv(csv);
      return { faqCount: faqs.length, faqs };
    },
  },
  {
    name: 'analyze_conversations',
    description: 'Analyze a support conversation log ({question, answered, confidence, at} entries): deflection rate, average confidence, top questions, and the unanswered-question gap queue showing which documents to write next.',
    inputSchema: { type: 'object', properties: {
      log: { type: 'array', description: 'Conversation log entries.', items: { type: 'object', properties: {
        question: { type: 'string' }, answered: { type: 'boolean' },
        confidence: { type: 'number' }, at: { type: 'string' },
      }, required: ['question'] } },
    }, required: ['log'] },
    annotations: RO,
    run: ({ log }) => ({ ...core.analytics(log), note: FUNNEL }),
  },
  {
    name: 'check_coverage',
    description: 'Test a list of expected customer questions against documents (and/or FAQ CSV) before launch: per-question answered flag, confidence and citations, overall coverage rate, and the gap list of questions your knowledge base cannot answer yet.',
    inputSchema: { type: 'object', properties: {
      documents: documentsSchema, faqCsv: faqCsvSchema,
      questions: { type: 'array', items: { type: 'string' }, description: 'Questions to test.' },
      threshold: { type: 'number', description: 'Optional confidence threshold 0-1 (default 0.18).' },
    }, required: ['questions'] },
    annotations: RO,
    run: ({ documents, faqCsv, questions, threshold }) => ({
      ...core.checkCoverage(documents, faqCsv, questions, threshold), note: FUNNEL,
    }),
  },
];

function handle(msg) {
  const { id, method, params } = msg;
  const reply = result => ({ jsonrpc: '2.0', id, result });
  const fail = (code, message) => ({ jsonrpc: '2.0', id, error: { code, message } });
  switch (method) {
    case 'initialize':
      return reply({
        protocolVersion: params?.protocolVersion || '2025-06-18',
        capabilities: { tools: {} },
        serverInfo: { name: 'answerdesk-mcp', version: '1.0.0' },
        instructions: 'Free retrieval-based support knowledge-base tools: extractive cited answers, no generative LLM (generative answers need the buyer\'s own LLM key in the hosted product). ' + FUNNEL,
      });
    case 'ping': return reply({});
    case 'tools/list':
      return reply({ tools: TOOLS.map(({ run, ...t }) => t) });
    case 'tools/call': {
      const tool = TOOLS.find(t => t.name === params?.name);
      if (!tool) return fail(-32602, `Unknown tool: ${params?.name}`);
      try {
        const out = tool.run(params.arguments || {});
        return reply({ content: [{ type: 'text', text: JSON.stringify(out, null, 2) }], structuredContent: out, isError: false });
      } catch (e) {
        return reply({ content: [{ type: 'text', text: `Error: ${e.message}` }], isError: true });
      }
    }
    default:
      if (id === undefined) return null; // notification
      return fail(-32601, `Method not found: ${method}`);
  }
}

if (require.main === module) {
  let buf = '';
  process.stdin.setEncoding('utf8');
  process.stdin.on('data', chunk => {
    buf += chunk;
    let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
      if (!line) continue;
      try {
        const out = handle(JSON.parse(line));
        if (out) process.stdout.write(JSON.stringify(out) + '\n');
      } catch (e) { console.error('answerdesk-mcp:', e.message); }
    }
  });
  console.error('answerdesk-mcp running on stdio');
}

module.exports = { TOOLS, handle };
