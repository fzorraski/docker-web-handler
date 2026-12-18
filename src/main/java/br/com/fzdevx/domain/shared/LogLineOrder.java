package br.com.fzdevx.domain.shared;

import br.com.fzdevx.domain.model.LogLine;

import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Comparator;
import java.util.List;

/**
 * Orders the lines of several log files by time without tearing a stack trace away from the line
 * that logged it.
 */
public final class LogLineOrder {

    private LogLineOrder() {
    }

    /**
     * Sorts {@code lines} by timestamp. A line without a timestamp (a stack trace frame, the rest of
     * a multi-line message) is given the time of the line before it in the same file, so it stays
     * right after that line; lines of a file that come before its first timestamp go to the end.
     * The list must hold each file's lines in their original order, as they are when files are
     * read one after the other.
     */
    public static void sortByTime(List<LogLine> lines) {
        int count = lines.size();
        if (count < 2) return;
        LocalDateTime[] times = new LocalDateTime[count];
        LocalDateTime carried = null;
        String carriedFile = null;
        for (int i = 0; i < count; i++) {
            LogLine line = lines.get(i);
            if (line.timestamp() != null) {
                carried = line.timestamp();
            } else if (!java.util.Objects.equals(carriedFile, line.sourceFile())) {
                carried = null;
            }
            carriedFile = line.sourceFile();
            times[i] = carried;
        }
        Integer[] order = new Integer[count];
        for (int i = 0; i < count; i++) order[i] = i;
        // the sort is stable: lines that share a time keep the order they were read in
        Arrays.sort(order, Comparator.comparing(i -> times[i], Comparator.nullsLast(Comparator.naturalOrder())));
        List<LogLine> sorted = new ArrayList<>(count);
        for (Integer index : order) sorted.add(lines.get(index));
        for (int i = 0; i < count; i++) lines.set(i, sorted.get(i));
    }
}
