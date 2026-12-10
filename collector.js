// Software Radar collector — official vendor sources only.
// Runs in GitHub Actions (Node.js 22+). No third-party API or proxy is used.
// Unsupported sources are explicitly marked rather than populated with guessed values.

const fs = require('node:fs/promises');

const USER_AGENT = 'SoftwareRadar/1.0 (+https://github.com/juni13sky-creator/Software-Radar)';
const TIMEOUT_MS = 20000;

const products = [
  { id: 'apache-httpd', group: 'WEB SERVERS', name: 'Apache HTTP Server', branch: '2.4.x', kind: 'html-regex', url: 'https://httpd.apache.org/download.cgi', regex: /\b2\.4\.\d+\b/g },
  { id: 'tomcat-9', group: 'WEB SERVERS', name: 'Apache Tomcat', branch: '9.0.x', kind: 'html-regex', url: 'https://tomcat.apache.org/download-90.cgi', regex: /\b9\.0\.\d+\b/g },
  { id: 'tomcat-10', group: 'WEB SERVERS', name: 'Apache Tomcat', branch: '10.1.x', kind: 'html-regex', url: 'https://tomcat.apache.org/download-10.cgi', regex: /\b10\.1\.\d+\b/g },
  { id: 'tomcat-11', group: 'WEB SERVERS', name: 'Apache Tomcat', branch: '11.0.x', kind: 'html-regex', url: 'https://tomcat.apache.org/download-11.cgi', regex: /\b11\.0\.\d+\b/g },
  { id: 'temurin', group: 'RUNTIME / FRAMEWORK / PLATFORM', name: 'Java (Temurin)', branch: 'LTS releases', kind: 'unsupported', url: 'https://adoptium.net/temurin/releases/' },
  { id: 'openssl', group: 'RUNTIME / FRAMEWORK / PLATFORM', name: 'OpenSSL', branch: '3.x', kind: 'html-regex', url: 'https://openssl-library.org/source/', regex: /\bopenssl-?(3\.\d+\.\d+)\b/gi },
  ...['8.2', '8.3', '8.4', '8.5'].map(branch => ({ id: `php-${branch}`, group: 'RUNTIME / FRAMEWORK / PLATFORM', name: 'PHP', branch: `${branch}.x`, kind: 'html-regex', url: 'https://www.php.net/releases/', regex: new RegExp(`\\b${branch.replace('.', '\\.')}\\.\\d+\\b`, 'g') })),
  ...['22', '24', '26'].map(major => ({ id: `node-${major}`, group: 'RUNTIME / FRAMEWORK / PLATFORM', name: 'Node.js', branch: `${major}.x`, kind: 'node-json', major, url: 'https://nodejs.org/dist/index.json' })),
  { id: 'dotnet-10', group: 'RUNTIME / FRAMEWORK / PLATFORM', name: 'Microsoft .NET', branch: '10.x', kind: 'dotnet-json', url: 'https://dotnetcli.blob.core.windows.net/dotnet/release-metadata/10.0/releases.json' },
  { id: 'aspnet-10', group: 'RUNTIME / FRAMEWORK / PLATFORM', name: 'ASP.NET Core', branch: '10.x', kind: 'dotnet-json', url: 'https://dotnetcli.blob.core.windows.net/dotnet/release-metadata/10.0/releases.json' },
  { id: 'solr-9', group: 'SEARCH / MIDDLEWARE', name: 'Apache Solr', branch: '9.x', kind: 'html-regex', url: 'https://solr.apache.org/downloads.html', regex: /\b9\.\d+\.\d+\b/g },
  { id: 'solr-10', group: 'SEARCH / MIDDLEWARE', name: 'Apache Solr', branch: '10.x', kind: 'html-regex', url: 'https://solr.apache.org/downloads.html', regex: /\b10\.\d+\.\d+\b/g },
  { id: 'sql-server', group: 'DATABASES', name: 'Microsoft SQL Server', branch: '2017 / 2019 / 2022 / 2025', kind: 'unsupported', url: 'https://learn.microsoft.com/en-us/troubleshoot/sql/releases/download-and-install-latest-updates' },
  { id: 'oracle-db', group: 'DATABASES', name: 'Oracle Database', branch: '19c / 21c / 26ai', kind: 'unsupported', url: 'https://www.oracle.com/database/technologies/critical-patch-updates.html' },
  { id: 'mongodb', group: 'DATABASES', name: 'MongoDB', branch: '8.0.x', kind: 'unsupported', url: 'https://www.mongodb.com/try/download/community' }
];

