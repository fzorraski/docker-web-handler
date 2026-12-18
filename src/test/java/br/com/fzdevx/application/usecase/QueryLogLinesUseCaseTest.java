package br.com.fzdevx.application.usecase;

import br.com.fzdevx.application.dto.LogLineHit;
import br.com.fzdevx.application.dto.LogLineQuery;
import br.com.fzdevx.domain.exception.InvalidInputException;
import br.com.fzdevx.domain.model.ApiCallPair;
import br.com.fzdevx.domain.model.LogLine;
import org.junit.jupiter.api.Test;

import java.time.LocalDateTime;
import java.util.List;

import static org.junit.jupiter.api.Assertions.*;

class QueryLogLinesUseCaseTest {

    private final QueryLogLinesUseCase useCase = new QueryLogLinesUseCase();

    private static final LocalDateTime NOW = LocalDateTime.of(2025, 6, 15, 10, 0, 0);

    private List<LogLine> sampleLines() {
        return List.of(
                new LogLine(1, NOW, "INFO", "com.example.App", "main", "Application started", "server.log"),
                new LogLine(2, NOW.plusSeconds(1), "WARN", "com.example.Db", "db-pool-1", "Slow query detected", "server.log"),
                new LogLine(3, NOW.plusSeconds(2), "ERROR", "com.example.Api", "http-thread-1", "NullPointerException in UserService", "server.log"),
                new LogLine(4, NOW.plusSeconds(3), "INFO", "com.example.Api", "http-thread-1", "Request processed", "server.log"),
                new LogLine(5, NOW.plusSeconds(4), "DEBUG", "com.example.App", "main", null, "server.log")
        );
    }

    // ======================================================================
    // Exclude — basic behavior
    // ======================================================================

    @Test
    void exclude_null_returnsAllLines() {
        var result = useCase.queryLines(sampleLines(), null, null, null, null, 0, 100);
        assertEquals(5, result.total());
    }

    @Test
    void exclude_blank_returnsAllLines() {
        var result = useCase.queryLines(sampleLines(), null, null, null, "  ", 0, 100);
        assertEquals(5, result.total());
    }

    @Test
    void exclude_empty_returnsAllLines() {
        var result = useCase.queryLines(sampleLines(), null, null, null, "", 0, 100);
        assertEquals(5, result.total());
    }

    @Test
    void exclude_singlePattern_excludesMatchingLines() {
        var result = useCase.queryLines(sampleLines(), null, null, null, "Slow query", 0, 100);
        assertEquals(4, result.total());
        assertTrue(result.data().stream().noneMatch(l -> l.message() != null && l.message().contains("Slow query")));
    }

    @Test
    void exclude_multiplePatterns_excludesAll() {
        var result = useCase.queryLines(sampleLines(), null, null, null, "Slow query,started", 0, 100);
        assertEquals(3, result.total());
        assertTrue(result.data().stream().noneMatch(l ->
                l.message() != null && (l.message().toLowerCase().contains("slow query")
                        || l.message().toLowerCase().contains("started"))));
    }

    // ======================================================================
    // Exclude — case insensitivity
    // ======================================================================

    @Test
    void exclude_caseInsensitive_uppercasePattern() {
        var result = useCase.queryLines(sampleLines(), null, null, null, "SLOW QUERY", 0, 100);
        assertEquals(4, result.total());
        assertTrue(result.data().stream().noneMatch(l -> l.message() != null && l.message().contains("Slow query")));
    }

    @Test
    void exclude_caseInsensitive_mixedCasePattern() {
        var result = useCase.queryLines(sampleLines(), null, null, null, "sLoW qUeRy", 0, 100);
        assertEquals(4, result.total());
    }

    // ======================================================================
    // Exclude — null message handling
    // ======================================================================

    @Test
    void exclude_nullMessage_lineIsNotExcluded() {
        var result = useCase.queryLines(sampleLines(), null, null, null, "anything", 0, 100);
        assertTrue(result.data().stream().anyMatch(l -> l.message() == null),
                "Lines with null messages should pass through exclude filter");
    }

