package com.astra.command.report;

import com.astra.command.mission.Mission;
import com.astra.command.mission.MissionRepository;
import com.astra.command.mission.Waypoint;
import com.astra.command.validation.ValidationJobService;
import jakarta.persistence.EntityManager;
import java.security.Principal;
import java.time.Duration;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.TimeUnit;
import java.util.stream.IntStream;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.TransactionDefinition;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/benchmarks")
public class BenchmarkController {
    private static final int RUNS = 5;
    private static final int WAYPOINTS = 20;
    private final MissionRepository missions;
    private final ValidationJobService jobs;
    private final EntityManager entities;
    private final TransactionTemplate reads;
    private final long targetMs;

    public BenchmarkController(MissionRepository missions, ValidationJobService jobs, EntityManager entities,
                               PlatformTransactionManager transactions,
                               @Value("${astra.benchmark.validation-target-ms:2500}") long targetMs) {
        this.missions = missions;
        this.jobs = jobs;
        this.entities = entities;
        this.reads = new TransactionTemplate(transactions);
        this.reads.setPropagationBehavior(TransactionDefinition.PROPAGATION_REQUIRES_NEW);
        this.targetMs = targetMs;
    }

    @PostMapping("/validation")
    public Map<String, Object> validation(Principal principal) {
        long deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(15);
        List<Long> ids = new ArrayList<>();
        List<Long> latencies = new ArrayList<>();
        boolean interrupted = false;
        for (int run = 1; run <= RUNS && System.nanoTime() < deadline; run++) {
            Mission mission = new Mission("Validation benchmark run " + run,
                    "Deterministic 20-waypoint validation benchmark", principal.getName(), "Astra-SITL-01");
            mission.replaceWaypoints(IntStream.range(0, WAYPOINTS)
                    .mapToObj(i -> new Waypoint(i + 1, 28.6139 + i * 0.0001, 77.2090 + i * 0.0001, 30))
                    .toList());
            Long id = missions.saveAndFlush(mission).getId();
            ids.add(id);
            jobs.submit(id);
            while (System.nanoTime() < deadline) {
                // Refresh in a separate transaction: OSIV must not return a cached queued mission.
                Long latency = reads.execute(status -> {
                    Mission persisted = missions.findById(id).orElseThrow();
                    entities.refresh(persisted);
                    if (persisted.getValidationRequestedAt() == null || persisted.getValidationCompletedAt() == null) {
                        return null;
                    }
                    long ms = Duration.between(persisted.getValidationRequestedAt(),
                            persisted.getValidationCompletedAt()).toMillis();
                    return ms >= 0 ? ms : null;
                });
                if (latency != null) {
                    latencies.add(latency);
                    break;
                }
                try {
                    TimeUnit.NANOSECONDS.sleep(Math.min(TimeUnit.MILLISECONDS.toNanos(25),
                            Math.max(0, deadline - System.nanoTime())));
                } catch (InterruptedException ex) {
                    Thread.currentThread().interrupt();
                    interrupted = true;
                    break;
                }
            }
            if (interrupted || latencies.size() != ids.size()) {
                break;
            }
        }
        Double median = MetricsController.median(latencies);
        boolean complete = latencies.size() == RUNS;
        Map<String, Object> result = new LinkedHashMap<>();
        result.put("sampleLatencyMs", latencies);
        result.put("medianLatencyMs", median);
        result.put("waypointCount", WAYPOINTS);
        result.put("samples", latencies.size());
        result.put("requestedSamples", RUNS);
        result.put("targetMs", targetMs);
        result.put("targetMet", complete && median != null && median <= targetMs);
        result.put("missionIds", ids);
        result.put("status", complete ? "COMPLETED" : interrupted ? "INTERRUPTED" : "TIMED_OUT");
        return result;
    }
}
