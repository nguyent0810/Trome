// SPDX-License-Identifier: MPL-2.0

import { segmentJapaneseText, isCJKLocale } from "./utils/budouxSegmenter.ts";
import { foldText } from "./utils/text-fold.ts";

export interface FuzzyTarget {
  id: string;
  label: string;
  description: string;
  category: string;
  keywords: string[];
}

export interface ScoredResult<T extends FuzzyTarget> {
  item: T;
  score: number;
}

/** Lowercased (or accent-folded) fields of a target. */
interface PreparedTarget {
  label: string;
  labelWords: string[];
  description: string;
  keywords: string[];
}

interface TargetFields {
  raw: PreparedTarget;
  folded: PreparedTarget;
}

/** Fields are prepared once per target object, not on every keystroke. */
const preparedTargets = new WeakMap<
  FuzzyTarget,
  { source: string; fields: TargetFields }
>();

function prepare(
  target: FuzzyTarget,
  transform: (text: string) => string,
): PreparedTarget {
  const label = transform(target.label);
  return {
    label,
    labelWords: label.split(/\s+/),
    description: transform(target.description),
    keywords: target.keywords.map(transform),
  };
}

function fieldsOf(target: FuzzyTarget): TargetFields {
  const cached = preparedTargets.get(target);
  // Targets are plain objects; a caller may relabel one in place.
  if (cached && cached.source === target.label) return cached.fields;
  const fields: TargetFields = {
    raw: prepare(target, (text) => text.toLowerCase()),
    folded: prepare(target, foldText),
  };
  preparedTargets.set(target, { source: target.label, fields });
  return fields;
}

function singleWordScore(q: string, target: PreparedTarget): number {
  const label = target.label;

  if (label.startsWith(q)) return 100 + q.length;

  if (target.labelWords.some((w) => w.startsWith(q))) return 80 + q.length;

  if (label.includes(q)) return 60 + q.length;

  if (target.keywords.some((kw) => kw.includes(q))) return 50 + q.length;

  if (target.description.includes(q)) return 30 + q.length;

  let score = 0;
  let qi = 0;
  for (let i = 0; i < label.length && qi < q.length; i++) {
    if (label[i] === q[qi]) {
      score += 1;
      qi++;
    }
  }
  if (qi === q.length) return score;

  return 0;
}

interface QueryWord {
  raw: string;
  folded: string;
}

/** One point for matching the marks exactly as typed. */
const EXACT_MARKS_BONUS = 1;

/**
 * A word scores on the text as written and on the accent-folded text, so
 * "dong bo" finds "Đồng bộ", while "đồng" ranks "Đồng bộ" above "Dòng chảy".
 */
function wordScore(word: QueryWord, fields: TargetFields): number {
  const exact = singleWordScore(word.raw, fields.raw);
  const folded = singleWordScore(word.folded, fields.folded);
  return Math.max(exact > 0 ? exact + EXACT_MARKS_BONUS : 0, folded);
}

/**
 * Splits a query into search terms. For CJK/Thai locales,
 * uses Budoux segmentation to handle text without spaces.
 * Falls back to whitespace splitting for other locales.
 */
function segmentQuery(query: string): string[] {
  const trimmed = query.trim().toLowerCase();
  if (!trimmed) return [];

  if (isCJKLocale()) {
    try {
      const segments = segmentJapaneseText(trimmed);
      if (segments.length > 1) return segments;
    } catch (error) {
      console.error("[CommandPalette]", error);
    }
  }

  return trimmed.split(/\s+/).filter(Boolean);
}

/** Segments and folds the query once for a whole search. */
function prepareQuery(query: string): QueryWord[] {
  const words = segmentQuery(query);
  const list = words.length <= 1 ? [query.trim().toLowerCase()] : words;
  return list.map((raw) => ({ raw, folded: foldText(raw) }));
}

function scorePrepared(words: QueryWord[], target: FuzzyTarget): number {
  const fields = fieldsOf(target);
  let totalScore = 0;
  for (const word of words) {
    const score = wordScore(word, fields);
    if (score === 0) return 0;
    totalScore += score;
  }
  return totalScore;
}

export function fuzzyScore(query: string, target: FuzzyTarget): number {
  return scorePrepared(prepareQuery(query), target);
}

export function fuzzySearch<T extends FuzzyTarget>(
  query: string,
  items: T[],
  limit = 50,
): T[] {
  const normalizedQuery = query.trim();
  if (!normalizedQuery) return items;

  const words = prepareQuery(normalizedQuery);
  const results: ScoredResult<T>[] = [];
  for (const item of items) {
    const score = scorePrepared(words, item);
    if (score > 0) {
      results.push({ item, score });
    }
  }

  results.sort((a, b) => b.score - a.score);
  return results.slice(0, limit).map((r) => r.item);
}
