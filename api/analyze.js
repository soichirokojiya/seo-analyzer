const cheerio = require('cheerio');
const fetch = require('node-fetch');
const https = require('https');
const { URL } = require('url');

const agent = new https.Agent({ rejectUnauthorized: false });

module.exports = async (req, res) => {
  // CORS
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  if (req.method === 'OPTIONS') return res.status(200).end();
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });

  const { url } = req.body || {};
  if (!url) return res.status(400).json({ error: 'URL is required' });

  try {
    const startTime = Date.now();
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

    const loadTime = Date.now() - startTime;
    const html = await response.text();
    const finalUrl = response.url;
    const statusCode = response.status;
    const headers = Object.fromEntries(response.headers.entries());

    const $ = cheerio.load(html);
    const parsedUrl = new URL(finalUrl);

    const result = {
      url: finalUrl,
      statusCode,
      loadTime,
      meta: analyzeMeta($, html),
      headings: analyzeHeadings($),
      content: analyzeContent($, html),
      links: analyzeLinks($, parsedUrl),
      images: analyzeImages($),
      technical: analyzeTechnical($, html, headers, parsedUrl),
      structured: analyzeStructuredData($, html),
      social: analyzeSocial($),
      score: 0,
      issues: [],
      warnings: [],
      passed: [],
    };

    const scoring = calculateScore(result);
    result.score = scoring.score;
    result.issues = scoring.issues;
    result.warnings = scoring.warnings;
    result.passed = scoring.passed;
    result.categoryScores = scoring.categoryScores;

    res.json(result);
  } catch (err) {
    res.status(500).json({ error: `Failed to analyze: ${err.message}` });
  }
};

function analyzeMeta($, html) {
  const title = $('title').text().trim();
  const metaDesc = $('meta[name="description"]').attr('content') || '';
  const metaKeywords = $('meta[name="keywords"]').attr('content') || '';
  const canonical = $('link[rel="canonical"]').attr('href') || '';
  const robots = $('meta[name="robots"]').attr('content') || '';
  const viewport = $('meta[name="viewport"]').attr('content') || '';
  const charset = $('meta[charset]').attr('charset') || '';
  const lang = $('html').attr('lang') || '';
  const favicon = $('link[rel="icon"], link[rel="shortcut icon"]').attr('href') || '';

  return {
    title, titleLength: title.length,
    description: metaDesc, descriptionLength: metaDesc.length,
    keywords: metaKeywords, canonical, robots, viewport, charset, lang,
    hasFavicon: !!favicon,
  };
}

function analyzeHeadings($) {
  const headings = {};
  const structure = [];
  for (let i = 1; i <= 6; i++) {
    const tag = `h${i}`;
    const elements = $(tag);
    headings[tag] = {
      count: elements.length,
      texts: elements.map((_, el) => $(el).text().trim().substring(0, 100)).get(),
    };
    elements.each((_, el) => {
      structure.push({ level: i, text: $(el).text().trim().substring(0, 80) });
    });
  }
  return { ...headings, structure, h1Count: headings.h1.count, hasProperHierarchy: checkHeadingHierarchy(structure) };
}

function checkHeadingHierarchy(structure) {
  if (structure.length === 0) return false;
  for (let i = 1; i < structure.length; i++) {
    if (structure[i].level - structure[i - 1].level > 1) return false;
  }
  return true;
}

function analyzeContent($, html) {
  const clone = cheerio.load(html);
  clone('script, style, noscript').remove();
  const bodyText = clone('body').text().replace(/\s+/g, ' ').trim();
  const words = bodyText.split(/\s+/).filter(w => w.length > 0);
  const wordCount = words.length;
  const charCount = bodyText.replace(/\s/g, '').length;

  const wordFreq = {};
  words.forEach(w => {
    const lower = w.toLowerCase().replace(/[^\w\u3000-\u9fff\uf900-\ufaff]/g, '');
    if (lower.length > 2) wordFreq[lower] = (wordFreq[lower] || 0) + 1;
  });
  const topKeywords = Object.entries(wordFreq)
    .sort((a, b) => b[1] - a[1]).slice(0, 20)
    .map(([word, count]) => ({ word, count, density: ((count / Math.max(wordCount, 1)) * 100).toFixed(2) }));

  const paragraphs = $('p').length;
  const avgParagraphLength = paragraphs > 0
    ? Math.round($('p').map((_, el) => $(el).text().trim().length).get().reduce((a, b) => a + b, 0) / paragraphs) : 0;

  return { wordCount, charCount, paragraphs, avgParagraphLength, topKeywords,
    textToHtmlRatio: ((bodyText.length / Math.max(html.length, 1)) * 100).toFixed(1) };
}

