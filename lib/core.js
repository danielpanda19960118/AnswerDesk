'use strict';
/* AnswerDesk core: chunking, TF-IDF retrieval, extractive cited answers.
   Adapted from the AnswerDesk product core. Pure functions, no network. */
const STOP = new Set('a an the and or of to in on for with is are was were be been do does did can could i you we they it this that at by from as if then so my me our your their what when where how why which who will would should may might have has had not no yes'.split(' '));

function tokenize(text) {
  return String(text || '').toLowerCase().replace(/[^a-z0-9\u00c0-\u024f\u4e00-\u9fff ]+/g, ' ')
    .split(/\s+/).filter(w => w.length > 1 && !STOP.has(w));
}

function chunkDocument(doc, maxChars = 600) {
  const text = String(doc.text || '').replace(/\r\n/g, '\n').trim();
  if (!text) return [];
  const paras = text.split(/\n{2,}/).map(p => p.trim()).filter(Boolean);
  const chunks = []; let buf = '';
  const flush = () => { if (buf.trim()) chunks.push(buf.trim()); buf = ''; };
  for (const p of paras) {
    if (p.length > maxChars) {
      flush();
      const sentences = p.match(/[^.!?]+[.!?]?\s*/g) || [p];
      for (const s of sentences) {
        if ((buf + s).length > maxChars && buf) flush();
        buf += s;
      }
      flush();
    } else if ((buf + '\n\n' + p).length > maxChars && buf) { flush(); buf = p; }
    else buf = buf ? buf + '\n\n' + p : p;
  }
  flush();
  return chunks.map((c, i) => ({
    id: `${doc.id}#${i}`, docId: doc.id, title: doc.title || 'Untitled',
    source: doc.source || 'manual', text: c,
  }));
}

function parseFaqCsv(csv) {
  const rows = []; let row = [], cur = '', inQ = false;
  const s = String(csv || '');
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (inQ) { if (c === '"') { if (s[i + 1] === '"') { cur += '"'; i++; } else inQ = false; } else cur += c; }
    else if (c === '"') inQ = true;
    else if (c === ',') { row.push(cur); cur = ''; }
    else if (c === '\n') { row.push(cur); rows.push(row); row = []; cur = ''; }
    else if (c !== '\r') cur += c;
  }
  if (cur || row.length) { row.push(cur); rows.push(row); }
  return rows.filter(r => r.length >= 2 && r[0].trim() && r[1].trim())
    .filter(r => !/^question$/i.test(r[0].trim()))
    .map(r => ({ question: r[0].trim(), answer: r[1].trim() }));
}

function normalizeDocuments(documents, faqCsv) {
  const docs = (documents || []).map((d, i) => ({
    id: d.id || `doc-${i + 1}`, title: d.title || 'Untitled',
    source: d.source || 'manual', text: d.text || '',
  }));
  if (faqCsv) {
    parseFaqCsv(faqCsv).forEach((f, i) => docs.push({
      id: `faq-${i + 1}`, title: f.question, source: 'faq-csv', text: f.answer,
    }));
  }
  return docs;
}

function buildIndex(chunks) {
  const df = {};
  const docs = chunks.map(ch => {
    const tf = {}; const toks = tokenize(`${ch.title} ${ch.text}`);
    for (const t of toks) tf[t] = (tf[t] || 0) + 1;
    for (const t of Object.keys(tf)) df[t] = (df[t] || 0) + 1;
    return { chunk: ch, tf, len: Math.max(toks.length, 1) };
  });
  const n = Math.max(docs.length, 1);
  for (const d of docs) {
    d.vec = {}; d.norm = 0;
    for (const t of Object.keys(d.tf)) {
      const w = (1 + Math.log(d.tf[t])) * Math.log(1 + n / df[t]);
      d.vec[t] = w; d.norm += w * w;
    }
    d.norm = Math.sqrt(d.norm) || 1;
  }
  return { docs, df, n };
}

function search(index, query, k = 3) {
  const qtf = {};
  for (const t of tokenize(query)) qtf[t] = (qtf[t] || 0) + 1;
  const qvec = {}; let qnorm = 0;
  for (const t of Object.keys(qtf)) {
    const w = (1 + Math.log(qtf[t])) * Math.log(1 + index.n / (index.df[t] || index.n));
    qvec[t] = w; qnorm += w * w;
  }
  qnorm = Math.sqrt(qnorm) || 1;
  return index.docs.map(d => {
    let dot = 0, matched = 0;
    for (const t of Object.keys(qvec)) if (d.vec[t]) { dot += qvec[t] * d.vec[t]; matched++; }
    return { chunk: d.chunk, score: dot / (qnorm * d.norm), matched, queryTerms: Object.keys(qvec).length };
  }).filter(r => r.score > 0).sort((a, b) => b.score - a.score).slice(0, k);
}

