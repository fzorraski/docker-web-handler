package br.com.fzdevx.domain.shared;

import org.junit.jupiter.api.Test;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;

class AttachmentFilenameTest {

    private static final String SUFFIX = "3fa9c1d2";

    @Test
    void keepsStemAndExtensionAroundTheSuffix() {
        assertEquals("report-3fa9c1d2.pdf", AttachmentFilename.forUpload("report.pdf", SUFFIX));
    }

    @Test
    void lowerCasesTheExtension() {
        assertEquals("Report-3fa9c1d2.pdf", AttachmentFilename.forUpload("Report.PDF", SUFFIX));
    }

    @Test
    void replacesSpacesAccentsAndShellCharacters() {
        assertEquals("Relat_rio_final-3fa9c1d2.pdf", AttachmentFilename.forUpload("Relatório final.pdf", SUFFIX));
        assertEquals("a__rm_-rf___b-3fa9c1d2.txt", AttachmentFilename.forUpload("a; rm -rf $(b.txt", SUFFIX));
    }

    @Test
    void resultOnlyContainsPromptSafeCharacters() {
        String name = AttachmentFilename.forUpload("we`ird \"name\" $(x) 'y' & z|.t x t", SUFFIX);

        assertTrue(name.matches("[A-Za-z0-9._-]+"), name);
    }

    @Test
    void dropsAnyDirectoryPart() {
        assertEquals("passwd-3fa9c1d2", AttachmentFilename.forUpload("../../etc/passwd", SUFFIX));
        assertEquals("notes-3fa9c1d2.txt", AttachmentFilename.forUpload("C:\\Users\\me\\notes.txt", SUFFIX));
    }

    @Test
    void keepsOnlyTheLastExtension() {
        assertEquals("backup.tar-3fa9c1d2.gz", AttachmentFilename.forUpload("backup.tar.gz", SUFFIX));
    }

    @Test
    void fileWithoutExtension() {
        assertEquals("Dockerfile-3fa9c1d2", AttachmentFilename.forUpload("Dockerfile", SUFFIX));
    }

    @Test
    void hiddenFileLosesItsLeadingDot() {
        assertEquals("env-3fa9c1d2", AttachmentFilename.forUpload(".env", SUFFIX));
        assertEquals("env-3fa9c1d2.local", AttachmentFilename.forUpload(".env.local", SUFFIX));
    }

    @Test
    void nameCannotStartWithADash() {
        assertEquals("rf-3fa9c1d2.txt", AttachmentFilename.forUpload("-rf.txt", SUFFIX));
    }

    @Test
    void oddExtensionStaysInTheStem() {
        // Not alphanumeric, or too long to be an extension: nothing is split off.
        assertEquals("archive.tar_gz-3fa9c1d2", AttachmentFilename.forUpload("archive.tar gz", SUFFIX));
        assertEquals("a." + "x".repeat(17) + "-3fa9c1d2", AttachmentFilename.forUpload("a." + "x".repeat(17), SUFFIX));
    }

    @Test
    void capsTheStemLength() {
        String name = AttachmentFilename.forUpload("a".repeat(300) + ".log", SUFFIX);

        assertEquals("a".repeat(AttachmentFilename.MAX_STEM_LENGTH) + "-3fa9c1d2.log", name);
        assertTrue(InputValidator.validateUploadFilename(name).isEmpty());
    }

    @Test
    void emptyBlankOrMissingNameFallsBack() {
        assertEquals("file-3fa9c1d2", AttachmentFilename.forUpload(null, SUFFIX));
        assertEquals("file-3fa9c1d2", AttachmentFilename.forUpload("", SUFFIX));
        assertEquals("file-3fa9c1d2", AttachmentFilename.forUpload("   ", SUFFIX));
        assertEquals("file-3fa9c1d2", AttachmentFilename.forUpload("...", SUFFIX));
        assertEquals("file-3fa9c1d2.txt", AttachmentFilename.forUpload("çãé.txt", SUFFIX));
    }
}
