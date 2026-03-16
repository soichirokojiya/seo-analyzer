const fetch = require('node-fetch');
const https = require('https');
const fs = require('fs');

const agent = new https.Agent({ rejectUnauthorized: false });

const API = 'https://seo-analyzer-eta.vercel.app/api/analyze';

const urls = [
  'https://rank-quest.jp/',
  'https://rank-quest.jp/achievement/',
  'https://rank-quest.jp/attempt/',
  'https://rank-quest.jp/column/',
  'https://rank-quest.jp/column/achievement/',
  'https://rank-quest.jp/column/column/',
  'https://rank-quest.jp/column/column/how-to-seo/',
  'https://rank-quest.jp/column/episode/',
  'https://rank-quest.jp/column/episode/hawaiianhost/',
  'https://rank-quest.jp/column/episode/nipponsoko/',
  'https://rank-quest.jp/column/episode/persolcareer/',
  'https://rank-quest.jp/column/episode/prodig/',
  'https://rank-quest.jp/column/episode/rank-quest/',
  'https://rank-quest.jp/column/episode/setsubit/',
  'https://rank-quest.jp/column/episode/syoenetiger/',
  'https://rank-quest.jp/column/episode/tra/',
  'https://rank-quest.jp/column/episode/zilch/',
  'https://rank-quest.jp/column/industry-research/',
  'https://rank-quest.jp/column/service/',
  'https://rank-quest.jp/column/service/howtoinstagram100/',
  'https://rank-quest.jp/column/service/instagram/',
  'https://rank-quest.jp/column/service/moc-salon/',
  'https://rank-quest.jp/column/service/revenue-share/',
  'https://rank-quest.jp/column/service/second-opinion/',
  'https://rank-quest.jp/column/service/webwriter-school/',
  'https://rank-quest.jp/primaryresearch/',
  'https://rank-quest.jp/seo/',
];

async function analyzeUrl(url) {
  try {
    const res = await fetch(API, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url }),
      agent,
      timeout: 30000,
    });
    const data = await res.json();
    if (data.error) return { url, error: data.error };
    return {
      url: data.url,
      score: data.score,
      statusCode: data.statusCode,
      loadTime: data.loadTime,
      title: data.meta.title,
      titleLength: data.meta.titleLength,
      description: data.meta.description ? data.meta.description.substring(0, 80) : '(none)',
      descLength: data.meta.descriptionLength,
      h1Count: data.headings.h1Count,
      h1Text: data.headings.h1 && data.headings.h1.texts[0] || '(none)',
      wordCount: data.content.wordCount,
      charCount: data.content.charCount,
      textHtmlRatio: data.content.textToHtmlRatio,
      internalLinks: data.links.internal.count,
      externalLinks: data.links.external.count,
      brokenLinks: data.links.broken.count,
      images: data.images.total,
      imagesWithAlt: data.images.withAlt.count,
      imagesWithoutAlt: data.images.withoutAlt.count,
      hasCanonical: !!data.meta.canonical,
      hasViewport: data.technical.hasViewport,
      isHttps: data.technical.isHttps,
      lang: data.meta.lang,
      jsonLd: data.structured.jsonLd.count,
      ogp: data.structured.hasOpenGraph,
      issueCount: data.issues.length,
      warningCount: data.warnings.length,
      passedCount: data.passed.length,
      issues: data.issues,
      warnings: data.warnings,
      categoryScores: data.categoryScores,
    };
  } catch (err) {
    return { url, error: err.message };
  }
}

