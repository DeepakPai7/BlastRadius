import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { DEFAULT_IGNORE_DIRS } from "../dependency/graphBuilder";
import { isSupportedSourceFile } from "../parser/sourceParser";

const TAR_BLOCK_SIZE = 512;
const IGNORE_DIR_SET = new Set<string>(DEFAULT_IGNORE_DIRS);

export interface ExtractTarOptions {
  maxUncompressedBytes?: number;
  maxExtractedFiles?: number;
  maxExtractedBytes?: number;
}

export interface ExtractTarResult {
  extractedFiles: number;
  extractedBytes: number;
}

const DEFAULT_MAX_UNCOMPRESSED_BYTES = 100 * 1024 * 1024;
const DEFAULT_MAX_EXTRACTED_FILES = 3000;
const DEFAULT_MAX_EXTRACTED_BYTES = 80 * 1024 * 1024;

function readNullTerminatedAscii(buf: Buffer, start: number, length: number): string {
  const slice = buf.subarray(start, start + length);
  const nullIdx = slice.indexOf(0);
  const clean = nullIdx === -1 ? slice : slice.subarray(0, nullIdx);
  return clean.toString("utf8").trim();
}

function readTarOctal(buf: Buffer, start: number, length: number): number {
  const raw = readNullTerminatedAscii(buf, start, length);
  if (!raw) {
    return 0;
  }
  const value = Number.parseInt(raw, 8);
  if (!Number.isFinite(value) || value < 0) {
    throw new Error("Invalid tar archive header size.");
  }
  return value;
}

function isZeroBlock(buf: Buffer, offset: number): boolean {
  for (let i = 0; i < TAR_BLOCK_SIZE; i++) {
    if (buf[offset + i] !== 0) {
      return false;
    }
  }
  return true;
}

function parsePaxPath(data: Buffer): string | null {
  const text = data.toString("utf8");
  let idx = 0;
  while (idx < text.length) {
    const spaceIdx = text.indexOf(" ", idx);
    if (spaceIdx === -1) {
      break;
    }
    const len = Number.parseInt(text.slice(idx, spaceIdx), 10);
    if (!Number.isFinite(len) || len <= 0) {
      break;
    }
    const record = text.slice(spaceIdx + 1, idx + len - 1);
    const eqIdx = record.indexOf("=");
    if (eqIdx !== -1 && record.slice(0, eqIdx) === "path") {
      return record.slice(eqIdx + 1);
    }
    idx += len;
  }
  return null;
}

