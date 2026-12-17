package br.com.fzdevx.domain.shared;

/**
 * Tells plain text apart from binary or compressed content by its leading bytes.
 * Log uploads are accepted with any filename, so the content is what decides whether a
 * file can be analyzed: a binary file has few line breaks and would be read as a handful
 * of enormous "lines".
 */
public final class TextContentSniffer {

    /** Number of leading bytes worth inspecting. */
    public static final int SAMPLE_LENGTH = 8192;

    private TextContentSniffer() {}

    /**
     * Returns true when the first {@code length} bytes of {@code sample} carry an archive
     * signature or a NUL byte. UTF-8 text never contains NUL; UTF-16 text does, and is
     * reported as binary on purpose because the analyzer decodes UTF-8 only.
     */
    public static boolean looksBinary(byte[] sample, int length) {
        if (sample == null) return false;
        int end = Math.min(Math.max(length, 0), Math.min(sample.length, SAMPLE_LENGTH));
        if (hasArchiveSignature(sample, end)) return true;
        for (int i = 0; i < end; i++) {
            if (sample[i] == 0) return true;
        }
        return false;
    }

    private static boolean hasArchiveSignature(byte[] data, int end) {
        return startsWith(data, end, 0x1F, 0x8B)                              // gzip
                || startsWith(data, end, 'P', 'K', 0x03, 0x04)                // zip
                || startsWith(data, end, 'P', 'K', 0x05, 0x06)                // empty zip
                || startsWith(data, end, 'B', 'Z', 'h', -1, 0x31, 0x41, 0x59) // bzip2
                || startsWith(data, end, 0xFD, '7', 'z', 'X', 'Z')            // xz
                || startsWith(data, end, 0x28, 0xB5, 0x2F, 0xFD)              // zstd
                || startsWith(data, end, '7', 'z', 0xBC, 0xAF, 0x27, 0x1C);   // 7z
    }

    /** A negative expected value matches any byte. */
    private static boolean startsWith(byte[] data, int end, int... expected) {
        if (end < expected.length) return false;
        for (int i = 0; i < expected.length; i++) {
            if (expected[i] >= 0 && (data[i] & 0xFF) != expected[i]) return false;
        }
        return true;
    }
}
