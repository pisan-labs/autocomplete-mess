import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { CSP, FOOTER_STYLE_CSP, THEME_INIT_CSP } from '../csp';

// Values from claude-built-apps (main, 21 December 2026):
// footerHtml('autocomplete-mess') from scripts/site-footer.mjs,
// platform/src/analytics/hw-events.js, and platform/src/theme/README.md
// ("The values"). When the owner changes the footer or the theme switch,
// regenerate the copies and these pins (docs/new-app-guide.md, section 6).
const FOOTER_SHA256 = '27f1642e720936ff90b9093ca9e4dac204f28e52d818f77b15f3ac6c2f3c1545';
const HW_EVENTS_SHA256 = '60a5d0f1b298e7e2d9f2d64108bdc6a4543488d6abb60d5f3cb6506d20eba9ff';
const HW_THEME_SHA256 = '8e78682bb6c0f0a30c20687122363ec3a5bf020df14faaa5235a99d065d71d9c';
const THEME_INIT_SNIPPET =
  "<script>(function(){var t;try{t=localStorage.getItem('hw-theme')}catch{}if(t!=='light'&&t!=='dark')t=window.matchMedia&&matchMedia('(prefers-color-scheme: dark)').matches?'dark':'light';document.documentElement.setAttribute('data-theme',t)})();</script>";

const html = readFileSync('index.html', 'utf8');
const sha256hex = (s: string | Buffer) => createHash('sha256').update(s).digest('hex');
const cspHash = (s: string) => `'sha256-${createHash('sha256').update(s).digest('base64')}'`;

describe('the HintWise footer', () => {
  const start = html.indexOf('<site-footer data-site-footer>');
  const end = html.indexOf('</site-footer>') + '</site-footer>'.length;
  const footer = html.slice(start, end);

  it('appears once, byte for byte, in the HTML the server sends, after #app', () => {
    expect(html.split('data-site-footer').length - 1).toBe(1);
    expect(sha256hex(footer)).toBe(FOOTER_SHA256);
    expect(start).toBeGreaterThan(html.lastIndexOf('</main>'));
    expect(html.slice(end).trim()).toBe('</body>\n</html>');
  });

  it('names this app in its email subject', () => {
    expect(footer).toContain('subject=Project%20idea%20(via%20autocomplete-mess)');
  });

  it('has its style allowed by the CSP hash', () => {
    const style = footer.slice(footer.indexOf('<style>') + '<style>'.length, footer.indexOf('</style>'));
    expect(cspHash(style)).toBe(FOOTER_STYLE_CSP);
    expect(CSP).toContain(FOOTER_STYLE_CSP);
  });

  it('is not put beside the app: body is not a row flexbox', () => {
    const css = readFileSync('src/styles.css', 'utf8');
    const body = css.slice(css.indexOf('\nbody {'), css.indexOf('}', css.indexOf('\nbody {')));
    expect(body).not.toContain('display: flex');
  });
});

describe('HintWise analytics', () => {
  it('hw-events.js is the unchanged copy', () => {
    expect(sha256hex(readFileSync('public/hw-events.js'))).toBe(HW_EVENTS_SHA256);
  });

  it('is loaded in <head> for this app', () => {
    const head = html.slice(0, html.indexOf('</head>'));
    expect(head).toContain('<script defer src="/hw-events.js" data-app="autocomplete-mess"></script>');
  });
});

describe('the light and dark mode switch', () => {
  it('hw-theme.js is the unchanged copy', () => {
    expect(sha256hex(readFileSync('src/lib/hw-theme.js'))).toBe(HW_THEME_SHA256);
  });

  it('the head snippet comes first in <head>, and the button is in the header', () => {
    const head = html.slice(html.indexOf('<head>') + '<head>'.length).trimStart();
    expect(head.startsWith(THEME_INIT_SNIPPET)).toBe(true);
    const header = html.slice(html.indexOf('<header'), html.indexOf('</header>'));
    expect(header).toContain('<hw-theme-toggle></hw-theme-toggle>');
    // Before the sign-in controls, as the platform asks.
    expect(header.indexOf('hw-theme-toggle')).toBeLessThan(header.indexOf('id="signin"'));
  });

  it('main.ts imports the switch before the stylesheet', () => {
    const main = readFileSync('src/main.ts', 'utf8');
    const sw = main.indexOf("import './lib/hw-theme.js'");
    expect(sw).toBeGreaterThanOrEqual(0);
    expect(main.indexOf("import './styles.css'")).toBeGreaterThan(sw);
  });

  it('defines the dark colours for the switch and for the device setting, alike', () => {
    const css = readFileSync('src/styles.css', 'utf8');
    const block = (marker: string) => {
      const open = css.indexOf('{', css.indexOf(marker));
      return css.slice(open + 1, css.indexOf('}', open));
    };
    const viaSwitch = block(':root[data-theme="dark"]');
    expect(viaSwitch).toContain('--bg:');
    expect(block(':root:not([data-theme="light"])')).toBe(viaSwitch);
    expect(css).toContain('hw-theme-toggle { display: none !important; }');
  });
});

