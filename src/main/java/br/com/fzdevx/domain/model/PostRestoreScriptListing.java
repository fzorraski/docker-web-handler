package br.com.fzdevx.domain.model;

import java.util.List;

/**
 * The scripts of one repository as the management screen shows them.
 * {@code sharedWith} names the other repositories that read the same
 * directories, so a change here changes their restores too. {@code writable} is
 * false when one of those repositories is outside the caller's tenants, or when
 * this repository is linked: {@code usesScriptsOf} then names the repository
 * whose scripts it uses, and they are edited there. {@code linkCandidates} are
 * the repositories this one could be linked to.
 */
public record PostRestoreScriptListing(List<PostRestoreScriptInfo> mandatory,
                                       List<PostRestoreScriptInfo> optional,
                                       boolean mandatoryConfigured,
                                       boolean optionalConfigured,
                                       List<String> sharedWith,
                                       boolean writable,
                                       String usesScriptsOf,
                                       List<String> linkCandidates) {
}
