/**
 * The page's Content-Security-Policy, added to the built HTML as a <meta>
 * tag (vite.config.ts), so `vite dev` keeps working. What a meta tag cannot
 * carry (frame-ancestors) is a header in netlify.toml.
 *
 * Hashes, each checked against its file by test/platform-copies.test.ts:
 * - THEME_INIT_CSP: the HintWise theme snippet, inline at the top of <head>;
 * - FOOTER_STYLE_CSP: the <style> inside the HintWise footer's shadow root.
 */
export const THEME_INIT_CSP = "'sha256-GhyjaPQKUCt6Zif2GMbTG7M6cUY6iW77/obk7CBvquk='";
export const FOOTER_STYLE_CSP = "'sha256-4VDViIffTKl8oDDJg58VHCVBOHSQm7GPM7eZ1fAKuzc='";

export const CSP = [
  "default-src 'self'",
  `script-src 'self' ${THEME_INIT_CSP}`,
  `style-src 'self' ${FOOTER_STYLE_CSP}`,
  "img-src 'self' data:",
  // auth.hintwise.org: the HintWise analytics beacon.
  "connect-src 'self' https://auth.hintwise.org",
  "base-uri 'none'",
  "form-action 'self'",
  "object-src 'none'",
].join('; ');