function sanitizeArchiveRelativePath(rawEntryPath: string): string | null {
  const posix = rawEntryPath.replace(/\\/g, "/").replace(/^\.\//, "");
  if (!posix || posix.includes("\0") || posix.startsWith("/") || /^[A-Za-z]:/.test(posix)) {
    return null;
  }

  // GitHub tarballs wrap every file inside a single top-level "<owner>-<repo>-<sha>/" folder.
  const firstSlash = posix.indexOf("/");
  if (firstSlash === -1) {
    return null;
  }
  const stripped = posix.slice(firstSlash + 1);
  if (!stripped) {
    return null;
  }

  const normalized = path.posix.normalize(stripped);
  if (
    normalized === "." ||
    normalized === ".." ||
    normalized.startsWith("../") ||
    normalized.startsWith("/") ||
    normalized.includes("\0")
  ) {
    throw new Error(`Unsafe path detected in repository archive: "${rawEntryPath}".`);
  }

  return normalized;
}

function shouldIgnoreRelativePath(relPosix: string): boolean {
  const segments = relPosix.split("/");
  const dirSegments = segments.slice(0, -1);
  if (dirSegments.some((seg) => IGNORE_DIR_SET.has(seg))) {
    return true;
  }
  return !isSupportedSourceFile(segments[segments.length - 1] ?? "");
}

/**
 * Safely decompresses a GitHub .tar.gz archive and writes only supported JS/TS
 * regular files into targetDir without invoking external `tar` or `git` binaries.
 */
export function extractGitHubTarball(
  gzipBuffer: Buffer,
  targetDir: string,
  options: ExtractTarOptions = {},
): ExtractTarResult {
  const maxUncompressedBytes =
    options.maxUncompressedBytes ?? DEFAULT_MAX_UNCOMPRESSED_BYTES;
  const maxExtractedFiles =
    options.maxExtractedFiles ?? DEFAULT_MAX_EXTRACTED_FILES;
  const maxExtractedBytes =
    options.maxExtractedBytes ?? DEFAULT_MAX_EXTRACTED_BYTES;

  let tarBuffer: Buffer;
  try {
    tarBuffer = zlib.gunzipSync(gzipBuffer, {
      maxOutputLength: maxUncompressedBytes,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (/maxOutputLength/i.test(message)) {
      throw new Error(
        `Repository archive exceeds the maximum uncompressed size limit (${Math.round(maxUncompressedBytes / (1024 * 1024))} MB).`,
      );
    }
    throw new Error(`Failed to decompress repository archive: ${message}`);
  }

  const targetRootAbs = path.resolve(targetDir);
  let offset = 0;
  let pendingLongName: string | null = null;
  let pendingPaxPath: string | null = null;
  let extractedFiles = 0;
  let extractedBytes = 0;

  while (offset + TAR_BLOCK_SIZE <= tarBuffer.length) {
    if (isZeroBlock(tarBuffer, offset)) {
      break;
    }

    const nameField = readNullTerminatedAscii(tarBuffer, offset, 100);
    const size = readTarOctal(tarBuffer, offset + 124, 12);
    const typeFlagByte = tarBuffer[offset + 156];
    const typeFlag = typeFlagByte === 0 ? "0" : String.fromCharCode(typeFlagByte);
    const prefix = readNullTerminatedAscii(tarBuffer, offset + 345, 155);

    const dataStart = offset + TAR_BLOCK_SIZE;
    const dataEnd = dataStart + size;
    const paddedSize = Math.ceil(size / TAR_BLOCK_SIZE) * TAR_BLOCK_SIZE;
    offset = dataStart + paddedSize;

    if (dataEnd > tarBuffer.length) {
      throw new Error("Repository archive is truncated or corrupted.");
    }

    // GNU long filename metadata entry
    if (typeFlag === "L") {
      pendingLongName = readNullTerminatedAscii(tarBuffer, dataStart, size);
      continue;
    }

    // PAX extended header for the next entry
    if (typeFlag === "x") {
      pendingPaxPath = parsePaxPath(tarBuffer.subarray(dataStart, dataEnd));
      continue;
    }

    // Global PAX header (e.g., GitHub embeds commit hash comment here)
    if (typeFlag === "g") {
      continue;
    }

    const rawPath =
      pendingPaxPath ??
      pendingLongName ??
      (prefix ? `${prefix}/${nameField}` : nameField);
    pendingLongName = null;
    pendingPaxPath = null;

    // Only extract regular files ('0' or legacy NUL). Skip directories, symlinks, hardlinks, etc.
    if (typeFlag !== "0") {
      continue;
    }

    const relPosix = sanitizeArchiveRelativePath(rawPath);
    if (!relPosix || shouldIgnoreRelativePath(relPosix)) {
      continue;
    }

    extractedFiles += 1;
    if (extractedFiles > maxExtractedFiles) {
      throw new Error(
        `Repository contains more than ${maxExtractedFiles} supported JS/TS source files (limit exceeded).`,
      );
    }

    extractedBytes += size;
    if (extractedBytes > maxExtractedBytes) {
      throw new Error(
        `Extracted JS/TS source files exceed the ${Math.round(maxExtractedBytes / (1024 * 1024))} MB limit.`,
      );
    }

    const destAbs = path.resolve(targetRootAbs, relPosix);
    const relativeCheck = path.relative(targetRootAbs, destAbs);
    if (
      !relativeCheck ||
      relativeCheck.startsWith("..") ||
      path.isAbsolute(relativeCheck)
    ) {
      throw new Error(`Unsafe target path rejected: "${relPosix}".`);
    }

    fs.mkdirSync(path.dirname(destAbs), { recursive: true });
    fs.writeFileSync(destAbs, tarBuffer.subarray(dataStart, dataEnd));
  }

  return { extractedFiles, extractedBytes };
}
