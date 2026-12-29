/* -*- indent-tabs-mode: nil; js-indent-level: 2 -*-
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

/** URL patterns of the always-awake list. Pure. */

/** Returns the lowercased hostname of a URL, or null for non-URLs. */
function getHostname(url: string): string | null {
  try {
    return new URL(url).hostname.toLowerCase();
  } catch {
    return null;
  }
}

/** Builds a case-insensitive regexp from a pattern with `*` wildcards. */
function wildcardToRegExp(pattern: string, prefix = ""): RegExp {
  const escaped = pattern
    .replace(/[.+?^${}()|[\]\\]/g, "\\$&")
    .replace(/\*+/g, ".*");
  return new RegExp(`^${prefix}${escaped}$`, "i");
}

/**
 * The matching rules of the retired tab-sleep exclusion feature: an
 * unanchored glob over the whole URL. Migrated patterns keep this meaning so
 * they do not silently stop protecting.
 */
function legacyGlobMatch(url: string, lowerPattern: string): boolean {
  try {
    const escaped = lowerPattern
      .replace(/[.+?^${}()|[\]\\]/g, "\\$&")
      .replace(/\*+/g, ".*");
    return new RegExp(escaped, "i").test(url);
  } catch {
    return url.toLowerCase().includes(lowerPattern);
  }
}

/**
 * Turns a Unicode domain pattern (`bücher.de`, `*.bücher.de`) into the
 * punycode form URLs carry. Anything that is not a plain domain comes back
 * unchanged.
 */
function toAsciiDomainPattern(pattern: string): string {
  // deno-lint-ignore no-control-regex
  if (/^[\x00-\x7f]*$/.test(pattern) || /[/:]/.test(pattern)) {
    return pattern;
  }
  const wildcard = pattern.startsWith("*.");
  const domain = wildcard ? pattern.slice(2) : pattern;
  try {
    const host = new URL(`http://${domain}/`).hostname;
    return wildcard ? `*.${host}` : host;
  } catch {
    return pattern;
  }
}

const DOMAIN_PATTERN = /^\*\.[a-z0-9][a-z0-9.-]*$|^[a-z0-9][a-z0-9.-]*$/i;

/**
 * Matches a URL against one exclusion pattern.
 *
 * Supported forms:
 * - `example.com` matches the domain and its subdomains
 * - `*.example.com` matches the domain and its subdomains
 * - `https://example.com/path/*` matches a full URL with `*` wildcards
 *
 * A full URL without `*` is treated as a prefix, so
 * `https://mail.example.com` also matches paths below it. Anything that is
 * not one of these forms (bare `*`, infix wildcards, path fragments) falls
 * back to the legacy tab-sleep matching so migrated exclusions keep
 * protecting the tabs they used to.
 */
export function matchPattern(url: string, pattern: string): boolean {
  const trimmed = pattern.trim();
  if (!trimmed) {
    return false;
  }

  const lowerPattern = trimmed.toLowerCase();
  const hasScheme = lowerPattern.includes("://");
  const hasPath = lowerPattern.includes("/");

  if (hasScheme || hasPath) {
    // Patterns without a scheme still describe a host and path, so match them
    // against the full URL with an optional scheme.
    const prefix = hasScheme ? "" : "(?:[a-z][a-z0-9+.-]*:)?//";
    const regex = wildcardToRegExp(
      lowerPattern.includes("*") ? lowerPattern : `${lowerPattern}*`,
      prefix,
    );
    if (regex.test(url)) {
      return true;
    }
    return legacyGlobMatch(url, lowerPattern);
  }

  const asciiPattern = toAsciiDomainPattern(lowerPattern);
  if (DOMAIN_PATTERN.test(asciiPattern)) {
    const domain = asciiPattern.startsWith("*.")
      ? asciiPattern.slice(2)
      : asciiPattern;
    const hostname = getHostname(url);
    if (hostname) {
      return hostname === domain || hostname.endsWith(`.${domain}`);
    }

    // Non-URL strings (about:, chrome:, etc.) fall back to a substring match.
    return url.toLowerCase().includes(lowerPattern);
  }

  return legacyGlobMatch(url, lowerPattern);
}

/** Whether any exclusion pattern matches the URL. */
export function shouldExcludeUrl(url: string, patterns: string[]): boolean {
  return patterns.some((pattern) => matchPattern(url, pattern));
}