const windowsTargets = [
  { name: 'Windows Server 2025', url: 'https://learn.microsoft.com/en-us/windows/release-health/windows-server-release-info' },
  { name: 'Windows Server 2022', url: 'https://learn.microsoft.com/en-us/windows/release-health/windows-server-release-info' },
  { name: 'Windows Server 2019', url: 'https://learn.microsoft.com/en-us/windows/release-health/windows-server-release-info' },
  { name: 'Windows Server 2016', url: 'https://learn.microsoft.com/en-us/windows/release-health/windows-server-release-info' },
  { name: 'Windows 11 · 25H2', url: 'https://learn.microsoft.com/en-us/windows/release-health/windows11-release-information' }
];

function compareVersions(a, b) {
  const aa = String(a).split(/[.-]/).map(x => Number(x) || 0);
  const bb = String(b).split(/[.-]/).map(x => Number(x) || 0);
  for (let i = 0; i < Math.max(aa.length, bb.length); i++) {
    const diff = (aa[i] || 0) - (bb[i] || 0);
    if (diff) return diff;
  }
  return 0;
}

async function getText(url) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const response = await fetch(url, {
      headers: { 'user-agent': USER_AGENT, 'accept': 'application/json,text/html;q=0.9,*/*;q=0.8' },
      signal: controller.signal
    });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    return await response.text();
  } finally {
    clearTimeout(timer);
  }
}

async function collect(item, cache) {
  const result = {
    id: item.id, group: item.group, name: item.name, branch: item.branch,
    version: null, releaseDate: null, status: 'not_collected',
    statusMessage: '', sourceUrl: item.url, checkedAt: new Date().toISOString()
  };

  if (item.kind === 'unsupported') {
    result.statusMessage = 'Official source recorded; automated parser not implemented yet.';
    return result;
  }

  try {
    if (item.kind === 'node-json') {
      const key = item.url;
      if (!cache.has(key)) cache.set(key, getText(item.url).then(text => JSON.parse(text)));
      const rows = (await cache.get(key)).filter(row => row.version && row.version.startsWith(`v${item.major}.`) && !/(^|[-.])(rc|nightly|canary)/i.test(row.version));
      rows.sort((a, b) => compareVersions(a.version, b.version));
      const latest = rows.at(-1);
      if (!latest) throw new Error(`No stable ${item.major}.x release found in official index`);
      result.version = latest.version.replace(/^v/, '');
      result.releaseDate = latest.date || null;
    } else if (item.kind === 'dotnet-json') {
      const key = item.url;
      if (!cache.has(key)) cache.set(key, getText(item.url).then(text => JSON.parse(text)));
      const releases = (await cache.get(key)).releases || [];
      const candidates = releases.filter(r => r['release-version']).sort((a, b) => compareVersions(a['release-version'], b['release-version']));
      const latest = candidates.at(-1);
      if (!latest) throw new Error('No release-version found in official .NET metadata');
      result.version = latest['release-version'];
      result.releaseDate = latest['release-date'] || null;
    } else if (item.kind === 'html-regex') {
      const key = item.url;
      if (!cache.has(key)) cache.set(key, getText(item.url));
      const html = await cache.get(key);
      const matches = [...html.matchAll(item.regex)].map(match => match[1] || match[0]);
      const versions = [...new Set(matches)].filter(value => /^\d+(?:\.\d+){1,3}$/.test(value));
      versions.sort(compareVersions);
      if (!versions.length) throw new Error('Official page loaded, but no matching version was parsed');
      result.version = versions.at(-1);
      // Do not infer a release date from a page's modification date.
      result.releaseDate = null;
    }
    result.status = 'live';
    result.statusMessage = result.releaseDate ? 'Parsed from official vendor source.' : 'Version parsed from official vendor source; release date not reliably exposed by this parser.';
  } catch (error) {
    result.status = 'unavailable';
    result.statusMessage = error.name === 'AbortError' ? 'Official source timed out.' : `Collection failed: ${error.message}`;
  }
  return result;
}

async function main() {
  const cache = new Map();
  const collected = [];
  const results = await Promise.all(products.map(item => collect(item, cache)));
  for (const result of results) {
    collected.push(result);
    console.log(`${result.status.padEnd(12)} ${result.name} ${result.branch}: ${result.version || '—'} (${result.statusMessage})`);
  }

  const output = {
    schemaVersion: 1,
    generatedAt: new Date().toISOString(),
    status: 'collected',
    products: collected,
    windowsUpdates: [],
    windowsStatus: 'not_collected',
    windowsStatusMessage: 'Windows KB/build extraction is not implemented yet. No snapshot values are presented as live data.',
    windowsSources: windowsTargets,
    sources: {
      note: 'Official vendor sources only. A live status means a version was parsed; it does not imply every field (such as release date) was available.',
      collectorVersion: '1.0.0'
    }
  };

  await fs.writeFile('versions.json', `${JSON.stringify(output, null, 2)}\n`, 'utf8');
  console.log(`\nWrote versions.json with ${collected.length} tracked entries.`);
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
