import test from 'node:test';
import assert from 'node:assert/strict';
import {
    filterAndValidateItems,
    htmlToMarkdown,
    normalizeTarget,
    parseFeedXml,
} from '../src/parser.js';

test('normalizeTarget converts GitHub slugs and URLs to releases.atom', () => {
    assert.deepEqual(normalizeTarget('apify/apify-sdk-js'), {
        source: 'apify/apify-sdk-js',
        sourceType: 'github-releases',
        feedUrl: 'https://github.com/apify/apify-sdk-js/releases.atom',
    });

    assert.deepEqual(normalizeTarget('https://github.com/vercel/next.js/releases'), {
        source: 'vercel/next.js',
        sourceType: 'github-releases',
        feedUrl: 'https://github.com/vercel/next.js/releases.atom',
    });

    assert.deepEqual(normalizeTarget('https://openai.com/news/rss.xml'), {
        source: 'https://openai.com/news/rss.xml',
        sourceType: 'rss-atom',
        feedUrl: 'https://openai.com/news/rss.xml',
    });

    assert.equal(normalizeTarget('javascript:alert(1)'), null);
    assert.equal(normalizeTarget(''), null);
});

test('htmlToMarkdown converts common release note markup cleanly', () => {
    const md = htmlToMarkdown('&lt;h2&gt;What&#39;s Changed&lt;/h2&gt;&lt;ul&gt;&lt;li&gt;Fix &lt;code&gt;retry&lt;/code&gt; in &lt;a href="https://example.com/pr/1"&gt;#1&lt;/a&gt;&lt;/li&gt;&lt;/ul&gt;');
    assert.match(md, /## What's Changed/);
    assert.match(md, /- Fix `retry` in \[#1\]\(https:\/\/example\.com\/pr\/1\)/);
});

test('parseFeedXml parses Atom entries and extracts version + ISO date', () => {
    const atom = `<?xml version="1.0" encoding="UTF-8"?>
    <feed xmlns="http://www.w3.org/2005/Atom">
      <entry>
        <id>tag:github.com,2008:Repository/123/v3.2.1</id>
        <updated>2026-12-10T10:00:00Z</updated>
        <link rel="alternate" type="text/html" href="https://github.com/apify/apify-sdk-js/releases/tag/v3.2.1"/>
        <title>v3.2.1</title>
        <content type="html">&lt;p&gt;Added PPE support.&lt;/p&gt;</content>
      </entry>
    </feed>`;

    const items = parseFeedXml(atom, { source: 'apify/apify-sdk-js', sourceType: 'github-releases' });
    assert.equal(items.length, 1);
    assert.equal(items[0].version, 'v3.2.1');
    assert.equal(items[0].publishedAt, '2026-12-10T10:00:00.000Z');
    assert.equal(items[0].url, 'https://github.com/apify/apify-sdk-js/releases/tag/v3.2.1');
    assert.equal(items[0].bodyMarkdown, 'Added PPE support.');
});

test('parseFeedXml parses RSS 2.0 items', () => {
    const rss = `<?xml version="1.0" encoding="UTF-8"?>
    <rss version="2.0"><channel>
      <item>
        <title>Release 2.0.0 - Major Update</title>
        <link>https://example.com/changelog/2-0-0</link>
        <pubDate>Tue, 08 Dec 2026 12:00:00 GMT</pubDate>
        <description><![CDATA[<p>Faster builds and MCP endpoint.</p>]]></description>
      </item>
    </channel></rss>`;

    const items = parseFeedXml(rss, { source: 'https://example.com/rss.xml', sourceType: 'rss-atom' });
    assert.equal(items.length, 1);
    assert.equal(items[0].version, '2.0.0');
    assert.equal(items[0].publishedAt, '2026-12-08T12:00:00.000Z');
    assert.match(items[0].summary, /Faster builds and MCP endpoint/);
});

test('filterAndValidateItems enforces Zero-Junk rule, date cutoff, and keywords', () => {
    const nowMs = Date.parse('2026-12-15T00:00:00Z');
    const items = [
        { source: 'a/b', title: '', url: 'https://github.com/a/b/releases/tag/v1.0.0', publishedAt: '2026-12-14T00:00:00Z', bodyMarkdown: 'ok' },
        { source: 'a/b', title: 'Bad URL', url: 'not-a-url', publishedAt: '2026-12-14T00:00:00Z', bodyMarkdown: 'ok' },
        { source: 'a/b', title: 'Old Release', url: 'https://github.com/a/b/releases/tag/v0.9.0', publishedAt: '2026-01-01T00:00:00Z', bodyMarkdown: 'breaking' },
        { source: 'a/b', title: 'v1.2.0', url: 'https://github.com/a/b/releases/tag/v1.2.0', publishedAt: '2026-12-12T00:00:00Z', summary: 'Security patch', bodyMarkdown: 'Security patch for auth' },
    ];

    const filtered = filterAndValidateItems(items, {
        sinceDays: 30,
        keywords: ['security'],
        includeBodyMarkdown: false,
        nowMs,
    });

    assert.equal(filtered.length, 1);
    assert.equal(filtered[0].title, 'v1.2.0');
    assert.equal('bodyMarkdown' in filtered[0], false);
});

test('live smoke test: fetches real GitHub Releases Atom feed', async () => {
    const target = normalizeTarget('apify/apify-sdk-js');
    const res = await fetch(target.feedUrl, { signal: AbortSignal.timeout(15_000) });
    assert.equal(res.ok, true);
    const xml = await res.text();
    const parsed = parseFeedXml(xml, target);
    const valid = filterAndValidateItems(parsed, { sinceDays: 0, maxItemsPerSource: 3 });
    assert.ok(valid.length >= 1, 'Expected at least 1 valid live release item');
    assert.ok(valid[0].title.length > 0);
    assert.match(valid[0].url, /^https:\/\/github\.com\/apify\/apify-sdk-js\//);
});