describe('Content-Security-Policy', () => {
  it('allows the inline theme snippet by its hash, and nothing else inline', () => {
    const script = html.slice(html.indexOf('<script>') + '<script>'.length, html.indexOf('</script>'));
    expect(cspHash(script)).toBe(THEME_INIT_CSP);
    expect(CSP).toContain(`script-src 'self' ${THEME_INIT_CSP}`);
    expect(CSP).not.toContain('unsafe-inline');
    expect(CSP).not.toContain('unsafe-eval');
    expect(html.match(/<script>/g)).toHaveLength(1);
  });

  it('lets the page reach only itself and the analytics beacon', () => {
    expect(CSP).toContain("connect-src 'self' https://auth.hintwise.org");
    expect(CSP).toContain("object-src 'none'");
    expect(CSP).toContain("base-uri 'none'");
  });
});

describe('page basics', () => {
  it('has the HintWise favicon, a canonical link to hintwise.org, and a description', () => {
    expect(html).toContain('<link rel="icon" href="data:image/svg+xml,%3Csvg');
    expect(html).toContain('<link rel="canonical" href="https://autocomplete-mess.hintwise.org/" />');
    expect(html).toMatch(/<meta name="description" content="[^"]{50,}"/);
  });

  it('links only the hintwise.org address of this app', () => {
    for (const file of ['index.html', 'public/robots.txt', 'public/sitemap.xml']) {
      expect(readFileSync(file, 'utf8')).not.toMatch(/netlify\.app|pisan\.me/);
    }
    expect(readFileSync('public/robots.txt', 'utf8')).toContain('Sitemap: https://autocomplete-mess.hintwise.org/sitemap.xml');
  });
});

describe('netlify.toml', () => {
  const toml = readFileSync('netlify.toml', 'utf8');
  it('builds with Node 22 and sets the security headers', () => {
    expect(toml).toContain('NODE_VERSION = "22"');
    expect(toml).toContain(`Content-Security-Policy = "frame-ancestors 'none'"`);
    expect(toml).toContain('Referrer-Policy = "strict-origin"');
    expect(toml).toContain('X-Content-Type-Options = "nosniff"');
  });

  it('moves the host’s own name for the site to its address, page and API alike (AM.7)', () => {
    expect(toml).toMatch(
      /\[\[redirects\]\]\s+from = "https:\/\/autocomplete-mess\.netlify\.app\/\*"\s+to = "https:\/\/autocomplete-mess\.hintwise\.org\/:splat"\s+status = 301\s+force = true/,
    );
  });
});

describe('the ignore command in netlify.toml', () => {
  const toml = readFileSync('netlify.toml', 'utf8');
  const command = /^ {2}ignore = '([^']*)'$/m.exec(toml)?.[1] ?? '';
  // A real commit (CI's shallow checkout has HEAD): with a made-up one, git
  // would fail and the old command would look right for the wrong reason.
  const head = spawnSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).stdout.trim();
  const run = (cached: string, commit: string) =>
    spawnSync('sh', ['-c', command], { env: { ...process.env, CACHED_COMMIT_REF: cached, COMMIT_REF: commit } }).status;

  it('builds a first build or a build without cache, where Netlify sets both refs to the same commit', () => {
    expect(head).toMatch(/^[0-9a-f]{40}$/);
    expect(command).toContain('git diff --quiet');
    expect(run(head, head)).not.toBe(0);
  });

  it('builds when there is no earlier build to compare with', () => {
    expect(run('', head)).not.toBe(0);
  });
});
