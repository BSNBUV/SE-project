package com.astra.command.validation;

import com.astra.command.common.MissionStatus;
import com.astra.command.common.ValidationOutcome;
import com.astra.command.log.MissionLog;
import com.astra.command.log.MissionLogRepository;
import com.astra.command.mission.Mission;
import com.astra.command.mission.MissionRepository;
import java.time.Instant;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.web.server.ResponseStatusException;
import org.springframework.http.HttpStatus;

@Service
public class ValidationJobService {
    private final MissionRepository missions;
    private final MissionLogRepository logs;
    private final ValidationEngine engine;
    private final StringRedisTemplate redis;
    private final TransactionTemplate tx;

    public ValidationJobService(MissionRepository missions, MissionLogRepository logs,
            ValidationEngine engine, StringRedisTemplate redis, PlatformTransactionManager transactions) {
        this.missions = missions;
        this.logs = logs;
        this.engine = engine;
        this.redis = redis;
        this.tx = new TransactionTemplate(transactions);
    }

    public synchronized Mission submit(Long id) {
        Mission mission = tx.execute(status -> {
            Mission m = missions.findById(id).orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND));
            if (m.getStatus() == MissionStatus.VALIDATING) return m;
            if (m.getStatus() == MissionStatus.EXECUTING || m.getStatus() == MissionStatus.PAUSED) {
                throw new IllegalStateException("Stop execution before validating a mission");
            }
            m.setStatus(MissionStatus.VALIDATING);
            m.setValidationResult(null);
            m.setValidationSummary(null);
            m.setValidationRequestedAt(Instant.now());
            m.setValidationStartedAt(null);
            m.setValidationCompletedAt(null);
            logs.save(new MissionLog(id, "VALIDATION_QUEUED", "Validation submitted to worker", "{}"));
            return missions.save(m);
        });
        // Publish after commit so a fast worker cannot read the previous mission state.
        try {
            redis.opsForList().rightPush("astra:validation:jobs", id.toString());
        } catch (Exception ex) {
            logs.save(new MissionLog(id, "QUEUE_FALLBACK", "Redis unavailable; persisted job will be recovered from database", "{}"));
        }
        return mission;
    }

    @Scheduled(fixedDelay = 100, initialDelay = 500)
    public synchronized void processQueue() {
        try {
            String id = redis.opsForList().leftPop("astra:validation:jobs");
            if (id != null) run(Long.valueOf(id));
        } catch (Exception ignored) {
            // VALIDATING is also a durable job record after an application restart.
        }
        missions.findAll().stream().filter(m -> m.getStatus() == MissionStatus.VALIDATING)
            .map(Mission::getId).limit(5).forEach(this::run);
    }

    public void run(Long id) {
        try {
            tx.executeWithoutResult(status -> {
                Mission m = missions.findById(id).orElse(null);
                if (m == null || m.getStatus() != MissionStatus.VALIDATING) return;
                m.setValidationStartedAt(Instant.now());
                ValidationResult result = engine.validate(m);
                m.setValidationResult(result.overall());
                m.setValidationSummary(result.summary());
                m.setEstimatedDistance(result.distanceKm());
                m.setEstimatedBatteryUsage(result.estimatedBatteryUsage());
                m.setEstimatedBatteryReserve(result.estimatedBatteryReserve());
                m.setValidationCompletedAt(Instant.now());
                m.setStatus(result.overall() == ValidationOutcome.REJECT ? MissionStatus.CREATED : MissionStatus.VALIDATED);
                missions.save(m);
                logs.save(new MissionLog(id, "VALIDATION_COMPLETED", "Validation finished with " + result.overall(), result.summary()));
            });
        } catch (Exception ex) {
            tx.executeWithoutResult(status -> missions.findById(id).ifPresent(m -> {
                m.setStatus(MissionStatus.FAILURE);
                m.setValidationCompletedAt(Instant.now());
                missions.save(m);
                logs.save(new MissionLog(id, "VALIDATION_FAILED", "Validation worker failed: " + ex.getClass().getSimpleName(), "{}"));
            }));
        }
    }
}