    @Test
    void exclude_nullMessage_withSearch_lineIsExcluded() {
        var result = useCase.queryLines(sampleLines(), null, null, "something", null, 0, 100);
        assertTrue(result.data().stream().noneMatch(l -> l.message() == null),
                "Lines with null messages should be excluded when search is active");
    }

    // ======================================================================
    // Exclude — whitespace and edge cases in pattern input
    // ======================================================================

    @Test
    void exclude_patternsWithExtraWhitespace_trimmed() {
        var result = useCase.queryLines(sampleLines(), null, null, null, "  Slow query  ,  started  ", 0, 100);
        assertEquals(3, result.total());
    }

    @Test
    void exclude_trailingComma_ignored() {
        var result = useCase.queryLines(sampleLines(), null, null, null, "Slow query,", 0, 100);
        assertEquals(4, result.total());
    }

    @Test
    void exclude_onlyCommas_returnsAllLines() {
        var result = useCase.queryLines(sampleLines(), null, null, null, ",,,", 0, 100);
        assertEquals(5, result.total());
    }

    @Test
    void exclude_commasWithSpaces_returnsAllLines() {
        var result = useCase.queryLines(sampleLines(), null, null, null, " , , , ", 0, 100);
        assertEquals(5, result.total());
    }

    // ======================================================================
    // Exclude — combined with search (AND logic)
    // ======================================================================

    @Test
    void exclude_combinedWithSearch_bothFiltersApply() {
        // Search for lines containing "e" (all except null), then exclude "Slow query"
        var result = useCase.queryLines(sampleLines(), null, null, "e", "Slow query", 0, 100);
        // Lines with "e": "Application started" (line 1 — "started"), "Slow query detected" (line 2),
        // "NullPointerException in UserService" (line 3), "Request processed" (line 4)
        // Excluding "Slow query": removes line 2
        assertEquals(3, result.total());
        assertTrue(result.data().stream().allMatch(l -> l.message().toLowerCase().contains("e")));
        assertTrue(result.data().stream().noneMatch(l -> l.message().toLowerCase().contains("slow query")));
    }

    @Test
    void exclude_combinedWithSearch_noOverlap_emptyResult() {
        // Search for "Slow query" but also exclude it
        var result = useCase.queryLines(sampleLines(), null, null, "Slow query", "Slow query", 0, 100);
        assertEquals(0, result.total());
    }

    // ======================================================================
    // Exclude — combined with thread and level
    // ======================================================================

    @Test
    void exclude_combinedWithThread_bothApply() {
        var result = useCase.queryLines(sampleLines(), "http-thread-1", null, null, "NullPointer", 0, 100);
        assertEquals(1, result.total());
        assertEquals("Request processed", result.data().getFirst().message());
    }

    @Test
    void exclude_combinedWithLevel_bothApply() {
        var result = useCase.queryLines(sampleLines(), null, "INFO", null, "started", 0, 100);
        assertEquals(1, result.total());
        assertEquals("Request processed", result.data().getFirst().message());
    }

    // ======================================================================
    // Exclude — all lines excluded
    // ======================================================================

    @Test
    void exclude_allLinesExcluded_emptyResult() {
        var result = useCase.queryLines(sampleLines(), null, null, null,
                "Application,Slow query,NullPointer,Request processed", 0, 100);
        // Only the null-message line (5) survives
        assertEquals(1, result.total());
        assertNull(result.data().getFirst().message());
    }

    // ======================================================================
    // Exclude — pagination
    // ======================================================================

    @Test
    void exclude_withPagination_totalReflectsFilteredCount() {
        var result = useCase.queryLines(sampleLines(), null, null, null, "Slow query,started", 0, 2);
        assertEquals(3, result.total());
        assertEquals(2, result.data().size());

        var page2 = useCase.queryLines(sampleLines(), null, null, null, "Slow query,started", 1, 2);
        assertEquals(3, page2.total());
        assertEquals(1, page2.data().size());
    }

    // ======================================================================
    // Exclude — partial substring match
    // ======================================================================

    @Test
    void exclude_partialSubstring_matchesAnywhere() {
        // "Null" should match "NullPointerException in UserService"
        var result = useCase.queryLines(sampleLines(), null, null, null, "Null", 0, 100);
        assertEquals(4, result.total());
        assertTrue(result.data().stream().noneMatch(l -> l.message() != null && l.message().contains("Null")));
    }

