const express = require('express');
const cheerio = require('cheerio');
const fetch = require('node-fetch');
const { URL } = require('url');
const path = require('path');

const app = express();
const PORT = 3456;

app.use(express.static(path.join(__dirname, 'public')));
app.use(express.json());

// SEO Analysis endpoint
app.post('/api/analyze', async (req, res) => {
  const { url } = req.body;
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

    // Calculate score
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
});

// --- Analysis Functions ---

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
    title,
    titleLength: title.length,
    description: metaDesc,
    descriptionLength: metaDesc.length,
    keywords: metaKeywords,
    canonical,
    robots,
    viewport,
    charset,
    lang,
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

  const h1Count = headings.h1.count;
  const hasProperHierarchy = checkHeadingHierarchy(structure);

  return { ...headings, structure, h1Count, hasProperHierarchy };
}

function checkHeadingHierarchy(structure) {
  if (structure.length === 0) return false;
  for (let i = 1; i < structure.length; i++) {
    if (structure[i].level - structure[i - 1].level > 1) return false;
  }
  return true;
}

function analyzeContent($, html) {
  // Remove script/style tags for text analysis
  const clone = cheerio.load(html);
  clone('script, style, noscript').remove();
  const bodyText = clone('body').text().replace(/\s+/g, ' ').trim();
  const words = bodyText.split(/\s+/).filter(w => w.length > 0);
  const wordCount = words.length;

  // Character count (useful for Japanese)
  const charCount = bodyText.replace(/\s/g, '').length;

  // Keyword density (top words)
  const wordFreq = {};
  words.forEach(w => {
    const lower = w.toLowerCase().replace(/[^\w\u3000-\u9fff\uf900-\ufaff]/g, '');
    if (lower.length > 2) {
      wordFreq[lower] = (wordFreq[lower] || 0) + 1;
    }
  });
  const topKeywords = Object.entries(wordFreq)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 20)
    .map(([word, count]) => ({
      word,
      count,
      density: ((count / Math.max(wordCount, 1)) * 100).toFixed(2),
    }));

  // Paragraphs
  const paragraphs = $('p').length;
  const avgParagraphLength = paragraphs > 0
    ? Math.round($('p').map((_, el) => $(el).text().trim().length).get().reduce((a, b) => a + b, 0) / paragraphs)
    : 0;

  return {
    wordCount,
    charCount,
    paragraphs,
    avgParagraphLength,
    topKeywords,
    textToHtmlRatio: ((bodyText.length / Math.max(html.length, 1)) * 100).toFixed(1),
  };
}

