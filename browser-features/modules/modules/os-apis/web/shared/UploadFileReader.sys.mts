/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this file,
 * You can obtain one at http://mozilla.org/MPL/2.0/. */

/**
 * Files for upload, made in the parent from paths a trusted caller gave.
 *
 * Each File is backed by the file on disk (File.createFromFileName), so it
 * crosses to the content process as a blob reference: no bytes are read or
 * copied here, and a 1 GB video attaches as fast as a 1 KB one. The old path
 * (read every byte, send `Array.from(bytes)` over IPC) took 2 s for 20 MB
 * and crashed the browser at 200 MB.
 *
 * File paths must never come from a web content process; only the OS API
 * (parent) calls this.
 */

/** Type given to a file whose type the MIME service does not know. */
export const DEFAULT_MIME_TYPE = "application/octet-stream";

export type PreparedUploadFiles =
  | { ok: true; files: File[] }
  | { ok: false; error: string };

export interface UploadFileReaderDependencies {
  /** "regular", "directory", or null when nothing is there. */
  kind(path: string): Promise<string | null>;
  isAbsolute(path: string): boolean;
  mimeType(path: string): string;
  create(path: string, type: string): Promise<File>;
}

function guessMimeType(path: string): string {
  try {
    const file = Cc["@mozilla.org/file/local;1"].createInstance(Ci.nsIFile);
    file.initWithPath(path);
    return Cc["@mozilla.org/mime;1"].getService(Ci.nsIMIMEService)
      .getTypeFromFile(file);
  } catch {
    return "";
  }
}

const DEFAULT_DEPENDENCIES: UploadFileReaderDependencies = {
  kind: async (path) => {
    try {
      const info = await IOUtils.stat(path);
      return info.type ?? null;
    } catch {
      return null;
    }
  },
  isAbsolute: (path) => PathUtils.isAbsolute(path),
  mimeType: guessMimeType,
  create: (path, type) =>
    (File as unknown as {
      createFromFileName(p: string, bag?: { type?: string }): Promise<File>;
    }).createFromFileName(path, type ? { type } : {}),
};

/**
 * Files for `paths`, in order. Fails as a whole, naming the first path that
 * is empty, relative, missing, or not a regular file.
 */
export async function prepareUploadFiles(
  paths: unknown,
  dependencies: UploadFileReaderDependencies = DEFAULT_DEPENDENCIES,
): Promise<PreparedUploadFiles> {
  if (!Array.isArray(paths) || paths.length === 0) {
    return { ok: false, error: "paths must be a non-empty array of strings" };
  }
  for (const path of paths) {
    if (typeof path !== "string" || path.trim().length === 0) {
      return { ok: false, error: "every path must be a non-empty string" };
    }
    if (!dependencies.isAbsolute(path)) {
      return { ok: false, error: `path is not absolute: ${path}` };
    }
    const kind = await dependencies.kind(path);
    if (kind !== "regular") {
      return {
        ok: false,
        error: kind === null
          ? `file not found: ${path}`
          : `not a file: ${path}`,
      };
    }
  }
  try {
    const files: File[] = [];
    for (const path of paths as string[]) {
      // Unknown type: application/octet-stream, as the old byte path sent.
      const type = dependencies.mimeType(path) || DEFAULT_MIME_TYPE;
      files.push(await dependencies.create(path, type));
    }
    return { ok: true, files };
  } catch (error) {
    console.error("[WebScraper] Failed to prepare upload files:", error);
    return { ok: false, error: `could not open file: ${String(error)}` };
  }
}
