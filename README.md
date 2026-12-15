# SaaS & GitHub Release / Changelog Monitor (MCP-Ready)

Monitor public GitHub Releases and SaaS RSS/Atom changelogs and receive clean, structured JSON + LLM-ready Markdown release notes. Zero browser overhead, zero proxies, zero CAPTCHAs.

## Features

- **GitHub & SaaS Feeds:** Accepts `owner/repo` slugs, GitHub URLs, or any public RSS/Atom changelog URL.
- **LLM-Ready Output:** Converts HTML release notes into clean Markdown (`bodyMarkdown`) plus a flat plain-text `summary` and parsed `version`.
- **Zero-Junk Pay-Per-Event (PPE):** Validates every item (`title`, `source`, valid `http(s)` URL) before emitting and billing.
- **Keyword & Date Filtering:** Filter releases by lookback window (`sinceDays`) and case-insensitive `keywords` (e.g., `breaking`, `security`, `deprecated`).

## Input Example

```json
{
  "targets": [
    "apify/apify-sdk-js",
    "vercel/next.js",
    "https://openai.com/news/rss.xml"
  ],
  "sinceDays": 30,
  "maxItemsPerSource": 10,
  "keywords": ["breaking", "security"],
  "includeBodyMarkdown": true
}
```

## Output Example

```json
{
  "source": "apify/apify-sdk-js",
  "sourceType": "github-releases",
  "title": "v3.2.1",
  "version": "v3.2.1",
  "url": "https://github.com/apify/apify-sdk-js/releases/tag/v3.2.1",
  "publishedAt": "2026-12-10T10:00:00.000Z",
  "summary": "Added PPE support...",
  "bodyMarkdown": "## What's Changed\n- Added PPE support"
}
```

## Pricing (Pay-Per-Event)

- `actor-start`: `$0.001` per run
- `release-item`: `$0.002` per validated release/changelog item

## MCP Integration (AI Agents)

Connect directly from Claude, Cursor, or Antigravity via Apify's hosted MCP server:

```json
{
  "mcpServers": {
    "apify-changelog-monitor": {
      "type": "http",
      "url": "https://mcp.apify.com/?tools=actors,<YOUR_APIFY_USERNAME>/release-changelog-monitor"
    }
  }
}
```
