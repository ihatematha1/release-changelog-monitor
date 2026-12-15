const NAMED_ENTITIES = {
    amp: '&',
    lt: '<',
    gt: '>',
    quot: '"',
    apos: "'",
    '#39': "'",
    nbsp: ' ',
};

/**
 * Unwrap CDATA sections and decode common XML/HTML entities.
 * @param {string} raw
 * @returns {string}
 */
export function decodeEntities(raw) {
    if (!raw || typeof raw !== 'string') return '';
    let s = raw.replace(/^\s*<!\[CDATA\[([\s\S]*?)\]\]>\s*$/g, '$1');
    // Decode double-encoded entities in Atom HTML content payloads (e.g. &lt;p&gt;).
    for (let pass = 0; pass < 2; pass++) {
        s = s.replace(/&(#x?[0-9a-fA-F]+|[a-zA-Z0-9]+);/g, (full, entity) => {
            if (entity.startsWith('#x') || entity.startsWith('#X')) {
                const cp = Number.parseInt(entity.slice(2), 16);
                return Number.isFinite(cp) ? String.fromCodePoint(cp) : full;
            }
            if (entity.startsWith('#')) {
                const cp = Number.parseInt(entity.slice(1), 10);
                return Number.isFinite(cp) ? String.fromCodePoint(cp) : full;
            }
            return NAMED_ENTITIES[entity] ?? full;
        });
    }
    return s;
}

/**
 * Normalize a target string (owner/repo, GitHub URL, or RSS/Atom URL).
 * @param {string} rawTarget
 * @returns {{ source: string, sourceType: 'github-releases' | 'rss-atom', feedUrl: string } | null}
 */
export function normalizeTarget(rawTarget) {
    if (typeof rawTarget !== 'string') return null;
    const trimmed = rawTarget.trim();
    if (!trimmed) return null;

    const repoSlugMatch = /^([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)$/.exec(trimmed);
    if (repoSlugMatch) {
        const owner = repoSlugMatch[1];
        const repo = repoSlugMatch[2].replace(/\.git$/i, '');
        return {
            source: `${owner}/${repo}`,
            sourceType: 'github-releases',
            feedUrl: `https://github.com/${owner}/${repo}/releases.atom`,
        };
    }

    let parsed;
    try {
        parsed = new URL(trimmed);
    } catch {
        return null;
    }

    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
        return null;
    }

    if (parsed.hostname === 'github.com' || parsed.hostname === 'www.github.com') {
        const parts = parsed.pathname.split('/').filter(Boolean);
        if (parts.length >= 2) {
            const owner = parts[0];
            const repo = parts[1].replace(/\.git$/i, '');
            return {
                source: `${owner}/${repo}`,
                sourceType: 'github-releases',
                feedUrl: `https://github.com/${owner}/${repo}/releases.atom`,
            };
        }
    }

    return {
        source: parsed.toString(),
        sourceType: 'rss-atom',
        feedUrl: parsed.toString(),
    };
}

/**
 * Convert lightweight HTML release notes into clean LLM-ready Markdown.
 * @param {string} html
 * @returns {string}
 */
export function htmlToMarkdown(html) {
    if (!html || typeof html !== 'string') return '';
    let s = decodeEntities(html);

    s = s
        .replace(/<script[\s\S]*?<\/script>/gi, '')
        .replace(/<style[\s\S]*?<\/style>/gi, '')
        .replace(/<pre[^>]*><code[^>]*>([\s\S]*?)<\/code><\/pre>/gi, '\n```\n$1\n```\n')
        .replace(/<code[^>]*>([\s\S]*?)<\/code>/gi, '`$1`')
        .replace(/<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi, (_, href, text) => {
            const cleanText = text.replace(/<[^>]+>/g, '').trim();
            return cleanText ? `[${cleanText}](${href})` : href;
        })
        .replace(/<h([1-4])[^>]*>([\s\S]*?)<\/h\1>/gi, (_, level, text) => {
            const hashes = '#'.repeat(Number(level));
            return `\n${hashes} ${text.replace(/<[^>]+>/g, '').trim()}\n`;
        })
        .replace(/<li[^>]*>([\s\S]*?)<\/li>/gi, (_, text) => `\n- ${text.replace(/<[^>]+>/g, '').trim()}`)
        .replace(/<br\s*\/?>/gi, '\n')
        .replace(/<\/(p|div|ul|ol|blockquote|tr)>/gi, '\n')
        .replace(/<[^>]+>/g, '')
        .replace(/\r\n/g, '\n')
        .replace(/[ \t]+\n/g, '\n')
        .replace(/\n{3,}/g, '\n\n')
        .trim();

    return s;
}