function analyzeLinks($, parsedUrl) {
  const links = $('a[href]');
  const internal = [];
  const external = [];
  const nofollow = [];
  const broken = []; // href="#" or empty
  let hasNofollowExternal = 0;

  links.each((_, el) => {
    const href = $(el).attr('href') || '';
    const rel = $(el).attr('rel') || '';
    const text = $(el).text().trim().substring(0, 60);
    const isNofollow = rel.includes('nofollow');

    if (!href || href === '#' || href.startsWith('javascript:')) {
      broken.push({ href, text });
      return;
    }

    try {
      const linkUrl = new URL(href, parsedUrl.origin);
      if (linkUrl.hostname === parsedUrl.hostname) {
        internal.push({ href: linkUrl.href, text, nofollow: isNofollow });
      } else {
        external.push({ href: linkUrl.href, text, nofollow: isNofollow });
        if (isNofollow) hasNofollowExternal++;
      }
    } catch {
      broken.push({ href, text });
    }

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
  const withAlt = [];
  const withoutAlt = [];
  const largeSrc = [];

  images.each((_, el) => {
    const src = $(el).attr('src') || $(el).attr('data-src') || '';
    const alt = $(el).attr('alt');
    const width = $(el).attr('width');
    const height = $(el).attr('height');
    const loading = $(el).attr('loading');

    const info = { src: src.substring(0, 100), alt: alt || '', width, height, loading };
    if (alt !== undefined && alt.trim().length > 0) {
      withAlt.push(info);
    } else {
      withoutAlt.push(info);
    }
  });

  return {
    total: images.length,
    withAlt: { count: withAlt.length },
    withoutAlt: { count: withoutAlt.length, images: withoutAlt.slice(0, 10) },
    lazyLoaded: images.filter((_, el) => $(el).attr('loading') === 'lazy').length,
    withDimensions: images.filter((_, el) => $(el).attr('width') && $(el).attr('height')).length,
  };
}

function analyzeTechnical($, html, headers, parsedUrl) {
  const isHttps = parsedUrl.protocol === 'https:';
  const hasViewport = !!$('meta[name="viewport"]').attr('content');
  const hasCharset = !!($('meta[charset]').length || html.match(/charset=/i));
  const htmlSize = Buffer.byteLength(html, 'utf8');
  const hasHreflang = $('link[hreflang]').length > 0;
  const hasAmpVersion = $('link[rel="amphtml"]').length > 0;

  // Check for common issues
  const hasInlineStyles = $('[style]').length;
  const hasDeprecatedTags = $('font, center, marquee, blink, frameset, frame').length;

  // Security headers
  const hasXFrameOptions = !!headers['x-frame-options'];
  const hasCSP = !!headers['content-security-policy'];
  const hasHSTS = !!headers['strict-transport-security'];

  // Compression
  const contentEncoding = headers['content-encoding'] || 'none';

  return {
    isHttps,
    hasViewport,
    hasCharset,
    htmlSize,
    htmlSizeKb: (htmlSize / 1024).toFixed(1),
    hasHreflang,
    hasAmpVersion,
    inlineStyles: hasInlineStyles,
    deprecatedTags: hasDeprecatedTags,
    contentEncoding,
    securityHeaders: {
      xFrameOptions: hasXFrameOptions,
      csp: hasCSP,
      hsts: hasHSTS,
    },
  };
}

function analyzeStructuredData($, html) {
  const jsonLdScripts = $('script[type="application/ld+json"]');
  const jsonLd = [];
  jsonLdScripts.each((_, el) => {
    try {
      const data = JSON.parse($(el).html());
      jsonLd.push({
        type: data['@type'] || (Array.isArray(data['@graph']) ? 'Graph' : 'Unknown'),
        summary: JSON.stringify(data).substring(0, 200),
      });
    } catch {}
  });

  const hasMicrodata = $('[itemscope]').length > 0;
  const hasRdfa = $('[typeof]').length > 0;
  const hasOpenGraph = $('meta[property^="og:"]').length > 0;
  const hasTwitterCards = $('meta[name^="twitter:"]').length > 0;

  return {
    jsonLd: { count: jsonLd.length, items: jsonLd },
    hasMicrodata,
    hasRdfa,
    hasOpenGraph,
    hasTwitterCards,
    totalTypes: jsonLd.length + (hasMicrodata ? 1 : 0) + (hasRdfa ? 1 : 0),
  };
}

function analyzeSocial($) {
  const og = {};
  $('meta[property^="og:"]').each((_, el) => {
    og[$(el).attr('property')] = $(el).attr('content') || '';
  });

  const twitter = {};
  $('meta[name^="twitter:"]').each((_, el) => {
    twitter[$(el).attr('name')] = $(el).attr('content') || '';
  });

  return { og, twitter };
}

// --- Scoring Engine ---

function calculateScore(result) {
  const issues = [];
  const warnings = [];
  const passed = [];
  const categoryScores = {};

  let totalPoints = 0;
  let earnedPoints = 0;

  // === 1. Title Tag (15 points) ===
  const titleMax = 15;
  totalPoints += titleMax;
  let titleScore = 0;
  if (!result.meta.title) {
    issues.push({ category: 'Meta', message: 'Title tag is missing', impact: 'high' });
  } else {
    titleScore += 5;
    if (result.meta.titleLength >= 20 && result.meta.titleLength <= 60) {
      titleScore += 10;
      passed.push({ category: 'Meta', message: `Title length is optimal (${result.meta.titleLength} chars)` });
    } else if (result.meta.titleLength > 60) {
      titleScore += 5;
      warnings.push({ category: 'Meta', message: `Title is too long (${result.meta.titleLength} chars, recommended: 20-60)`, impact: 'medium' });
    } else {
      titleScore += 3;
      warnings.push({ category: 'Meta', message: `Title is too short (${result.meta.titleLength} chars, recommended: 20-60)`, impact: 'medium' });
    }
  }
  earnedPoints += titleScore;

  // === 2. Meta Description (15 points) ===
  const descMax = 15;
  totalPoints += descMax;
  let descScore = 0;
  if (!result.meta.description) {
    issues.push({ category: 'Meta', message: 'Meta description is missing', impact: 'high' });
  } else {
    descScore += 5;
    if (result.meta.descriptionLength >= 70 && result.meta.descriptionLength <= 160) {
      descScore += 10;
      passed.push({ category: 'Meta', message: `Meta description length is optimal (${result.meta.descriptionLength} chars)` });
    } else if (result.meta.descriptionLength > 160) {
      descScore += 5;
      warnings.push({ category: 'Meta', message: `Meta description is too long (${result.meta.descriptionLength} chars)`, impact: 'medium' });
    } else {
      descScore += 3;
      warnings.push({ category: 'Meta', message: `Meta description is too short (${result.meta.descriptionLength} chars)`, impact: 'medium' });
    }
  }
  earnedPoints += descScore;

  // === 3. Headings (15 points) ===
  const headingMax = 15;
  totalPoints += headingMax;
  let headingScore = 0;
  if (result.headings.h1Count === 1) {
    headingScore += 7;
    passed.push({ category: 'Headings', message: 'Exactly one H1 tag found' });
  } else if (result.headings.h1Count === 0) {
    issues.push({ category: 'Headings', message: 'H1 tag is missing', impact: 'high' });
  } else {
    headingScore += 3;
    warnings.push({ category: 'Headings', message: `Multiple H1 tags found (${result.headings.h1Count})`, impact: 'medium' });
  }
  if (result.headings.h2.count > 0) {
    headingScore += 4;
    passed.push({ category: 'Headings', message: `${result.headings.h2.count} H2 tags found` });
  } else {
    warnings.push({ category: 'Headings', message: 'No H2 tags found', impact: 'medium' });
  }
  if (result.headings.hasProperHierarchy) {
    headingScore += 4;
    passed.push({ category: 'Headings', message: 'Heading hierarchy is proper' });
  } else {
    warnings.push({ category: 'Headings', message: 'Heading hierarchy has gaps (e.g., H1 -> H3 skipping H2)', impact: 'low' });
  }
  earnedPoints += headingScore;

  // === 4. Content (15 points) ===
  const contentMax = 15;
  totalPoints += contentMax;
  let contentScore = 0;
  if (result.content.wordCount >= 300) {
    contentScore += 8;
    passed.push({ category: 'Content', message: `Word count is sufficient (${result.content.wordCount} words)` });
  } else if (result.content.wordCount >= 100) {
    contentScore += 4;
    warnings.push({ category: 'Content', message: `Content is thin (${result.content.wordCount} words, recommended: 300+)`, impact: 'medium' });
  } else {
    issues.push({ category: 'Content', message: `Very little content (${result.content.wordCount} words)`, impact: 'high' });
  }
  const ratio = parseFloat(result.content.textToHtmlRatio);
  if (ratio >= 15) {
    contentScore += 7;
    passed.push({ category: 'Content', message: `Good text-to-HTML ratio (${ratio}%)` });
  } else if (ratio >= 8) {
    contentScore += 4;
    warnings.push({ category: 'Content', message: `Low text-to-HTML ratio (${ratio}%)`, impact: 'low' });
  } else {
    contentScore += 1;
    warnings.push({ category: 'Content', message: `Very low text-to-HTML ratio (${ratio}%)`, impact: 'medium' });
  }
  earnedPoints += contentScore;

  // === 5. Images (10 points) ===
  const imgMax = 10;
  totalPoints += imgMax;
  let imgScore = 0;
  if (result.images.total === 0) {
    warnings.push({ category: 'Images', message: 'No images found on page', impact: 'low' });
    imgScore += 5; // Not necessarily bad
  } else {
    const altRatio = result.images.withAlt.count / result.images.total;
    if (altRatio >= 0.9) {
      imgScore += 7;
      passed.push({ category: 'Images', message: `${Math.round(altRatio * 100)}% of images have alt text` });
    } else if (altRatio >= 0.5) {
      imgScore += 4;
      warnings.push({ category: 'Images', message: `Only ${Math.round(altRatio * 100)}% of images have alt text`, impact: 'medium' });
    } else {
      imgScore += 1;
      issues.push({ category: 'Images', message: `Only ${Math.round(altRatio * 100)}% of images have alt text`, impact: 'medium' });
    }
    if (result.images.lazyLoaded > 0) {
      imgScore += 3;
      passed.push({ category: 'Images', message: `${result.images.lazyLoaded} images use lazy loading` });
    } else if (result.images.total > 3) {
      warnings.push({ category: 'Images', message: 'No lazy loading detected for images', impact: 'low' });
    }
  }
  earnedPoints += imgScore;

  // === 6. Links (10 points) ===
  const linkMax = 10;
  totalPoints += linkMax;
  let linkScore = 0;
  if (result.links.internal.count > 0) {
    linkScore += 5;
    passed.push({ category: 'Links', message: `${result.links.internal.count} internal links found` });
  } else {
    issues.push({ category: 'Links', message: 'No internal links found', impact: 'medium' });
  }
  if (result.links.external.count > 0) {
    linkScore += 3;
    passed.push({ category: 'Links', message: `${result.links.external.count} external links found` });
  } else {
    warnings.push({ category: 'Links', message: 'No external links found', impact: 'low' });
  }
  if (result.links.broken.count === 0) {
    linkScore += 2;
    passed.push({ category: 'Links', message: 'No broken links detected' });
  } else {
    warnings.push({ category: 'Links', message: `${result.links.broken.count} potentially broken links`, impact: 'medium' });
  }
  earnedPoints += linkScore;

  // === 7. Technical (10 points) ===
  const techMax = 10;
  totalPoints += techMax;
  let techScore = 0;
  if (result.technical.isHttps) {
    techScore += 3;
    passed.push({ category: 'Technical', message: 'HTTPS is enabled' });
  } else {
    issues.push({ category: 'Technical', message: 'Site is not using HTTPS', impact: 'high' });
  }
  if (result.technical.hasViewport) {
    techScore += 3;
    passed.push({ category: 'Technical', message: 'Viewport meta tag is set' });
  } else {
    issues.push({ category: 'Technical', message: 'Viewport meta tag is missing (not mobile-friendly)', impact: 'high' });
  }
  if (result.meta.lang) {
    techScore += 2;
    passed.push({ category: 'Technical', message: `Language attribute set (${result.meta.lang})` });
  } else {
    warnings.push({ category: 'Technical', message: 'HTML lang attribute is missing', impact: 'medium' });
  }
  if (result.meta.canonical) {
    techScore += 2;
    passed.push({ category: 'Technical', message: 'Canonical URL is set' });
  } else {
    warnings.push({ category: 'Technical', message: 'Canonical URL is not set', impact: 'medium' });
  }
  earnedPoints += techScore;

  // === 8. Structured Data (5 points) ===
  const sdMax = 5;
  totalPoints += sdMax;
  let sdScore = 0;
  if (result.structured.jsonLd.count > 0 || result.structured.hasMicrodata) {
    sdScore += 3;
    passed.push({ category: 'Structured Data', message: `Structured data found (${result.structured.jsonLd.count} JSON-LD blocks)` });
  } else {
    warnings.push({ category: 'Structured Data', message: 'No structured data (JSON-LD/Microdata) found', impact: 'medium' });
  }
  if (result.structured.hasOpenGraph) {
    sdScore += 2;
    passed.push({ category: 'Structured Data', message: 'Open Graph tags found' });
  } else {
    warnings.push({ category: 'Structured Data', message: 'No Open Graph tags found', impact: 'low' });
  }
  earnedPoints += sdScore;

  // === 5. Performance hint (5 points) ===
  const perfMax = 5;
  totalPoints += perfMax;
  let perfScore = 0;
  if (result.loadTime < 1000) {
    perfScore += 5;
    passed.push({ category: 'Performance', message: `Fast server response (${result.loadTime}ms)` });
  } else if (result.loadTime < 3000) {
    perfScore += 3;
    warnings.push({ category: 'Performance', message: `Moderate server response time (${result.loadTime}ms)`, impact: 'medium' });
  } else {
    perfScore += 1;
    issues.push({ category: 'Performance', message: `Slow server response time (${result.loadTime}ms)`, impact: 'high' });
  }
  earnedPoints += perfScore;

  const score = Math.round((earnedPoints / totalPoints) * 100);

  // Category scores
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

app.listen(PORT, () => {
  console.log(`SEO Analyzer running at http://localhost:${PORT}`);
});
