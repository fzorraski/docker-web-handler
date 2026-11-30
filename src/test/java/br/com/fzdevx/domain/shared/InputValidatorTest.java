package br.com.fzdevx.domain.shared;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.NullAndEmptySource;
import org.junit.jupiter.params.provider.ValueSource;

import java.util.List;
import java.util.Optional;

import static org.junit.jupiter.api.Assertions.*;

class InputValidatorTest {

    // ---- validateRepository ----

    @ParameterizedTest
    @NullAndEmptySource
    @ValueSource(strings = {"   "})
    void validateRepository_nullOrBlank_returnsError(String repo) {
        assertTrue(InputValidator.validateRepository(repo).isPresent());
    }

    @Test
    void validateRepository_uppercase_returnsError() {
        assertTrue(InputValidator.validateRepository("UPPERCASE").isPresent());
    }

    @Test
    void validateRepository_tooLong_returnsError() {
        String longName = "a".repeat(256);
        assertTrue(InputValidator.validateRepository(longName).isPresent());
    }

    @ParameterizedTest
    @ValueSource(strings = {"postgres", "my/repo", "my-repo", "repo_name", "org/repo.name"})
    void validateRepository_validNames_returnsEmpty(String repo) {
        assertTrue(InputValidator.validateRepository(repo).isEmpty());
    }

    // ---- validateTag ----

    @ParameterizedTest
    @NullAndEmptySource
    void validateTag_nullOrBlank_returnsError(String tag) {
        assertTrue(InputValidator.validateTag(tag).isPresent());
    }

    @Test
    void validateTag_tooLong_returnsError() {
        String longTag = "a".repeat(129);
        assertTrue(InputValidator.validateTag(longTag).isPresent());
    }

    @ParameterizedTest
    @ValueSource(strings = {"latest", "16.4", "v1.0.0-rc1", "sha-abc123"})
    void validateTag_validTags_returnsEmpty(String tag) {
        assertTrue(InputValidator.validateTag(tag).isEmpty());
    }

    @Test
    void validateTag_startingWithHyphen_returnsError() {
        assertTrue(InputValidator.validateTag("-invalid").isPresent());
    }

    // ---- validateContainerName ----

    @Test
    void validateContainerName_null_returnsEmpty() {
        assertTrue(InputValidator.validateContainerName(null).isEmpty());
    }

    @Test
    void validateContainerName_blank_returnsEmpty() {
        assertTrue(InputValidator.validateContainerName("   ").isEmpty());
    }

    @ParameterizedTest
    @ValueSource(strings = {"my-container", "web_server", "app.v2", "Test123"})
    void validateContainerName_validNames_returnsEmpty(String name) {
        assertTrue(InputValidator.validateContainerName(name).isEmpty());
    }

    @Test
    void validateContainerName_startingWithHyphen_returnsError() {
        assertTrue(InputValidator.validateContainerName("-invalid").isPresent());
    }

    @Test
    void validateContainerName_tooLong_returnsError() {
        String longName = "a".repeat(256);
        assertTrue(InputValidator.validateContainerName(longName).isPresent());
    }

    // ---- validateContainerId ----

    @ParameterizedTest
    @NullAndEmptySource
    void validateContainerId_nullOrBlank_returnsError(String id) {
        assertTrue(InputValidator.validateContainerId(id).isPresent());
    }

    @Test
    void validateContainerId_tooShort_returnsError() {
        assertTrue(InputValidator.validateContainerId("abc").isPresent());
    }

    @ParameterizedTest
    @ValueSource(strings = {"abcdef1234", "ABCDEF1234", "abcdef1234abcdef1234abcdef1234abcdef1234abcdef1234abcdef1234abcd"})
    void validateContainerId_validIds_returnsEmpty(String id) {
        assertTrue(InputValidator.validateContainerId(id).isEmpty());
    }

    @Test
    void validateContainerId_nonHex_returnsError() {
        assertTrue(InputValidator.validateContainerId("ghijklmnop").isPresent());
    }

    // ---- validateEnvVars ----

    @Test
    void validateEnvVars_null_returnsEmpty() {
        assertTrue(InputValidator.validateEnvVars(null).isEmpty());
    }

    @Test
    void validateEnvVars_emptyList_returnsEmpty() {
        assertTrue(InputValidator.validateEnvVars(List.of()).isEmpty());
    }

    @Test
    void validateEnvVars_valid_returnsEmpty() {
        assertTrue(InputValidator.validateEnvVars(List.of("KEY=value", "_VAR=123", "MY_VAR=")).isEmpty());
    }

    @Test
    void validateEnvVars_missingEquals_returnsError() {
        Optional<String> result = InputValidator.validateEnvVars(List.of("NOEQUALS"));
        assertTrue(result.isPresent());
        assertTrue(result.get().contains("KEY=VALUE"));
    }