    @Test
    void exclude_partialSubstring_middleOfWord() {
        // "Pointer" should match "NullPointerException in UserService"
        var result = useCase.queryLines(sampleLines(), null, null, null, "Pointer", 0, 100);
        assertEquals(4, result.total());
    }

    // ======================================================================
    // Regex, case, levels, time range, context, find
    // ======================================================================

    private static LogLineQuery query(String level, String search, boolean regex, boolean caseSensitive,
                                      LocalDateTime from, LocalDateTime to, int context) {
        return new LogLineQuery(null, level, search, null, regex, caseSensitive, from, to, context);
    }

    private List<Integer> lineNumbers(LogLineQuery q) {
        return useCase.queryLines(sampleLines(), q, 0, 100).data().stream()
                .map(h -> h.line().lineNumber()).toList();
    }

    @Test
    void search_regex_matchesPattern() {
        assertEquals(List.of(2, 4), lineNumbers(query(null, "^(slow|request)\\b", true, false, null, null, 0)));
    }

    @Test
    void search_regex_respectsCase() {
        assertEquals(List.of(), lineNumbers(query(null, "^slow", true, true, null, null, 0)));
        assertEquals(List.of(2), lineNumbers(query(null, "^Slow", true, true, null, null, 0)));
    }

    @Test
    void search_literal_caseSensitive() {
        assertEquals(List.of(), lineNumbers(query(null, "slow query", false, true, null, null, 0)));
        assertEquals(List.of(2), lineNumbers(query(null, "Slow query", false, true, null, null, 0)));
    }

    @Test
    void search_literal_doesNotTreatTextAsRegex() {
        assertEquals(List.of(), lineNumbers(query(null, "S.ow", false, false, null, null, 0)));
    }

    @Test
    void search_invalidRegex_isRejected() {
        var q = query(null, "(unclosed", true, false, null, null, 0);
        assertThrows(InvalidInputException.class, () -> useCase.queryLines(sampleLines(), q, 0, 100));
    }

    @Test
    void search_tooLongRegex_isRejected() {
        var q = query(null, "a".repeat(QueryLogLinesUseCase.MAX_REGEX_LENGTH + 1), true, false, null, null, 0);
        assertThrows(InvalidInputException.class, () -> useCase.queryLines(sampleLines(), q, 0, 100));
    }

    @Test
    void search_catastrophicRegex_isCutOff() {
        var lines = List.of(new LogLine(1, NOW, "INFO", "l", "t", "a".repeat(300), "server.log"));
        var q = query(null, "(.*a){14}x", true, false, null, null, 0);
        long start = System.nanoTime();
        assertThrows(InvalidInputException.class, () -> useCase.queryLines(lines, q, 0, 100));
        assertTrue(System.nanoTime() - start < 3 * QueryLogLinesUseCase.REGEX_BUDGET_NANOS);
    }

    @Test
    void level_severalGroups_matchAny() {
        assertEquals(List.of(2, 3), lineNumbers(query("ERROR,WARN", null, false, false, null, null, 0)));
    }

    @Test
    void level_errorGroup_includesSevereAndFatal() {
        var lines = List.of(
                new LogLine(1, NOW, "SEVERE", "l", "t", "a", "f"),
                new LogLine(2, NOW, "FATAL", "l", "t", "b", "f"),
                new LogLine(3, NOW, "INFO", "l", "t", "c", "f"));
        var result = useCase.queryLines(lines, query("ERROR", null, false, false, null, null, 0), 0, 100);
        assertEquals(2, result.total());
    }

    @Test
    void time_range_isInclusiveOfTheWholeLastSecond() {
        var lines = List.of(
                new LogLine(1, NOW, "INFO", "l", "t", "a", "f"),
                new LogLine(2, NOW.plusSeconds(1).plusNanos(900_000_000), "INFO", "l", "t", "b", "f"),
                new LogLine(3, NOW.plusSeconds(2), "INFO", "l", "t", "c", "f"));
        var result = useCase.queryLines(lines, query(null, null, false, false, NOW.plusSeconds(1), NOW.plusSeconds(1), 0), 0, 100);
        assertEquals(List.of(2), result.data().stream().map(h -> h.line().lineNumber()).toList());
    }

