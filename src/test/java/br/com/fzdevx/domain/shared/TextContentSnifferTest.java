package br.com.fzdevx.domain.shared;

import org.junit.jupiter.api.Test;

import java.nio.charset.StandardCharsets;
import java.util.Arrays;

import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

class TextContentSnifferTest {

    private static boolean looksBinary(byte[] data) {
        return TextContentSniffer.looksBinary(data, data.length);
    }

    @Test
    void plainTextIsAccepted() {
        assertFalse(looksBinary("2026-05-11 10:00:00,123 INFO  [app] (thread-1) started\n".getBytes(StandardCharsets.UTF_8)));
    }

    @Test
    void accentedUtf8AndTabsAreAccepted() {
        assertFalse(looksBinary("ERRO\tfalha na operação — usuário não encontrado\r\n".getBytes(StandardCharsets.UTF_8)));
    }

    @Test
    void latin1TextIsAccepted() {
        assertFalse(looksBinary("operação concluída\n".getBytes(StandardCharsets.ISO_8859_1)));
    }

    @Test
    void emptyAndNullAreAccepted() {
        assertFalse(looksBinary(new byte[0]));
        assertFalse(TextContentSniffer.looksBinary(null, 0));
    }

    @Test
    void gzipIsRejectedEvenWithoutNulBytes() {
        assertTrue(looksBinary(new byte[]{0x1F, (byte) 0x8B, 0x08, 0x08, 'a', 'b'}));
    }

    @Test
    void zipIsRejected() {
        assertTrue(looksBinary(new byte[]{'P', 'K', 0x03, 0x04, 0x14, 0x01}));
    }

    @Test
    void bzip2XzZstdAndSevenZipAreRejected() {
        assertTrue(looksBinary(new byte[]{'B', 'Z', 'h', '9', 0x31, 0x41, 0x59, 0x26}));
        assertTrue(looksBinary(new byte[]{(byte) 0xFD, '7', 'z', 'X', 'Z', 0x01}));
        assertTrue(looksBinary(new byte[]{0x28, (byte) 0xB5, 0x2F, (byte) 0xFD, 0x24}));
        assertTrue(looksBinary(new byte[]{'7', 'z', (byte) 0xBC, (byte) 0xAF, 0x27, 0x1C}));
    }

    @Test
    void textThatOnlyResemblesASignatureIsAccepted() {
        assertFalse(looksBinary("BZh is not bzip2 here\n".getBytes(StandardCharsets.UTF_8)));
        assertFalse(looksBinary("PK violation on table orders\n".getBytes(StandardCharsets.UTF_8)));
    }

    @Test
    void nulByteIsRejected() {
        assertTrue(looksBinary(new byte[]{'l', 'o', 'g', 0, 'x'}));
    }

    @Test
    void utf16IsRejected() {
        assertTrue(looksBinary("INFO started".getBytes(StandardCharsets.UTF_16LE)));
    }

    @Test
    void onlyTheGivenLengthIsInspected() {
        byte[] buffer = new byte[32];
        Arrays.fill(buffer, 0, 4, (byte) 'a');
        assertFalse(TextContentSniffer.looksBinary(buffer, 4));
        assertTrue(TextContentSniffer.looksBinary(buffer, 5));
    }

    @Test
    void bytesPastTheSampleAreIgnored() {
        byte[] buffer = new byte[TextContentSniffer.SAMPLE_LENGTH + 10];
        Arrays.fill(buffer, 0, TextContentSniffer.SAMPLE_LENGTH, (byte) 'a');
        assertFalse(looksBinary(buffer));
    }
}