    @Test
    void validateEnvVars_invalidKey_returnsError() {
        Optional<String> result = InputValidator.validateEnvVars(List.of("BAD-KEY=value"));
        assertTrue(result.isPresent());
        assertTrue(result.get().contains("Invalid environment variable key"));
    }

    @Test
    void validateEnvVars_keyStartsWithDigit_returnsError() {
        assertTrue(InputValidator.validateEnvVars(List.of("1BAD=value")).isPresent());
    }

    // ---- validateMemoryMb ----

    @Test
    void validateMemoryMb_null_returnsEmpty() {
        assertTrue(InputValidator.validateMemoryMb(null).isEmpty());
    }

    @Test
    void validateMemoryMb_tooLow_returnsError() {
        assertTrue(InputValidator.validateMemoryMb(3L).isPresent());
    }

    @Test
    void validateMemoryMb_tooHigh_returnsError() {
        assertTrue(InputValidator.validateMemoryMb(100_000L).isPresent());
    }

    @Test
    void validateMemoryMb_valid_returnsEmpty() {
        assertTrue(InputValidator.validateMemoryMb(512L).isEmpty());
    }

    @Test
    void validateMemoryMb_exactBounds_returnsEmpty() {
        assertTrue(InputValidator.validateMemoryMb(4L).isEmpty());
        assertTrue(InputValidator.validateMemoryMb(65536L).isEmpty());
    }

    // ---- validateMemoryMb with custom max ----

    @Test
    void validateMemoryMb_customMax_withinLimit_returnsEmpty() {
        assertTrue(InputValidator.validateMemoryMb(1024L, 1536L).isEmpty());
    }

    @Test
    void validateMemoryMb_customMax_atLimit_returnsEmpty() {
        assertTrue(InputValidator.validateMemoryMb(1536L, 1536L).isEmpty());
    }

    @Test
    void validateMemoryMb_customMax_exceedsLimit_returnsError() {
        Optional<String> error = InputValidator.validateMemoryMb(2000L, 1536L);
        assertTrue(error.isPresent());
        assertTrue(error.get().contains("1536"));
    }

    @Test
    void validateMemoryMb_customMax_null_fallsBackToDefault() {
        assertTrue(InputValidator.validateMemoryMb(60000L, null).isEmpty());
        assertTrue(InputValidator.validateMemoryMb(100_000L, null).isPresent());
    }

    @Test
    void validateMemoryMb_customMax_tooLow_fallsBackToDefault() {
        assertTrue(InputValidator.validateMemoryMb(60000L, 2L).isEmpty());
    }

    @Test
    void validateMemoryMb_customMax_stillValidatesMinimum() {
        assertTrue(InputValidator.validateMemoryMb(3L, 1536L).isPresent());
    }

    // ---- validateDatabaseName ----

    @ParameterizedTest
    @NullAndEmptySource
    void validateDatabaseName_nullOrBlank_returnsError(String name) {
        assertTrue(InputValidator.validateDatabaseName(name).isPresent());
    }

    @Test
    void validateDatabaseName_startsWithDigit_returnsError() {
        assertTrue(InputValidator.validateDatabaseName("123bad").isPresent());
    }

    @ParameterizedTest
    @ValueSource(strings = {"mydb", "_private", "my_database", "DB-test"})
    void validateDatabaseName_validNames_returnsEmpty(String name) {
        assertTrue(InputValidator.validateDatabaseName(name).isEmpty());
    }

    // ---- validateImageId ----

    @ParameterizedTest
    @NullAndEmptySource
    void validateImageId_nullOrBlank_returnsError(String id) {
        assertTrue(InputValidator.validateImageId(id).isPresent());
    }

    @Test
    void validateImageId_validShortId_returnsEmpty() {
        assertTrue(InputValidator.validateImageId("abcdef1").isEmpty());
    }

    @Test
    void validateImageId_validSha256_returnsEmpty() {
        assertTrue(InputValidator.validateImageId("sha256:abcdef1234567890").isEmpty());
    }

    @Test
    void validateImageId_nonHex_returnsError() {
        assertTrue(InputValidator.validateImageId("zzzzzzzz").isPresent());
    }

    // ---- validateFilename ----

    @ParameterizedTest
    @NullAndEmptySource
    void validateFilename_nullOrBlank_returnsError(String filename) {
        assertTrue(InputValidator.validateFilename(filename).isPresent());
    }

    @Test
    void validateFilename_pathTraversal_returnsError() {
        assertTrue(InputValidator.validateFilename("../etc/passwd.sql").isPresent());
    }

    @Test
    void validateFilename_unsupportedExtension_returnsError() {
        assertTrue(InputValidator.validateFilename("data.txt").isPresent());
    }

