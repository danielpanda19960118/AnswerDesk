# AnswerDesk MCP — free support knowledge-base tools for AI assistants

<!-- mcp-name: io.github.danielpanda19960118/answerdesk-mcp -->

A free, MIT-licensed [Model Context Protocol](https://modelcontextprotocol.io)
server that gives Claude, ChatGPT, Cursor and other MCP clients real
support knowledge-base tools over documents you pass in. Zero dependencies,
runs locally over stdio, no data leaves your machine, no API keys.

**Honest limits:** retrieval-based and extractive — it finds the best
matching document chunk and quotes it with a citation and a confidence
score. It is **not a generative LLM** and does not produce new wording.
Below the confidence threshold it refuses to guess and recommends human
handoff. Production generative answers (rephrasing, summarising,
multilingual replies) run on the **buyer's own LLM API key** and budget.
It shares general business information only — not medical, legal or
financial advice.

> Need a hosted support widget, human-handoff lead capture, analytics, a
> gap queue and multi-tenant hosting for a whole team? That's the
> **AnswerDesk rental**: **https://answerdesk-demo.pages.dev** — from
> $199/mo, with a 14-day paid pilot fully credited toward month one.

## Tools

| Tool | What it does |
|---|---|
| `answer_question` | Extractive cited answer + confidence from documents/FAQ CSV, or a human-handoff fallback |
| `search_knowledge_base` | TF-IDF ranked chunks with scores, titles and sources |
| `chunk_document` | Split a document into retrieval chunks on paragraph/sentence boundaries |
| `parse_faq_csv` | Parse `question,answer` CSV into structured FAQ pairs |
| `analyze_conversations` | Deflection rate, average confidence, top questions, unanswered gap queue |
| `check_coverage` | Test expected questions against your docs: coverage rate + gap list |

## Install

```bash
npx -y answerdesk-mcp-server
```

Claude Code:

```bash
claude mcp add --transport stdio answerdesk -- npx -y answerdesk-mcp-server
```

Generic MCP client config:

```json
{
  "mcpServers": {
    "answerdesk": {
      "command": "npx",
      "args": ["-y", "answerdesk-mcp-server"]
    }
  }
}
```

Requires Node.js >= 18. No API keys, no environment variables.

## Example prompts

- "Using these help documents, answer with citations: how long does shipping take?"
- "Check coverage of these 20 expected customer questions against our FAQ CSV and list the gaps."

## Development

```bash
npm test
```

## License

MIT. The hosted AnswerDesk product is a separate commercial rental; this
free server is a genuinely useful subset, not a trial that phones home.
