// SPDX-License-Identifier: MPL-2.0
// @colocated-env browser

import {
  assertEquals,
  runTests,
  type TestCase,
} from "../../../test/utils/test_harness.ts";
import { foldText, foldTextWithMap } from "../utils/text-fold.ts";

function testFoldsVietnamese(): void {
  assertEquals(foldText("Tin chưa đọc"), "tin chua doc", "marks and đ");
  assertEquals(foldText("Đồng bộ"), "dong bo", "uppercase Đ");
  assertEquals(foldText("Nhảy tới tin chưa đọc"), "nhay toi tin chua doc", "");
  assertEquals(foldText("Ghim ỨNG DỤNG"), "ghim ung dung", "uppercase marks");
}

function testDecomposedInput(): void {
  // "ệ" typed as e + U+0323 + U+0302 (decomposed, as some IMEs emit it).
  assertEquals(foldText("Vi\u0065\u0323\u0302t"), "viet", "NFD input");
}

function testLeavesOtherScriptsAlone(): void {
  assertEquals(foldText("New Tab"), "new tab", "ASCII lowercases only");
  assertEquals(foldText("新しいタブ"), "新しいタブ", "CJK unchanged");
  // Japanese dakuten are marks too, but folding them would merge different
  // words; only Latin letters lose their marks.
  assertEquals(foldText("ブックマーク"), "ブックマーク", "kana keep dakuten");
  assertEquals(foldText("Café"), "cafe", "other Latin marks fold");
}

function testMapPointsBackToOriginal(): void {
  const original = "Mở Đồng bộ";
  const { folded, map } = foldTextWithMap(original);
  assertEquals(folded, "mo dong bo", "folded text");
  const start = folded.indexOf("dong");
  assertEquals(
    original.slice(map[start], map[start + 4]),
    "Đồng",
    "range maps back to the accented word",
  );
  assertEquals(map[folded.length], original.length, "end sentinel");
}

function testMapWithDecomposedInput(): void {
  const original = "Vie\u0323\u0302t Nam";
  const { folded, map } = foldTextWithMap(original);
  assertEquals(folded, "viet nam", "folded");
  assertEquals(
    original.slice(map[0], map[4]),
    "Vie\u0323\u0302t",
    "marks stay inside the mapped range",
  );
}

const tests: TestCase[] = [
  { name: "folds Vietnamese marks and đ", fn: testFoldsVietnamese },
  { name: "folds decomposed input", fn: testDecomposedInput },
  { name: "leaves other scripts alone", fn: testLeavesOtherScriptsAlone },
  { name: "index map points back to original", fn: testMapPointsBackToOriginal },
  { name: "index map with decomposed input", fn: testMapWithDecomposedInput },
];

export async function runAllTests(): Promise<void> {
  await runTests("textFold.test.ts", tests);
}