    @ParameterizedTest
    @ValueSource(strings = {"dump.sql", "backup.dump", "data.gz", "archive.tar.gz"})
    void validateFilename_validNames_returnsEmpty(String filename) {
        assertTrue(InputValidator.validateFilename(filename).isEmpty());
    }

    // ---- validateUuid ----

    @ParameterizedTest
    @NullAndEmptySource
    void validateUuid_nullOrBlank_returnsError(String uuid) {
        assertTrue(InputValidator.validateUuid(uuid).isPresent());
    }

    @Test
    void validateUuid_valid_returnsEmpty() {
        assertTrue(InputValidator.validateUuid("550e8400-e29b-41d4-a716-446655440000").isEmpty());
    }

    @Test
    void validateUuid_invalid_returnsError() {
        assertTrue(InputValidator.validateUuid("not-a-uuid").isPresent());
    }

    // ---- validateSnapshotFormat ----

    @Test
    void validateSnapshotFormat_custom_returnsEmpty() {
        assertTrue(InputValidator.validateSnapshotFormat("CUSTOM").isEmpty());
    }

    @Test
    void validateSnapshotFormat_sql_returnsEmpty() {
        assertTrue(InputValidator.validateSnapshotFormat("SQL").isEmpty());
    }

    @Test
    void validateSnapshotFormat_invalid_returnsError() {
        assertTrue(InputValidator.validateSnapshotFormat("PLAIN").isPresent());
    }

    @ParameterizedTest
    @NullAndEmptySource
    void validateSnapshotFormat_nullOrBlank_returnsError(String format) {
        assertTrue(InputValidator.validateSnapshotFormat(format).isPresent());
    }

    // ---- validateSnapshotLabel ----

    @Test
    void validateSnapshotLabel_null_returnsEmpty() {
        assertTrue(InputValidator.validateSnapshotLabel(null).isEmpty());
    }

    @Test
    void validateSnapshotLabel_tooLong_returnsError() {
        assertTrue(InputValidator.validateSnapshotLabel("a".repeat(101)).isPresent());
    }

    @Test
    void validateSnapshotLabel_valid_returnsEmpty() {
        assertTrue(InputValidator.validateSnapshotLabel("Release 2.0 snapshot").isEmpty());
    }

    // ---- validateContainerPath ----

    @ParameterizedTest
    @NullAndEmptySource
    @ValueSource(strings = {"   "})
    void validateContainerPath_nullOrBlank_returnsError(String path) {
        assertTrue(InputValidator.validateContainerPath(path).isPresent());
    }

    @Test
    void validateContainerPath_noLeadingSlash_returnsError() {
        assertTrue(InputValidator.validateContainerPath("tmp").isPresent());
    }

    @Test
    void validateContainerPath_pathTraversal_returnsError() {
        assertTrue(InputValidator.validateContainerPath("/tmp/../etc").isPresent());
    }

    @Test
    void validateContainerPath_tooLong_returnsError() {
        assertTrue(InputValidator.validateContainerPath("/" + "a".repeat(4096)).isPresent());
    }

    @Test
    void validateContainerPath_invalidChars_returnsError() {
        assertTrue(InputValidator.validateContainerPath("/tmp/$HOME").isPresent());
    }

    @Test
    void validateContainerPath_bareRoot_returnsError() {
        assertEquals("Destination path must not be the root directory.", InputValidator.validateContainerPath("/").orElseThrow());
    }

    @org.junit.jupiter.api.Test
    void validateImagePathTemplate_rules() {
        assertTrue(InputValidator.validateImagePathTemplate("{path}").isEmpty());
        assertTrue(InputValidator.validateImagePathTemplate("\"{path}\" ").isEmpty());
        assertTrue(InputValidator.validateImagePathTemplate("").isEmpty(), "empty means type nothing");
        assertTrue(InputValidator.validateImagePathTemplate(null).isPresent());
        assertTrue(InputValidator.validateImagePathTemplate("no placeholder").isPresent());
        assertTrue(InputValidator.validateImagePathTemplate("{path}\n").isPresent());
        assertTrue(InputValidator.validateImagePathTemplate("{path}" + "x".repeat(200)).isPresent());
    }

    @ParameterizedTest
    @ValueSource(strings = {"/tmp", "/tmp/", "/home/user/data", "/var/log/app.d", "/opt/my-app"})
    void validateContainerPath_validPaths_returnsEmpty(String path) {
        assertTrue(InputValidator.validateContainerPath(path).isEmpty());
    }

    // ---- validateScriptFilename / validateScriptContent ----

    @ParameterizedTest
    @ValueSource(strings = {"01-cleanup.sql", "create_user.SQL", "a.b-c_d.sql"})
    void validateScriptFilename_valid_returnsEmpty(String filename) {
        assertTrue(InputValidator.validateScriptFilename(filename).isEmpty());
    }

