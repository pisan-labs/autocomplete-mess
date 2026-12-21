/**
 * The page's Content-Security-Policy, added to the built HTML as a <meta>
 * tag (vite.config.ts), so `vite dev` keeps working. What a meta tag cannot
 * carry (frame-ancestors) is a header in netlify.toml.
 *
 * Hashes, each checked against its file by the tests:
 * - THEME_INIT_CSP: the HintWise theme snippet, inline at the top of <head>;
 * - FOOTER_STYLE_CSP: the <style> inside the HintWise footer's shadow root;
 * - SIGN_IN_STYLE_CSP: the sign-in panel's one <style> block
 *   (src/lib/signin-styles.ts, added by mountSignIn);
 * - GOOGLE_G_STYLE_ATTRS_CSP: the two style attributes inside Google's G
 *   (src/lib/google-g-light.svg, unmodified as Google's branding rules ask),
 *   allowed by hash with 'unsafe-hashes'.
 *
 * The sign-in parts, and Cloudflare Turnstile (which the sign-in panel loads
 * when the platform asks for a check), are in the policy only while
 * src/shared/config.ts switches sign-in on.
 */
import { SIGN_IN_ENABLED } from './src/shared/config';

export const THEME_INIT_CSP = "'sha256-GhyjaPQKUCt6Zif2GMbTG7M6cUY6iW77/obk7CBvquk='";
export const FOOTER_STYLE_CSP = "'sha256-4VDViIffTKl8oDDJg58VHCVBOHSQm7GPM7eZ1fAKuzc='";
export const SIGN_IN_STYLE_CSP = "'sha256-riDx+e8PuqEqVZnqIQJuEdyilsR6UvNLZlmo1dcUBUQ='";
export const GOOGLE_G_STYLE_ATTRS_CSP = [
  "'sha256-QIjW/+aUzfg58HcITJNHkkCTGmLovNUIQbL+Zq2TsIE='",
  "'sha256-2LBff+ZJlJxkM8SFdDjtw2nmc28qZvirrWOZ1lfthg8='",
] as const;

const TURNSTILE = 'https://challenges.cloudflare.com';
// The widget's frame fetches from a subdomain (hintwise-workflow knowledge, 2026-11-28).
const TURNSTILE_FRAMES = `${TURNSTILE} https://*.challenges.cloudflare.com`;

export function cspFor(signIn: boolean): string {
  return [
    "default-src 'self'",
    signIn ? `script-src 'self' ${THEME_INIT_CSP} ${TURNSTILE}` : `script-src 'self' ${THEME_INIT_CSP}`,
    signIn
      ? `style-src 'self' ${FOOTER_STYLE_CSP} ${SIGN_IN_STYLE_CSP} 'unsafe-hashes' ${GOOGLE_G_STYLE_ATTRS_CSP.join(' ')}`
      : `style-src 'self' ${FOOTER_STYLE_CSP}`,
    "img-src 'self' data:",
    // auth.hintwise.org: the HintWise analytics beacon, and sign-in when it is on.
    "connect-src 'self' https://auth.hintwise.org",
    ...(signIn ? [`frame-src ${TURNSTILE_FRAMES}`] : []),
    "base-uri 'none'",
    "form-action 'self'",
    "object-src 'none'",
  ].join('; ');
}

export const CSP = cspFor(SIGN_IN_ENABLED);
