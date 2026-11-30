package br.com.fzdevx.domain.model;

import java.util.List;

/**
 * The scripts of one repository as the management screen shows them.
 * {@code sharedWith} names the other repositories that read the same
 * directories, so a change here changes their restores too. {@code writable} is
 * false when one of those repositories is outside the caller's tenants.
 */
public record PostRestoreScriptListing(List<PostRestoreScriptInfo> mandatory,
                                       List<PostRestoreScriptInfo> optional,
                                       boolean mandatoryConfigured,
                                       boolean optionalConfigured,
                                       List<String> sharedWith,
                                       boolean writable) {
}