    @ParameterizedTest
    @NullAndEmptySource
    @ValueSource(strings = {"   ", "../x.sql", "dir/x.sql", "dir\\x.sql", "x.sh", "x.sql.tmp",
            ".hidden.sql", "with space.sql", "x..sql"})
    void validateScriptFilename_invalid_returnsError(String filename) {
        assertTrue(InputValidator.validateScriptFilename(filename).isPresent());
    }

    @ParameterizedTest
    @NullAndEmptySource
    @ValueSource(strings = {"  \n ", "SELECT 1;\u0000"})
    void validateScriptContent_blankOrBinary_returnsError(String content) {
        assertTrue(InputValidator.validateScriptContent(content).isPresent());
    }

    @Test
    void validateScriptContent_sizeIsMeasuredInUtf8Bytes() {
        assertTrue(InputValidator.validateScriptContent("SELECT 1;").isEmpty());
        assertTrue(InputValidator.validateScriptContent("a".repeat(1024 * 1024)).isEmpty());
        assertTrue(InputValidator.validateScriptContent("a".repeat(1024 * 1024 + 1)).isPresent());
        // 600k two-byte characters fit the character count but not the byte limit
        assertTrue(InputValidator.validateScriptContent("é".repeat(600_000)).isPresent());
    }

    // ---- validateUploadFilename ----

    @ParameterizedTest
    @NullAndEmptySource
    @ValueSource(strings = {"   "})
    void validateUploadFilename_nullOrBlank_returnsError(String filename) {
        assertTrue(InputValidator.validateUploadFilename(filename).isPresent());
    }

    @Test
    void validateUploadFilename_forwardSlash_returnsError() {
        assertTrue(InputValidator.validateUploadFilename("path/file.txt").isPresent());
    }

    @Test
    void validateUploadFilename_backslash_returnsError() {
        assertTrue(InputValidator.validateUploadFilename("path\\file.txt").isPresent());
    }

    @Test
    void validateUploadFilename_pathTraversal_returnsError() {
        assertTrue(InputValidator.validateUploadFilename("..secret").isPresent());
    }

    @Test
    void validateUploadFilename_tooLong_returnsError() {
        assertTrue(InputValidator.validateUploadFilename("a".repeat(256)).isPresent());
    }

    @ParameterizedTest
    @ValueSource(strings = {"file.txt", "backup.tar.gz", "my-script.sh", "data_export.csv", "README"})
    void validateUploadFilename_validNames_returnsEmpty(String filename) {
        assertTrue(InputValidator.validateUploadFilename(filename).isEmpty());
    }

    @Test
    void validateUploadFilename_maxLength_returnsEmpty() {
        assertTrue(InputValidator.validateUploadFilename("a".repeat(255)).isEmpty());
    }

    // ---- validateLogFieldName ----

    @ParameterizedTest
    @NullAndEmptySource
    @ValueSource(strings = {"   "})
    void validateLogFieldName_nullOrBlank_returnsEmpty(String name) {
        assertTrue(InputValidator.validateLogFieldName(name).isEmpty());
    }

    @ParameterizedTest
    @ValueSource(strings = {"urt", "upstream_duration", "ups.time", "u-rt", "_private", "a", "A_field"})
    void validateLogFieldName_validNames_returnsEmpty(String name) {
        assertTrue(InputValidator.validateLogFieldName(name).isEmpty());
    }

    @Test
    void validateLogFieldName_startsWithDigit_returnsError() {
        assertTrue(InputValidator.validateLogFieldName("123field").isPresent());
    }

    @Test
    void validateLogFieldName_startsWithHyphen_returnsError() {
        assertTrue(InputValidator.validateLogFieldName("-field").isPresent());
    }

    @Test
    void validateLogFieldName_startsWithDot_returnsError() {
        assertTrue(InputValidator.validateLogFieldName(".field").isPresent());
    }

    @Test
    void validateLogFieldName_tooLong_returnsError() {
        assertTrue(InputValidator.validateLogFieldName("a".repeat(65)).isPresent());
    }

    @Test
    void validateLogFieldName_maxLength_returnsEmpty() {
        assertTrue(InputValidator.validateLogFieldName("a".repeat(64)).isEmpty());
    }

    @ParameterizedTest
    @ValueSource(strings = {"field!", "field@name", "field name", "field/path", "field\\back"})
    void validateLogFieldName_invalidChars_returnsError(String name) {
        assertTrue(InputValidator.validateLogFieldName(name).isPresent());
    }

    @Test
    void validateLogFieldName_trimmedBeforeValidation() {
        assertTrue(InputValidator.validateLogFieldName("  urt  ").isEmpty());
    }
}
