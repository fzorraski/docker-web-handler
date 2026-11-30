package br.com.fzdevx.domain.exception;

/** The resource changed after the caller loaded it; saving would overwrite someone else's work. */
public final class StaleEditException extends DomainException {

    public StaleEditException(String message) {
        super("STALE_EDIT", message);
    }
}
