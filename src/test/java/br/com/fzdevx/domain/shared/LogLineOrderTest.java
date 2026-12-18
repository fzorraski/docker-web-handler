package br.com.fzdevx.domain.shared;

import br.com.fzdevx.domain.model.LogLine;
import org.junit.jupiter.api.Test;

import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.List;

import static org.junit.jupiter.api.Assertions.assertEquals;

class LogLineOrderTest {

    private static final LocalDateTime T = LocalDateTime.of(2026, 1, 1, 10, 0, 0);

    private static LogLine line(String file, int n, Integer second, String message) {
        return new LogLine(n, second == null ? null : T.plusSeconds(second), second == null ? null : "INFO",
                null, second == null ? null : "t", message, file);
    }

    private static List<String> sorted(LogLine... lines) {
        var list = new ArrayList<>(List.of(lines));
        LogLineOrder.sortByTime(list);
        return list.stream().map(LogLine::message).toList();
    }

    @Test
    void interleavesFilesByTime_keepingStackTracesAfterTheirLine() {
        assertEquals(List.of("a1", "b1", "b1-trace1", "b1-trace2", "a2", "a2-trace", "b2"), sorted(
                line("a", 1, 0, "a1"), line("a", 2, 3, "a2"), line("a", 3, null, "a2-trace"),
                line("b", 1, 1, "b1"), line("b", 2, null, "b1-trace1"), line("b", 3, null, "b1-trace2"), line("b", 4, 5, "b2")));
    }

    @Test
    void linesBeforeTheFirstTimestampOfAFile_goToTheEnd() {
        assertEquals(List.of("b1", "a1", "a-banner", "b-banner"), sorted(
                line("a", 1, null, "a-banner"), line("a", 2, 4, "a1"),
                line("b", 1, null, "b-banner"), line("b", 2, 1, "b1")));
    }

    @Test
    void linesWithTheSameTime_keepTheOrderTheyWereReadIn() {
        assertEquals(List.of("a1", "a1-trace", "a2", "b1"), sorted(
                line("a", 1, 2, "a1"), line("a", 2, null, "a1-trace"), line("a", 3, 2, "a2"), line("b", 1, 2, "b1")));
    }

    @Test
    void sortingAnAlreadySortedListAgain_changesNothing() {
        var list = new ArrayList<>(List.of(
                line("a", 1, 0, "a1"), line("b", 1, 1, "b1"), line("b", 2, null, "b1-trace"), line("a", 2, 3, "a2")));
        LogLineOrder.sortByTime(list);
        assertEquals(List.of("a1", "b1", "b1-trace", "a2"), list.stream().map(LogLine::message).toList());
    }
}