async function main() {
  console.log(`Analyzing ${urls.length} pages...`);

  // Process 3 at a time to avoid rate limits
  const results = [];
  for (let i = 0; i < urls.length; i += 3) {
    const batch = urls.slice(i, i + 3);
    console.log(`  Batch ${Math.floor(i/3)+1}/${Math.ceil(urls.length/3)}: ${batch.map(u => u.replace('https://rank-quest.jp', '')).join(', ')}`);
    const batchResults = await Promise.all(batch.map(u => analyzeUrl(u)));
    results.push(...batchResults);
    if (i + 3 < urls.length) await new Promise(r => setTimeout(r, 1000));
  }

  // Sort by score
  results.sort((a, b) => (a.score || 0) - (b.score || 0));

  // Output summary
  console.log('\n' + '='.repeat(100));
  console.log('SEO ANALYSIS REPORT - rank-quest.jp');
  console.log('='.repeat(100));

  // Score overview table
  console.log('\n## Score Overview\n');
  console.log('Score | URL | Title | Issues | Warnings');
  console.log('------|-----|-------|--------|--------');
  results.forEach(r => {
    if (r.error) {
      console.log(`ERROR | ${r.url} | ${r.error}`);
    } else {
      const path = r.url.replace('https://rank-quest.jp', '');
      console.log(`${r.score}/100 | ${path} | ${(r.title || '').substring(0, 40)} | ${r.issueCount} | ${r.warningCount}`);
    }
  });

  // Average score
  const validResults = results.filter(r => !r.error && r.score !== undefined);
  const avgScore = Math.round(validResults.reduce((s, r) => s + r.score, 0) / validResults.length);
  console.log(`\nAverage Score: ${avgScore}/100 (${validResults.length} pages analyzed)`);

  // Common issues
  console.log('\n## Common Issues Across Pages\n');
  const issueCounts = {};
  const warningCounts = {};
  validResults.forEach(r => {
    r.issues.forEach(i => { issueCounts[i.message] = (issueCounts[i.message] || 0) + 1; });
    r.warnings.forEach(w => { warningCounts[w.message] = (warningCounts[w.message] || 0) + 1; });
  });

  console.log('### Issues (Critical)');
  Object.entries(issueCounts).sort((a,b) => b[1]-a[1]).forEach(([msg, count]) => {
    console.log(`  [${count}/${validResults.length} pages] ${msg}`);
  });

  console.log('\n### Warnings');
  Object.entries(warningCounts).sort((a,b) => b[1]-a[1]).slice(0, 15).forEach(([msg, count]) => {
    console.log(`  [${count}/${validResults.length} pages] ${msg}`);
  });

  // Category breakdown
  console.log('\n## Category Score Averages\n');
  const catKeys = ['meta', 'headings', 'content', 'images', 'links', 'technical', 'structuredData', 'performance'];
  const catNames = { meta: 'Meta Tags', headings: 'Headings', content: 'Content', images: 'Images', links: 'Links', technical: 'Technical', structuredData: 'Structured Data', performance: 'Performance' };
  catKeys.forEach(key => {
    const avg = Math.round(validResults.reduce((s, r) => s + (r.categoryScores[key] || 0), 0) / validResults.length);
    const bar = '#'.repeat(Math.round(avg / 5)) + '.'.repeat(20 - Math.round(avg / 5));
    console.log(`  ${(catNames[key] || key).padEnd(18)} [${bar}] ${avg}%`);
  });

  // Detailed per-page
  console.log('\n## Per-Page Details\n');
  validResults.forEach(r => {
    const path = r.url.replace('https://rank-quest.jp', '');
    console.log(`--- ${path} (Score: ${r.score}/100) ---`);
    console.log(`  Title: ${r.title} (${r.titleLength} chars)`);
    console.log(`  H1: ${r.h1Text} (count: ${r.h1Count})`);
    console.log(`  Words: ${r.wordCount} | Chars: ${r.charCount} | Text/HTML: ${r.textHtmlRatio}%`);
    console.log(`  Links: ${r.internalLinks} internal, ${r.externalLinks} external, ${r.brokenLinks} broken`);
    console.log(`  Images: ${r.images} total, ${r.imagesWithAlt} with alt, ${r.imagesWithoutAlt} without alt`);
    console.log(`  Canonical: ${r.hasCanonical ? 'Yes' : 'No'} | OGP: ${r.ogp ? 'Yes' : 'No'} | JSON-LD: ${r.jsonLd}`);
    if (r.issues.length > 0) console.log(`  Issues: ${r.issues.map(i => i.message).join('; ')}`);
    if (r.warnings.length > 0) console.log(`  Warnings: ${r.warnings.map(w => w.message).join('; ')}`);
    console.log('');
  });

  // Save JSON
  fs.writeFileSync('/Users/apple/seo-analyzer/report.json', JSON.stringify(results, null, 2));
  console.log('Full report saved to report.json');
}

main().catch(console.error);