function extractTag(block, tagNames) {
    for (const tag of tagNames) {
        const re = new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${tag}>`, 'i');
        const m = re.exec(block);
        if (m) return m[1];
    }
    return '';
}

function extractAtomLink(block) {
    const altMatch = /<link\b[^>]*rel=["']alternate["'][^>]*href=["']([^"']+)["'][^>]*\/?>/i.exec(block)
        ?? /<link\b[^>]*href=["']([^"']+)["'][^>]*rel=["']alternate["'][^>]*\/?>/i.exec(block);
    if (altMatch) return decodeEntities(altMatch[1]).trim();

    const anyHref = /<link\b[^>]*href=["']([^"']+)["'][^>]*\/?>/i.exec(block);
    if (anyHref) return decodeEntities(anyHref[1]).trim();

    return decodeEntities(extractTag(block, ['link'])).trim();
}

function extractVersion(title, url) {
    const urlTag = /\/releases\/tag\/([^/?#]+)/i.exec(url);
    if (urlTag) return decodeURIComponent(urlTag[1]);
    const semver = /\b(v?\d+\.\d+\.\d+(?:[-+][A-Za-z0-9.-]+)?)\b/.exec(title);
    return semver ? semver[1] : null;
}

function toIsoDate(rawDate) {
    const cleaned = decodeEntities(rawDate).trim();
    if (!cleaned) return null;
    const ms = Date.parse(cleaned);
    return Number.isNaN(ms) ? null : new Date(ms).toISOString();
}

function buildSummary(markdown, maxLen = 280) {
    if (!markdown) return '';
    const flat = markdown
        .replace(/```[\s\S]*?```/g, ' ')
        .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
        .replace(/[#>*_`]/g, '')
        .replace(/\s+/g, ' ')
        .trim();
    if (flat.length <= maxLen) return flat;
    return `${flat.slice(0, maxLen - 3).trimEnd()}...`;
}

/**
 * Parse Atom (<entry>) or RSS 2.0 (<item>) XML into normalized release objects.
 * @param {string} xml
 * @param {{ source: string, sourceType: string }} sourceMeta
 * @returns {Array<object>}
 */
export function parseFeedXml(xml, sourceMeta) {
    if (!xml || typeof xml !== 'string') return [];

    const entryBlocks = [...xml.matchAll(/<entry\b[^>]*>([\s\S]*?)<\/entry>/gi)].map((m) => ({
        kind: 'atom',
        body: m[1],
    }));
    const itemBlocks = entryBlocks.length > 0
        ? []
        : [...xml.matchAll(/<item\b[^>]*>([\s\S]*?)<\/item>/gi)].map((m) => ({
            kind: 'rss',
            body: m[1],
        }));

    const blocks = entryBlocks.length > 0 ? entryBlocks : itemBlocks;
    const results = [];

    for (const { kind, body } of blocks) {
        const title = decodeEntities(extractTag(body, ['title'])).replace(/\s+/g, ' ').trim();
        const url = kind === 'atom'
            ? extractAtomLink(body)
            : decodeEntities(extractTag(body, ['link', 'guid'])).trim();
        const rawDate = kind === 'atom'
            ? extractTag(body, ['updated', 'published'])
            : extractTag(body, ['pubDate', 'dc:date', 'published']);
        const rawContent = kind === 'atom'
            ? (extractTag(body, ['content']) || extractTag(body, ['summary']))
            : (extractTag(body, ['content:encoded']) || extractTag(body, ['description']));

        const bodyMarkdown = htmlToMarkdown(rawContent);
        const publishedAt = toIsoDate(rawDate);

        results.push({
            source: sourceMeta.source,
            sourceType: sourceMeta.sourceType,
            title,
            version: extractVersion(title, url),
            url,
            publishedAt,
            summary: buildSummary(bodyMarkdown || title),
            bodyMarkdown,
        });
    }

    return results;
}

/**
 * Enforce Zero-Junk validation and apply date/keyword/limit filters.
 * @param {Array<object>} items
 * @param {{ sinceDays?: number, keywords?: string[], maxItemsPerSource?: number, includeBodyMarkdown?: boolean, nowMs?: number }} [options]
 * @returns {Array<object>}
 */
export function filterAndValidateItems(items, options = {}) {
    const {
        sinceDays = 30,
        keywords = [],
        maxItemsPerSource = 20,
        includeBodyMarkdown = true,
        nowMs = Date.now(),
    } = options;

    const cutoffMs = sinceDays > 0 ? nowMs - sinceDays * 86_400_000 : null;
    const normalizedKeywords = Array.isArray(keywords)
        ? keywords.map((k) => String(k).trim().toLowerCase()).filter(Boolean)
        : [];

    const valid = [];
    for (const item of items) {
        if (!item || typeof item.title !== 'string' || !item.title.trim()) continue;
        if (typeof item.source !== 'string' || !item.source.trim()) continue;

        let validUrl = false;
        try {
            const u = new URL(item.url);
            validUrl = u.protocol === 'http:' || u.protocol === 'https:';
        } catch {
            validUrl = false;
        }
        if (!validUrl) continue;

        if (cutoffMs !== null && item.publishedAt) {
            const pubMs = Date.parse(item.publishedAt);
            if (!Number.isNaN(pubMs) && pubMs < cutoffMs) continue;
        }

        if (normalizedKeywords.length > 0) {
            const haystack = `${item.title}\n${item.version ?? ''}\n${item.summary ?? ''}\n${item.bodyMarkdown ?? ''}`.toLowerCase();
            if (!normalizedKeywords.some((kw) => haystack.includes(kw))) continue;
        }

        const outputItem = { ...item };
        if (!includeBodyMarkdown) {
            delete outputItem.bodyMarkdown;
        }
        valid.push(outputItem);

        if (valid.length >= maxItemsPerSource) break;
    }

    return valid;
}
