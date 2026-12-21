package br.com.fzdevx.domain.model;

/**
 * What kind of transaction contention a log record reports. Declared in order of precedence: when a
 * record (a log line and its stack trace) matches several, the first one here is its type.
 */
public enum ContentionType {
    /** The database closed a session that sat idle inside an open transaction. */
    IDLE_IN_TRANSACTION,
    /** Work attempted on a transaction already marked for rollback (IJ031070, STATUS_MARKED_ROLLBACK). */
    MARKED_ROLLBACK,
    DEADLOCK,
    LOCK_TIMEOUT,
    /** A versioned row changed under the transaction (StaleStateException, OptimisticLockException). */
    OPTIMISTIC_LOCK
}