function analyzeLinks($, parsedUrl) {
  const links = $('a[href]');
  const internal = [], external = [], nofollow = [], broken = [];
  links.each((_, el) => {
    const href = $(el).attr('href') || '';
    const rel = $(el).attr('rel') || '';
    const text = $(el).text().trim().substring(0, 60);
    const isNofollow = rel.includes('nofollow');
    if (!href || href === '#' || href.startsWith('javascript:')) { broken.push({ href, text }); return; }
    try {
      const linkUrl = new URL(href, parsedUrl.origin);
      if (linkUrl.hostname === parsedUrl.hostname) internal.push({ href: linkUrl.href, text, nofollow: isNofollow });
      else external.push({ href: linkUrl.href, text, nofollow: isNofollow });
    } catch { broken.push({ href, text }); }
    if (isNofollow) nofollow.push({ href, text });
  });
  return {
    total: links.length,
    internal: { count: internal.length, links: internal.slice(0, 30) },
    external: { count: external.length, links: external.slice(0, 30) },
    nofollow: { count: nofollow.length },
    broken: { count: broken.length, links: broken.slice(0, 10) },
  };
}

function analyzeImages($) {
  const images = $('img');
  const withAlt = [], withoutAlt = [];
  images.each((_, el) => {
    const alt = $(el).attr('alt');
    const info = { src: ($(el).attr('src') || '').substring(0, 100), alt: alt || '' };
    if (alt !== undefined && alt.trim().length > 0) withAlt.push(info); else withoutAlt.push(info);
  });
  return {
    total: images.length, withAlt: { count: withAlt.length },
    withoutAlt: { count: withoutAlt.length, images: withoutAlt.slice(0, 10) },
    lazyLoaded: images.filter((_, el) => $(el).attr('loading') === 'lazy').length,
    withDimensions: images.filter((_, el) => $(el).attr('width') && $(el).attr('height')).length,
  };
}

function analyzeTechnical($, html, headers, parsedUrl) {
  return {
    isHttps: parsedUrl.protocol === 'https:',
    hasViewport: !!$('meta[name="viewport"]').attr('content'),
    hasCharset: !!($('meta[charset]').length || html.match(/charset=/i)),
    htmlSize: Buffer.byteLength(html, 'utf8'),
    htmlSizeKb: (Buffer.byteLength(html, 'utf8') / 1024).toFixed(1),
    hasHreflang: $('link[hreflang]').length > 0,
    hasAmpVersion: $('link[rel="amphtml"]').length > 0,
    inlineStyles: $('[style]').length,
    deprecatedTags: $('font, center, marquee, blink, frameset, frame').length,
    contentEncoding: headers['content-encoding'] || 'none',
    securityHeaders: {
      xFrameOptions: !!headers['x-frame-options'],
      csp: !!headers['content-security-policy'],
      hsts: !!headers['strict-transport-security'],
    },
  };
}

function analyzeStructuredData($, html) {
  const jsonLdScripts = $('script[type="application/ld+json"]');
  const jsonLd = [];
  jsonLdScripts.each((_, el) => {
    try {
      const data = JSON.parse($(el).html());
      jsonLd.push({ type: data['@type'] || (Array.isArray(data['@graph']) ? 'Graph' : 'Unknown'), summary: JSON.stringify(data).substring(0, 200) });
    } catch {}
  });
  return {
    jsonLd: { count: jsonLd.length, items: jsonLd },
    hasMicrodata: $('[itemscope]').length > 0, hasRdfa: $('[typeof]').length > 0,
    hasOpenGraph: $('meta[property^="og:"]').length > 0,
    hasTwitterCards: $('meta[name^="twitter:"]').length > 0,
    totalTypes: jsonLd.length + ($('[itemscope]').length > 0 ? 1 : 0) + ($('[typeof]').length > 0 ? 1 : 0),
  };
}

function analyzeSocial($) {
  const og = {}, twitter = {};
  $('meta[property^="og:"]').each((_, el) => { og[$(el).attr('property')] = $(el).attr('content') || ''; });
  $('meta[name^="twitter:"]').each((_, el) => { twitter[$(el).attr('name')] = $(el).attr('content') || ''; });
  return { og, twitter };
}

