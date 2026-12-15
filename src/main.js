import { Actor } from 'apify';
import { filterAndValidateItems, normalizeTarget, parseFeedXml } from './parser.js';

const FETCH_TIMEOUT_MS = 15_000;

async function safeCharge(eventName) {
    if (typeof Actor.charge !== 'function') return;
    try {
        await Actor.charge({ eventName });
    } catch {
        // Ignore charging errors when running locally outside Apify PPE context.
    }
}

async function fetchFeedText(feedUrl) {
    const res = await fetch(feedUrl, {
        headers: {
            'User-Agent': 'Apify-Release-Changelog-Monitor/1.0',
            Accept: 'application/atom+xml, application/rss+xml, application/xml, text/xml;q=0.9, */*;q=0.8',
        },
        signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });

    if (!res.ok) {
        throw new Error(`HTTP ${res.status} fetching ${feedUrl}`);
    }
    return res.text();
}

await Actor.init();

try {
    const input = (await Actor.getInput()) ?? {};
    const rawTargets = Array.isArray(input.targets) && input.targets.length > 0
        ? input.targets
        : ['apify/apify-sdk-js', 'vercel/next.js'];
    const sinceDays = Number.isFinite(input.sinceDays) ? input.sinceDays : 30;
    const maxItemsPerSource = Number.isFinite(input.maxItemsPerSource) ? input.maxItemsPerSource : 20;
    const keywords = Array.isArray(input.keywords) ? input.keywords : [];
    const includeBodyMarkdown = input.includeBodyMarkdown !== false;

    await safeCharge('actor-start');

    let totalPushed = 0;
    const errors = [];

    for (const rawTarget of rawTargets) {
        const meta = normalizeTarget(rawTarget);
        if (!meta) {
            errors.push({ target: rawTarget, error: 'Invalid target format or URL' });
            continue;
        }

        try {
            const xml = await fetchFeedText(meta.feedUrl);
            const parsed = parseFeedXml(xml, meta);
            const validated = filterAndValidateItems(parsed, {
                sinceDays,
                keywords,
                maxItemsPerSource,
                includeBodyMarkdown,
            });

            for (const item of validated) {
                await Actor.pushData(item, 'release-item');
                totalPushed += 1;
            }
        } catch (err) {
            errors.push({ target: meta.source, feedUrl: meta.feedUrl, error: err.message });
        }
    }

    await Actor.setValue('RUN_SUMMARY', {
        targetsRequested: rawTargets.length,
        totalPushed,
        errors,
    });
} finally {
    await Actor.exit();
}
