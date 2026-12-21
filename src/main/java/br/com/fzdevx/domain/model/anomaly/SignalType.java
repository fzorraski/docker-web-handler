package br.com.fzdevx.domain.model.anomaly;

public enum SignalType {
    SLOW_QUERY,
    GC_PAUSE,
    POOL_EXHAUSTION,
    POOL_LEAK,
    NPE,
    SQL_EXCEPTION,
    HTTP_ERROR,
    THREAD_REJECTION,
    OOM,
    DEADLOCK,
    /** Transaction contention, one signal per log line that reports it. */
    OPTIMISTIC_LOCK,
    TX_MARKED_ROLLBACK,
    IDLE_IN_TRANSACTION,
    ERROR_COUNT,
    API_COUNT,
    API_LATENCY,
    JOB_DURATION,
    ORPHAN_REQUEST,
    /** Web-client screen events (see ScreenMetricSignals): how many, how long, how many failed. */
    SCREEN_COUNT,
    SCREEN_LATENCY,
    SCREEN_ERROR
}