const CONFIDENCE_THRESHOLD = 0.18;

function answerQuestion(index, query, threshold = CONFIDENCE_THRESHOLD) {
  const results = search(index, query, 3);
  const top = results[0];
  const coverage = top && top.queryTerms ? top.matched / top.queryTerms : 0;
  const confidence = top ? Math.min(1, top.score * 0.7 + coverage * 0.5) : 0;
  const pub = results.map(r => ({
    chunkId: r.chunk.id, docId: r.chunk.docId, title: r.chunk.title,
    source: r.chunk.source, score: +r.score.toFixed(3), text: r.chunk.text,
  }));
  if (!top || confidence < threshold) {
    return {
      answered: false, confidence: +confidence.toFixed(3), answer: null, citations: [],
      results: pub,
      fallback: 'I could not find a confident answer in the knowledge base. Leave your details and a human will follow up.',
      handoffRecommended: true,
    };
  }
  const sentences = top.chunk.text.match(/[^.!?\n]+[.!?]?/g) || [top.chunk.text];
  const qt = new Set(tokenize(query));
  const best = sentences.map(s => ({
    s: s.trim(), hits: tokenize(s).filter(t => qt.has(t)).length,
  })).filter(x => x.s).sort((a, b) => b.hits - a.hits).slice(0, 2).map(x => x.s);
  return {
    answered: true, confidence: +confidence.toFixed(3),
    answer: best.join(' ') || top.chunk.text.slice(0, 400),
    citations: results.filter(r => r.score >= top.score * 0.5)
      .map(r => ({ docId: r.chunk.docId, title: r.chunk.title, chunkId: r.chunk.id, score: +r.score.toFixed(3) })),
    results: pub, fallback: null, handoffRecommended: false,
  };
}

function indexFrom(documents, faqCsv) {
  const docs = normalizeDocuments(documents, faqCsv);
  const chunks = docs.flatMap(d => chunkDocument(d));
  return { docs, chunks, index: buildIndex(chunks) };
}

function checkCoverage(documents, faqCsv, questions, threshold) {
  const { docs, chunks, index } = indexFrom(documents, faqCsv);
  const results = (questions || []).map(q => {
    const a = answerQuestion(index, q, threshold);
    return { question: q, answered: a.answered, confidence: a.confidence, citations: a.citations };
  });
  const answered = results.filter(r => r.answered).length;
  return {
    documentCount: docs.length, chunkCount: chunks.length,
    questionCount: results.length, answered, unanswered: results.length - answered,
    coverageRate: results.length ? +(answered / results.length).toFixed(3) : 0,
    gaps: results.filter(r => !r.answered).map(r => r.question),
    results,
  };
}

function analytics(log) {
  const entries = log || [];
  const total = entries.length;
  const answered = entries.filter(e => e.answered).length;
  const counts = {};
  for (const e of entries) {
    const key = String(e.question || '').toLowerCase().trim();
    if (key) counts[key] = (counts[key] || 0) + 1;
  }
  const topQuestions = Object.entries(counts).map(([question, count]) => ({ question, count }))
    .sort((a, b) => b.count - a.count).slice(0, 10);
  const avgConf = total ? entries.reduce((a, e) => a + (e.confidence || 0), 0) / total : 0;
  const seen = new Set(); const gapQueue = [];
  for (const e of entries.filter(x => !x.answered)) {
    const key = String(e.question || '').toLowerCase().trim();
    if (key && !seen.has(key)) { seen.add(key); gapQueue.push({ question: e.question, confidence: e.confidence ?? null, at: e.at ?? null }); }
  }
  return {
    total, answered, unanswered: total - answered,
    deflectionRate: total ? +(answered / total).toFixed(3) : 0,
    avgConfidence: +avgConf.toFixed(3), topQuestions, gapQueue,
  };
}

module.exports = {
  tokenize, chunkDocument, parseFaqCsv, normalizeDocuments, buildIndex, search,
  answerQuestion, indexFrom, checkCoverage, analytics, CONFIDENCE_THRESHOLD,
};
