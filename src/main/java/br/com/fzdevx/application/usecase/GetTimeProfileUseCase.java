package br.com.fzdevx.application.usecase;

import br.com.fzdevx.domain.model.ApiCallPair;
import br.com.fzdevx.domain.model.TimeProfile;
import br.com.fzdevx.domain.shared.TimeProfileCalculator;
import jakarta.enterprise.context.ApplicationScoped;

import java.time.LocalDateTime;
import java.time.format.DateTimeParseException;
import java.util.List;

/** Time-of-day traffic profile of an analysis, the unit the comparison screen lines up side by side. */
@ApplicationScoped
public class GetTimeProfileUseCase {

    /**
     * @param bucketMinutes null for the default width
     * @param from          ISO local date-time lower bound (inclusive), blank for none
     * @param to            ISO local date-time upper bound (exclusive), blank for none
     * @throws IllegalArgumentException for an unsupported width or an unreadable or empty window
     */
    public TimeProfile execute(List<ApiCallPair> calls, Integer bucketMinutes, String from, String to) {
        int width = bucketMinutes != null ? bucketMinutes : TimeProfileCalculator.DEFAULT_BUCKET_MINUTES;
        return TimeProfileCalculator.compute(calls, width, parse("from", from), parse("to", to));
    }

    private static LocalDateTime parse(String name, String value) {
        if (value == null || value.isBlank()) return null;
        try {
            return LocalDateTime.parse(value.trim());
        } catch (DateTimeParseException e) {
            throw new IllegalArgumentException("Invalid '" + name + "'. Expected an ISO-8601 local date-time.");
        }
    }
}
