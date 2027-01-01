// SPDX-License-Identifier: MPL-2.0
// @colocated-env browser

import {
  assertEquals as harnessAssertEquals,
  runTests,
  type TestCase,
} from "../../../../../chrome/test/utils/test_harness.ts";
import {
  prepareUploadFiles,
  type UploadFileReaderDependencies,
} from "./UploadFileReader.sys.mts";

function assertEquals<T>(actual: T, expected: T, message: string): void {
  harnessAssertEquals(actual, expected, message);
}

function fakeDeps(
  kinds: Record<string, string | null>,
  created: string[] = [],
): UploadFileReaderDependencies {
  return {
    kind: (path) => Promise.resolve(kinds[path] ?? null),
    isAbsolute: (path) => /^[A-Za-z]:\\/.test(path),
    mimeType: (path) => path.endsWith(".mp4") ? "video/mp4" : "",
    create: (path, type) => {
      created.push(`${path}|${type}`);
      return Promise.resolve(
        new File([], path.split("\\").pop() ?? "", { type }),
      );
    },
  };
}

async function testMakesFilesInOrderWithType(): Promise<void> {
  const created: string[] = [];
  const result = await prepareUploadFiles(
    ["C:\\v\\a.mp4", "C:\\v\\b.txt"],
    fakeDeps({ "C:\\v\\a.mp4": "regular", "C:\\v\\b.txt": "regular" }, created),
  );
  assertEquals(result.ok, true, "both files exist");
  assertEquals(
    created.join(","),
    "C:\\v\\a.mp4|video/mp4,C:\\v\\b.txt|application/octet-stream",
    "created in order, MIME type from the extension, octet-stream if unknown",
  );
  if (result.ok) {
    assertEquals(result.files[0].name, "a.mp4", "first file name");
    assertEquals(result.files[0].type, "video/mp4", "first file type");
  }
}

async function testMissingFileFailsWithoutCreating(): Promise<void> {
  const created: string[] = [];
  const result = await prepareUploadFiles(
    ["C:\\v\\a.mp4", "C:\\v\\gone.mp4"],
    fakeDeps({ "C:\\v\\a.mp4": "regular" }, created),
  );
  assertEquals(result.ok, false, "a missing file fails the upload");
  if (!result.ok) {
    assertEquals(
      result.error,
      "file not found: C:\\v\\gone.mp4",
      "names the missing path",
    );
  }
  assertEquals(created.length, 0, "nothing created when one path is bad");
}

async function testDirectoryAndRelativeRejected(): Promise<void> {
  const dir = await prepareUploadFiles(
    ["C:\\v"],
    fakeDeps({ "C:\\v": "directory" }),
  );
  assertEquals(dir.ok ? "" : dir.error, "not a file: C:\\v", "directory");
  const rel = await prepareUploadFiles(["v\\a.mp4"], fakeDeps({}));
  assertEquals(
    rel.ok ? "" : rel.error,
    "path is not absolute: v\\a.mp4",
    "relative path",
  );
}

async function testBadInputRejected(): Promise<void> {
  for (const input of [[], "C:\\a.mp4", ["  "], [42], null]) {
    const result = await prepareUploadFiles(input, fakeDeps({}));
    assertEquals(result.ok, false, `rejects ${JSON.stringify(input)}`);
  }
}

async function testCreateFailureReported(): Promise<void> {
  const deps = fakeDeps({ "C:\\v\\a.mp4": "regular" });
  deps.create = () => Promise.reject(new Error("locked"));
  const result = await prepareUploadFiles(["C:\\v\\a.mp4"], deps);
  assertEquals(result.ok, false, "a file that cannot be opened fails");
}

export async function runAllTests(): Promise<void> {
  const tests: TestCase[] = [
    {
      name: "makes files in order with type",
      fn: testMakesFilesInOrderWithType,
    },
    {
      name: "missing file fails without creating",
      fn: testMissingFileFailsWithoutCreating,
    },
    {
      name: "directory and relative path rejected",
      fn: testDirectoryAndRelativeRejected,
    },
    { name: "bad input rejected", fn: testBadInputRejected },
    { name: "create failure reported", fn: testCreateFailureReported },
  ];
  await runTests("UploadFileReader.test.mts", tests);
}
