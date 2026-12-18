package br.com.fzdevx.domain.shared;

/**
 * Text that refuses to be read after a deadline. Matching a user-supplied regular
 * expression against it bounds the time a catastrophic pattern can burn, because the
 * regex engine reads its input one character at a time.
 */
public final class DeadlineCharSequence implements CharSequence {

    /** Thrown from {@link #charAt(int)} once the deadline has passed. */
    public static final class DeadlineExceededException extends RuntimeException {
        public DeadlineExceededException() {
            super("Deadline exceeded", null, false, false);
        }
    }

    private static final int CHECK_MASK = 0x3FF;

    private final CharSequence text;
    private final long deadlineNanos;
    private int reads;

    public DeadlineCharSequence(CharSequence text, long deadlineNanos) {
        this.text = text;
        this.deadlineNanos = deadlineNanos;
    }

    @Override
    public char charAt(int index) {
        if ((++reads & CHECK_MASK) == 0 && System.nanoTime() - deadlineNanos > 0) {
            throw new DeadlineExceededException();
        }
        return text.charAt(index);
    }

    @Override
    public int length() {
        return text.length();
    }

    @Override
    public CharSequence subSequence(int start, int end) {
        return new DeadlineCharSequence(text.subSequence(start, end), deadlineNanos);
    }

    @Override
    public String toString() {
        return text.toString();
    }
}