    @Test
    void time_range_linesWithoutTimestampFollowTheLineBefore() {
        var lines = List.of(
                new LogLine(1, null, null, null, null, "banner", "f"),
                new LogLine(2, NOW, "ERROR", "l", "t", "boom", "f"),
                new LogLine(3, null, null, null, null, "\tat com.example.App.run", "f"),
                new LogLine(4, NOW.plusSeconds(10), "INFO", "l", "t", "later", "f"));
        var result = useCase.queryLines(lines, query(null, null, false, false, NOW, NOW.plusSeconds(5), 0), 0, 100);
        assertEquals(List.of(2, 3), result.data().stream().map(h -> h.line().lineNumber()).toList());
    }

    @Test
    void context_keepsNeighboursAndFlagsThem() {
        var result = useCase.queryLines(sampleLines(), query(null, "NullPointer", false, false, null, null, 1), 0, 100);
        assertEquals(List.of(2, 3, 4), result.data().stream().map(h -> h.line().lineNumber()).toList());
        assertEquals(List.of(true, false, true), result.data().stream().map(LogLineHit::context).toList());
    }

    @Test
    void context_overlappingWindowsDoNotDuplicateLines() {
        var result = useCase.queryLines(sampleLines(), query("ERROR,WARN", null, false, false, null, null, 5), 0, 100);
        assertEquals(5, result.total());
    }

    @Test
    void context_withoutFilters_returnsEverythingUnflagged() {
        var result = useCase.queryLines(sampleLines(), query(null, null, false, false, null, null, 3), 0, 100);
        assertEquals(5, result.total());
        assertTrue(result.data().stream().noneMatch(LogLineHit::context));
    }

    @Test
    void resolvePage_usesPositionInFilteredList() {
        var q = query("INFO", null, false, false, null, null, 0);
        assertEquals(0, useCase.resolvePageForLine(sampleLines(), q, 1, 1));
        assertEquals(1, useCase.resolvePageForLine(sampleLines(), q, 4, 1));
        assertEquals(-1, useCase.resolvePageForLine(sampleLines(), q, 3, 1));
    }

    @Test
    void findMatches_keepsOtherLinesAndReportsPositions() {
        var matches = useCase.findMatches(sampleLines(), query(null, "ignored", false, false, null, null, 0), "re");
        // "Slow query detected" has no "re"; lines 3 and 4 do
        assertArrayEquals(new int[]{3, 4}, matches.lines());
        assertArrayEquals(new int[]{2, 3}, matches.indexes());
        assertEquals(2, matches.total());
        assertFalse(matches.truncated());
    }

    @Test
    void findMatches_positionsAreRelativeToTheFilters() {
        var matches = useCase.findMatches(sampleLines(), query("INFO", null, false, false, null, null, 0), "request");
        assertArrayEquals(new int[]{4}, matches.lines());
        assertArrayEquals(new int[]{1}, matches.indexes());
    }

    @Test
    void findMatches_blankText_findsNothing() {
        assertEquals(0, useCase.findMatches(sampleLines(), LogLineQuery.of(null, null, null, null), "").total());
    }

    @Test
    void findMatches_capsTheListButCountsEverything() {
        var lines = new java.util.ArrayList<LogLine>();
        int count = QueryLogLinesUseCase.MAX_MATCHES + 5;
        for (int i = 1; i <= count; i++) lines.add(new LogLine(i, NOW, "INFO", "l", "t", "hit", "f"));
        var matches = useCase.findMatches(lines, LogLineQuery.of(null, null, null, null), "hit");
        assertEquals(count, matches.total());
        assertTrue(matches.truncated());
        assertEquals(QueryLogLinesUseCase.MAX_MATCHES, matches.lines().length);
    }

