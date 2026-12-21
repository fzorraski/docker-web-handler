package br.com.fzdevx.domain.shared;

import br.com.fzdevx.domain.model.ApiCallPair;
import br.com.fzdevx.domain.model.TimeProfile;
import org.junit.jupiter.api.Test;

import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.List;

import static org.junit.jupiter.api.Assertions.*;

class TimeProfileCalculatorTest {

    private static final LocalDateTime DAY_14 = LocalDateTime.of(2026, 5, 14, 0, 0);
    private static final LocalDateTime DAY_15 = LocalDateTime.of(2026, 5, 15, 0, 0);

    private static ApiCallPair call(String endpoint, LocalDateTime at, long durationMs, boolean slow) {
        return new ApiCallPair(endpoint, null, "t", at,
                at == null ? null : at.plusNanos(durationMs * 1_000_000),
                durationMs, -1, false, null, null, 1, 2, "test.log", slow);
    }

    private static ApiCallPair call(String endpoint, LocalDateTime at, long durationMs) {
        return call(endpoint, at, durationMs, false);
    }

    @Test
    void emptyOrNullCallsGiveAnEmptyProfile() {
        for (List<ApiCallPair> calls : new ArrayList<>(java.util.Arrays.asList(null, List.<ApiCallPair>of()))) {
            TimeProfile profile = TimeProfileCalculator.compute(calls, 15, null, null);
            assertEquals(TimeProfile.CURRENT_VERSION, profile.version());
            assertEquals(15, profile.bucketMinutes());
            assertTrue(profile.buckets().isEmpty());
            assertTrue(profile.days().isEmpty());
            assertEquals(0, profile.callsWithoutTimestamp());
        }
    }

    @Test
    void callsLandInTheBucketOfTheirTimeOfDay() {
        TimeProfile profile = TimeProfileCalculator.compute(List.of(
                call("A/x", DAY_14.withHour(13).withMinute(0), 100),
                call("A/x", DAY_14.withHour(13).withMinute(14).withSecond(59), 300),
                call("B/y", DAY_14.withHour(13).withMinute(15), 50),
                call("A/x", DAY_14.withHour(23).withMinute(59), 10)), 15, null, null);

        assertEquals(List.of(13 * 60, 13 * 60 + 15, 23 * 60 + 45),
                profile.buckets().stream().map(TimeProfile.Bucket::minuteOfDay).toList());
        TimeProfile.Bucket first = profile.buckets().getFirst();
        assertEquals(2, first.calls());
        assertEquals(400, first.totalDurationMs());
        assertEquals(300, first.maxDurationMs());
    }

    @Test
    void onlyNonEmptyBucketsAreReturned() {
        TimeProfile profile = TimeProfileCalculator.compute(List.of(
                call("A/x", DAY_14.withHour(8), 10),
                call("A/x", DAY_14.withHour(17), 10)), 60, null, null);
        assertEquals(2, profile.buckets().size());
    }

    @Test
    void severalDaysFoldOntoTheSameClockAndAreListed() {
        TimeProfile profile = TimeProfileCalculator.compute(List.of(
                call("A/x", DAY_14.withHour(13), 100),
                call("A/x", DAY_15.withHour(13).withMinute(5), 200),
                call("A/x", DAY_15.withHour(13).withMinute(10), 300)), 30, null, null);

        assertEquals(1, profile.buckets().size());
        assertEquals(3, profile.buckets().getFirst().calls());
        assertEquals(List.of(new TimeProfile.Day("2026-05-14", 1), new TimeProfile.Day("2026-05-15", 2)),
                profile.days());
    }

    @Test
    void windowKeepsFromInclusiveAndToExclusive() {
        List<ApiCallPair> calls = List.of(
                call("A/x", DAY_14.withHour(23).withMinute(59), 1),
                call("A/x", DAY_15, 2),
                call("A/x", DAY_15.withHour(12), 3),
                call("A/x", DAY_15.plusDays(1), 4));

        TimeProfile profile = TimeProfileCalculator.compute(calls, 60, DAY_15, DAY_15.plusDays(1));

        assertEquals(2, profile.buckets().stream().mapToLong(TimeProfile.Bucket::calls).sum());
        assertEquals(List.of(new TimeProfile.Day("2026-05-15", 2)), profile.days());
        assertEquals("2026-05-15T00:00", profile.from());
        assertEquals("2026-05-16T00:00", profile.to());
    }

    @Test
    void openEndedWindowsAreSupported() {
        List<ApiCallPair> calls = List.of(call("A/x", DAY_14.withHour(1), 1), call("A/x", DAY_15.withHour(1), 1));
        assertEquals(1, TimeProfileCalculator.compute(calls, 60, DAY_15, null).days().size());
        assertEquals(1, TimeProfileCalculator.compute(calls, 60, null, DAY_15).days().size());
        assertNull(TimeProfileCalculator.compute(calls, 60, null, null).from());
    }

