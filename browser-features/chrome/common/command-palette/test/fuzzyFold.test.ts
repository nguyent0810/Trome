// SPDX-License-Identifier: MPL-2.0
// @colocated-env browser

import {
  assert,
  assertEquals,
  runTests,
  type TestCase,
} from "../../../test/utils/test_harness.ts";
import { type FuzzyTarget, fuzzyScore, fuzzySearch } from "../fuzzy.ts";
import { getHighlightSegments } from "../utils/highlight.ts";

const target = (label: string, keywords: string[] = []): FuzzyTarget => ({
  id: label,
  label,
  description: "",
  category: "test",
  keywords,
});

const labels = (items: FuzzyTarget[]): string[] => items.map((i) => i.label);

function testUnaccentedQueryFindsVietnamese(): void {
  const items = [
    target("Mở thẻ mới"),
    target("Tin chưa đọc"),
    target("Đồng bộ"),
    target("Zalo"),
  ];
  assertEquals(labels(fuzzySearch("tin chua doc", items))[0], "Tin chưa đọc", "");
  assertEquals(labels(fuzzySearch("dong bo", items))[0], "Đồng bộ", "đ -> d");
  assertEquals(labels(fuzzySearch("zalo", items))[0], "Zalo", "plain ASCII");
  assertEquals(labels(fuzzySearch("mo the", items))[0], "Mở thẻ mới", "");
}

function testFoldedKeywords(): void {
  const item = target("Settings", ["Cài đặt"]);
  assert(fuzzyScore("cai dat", item) > 0, "keyword matches without marks");
}

function testAccentedQueryPrefersExactMarks(): void {
  const items = [target("Dòng chảy"), target("Đồng bộ")];
  assertEquals(labels(fuzzySearch("đồng", items))[0], "Đồng bộ", "exact marks first");
  assertEquals(labels(fuzzySearch("dòng", items))[0], "Dòng chảy", "exact marks first");
}

function testAccentedQueryStillMatches(): void {
  // Typing with marks must keep finding labels written with the same marks.
  assert(fuzzyScore("chưa đọc", target("Tin chưa đọc")) > 0, "accented words");
}

function testHighlightMapsToAccentedText(): void {
  const segments = getHighlightSegments("dong bo", "Mở Đồng bộ");
  const matched = segments.filter((s) => s.matched).map((s) => s.text).join("");
  assertEquals(matched, "Đồng bộ", "highlight covers the accented words");
  assertEquals(segments.map((s) => s.text).join(""), "Mở Đồng bộ", "text intact");
}

function testPerKeystrokeBudget(): void {
  const words = ["Mở", "thẻ", "mới", "Đồng", "bộ", "Tin", "chưa", "đọc", "Ghim",
    "ứng", "dụng", "Lịch", "sử", "Dấu", "trang", "Tải", "xuống", "Chia", "đôi"];
  const items: FuzzyTarget[] = [];
  for (let i = 0; i < 500; i++) {
    const label = `${words[i % words.length]} ${words[(i * 7) % words.length]} ${
      words[(i * 13) % words.length]
    } ${i}`;
    items.push(target(label, [`kw${i}`, "Cài đặt"]));
  }
  items.push(target("Tin chưa đọc"));
  const query = "tin chua doc";
  // Warm up once (labels are folded on first sight), then time each prefix
  // of the query as it is typed.
  fuzzySearch(query, items);
  let worst = 0;
  for (let n = 1; n <= query.length; n++) {
    const start = performance.now();
    fuzzySearch(query.slice(0, n), items);
    worst = Math.max(worst, performance.now() - start);
  }
  console.log(`[fuzzyFold] worst keystroke over 500 items: ${worst.toFixed(2)} ms`);
  assert(worst <= 8, `keystroke took ${worst.toFixed(2)} ms (budget 8 ms)`);
}

function testExactMarksBeatFoldedPrefix(): void {
  // A word match with the marks as typed outranks a folded-only prefix.
  const exact = fuzzyScore("đồng", target("Cài đặt đồng bộ"));
  const folded = fuzzyScore("đồng", target("Dòng chảy"));
  assert(exact > folded, `exact marks ${exact} > folded prefix ${folded}`);
  const items = [target("Dòng chảy"), target("Cài đặt đồng bộ")];
  assertEquals(labels(fuzzySearch("đồng", items))[0], "Cài đặt đồng bộ", "");
}

function testDecomposedQueryGetsExactBonus(): void {
  // "việt" typed decomposed (e + U+0323 + U+0302) ranks like the composed form.
  const items = [target("Viết thư"), target("Đi Việt Nam")];
  assertEquals(
    labels(fuzzySearch("vi\u0065\u0323\u0302t", items))[0],
    "Đi Việt Nam",
    "decomposed query",
  );
  assertEquals(
    fuzzyScore("vi\u0065\u0323\u0302t", items[1]),
    fuzzyScore("việt", items[1]),
    "same score as composed",
  );
}

function testCacheFollowsKeywordChanges(): void {
  const item = target("Settings", ["alpha"]);
  assert(fuzzyScore("beta", item) === 0, "no match yet");
  item.keywords = ["beta"];
  assert(fuzzyScore("beta", item) > 0, "new keyword is seen");
  item.description = "gamma";
  assert(fuzzyScore("gamma", item) > 0, "new description is seen");
}

const tests: TestCase[] = [
  { name: "unaccented query finds Vietnamese labels", fn: testUnaccentedQueryFindsVietnamese },
  { name: "keywords match without marks", fn: testFoldedKeywords },
  { name: "accented query prefers exact marks", fn: testAccentedQueryPrefersExactMarks },
  { name: "accented query still matches", fn: testAccentedQueryStillMatches },
  { name: "highlight maps to accented text", fn: testHighlightMapsToAccentedText },
  { name: "exact marks beat a folded prefix", fn: testExactMarksBeatFoldedPrefix },
  { name: "decomposed query gets the exact bonus", fn: testDecomposedQueryGetsExactBonus },
  { name: "cache follows keyword changes", fn: testCacheFollowsKeywordChanges },
  { name: "per-keystroke budget with 500 items", fn: testPerKeystrokeBudget },
];

export async function runAllTests(): Promise<void> {
  await runTests("fuzzyFold.test.ts", tests);
}