    @Test
    void resolveLineAtTime_returnsFirstLineAtOrAfter() {
        var all = LogLineQuery.of(null, null, null, null);
        assertEquals(3, useCase.resolveLineAtTime(sampleLines(), all, NOW.plusSeconds(2)));
        assertEquals(4, useCase.resolveLineAtTime(sampleLines(), LogLineQuery.of(null, "INFO", null, null), NOW.plusSeconds(1)));
        assertEquals(-1, useCase.resolveLineAtTime(sampleLines(), all, NOW.plusHours(1)));
    }

    @Test
    void cachedSelection_isNotReusedForAnotherListOfLines() {
        var q = query("ERROR", null, false, false, null, null, 0);
        assertEquals(1, useCase.queryLines(sampleLines(), q, 0, 100).total());
        var other = List.of(new LogLine(1, NOW, "INFO", "l", "t", "a", "f"));
        assertEquals(0, useCase.queryLines(other, q, 0, 100).total());
    }

    @Test
    void density_countsErrorsAndWarningsPerSlice() {
        var lines = new java.util.ArrayList<LogLine>();
        for (int i = 1; i <= 100; i++) {
            String level = i <= 10 ? "SEVERE" : i > 90 ? "WARNING" : "INFO";
            lines.add(new LogLine(i, NOW, level, "l", "t", "m" + i, "f"));
        }
        var density = useCase.density(lines, LogLineQuery.of(null, null, null, null), 10);
        assertEquals(100, density.total());
        assertArrayEquals(new int[]{10, 0, 0, 0, 0, 0, 0, 0, 0, 0}, density.errors());
        assertArrayEquals(new int[]{0, 0, 0, 0, 0, 0, 0, 0, 0, 10}, density.warns());
        assertEquals(1, density.firstLines()[0]);
        assertEquals(91, density.firstLines()[9]);
    }

    @Test
    void density_followsTheFiltersAndNeverHasMoreSlicesThanLines() {
        var density = useCase.density(sampleLines(), query("ERROR,WARN", null, false, false, null, null, 0), 200);
        assertEquals(2, density.total());
        assertArrayEquals(new int[]{0, 1}, density.errors());
        assertArrayEquals(new int[]{1, 0}, density.warns());
        assertArrayEquals(new int[]{2, 3}, density.firstLines());
    }

    @Test
    void density_emptyResult_hasNoSlices() {
        var density = useCase.density(sampleLines(), query(null, "nothing matches this", false, false, null, null, 0), 50);
        assertEquals(0, density.total());
        assertEquals(0, density.errors().length);
    }

    // ======================================================================
    // Stack traces follow their line; file and line range; request span; export
    // ======================================================================

    private List<LogLine> linesWithTrace() {
        return List.of(
                new LogLine(1, NOW, "INFO", "l", "main", "starting", "a.log"),
                new LogLine(2, NOW.plusSeconds(1), "ERROR", "l", "http-1", "Request failed", "a.log"),
                new LogLine(3, null, null, null, null, "java.lang.IllegalStateException: boom", "a.log"),
                new LogLine(4, null, null, null, null, "\tat com.example.OrderService.save(OrderService.java:10)", "a.log"),
                new LogLine(5, NOW.plusSeconds(2), "INFO", "l", "http-2", "Request ok", "b.log"),
                new LogLine(6, null, null, null, null, "continued text", "b.log"));
    }

    private List<Integer> numbers(List<LogLine> lines, LogLineQuery q) {
        return useCase.queryLines(lines, q, 0, 100).data().stream().map(h -> h.line().lineNumber()).toList();
    }

    @Test
    void levelFilter_keepsTheStackTraceOfMatchingLines() {
        assertEquals(List.of(2, 3, 4), numbers(linesWithTrace(), LogLineQuery.of(null, "ERROR", null, null)));
        assertEquals(List.of(1, 5, 6), numbers(linesWithTrace(), LogLineQuery.of(null, "INFO", null, null)));
    }

    @Test
    void threadFilter_keepsTheStackTraceOfMatchingLines() {
        assertEquals(List.of(2, 3, 4), numbers(linesWithTrace(), LogLineQuery.of("http-1", null, null, null)));
    }