    @Test
    void endpointSlicesCarrySumsAndAreOrderedByCalls() {
        LocalDateTime at = DAY_14.withHour(9);
        TimeProfile profile = TimeProfileCalculator.compute(List.of(
                call("B/rare", at, 1000, true),
                call("A/busy", at.plusMinutes(1), 100),
                call("A/busy", at.plusMinutes(2), 200, true),
                call("A/busy", at.plusMinutes(3), 300)), 60, null, null);

        TimeProfile.Bucket bucket = profile.buckets().getFirst();
        assertEquals(List.of(
                new TimeProfile.EndpointSlice("A/busy", 3, 600, 1),
                new TimeProfile.EndpointSlice("B/rare", 1, 1000, 1)), bucket.endpoints());
        assertEquals(2, bucket.slowCalls());
        assertEquals(bucket.calls(), bucket.endpoints().stream().mapToLong(TimeProfile.EndpointSlice::calls).sum());
        assertEquals(bucket.totalDurationMs(),
                bucket.endpoints().stream().mapToLong(TimeProfile.EndpointSlice::totalDurationMs).sum());
    }

    @Test
    void p50IsTheMedianOfTheBucket_byTheSameRankRuleAsP95() {
        List<ApiCallPair> calls = new ArrayList<>();
        for (int i = 1; i <= 100; i++) calls.add(call("A/x", DAY_14.withHour(10), i));
        assertEquals(50, TimeProfileCalculator.compute(calls, 60, null, null).buckets().getFirst().p50DurationMs());

        // a few very slow calls move the average, not the median
        List<ApiCallPair> skewed = List.of(call("A/x", DAY_14.withHour(10), 10), call("A/x", DAY_14.withHour(10), 20),
                call("A/x", DAY_14.withHour(10), 9000));
        assertEquals(20, TimeProfileCalculator.compute(skewed, 60, null, null).buckets().getFirst().p50DurationMs());

        List<ApiCallPair> single = List.of(call("A/x", DAY_14.withHour(10), 42));
        assertEquals(42, TimeProfileCalculator.compute(single, 60, null, null).buckets().getFirst().p50DurationMs());
    }

    @Test
    void p95UsesTheSameRankAsPerformanceInsights() {
        List<ApiCallPair> calls = new ArrayList<>();
        for (int i = 1; i <= 100; i++) calls.add(call("A/x", DAY_14.withHour(10), i));
        assertEquals(95, TimeProfileCalculator.compute(calls, 60, null, null).buckets().getFirst().p95DurationMs());

        List<ApiCallPair> single = List.of(call("A/x", DAY_14.withHour(10), 42));
        assertEquals(42, TimeProfileCalculator.compute(single, 60, null, null).buckets().getFirst().p95DurationMs());
    }

    @Test
    void callsWithoutTimestampAreCountedAndLeftOut() {
        TimeProfile profile = TimeProfileCalculator.compute(List.of(
                call("A/x", null, 10), call("A/x", DAY_14.withHour(10), 10)), 60, null, null);
        assertEquals(1, profile.callsWithoutTimestamp());
        assertEquals(1, profile.buckets().getFirst().calls());
    }

    @Test
    void nullEndpointAndNegativeDurationDoNotBreakTheProfile() {
        TimeProfile profile = TimeProfileCalculator.compute(List.of(
                call(null, DAY_14.withHour(10), -5)), 60, null, null);
        TimeProfile.Bucket bucket = profile.buckets().getFirst();
        assertEquals(0, bucket.totalDurationMs());
        assertEquals("", bucket.endpoints().getFirst().endpoint());
    }

    @Test
    void unsupportedBucketWidthIsRejected() {
        for (int width : new int[]{0, -15, 7, 120}) {
            assertThrows(IllegalArgumentException.class,
                    () -> TimeProfileCalculator.compute(List.of(), width, null, null));
        }
    }

    @Test
    void emptyOrInvertedWindowIsRejected() {
        assertThrows(IllegalArgumentException.class,
                () -> TimeProfileCalculator.compute(List.of(), 15, DAY_15, DAY_15));
        assertThrows(IllegalArgumentException.class,
                () -> TimeProfileCalculator.compute(List.of(), 15, DAY_15, DAY_14));
    }

    @Test
    void endpointsBeyondTheCapShareOneSlicePerBucket() {
        TimeProfile profile = TimeProfileCalculator.compute(List.of(
                call("A/busy", DAY_14.withHour(10), 100),
                call("A/busy", DAY_14.withHour(11), 100),
                call("B/rare", DAY_14.withHour(10), 40, true),
                call("C/rare", DAY_14.withHour(10), 60)), 60, null, null, 1);

        assertEquals(2, profile.foldedEndpoints());
        TimeProfile.Bucket ten = profile.buckets().getFirst();
        assertEquals(3, ten.calls());
        assertEquals(List.of(
                new TimeProfile.EndpointSlice(TimeProfile.OTHER_ENDPOINTS, 2, 100, 1),
                new TimeProfile.EndpointSlice("A/busy", 1, 100, 0)), ten.endpoints());
        assertEquals(List.of(new TimeProfile.EndpointSlice("A/busy", 1, 100, 0)),
                profile.buckets().get(1).endpoints());
    }

    @Test
    void nothingIsFoldedWithinTheCap() {
        TimeProfile profile = TimeProfileCalculator.compute(List.of(
                call("A/x", DAY_14.withHour(10), 10), call("B/y", DAY_14.withHour(10), 10)), 60, null, null);
        assertEquals(0, profile.foldedEndpoints());
        assertEquals(2, profile.buckets().getFirst().endpoints().size());
    }
}
