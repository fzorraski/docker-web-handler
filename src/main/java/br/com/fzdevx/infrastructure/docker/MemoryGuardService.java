package br.com.fzdevx.infrastructure.docker;

import br.com.fzdevx.domain.model.HostMemoryStatus;
import io.quarkus.logging.Log;
import br.com.fzdevx.domain.model.RuntimeSettingKey;
import br.com.fzdevx.infrastructure.config.RuntimeSettingsService;
import jakarta.annotation.PostConstruct;
import jakarta.inject.Inject;
import jakarta.enterprise.context.ApplicationScoped;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;

@ApplicationScoped
public class MemoryGuardService {

    private static final Path PROC_MEMINFO = Path.of("/proc/meminfo");

    @Inject
    RuntimeSettingsService runtimeSettings;

    private boolean supported;

    @PostConstruct
    void init() {
        supported = Files.isReadable(PROC_MEMINFO);
        // Not conditioned on the guard being on: that is a runtime setting now, and reading the
        // settings store while beans are still being created is not worth one log line.
        if (!supported) {
            Log.warn("/proc/meminfo is not readable: the memory guard cannot run on this host, even when enabled.");
        }
    }

    /** Runtime-editable, so it is read on every check and never cached. */
    public boolean isEnabled() {
        return runtimeSettings.booleanValue(RuntimeSettingKey.CONTAINER_MEMORY_GUARD_ENABLED);
    }

    private long thresholdMb() {
        return runtimeSettings.longValue(RuntimeSettingKey.CONTAINER_MEMORY_GUARD_THRESHOLD_MB);
    }

    /**
     * Check if there is enough memory for a container requesting a specific amount.
     * Returns null if OK, or an error message if not.
     */
    public String checkMemoryFor(Long requestedMb) {
        if (!supported || !isEnabled()) return null;
        long availableMb = readAvailableMb();
        if (availableMb < 0) return null; // couldn't read, don't block
        if (requestedMb != null && requestedMb > 0 && requestedMb > availableMb) {
            return "Requested memory (" + requestedMb + " MB) exceeds available host memory (" + availableMb + " MB).";
        }
        long thresholdMb = thresholdMb();
        if (availableMb < thresholdMb) {
            return "Insufficient host memory. Available: " + availableMb + " MB, required: " + thresholdMb + " MB.";
        }
        return null;
    }

    public HostMemoryStatus getStatus() {
        boolean enabled = isEnabled();
        long thresholdMb = thresholdMb();
        if (!supported) {
            return new HostMemoryStatus(false, enabled, true, 0, 0, 0, thresholdMb);
        }
        long totalMb = readFieldMb("MemTotal");
        long availableMb = readAvailableMb();
        if (totalMb < 0 || availableMb < 0) {
            return new HostMemoryStatus(false, enabled, true, 0, 0, 0, thresholdMb);
        }
        long usedMb = totalMb - availableMb;
        boolean available = !enabled || availableMb >= thresholdMb;
        return new HostMemoryStatus(true, enabled, available, totalMb, usedMb, availableMb, thresholdMb);
    }

    private long readAvailableMb() {
        return readFieldMb("MemAvailable");
    }

    private long readFieldMb(String field) {
        try {
            for (String line : Files.readAllLines(PROC_MEMINFO)) {
                if (line.startsWith(field + ":")) {
                    String[] parts = line.split("\\s+");
                    if (parts.length >= 2) {
                        return Long.parseLong(parts[1]) / 1024; // kB to MB
                    }
                }
            }
        } catch (IOException | NumberFormatException e) {
            Log.warnf("Failed to read %s from /proc/meminfo: %s", field, e.getMessage());
        }
        return -1;
    }
}