    @Test
    void search_bringsTheTraceOfAMatchingLineAndTraceLinesThatMatchAlone() {
        assertEquals(List.of(2, 3, 4), numbers(linesWithTrace(), LogLineQuery.of(null, null, "request failed", null)));
        assertEquals(List.of(4), numbers(linesWithTrace(), LogLineQuery.of(null, null, "OrderService", null)));
        // but not when the line that logged it is filtered out by level
        assertEquals(List.of(), numbers(linesWithTrace(), LogLineQuery.of(null, "INFO", "OrderService", null)));
    }

    @Test
    void exclude_dropsSingleTraceLines() {
        assertEquals(List.of(2, 3), numbers(linesWithTrace(), LogLineQuery.of(null, "ERROR", null, "orderservice")));
    }

    @Test
    void unparsedLinesBeforeAnyParsedLine_doNotMatchLevelFilters() {
        var lines = List.of(
                new LogLine(1, null, null, null, null, "banner", "f"),
                new LogLine(2, NOW, "INFO", "l", "t", "started", "f"));
        assertEquals(List.of(2), numbers(lines, LogLineQuery.of(null, "INFO", null, null)));
        assertEquals(List.of(1, 2), numbers(lines, LogLineQuery.of(null, null, null, null)));
    }

    @Test
    void sourceFileAndLineRange_narrowTheLines() {
        var byFile = new LogLineQuery(null, null, null, null, false, false, null, null, 0, "b.log", 0, 0);
        assertEquals(List.of(5, 6), numbers(linesWithTrace(), byFile));
        var byRange = new LogLineQuery(null, null, null, null, false, false, null, null, 0, null, 3, 5);
        assertEquals(List.of(3, 4, 5), numbers(linesWithTrace(), byRange));
        assertTrue(byRange.hasFilters());
    }

    private static ApiCallPair call(String endpoint, String thread, int from, int to) {
        return new ApiCallPair(endpoint, "corr-" + from, thread, NOW, NOW, 120, -1, false, null, null, from, to, null, false);
    }

    @Test
    void findRequestSpan_returnsTheInnermostCallOnTheSameThread() {
        var calls = List.of(call("outer", "http-1", 1, 6), call("inner", "http-1", 2, 4), call("other", "http-2", 1, 6));
        var span = useCase.findRequestSpan(linesWithTrace(), calls, 2, null);
        assertEquals("inner", span.endpoint());
        assertEquals(2, span.fromLine());
        assertEquals(4, span.toLine());
        // a stack trace line counts as the line that logged it
        assertEquals("inner", useCase.findRequestSpan(linesWithTrace(), calls, 4, null).endpoint());
        assertEquals("other", useCase.findRequestSpan(linesWithTrace(), calls, 5, null).endpoint());
    }

    @Test
    void findRequestSpan_nullWhenNoCallEnclosesTheLine() {
        assertNull(useCase.findRequestSpan(linesWithTrace(), List.of(call("x", "http-1", 5, 6)), 2, null));
        assertNull(useCase.findRequestSpan(linesWithTrace(), List.of(), 2, null));
        assertNull(useCase.findRequestSpan(linesWithTrace(), List.of(call("x", "http-1", 1, 6)), 99, null));
    }

    @Test
    void forEachLine_visitsTheFilteredLinesInOrder() {
        var seen = new java.util.ArrayList<Integer>();
        useCase.forEachLine(linesWithTrace(), LogLineQuery.of(null, "ERROR", null, null), l -> seen.add(l.lineNumber()));
        assertEquals(List.of(2, 3, 4), seen);
    }

    @Test
    void exclude_takesTheStackTraceOfAnExcludedLineWithIt() {
        // the trace lines do not contain the excluded text themselves
        assertEquals(List.of(1, 5, 6), numbers(linesWithTrace(), LogLineQuery.of(null, null, null, "request failed")));
        assertEquals(List.of(), numbers(linesWithTrace(), LogLineQuery.of(null, "ERROR", null, "request failed")));
    }

    @Test
    void stackTraceIsNotAttachedToALineOfAnotherFile() {
        var lines = List.of(
                new LogLine(1, NOW, "ERROR", "l", "t", "failed", "a.log"),
                new LogLine(1, null, null, null, null, "banner of b", "b.log"));
        assertEquals(1, useCase.queryLines(lines, LogLineQuery.of(null, "ERROR", null, null), 0, 10).total());
    }

