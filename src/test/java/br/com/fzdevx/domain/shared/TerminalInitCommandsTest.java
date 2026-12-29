package br.com.fzdevx.domain.shared;

import org.junit.jupiter.api.Test;

import java.util.List;
import java.util.Map;

import static org.junit.jupiter.api.Assertions.*;

class TerminalInitCommandsTest {

    @Test
    void parse_readsOneImagePerLine_keepingEmptyValues() {
        Map<String, String> parsed = TerminalInitCommands.parse("mywms-ama=clear;support-repl\r\n\nnginx=\n");
        assertEquals(List.of("mywms-ama", "nginx"), List.copyOf(parsed.keySet()));
        assertEquals("clear;support-repl", parsed.get("mywms-ama"));
        assertEquals("", parsed.get("nginx"));
        assertTrue(TerminalInitCommands.parse(null).isEmpty());
    }

    @Test
    void parse_keepsEqualsSignsInsideTheCommand() {
        assertEquals("export A=1;repl --mode=x", TerminalInitCommands.parse("app=export A=1;repl --mode=x").get("app"));
    }

    @Test
    void normalize_reducesImageReferencesToTheShortName_andTidiesCommands() {
        assertEquals("app=clear;support-repl\nnginx=",
                TerminalInitCommands.normalize("  registry.example.com:5000/team/app:1.0 = clear ;; support-repl ;\n\n nginx = "));
        assertEquals("", TerminalInitCommands.normalize("  \n "));
    }

    @Test
    void validate_acceptsWellFormedText() {
        assertTrue(TerminalInitCommands.validate("mywms-ama=support-repl\nnginx=\n\n").isEmpty());
        assertTrue(TerminalInitCommands.validate("").isEmpty());
    }

    @Test
    void validate_rejectsMalformedText() {
        assertTrue(TerminalInitCommands.validate(null).isPresent());
        assertTrue(TerminalInitCommands.validate("support-repl").isPresent());
        assertTrue(TerminalInitCommands.validate("=support-repl").isPresent());
        assertTrue(TerminalInitCommands.validate("my image=support-repl").isPresent());
        assertTrue(TerminalInitCommands.validate("app=clear\u001b[2J").isPresent());
        assertTrue(TerminalInitCommands.validate("app=" + "x".repeat(500)).isPresent());
        // the same image twice, once through a full reference
        assertTrue(TerminalInitCommands.validate("app=clear\nteam/app:2=ls").isPresent());
    }

    @Test
    void validate_capsTheNumberOfImages() {
        StringBuilder text = new StringBuilder();
        for (int i = 0; i <= TerminalInitCommands.MAX_IMAGES; i++) text.append("image").append(i).append("=clear\n");
        assertTrue(TerminalInitCommands.validate(text.toString()).isPresent());
    }

    @Test
    void split_trimsAndDropsBlanks() {
        assertEquals(List.of("clear", "ls -la"), TerminalInitCommands.split(";clear;; ls -la ;"));
        assertTrue(TerminalInitCommands.split(null).isEmpty());
    }
}
