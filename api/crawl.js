const cheerio = require('cheerio');
const fetch = require('node-fetch');
const https = require('https');
const { URL } = require('url');

const agent = new https.Agent({ rejectUnauthorized: false });

// Returns all internal links from a given URL
module.exports = async (req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  if (req.method === 'OPTIONS') return res.status(200).end();
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });

  const { url, maxPages = 50 } = req.body || {};
  if (!url) return res.status(400).json({ error: 'URL is required' });

  try {
    const parsedUrl = new URL(url);
    const origin = parsedUrl.origin;

    const response = await fetch(url, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (compatible; SEOAnalyzer/1.0)',
        'Accept': 'text/html,application/xhtml+xml',
        'Accept-Language': 'ja,en;q=0.9',
      },
      timeout: 15000,
      redirect: 'follow',
      agent: url.startsWith('https') ? agent : undefined,
    });

    const html = await response.text();
    const $ = cheerio.load(html);

    const links = new Set();
    links.add(url.split('#')[0].split('?')[0]);

    $('a[href]').each((_, el) => {
      const href = $(el).attr('href') || '';
      if (!href || href === '#' || href.startsWith('javascript:') || href.startsWith('mailto:') || href.startsWith('tel:')) return;

      try {
        const linkUrl = new URL(href, origin);
        if (linkUrl.hostname === parsedUrl.hostname) {
          const clean = linkUrl.origin + linkUrl.pathname;
          links.add(clean);
        }
      } catch {}
    });

    // Also try to find sitemap
    let sitemapUrls = [];
    try {
      const sitemapRes = await fetch(`${origin}/sitemap.xml`, {
        timeout: 5000,
        agent: url.startsWith('https') ? agent : undefined,
      });
      if (sitemapRes.ok) {
        const sitemapXml = await sitemapRes.text();
        const $s = cheerio.load(sitemapXml, { xmlMode: true });
        $s('url loc').each((_, el) => {
          const loc = $s(el).text().trim();
          if (loc) {
            try {
              const locUrl = new URL(loc);
              if (locUrl.hostname === parsedUrl.hostname) {
                links.add(locUrl.origin + locUrl.pathname);
              }
            } catch {}
          }
        });
      }
    } catch {}

    const allLinks = Array.from(links).slice(0, Math.min(maxPages, 100));

    res.json({
      origin,
      totalFound: links.size,
      returned: allLinks.length,
      pages: allLinks.sort(),
    });
  } catch (err) {
    res.status(500).json({ error: `Failed to crawl: ${err.message}` });
  }
};