    @Test
    void findRequestSpan_usesTheFileOfTheLineWhenNumbersRepeat() {
        var lines = List.of(
                new LogLine(1, NOW, "INFO", "l", "http-1", "a request", "a.log"),
                new LogLine(2, NOW, "INFO", "l", "http-1", "a response", "a.log"),
                new LogLine(1, NOW, "INFO", "l", "http-9", "b request", "b.log"),
                new LogLine(2, NOW, "INFO", "l", "http-9", "b response", "b.log"));
        var calls = List.of(
                new ApiCallPair("in-a", "1", "http-1", NOW, NOW, 10, -1, false, null, null, 1, 2, "a.log", false),
                new ApiCallPair("in-b", "2", "http-9", NOW, NOW, 10, -1, false, null, null, 1, 2, "b.log", false));
        var span = useCase.findRequestSpan(lines, calls, 2, "b.log");
        assertEquals("in-b", span.endpoint());
        assertEquals("b.log", span.sourceFile());
        assertEquals("in-a", useCase.findRequestSpan(lines, calls, 2, "a.log").endpoint());
    }

    @Test
    void regexThatOverflowsTheStack_isRejectedAsInvalidInput() {
        var lines = List.of(new LogLine(1, NOW, "INFO", "l", "t", "ab".repeat(200_000), "f"));
        var q = new LogLineQuery(null, null, "(a|b)*c", null, true, false, null, null, 0);
        try {
            useCase.queryLines(lines, q, 0, 10);
        } catch (InvalidInputException expected) {
            return; // overflowed, or ran out of time: either way it was translated
        }
        // a JVM with a deep enough stack just answers: no Error escapes
    }

    // ======================================================================
    // Positions: what identifies a line when numbers repeat across files
    // ======================================================================

    /** a.log and b.log interleaved by time; every line number exists twice. */
    private List<LogLine> twoFiles() {
        return List.of(
                new LogLine(1, NOW, "INFO", "l", "t1", "a one", "a.log"),
                new LogLine(1, NOW.plusSeconds(1), "ERROR", "l", "t2", "b one", "b.log"),
                new LogLine(2, NOW.plusSeconds(2), "INFO", "l", "t1", "a two", "a.log"),
                new LogLine(2, NOW.plusSeconds(3), "ERROR", "l", "t2", "b two", "b.log"));
    }

    @Test
    void queryLines_reportsThePositionOfEachLineInTheAnalysis() {
        var hits = useCase.queryLines(twoFiles(), LogLineQuery.of(null, "ERROR", null, null), 0, 10).data();
        assertEquals(List.of(1, 3), hits.stream().map(h -> h.position()).toList());
        assertEquals(List.of(1, 2), hits.stream().map(h -> h.line().lineNumber()).toList());
    }

    @Test
    void locate_byLineNumber_usesTheFileWhenGiven() {
        var all = LogLineQuery.of(null, null, null, null);
        assertEquals(2, useCase.locate(twoFiles(), all, 2, "a.log", -1, 1).position());
        var inB = useCase.locate(twoFiles(), all, 2, "b.log", -1, 1);
        assertEquals(3, inB.position());
        assertEquals(3, inB.page());
        // without a file the first line with that number wins
        assertEquals(2, useCase.locate(twoFiles(), all, 2, null, -1, 1).position());
        assertNull(useCase.locate(twoFiles(), all, 2, "c.log", -1, 1));
        assertNull(useCase.locate(twoFiles(), all, 99, null, -1, 1));
    }

    @Test
    void locate_byPosition_findsThePageInTheFilteredList() {
        var errors = LogLineQuery.of(null, "ERROR", null, null);
        var found = useCase.locate(twoFiles(), errors, 0, null, 3, 1);
        assertEquals(1, found.page());
        assertEquals(2, found.lineNumber());
        // position 2 is an INFO line: the filter does not keep it
        assertNull(useCase.locate(twoFiles(), errors, 0, null, 2, 1));
        assertEquals(2, useCase.locate(twoFiles(), LogLineQuery.of(null, null, null, null), 0, null, 2, 1).page());
    }

