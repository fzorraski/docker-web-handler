/** Leading bytes inspected to decide whether a file is plain text. Mirrors the backend's TextContentSniffer. */
export const LOG_SAMPLE_LENGTH = 8192

// A null entry matches any byte.
const ARCHIVE_SIGNATURES: (number | null)[][] = [
  [0x1f, 0x8b],                                     // gzip
  [0x50, 0x4b, 0x03, 0x04],                         // zip
  [0x50, 0x4b, 0x05, 0x06],                         // empty zip
  [0x42, 0x5a, 0x68, null, 0x31, 0x41, 0x59],       // bzip2
  [0xfd, 0x37, 0x7a, 0x58, 0x5a],                   // xz
  [0x28, 0xb5, 0x2f, 0xfd],                         // zstd
  [0x37, 0x7a, 0xbc, 0xaf, 0x27, 0x1c],             // 7z
]

/**
 * True when the bytes carry an archive signature or a NUL byte. UTF-16 text has NUL bytes
 * and is reported as binary on purpose: the analyzer decodes UTF-8 only.
 */
export function looksBinary(bytes: Uint8Array): boolean {
  const sample = bytes.subarray(0, LOG_SAMPLE_LENGTH)
  const hasSignature = ARCHIVE_SIGNATURES.some(sig =>
    sample.length >= sig.length && sig.every((b, i) => b === null || sample[i] === b))
  return hasSignature || sample.includes(0)
}

/**
 * Checks the start of a file before it is uploaded, so a compressed or binary file is
 * refused at once instead of after the whole upload. A file that cannot be read here is
 * let through: the server runs the same check.
 */
export async function isBinaryFile(file: File): Promise<boolean> {
  try {
    const buffer = await file.slice(0, LOG_SAMPLE_LENGTH).arrayBuffer()
    return looksBinary(new Uint8Array(buffer))
  } catch {
    return false
  }
}