function calculateScore(result) {
  const issues = [], warnings = [], passed = [];
  const categoryScores = {};
  let totalPoints = 0, earnedPoints = 0;

  // Title (15)
  const titleMax = 15; totalPoints += titleMax; let titleScore = 0;
  if (!result.meta.title) { issues.push({ category: 'Meta', message: 'Title tag is missing', impact: 'high' }); }
  else {
    titleScore += 5;
    if (result.meta.titleLength >= 20 && result.meta.titleLength <= 60) { titleScore += 10; passed.push({ category: 'Meta', message: `Title length is optimal (${result.meta.titleLength} chars)` }); }
    else if (result.meta.titleLength > 60) { titleScore += 5; warnings.push({ category: 'Meta', message: `Title is too long (${result.meta.titleLength} chars)`, impact: 'medium' }); }
    else { titleScore += 3; warnings.push({ category: 'Meta', message: `Title is too short (${result.meta.titleLength} chars)`, impact: 'medium' }); }
  }
  earnedPoints += titleScore;

  // Description (15)
  const descMax = 15; totalPoints += descMax; let descScore = 0;
  if (!result.meta.description) { issues.push({ category: 'Meta', message: 'Meta description is missing', impact: 'high' }); }
  else {
    descScore += 5;
    if (result.meta.descriptionLength >= 70 && result.meta.descriptionLength <= 160) { descScore += 10; passed.push({ category: 'Meta', message: `Meta description length is optimal (${result.meta.descriptionLength} chars)` }); }
    else if (result.meta.descriptionLength > 160) { descScore += 5; warnings.push({ category: 'Meta', message: `Meta description is too long (${result.meta.descriptionLength} chars)`, impact: 'medium' }); }
    else { descScore += 3; warnings.push({ category: 'Meta', message: `Meta description is too short (${result.meta.descriptionLength} chars)`, impact: 'medium' }); }
  }
  earnedPoints += descScore;

  // Headings (15)
  const headingMax = 15; totalPoints += headingMax; let headingScore = 0;
  if (result.headings.h1Count === 1) { headingScore += 7; passed.push({ category: 'Headings', message: 'Exactly one H1 tag found' }); }
  else if (result.headings.h1Count === 0) { issues.push({ category: 'Headings', message: 'H1 tag is missing', impact: 'high' }); }
  else { headingScore += 3; warnings.push({ category: 'Headings', message: `Multiple H1 tags (${result.headings.h1Count})`, impact: 'medium' }); }
  if (result.headings.h2.count > 0) { headingScore += 4; passed.push({ category: 'Headings', message: `${result.headings.h2.count} H2 tags found` }); }
  else { warnings.push({ category: 'Headings', message: 'No H2 tags found', impact: 'medium' }); }
  if (result.headings.hasProperHierarchy) { headingScore += 4; passed.push({ category: 'Headings', message: 'Heading hierarchy is proper' }); }
  else { warnings.push({ category: 'Headings', message: 'Heading hierarchy has gaps', impact: 'low' }); }
  earnedPoints += headingScore;

  // Content (15)
  const contentMax = 15; totalPoints += contentMax; let contentScore = 0;
  if (result.content.wordCount >= 300) { contentScore += 8; passed.push({ category: 'Content', message: `Word count sufficient (${result.content.wordCount})` }); }
  else if (result.content.wordCount >= 100) { contentScore += 4; warnings.push({ category: 'Content', message: `Thin content (${result.content.wordCount} words)`, impact: 'medium' }); }
  else { issues.push({ category: 'Content', message: `Very little content (${result.content.wordCount} words)`, impact: 'high' }); }
  const ratio = parseFloat(result.content.textToHtmlRatio);
  if (ratio >= 15) { contentScore += 7; passed.push({ category: 'Content', message: `Good text/HTML ratio (${ratio}%)` }); }
  else if (ratio >= 8) { contentScore += 4; warnings.push({ category: 'Content', message: `Low text/HTML ratio (${ratio}%)`, impact: 'low' }); }
  else { contentScore += 1; warnings.push({ category: 'Content', message: `Very low text/HTML ratio (${ratio}%)`, impact: 'medium' }); }
  earnedPoints += contentScore;

  // Images (10)
  const imgMax = 10; totalPoints += imgMax; let imgScore = 0;
  if (result.images.total === 0) { imgScore += 5; warnings.push({ category: 'Images', message: 'No images found', impact: 'low' }); }
  else {
    const altRatio = result.images.withAlt.count / result.images.total;
    if (altRatio >= 0.9) { imgScore += 7; passed.push({ category: 'Images', message: `${Math.round(altRatio*100)}% images have alt text` }); }
    else if (altRatio >= 0.5) { imgScore += 4; warnings.push({ category: 'Images', message: `Only ${Math.round(altRatio*100)}% images have alt text`, impact: 'medium' }); }
    else { imgScore += 1; issues.push({ category: 'Images', message: `Only ${Math.round(altRatio*100)}% images have alt text`, impact: 'medium' }); }
    if (result.images.lazyLoaded > 0) { imgScore += 3; passed.push({ category: 'Images', message: `${result.images.lazyLoaded} images use lazy loading` }); }
  }
  earnedPoints += imgScore;

  // Links (10)
  const linkMax = 10; totalPoints += linkMax; let linkScore = 0;
  if (result.links.internal.count > 0) { linkScore += 5; passed.push({ category: 'Links', message: `${result.links.internal.count} internal links` }); }
  else { issues.push({ category: 'Links', message: 'No internal links', impact: 'medium' }); }
  if (result.links.external.count > 0) { linkScore += 3; passed.push({ category: 'Links', message: `${result.links.external.count} external links` }); }
  else { warnings.push({ category: 'Links', message: 'No external links', impact: 'low' }); }
  if (result.links.broken.count === 0) { linkScore += 2; passed.push({ category: 'Links', message: 'No broken links' }); }
  else { warnings.push({ category: 'Links', message: `${result.links.broken.count} broken links`, impact: 'medium' }); }
  earnedPoints += linkScore;

  // Technical (10)
  const techMax = 10; totalPoints += techMax; let techScore = 0;
  if (result.technical.isHttps) { techScore += 3; passed.push({ category: 'Technical', message: 'HTTPS enabled' }); }
  else { issues.push({ category: 'Technical', message: 'Not using HTTPS', impact: 'high' }); }
  if (result.technical.hasViewport) { techScore += 3; passed.push({ category: 'Technical', message: 'Viewport set' }); }
  else { issues.push({ category: 'Technical', message: 'Viewport missing', impact: 'high' }); }
  if (result.meta.lang) { techScore += 2; passed.push({ category: 'Technical', message: `Lang: ${result.meta.lang}` }); }
  else { warnings.push({ category: 'Technical', message: 'Lang attribute missing', impact: 'medium' }); }
  if (result.meta.canonical) { techScore += 2; passed.push({ category: 'Technical', message: 'Canonical set' }); }
  else { warnings.push({ category: 'Technical', message: 'Canonical not set', impact: 'medium' }); }
  earnedPoints += techScore;

  // Structured Data (5)
  const sdMax = 5; totalPoints += sdMax; let sdScore = 0;
  if (result.structured.jsonLd.count > 0 || result.structured.hasMicrodata) { sdScore += 3; passed.push({ category: 'Structured Data', message: `${result.structured.jsonLd.count} JSON-LD blocks` }); }
  else { warnings.push({ category: 'Structured Data', message: 'No structured data found', impact: 'medium' }); }
  if (result.structured.hasOpenGraph) { sdScore += 2; passed.push({ category: 'Structured Data', message: 'Open Graph tags found' }); }
  else { warnings.push({ category: 'Structured Data', message: 'No OGP tags', impact: 'low' }); }
  earnedPoints += sdScore;

  // Performance (5)
  const perfMax = 5; totalPoints += perfMax; let perfScore = 0;
  if (result.loadTime < 1000) { perfScore += 5; passed.push({ category: 'Performance', message: `Fast response (${result.loadTime}ms)` }); }
  else if (result.loadTime < 3000) { perfScore += 3; warnings.push({ category: 'Performance', message: `Moderate response (${result.loadTime}ms)`, impact: 'medium' }); }
  else { perfScore += 1; issues.push({ category: 'Performance', message: `Slow response (${result.loadTime}ms)`, impact: 'high' }); }
  earnedPoints += perfScore;

  const score = Math.round((earnedPoints / totalPoints) * 100);
  categoryScores.meta = Math.round(((titleScore + descScore) / (titleMax + descMax)) * 100);
  categoryScores.headings = Math.round((headingScore / headingMax) * 100);
  categoryScores.content = Math.round((contentScore / contentMax) * 100);
  categoryScores.images = Math.round((imgScore / imgMax) * 100);
  categoryScores.links = Math.round((linkScore / linkMax) * 100);
  categoryScores.technical = Math.round((techScore / techMax) * 100);
  categoryScores.structuredData = Math.round((sdScore / sdMax) * 100);
  categoryScores.performance = Math.round((perfScore / perfMax) * 100);

  return { score, issues, warnings, passed, categoryScores };
}