    @Test
    void matchesDensityAndTime_reportPositions() {
        var all = LogLineQuery.of(null, null, null, null);
        var matches = useCase.findMatches(twoFiles(), LogLineQuery.of(null, "ERROR", null, null), "two");
        assertArrayEquals(new int[]{3}, matches.positions());
        assertArrayEquals(new int[]{1}, matches.indexes());
        assertArrayEquals(new int[]{0, 2}, useCase.density(twoFiles(), all, 2).firstPositions());
        assertEquals(3, useCase.positionAtTime(twoFiles(), all, NOW.plusSeconds(3)));
        assertEquals(-1, useCase.positionAtTime(twoFiles(), all, NOW.plusHours(1)));
    }

    @Test
    void findRequestSpan_parsedLineWithoutThread_belongsToNoRequest() {
        var lines = List.of(
                new LogLine(1, NOW, "INFO", "l", "http-1", "request", "f"),
                new LogLine(2, NOW, "INFO", "l", null, "line of a logger that prints no thread", "f"),
                new LogLine(3, null, null, null, null, "its continuation", "f"),
                new LogLine(4, NOW, "INFO", "l", "http-1", "response", "f"));
        var calls = List.of(call("x", "http-1", 1, 4));
        assertNull(useCase.findRequestSpan(lines, calls, 2, null));
        assertNull(useCase.findRequestSpan(lines, calls, 3, null));
        assertEquals("x", useCase.findRequestSpan(lines, calls, 4, null).endpoint());
    }

    // ======================================================================
    // One match per line; a cache that several users share
    // ======================================================================

    @Test
    void narrowRange_doesNotRunTheSearchOverTheWholeLog() {
        // every line outside the range would overflow the regex budget if it were searched
        var lines = new java.util.ArrayList<LogLine>();
        for (int i = 1; i <= 2_000; i++) lines.add(new LogLine(i, NOW, "INFO", "l", "t", "a".repeat(300), "f"));
        lines.set(999, new LogLine(1000, NOW, "INFO", "l", "t", "needle", "f"));
        var q = new LogLineQuery(null, null, "needle|(.*a){14}x", null, true, false, null, null, 0, null, 1000, 1000);
        assertEquals(List.of(1000), numbers(lines, q));
    }

    @Test
    void ownerOutsideTheRange_stillDecidesForItsTraceInside() {
        // the range starts on a trace line: its ERROR owner, one line above, is what the level filter judges
        var q = new LogLineQuery(null, "ERROR", null, null, false, false, null, null, 0, null, 3, 4);
        assertEquals(List.of(3, 4), numbers(linesWithTrace(), q));
        var info = new LogLineQuery(null, "INFO", null, null, false, false, null, null, 0, null, 3, 4);
        assertEquals(List.of(), numbers(linesWithTrace(), info));
    }

    @Test
    void findSharesTheSelectionTheViewerAlreadyHas() {
        var lines = sampleLines();
        useCase.queryLines(lines, LogLineQuery.of(null, "INFO", null, null), 0, 10);
        assertEquals(1, useCase.cachedSelections(lines));
        // the find request carries regex and case options for its own text; the kept lines are the same
        useCase.findMatches(lines, new LogLineQuery(null, "INFO", null, null, true, true, null, null, 0), "a.c");
        assertEquals(1, useCase.cachedSelections(lines));
    }

    @Test
    void cache_keepsEachAnalysisWithinItsShare() {
        var mine = sampleLines();
        var theirs = sampleLines();
        useCase.queryLines(theirs, LogLineQuery.of(null, "INFO", null, null), 0, 10);
        for (int i = 0; i < QueryLogLinesUseCase.CACHE_PER_ANALYSIS * 3; i++) {
            useCase.queryLines(mine, LogLineQuery.of(null, null, "text" + i, null), 0, 10);
        }
        assertEquals(QueryLogLinesUseCase.CACHE_PER_ANALYSIS, useCase.cachedSelections(mine));
        // someone else's selection was not pushed out by one person trying filters
        assertEquals(1, useCase.cachedSelections(theirs));
    }
}
