package com.astra.command.report;

import com.astra.command.alert.AlertRepository;
import com.astra.command.log.MissionLogRepository;
import com.astra.command.mission.Mission;
import com.astra.command.mission.MissionRepository;
import com.astra.command.telemetry.TelemetryRepository;
import com.astra.command.simulation.SimulatorService;
import java.time.Duration;
import java.util.List;
import java.util.Map;
import java.util.LinkedHashMap;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/metrics")
public class MetricsController {
    private final MissionRepository missions;
    private final TelemetryRepository telemetry;
    private final AlertRepository alerts;
    private final MissionLogRepository logs;
    private final SimulatorService simulator;

    public MetricsController(MissionRepository missions, TelemetryRepository telemetry, AlertRepository alerts,
                             MissionLogRepository logs, SimulatorService simulator) {
        this.missions = missions;
        this.telemetry = telemetry;
        this.alerts = alerts;
        this.logs = logs;
        this.simulator = simulator;
    }

    @GetMapping
    Map<String, Object> metrics() {
        List<Mission> all = missions.findAll();
        List<Long> latencies = all.stream()
                .filter(m -> m.getValidationResult() != null && m.getValidationRequestedAt() != null && m.getValidationCompletedAt() != null)
                .map(m -> Duration.between(m.getValidationRequestedAt(), m.getValidationCompletedAt()).toMillis())
                .filter(ms -> ms >= 0)
                .sorted()
                .toList();
        Double median = median(latencies);
        long packets = telemetry.count();
        Map<String, Object> result = new LinkedHashMap<>();
        result.put("medianMissionValidationLatencyMs", median);
        result.put("validationLatencySamples", latencies.size());
        result.put("missionCount", all.size());
        result.put("telemetryPacketsPersisted", packets);
        Map<String, Object> process = simulator.metrics();
        result.putAll(process);
        result.put("telemetryPacketsReceived", process.get("telemetryFramesReceivedThisProcess"));
        result.put("telemetryPacketsParsed", process.get("telemetryFramesParsedThisProcess"));
        result.put("parsingSuccessRate", process.get("parsingSuccessRateThisProcess"));
        result.put("telemetryCaptureRate", process.get("telemetryCaptureRateThisProcess"));
        result.put("telemetryMeasurementStatus", "Receive, parse and capture counters cover this process; persisted total covers database history");
        result.put("alertCount", alerts.count());
        result.put("logCount", logs.count());
        result.put("validationJobsSucceeded", logs.countByEventType("VALIDATION_COMPLETED"));
        result.put("validationJobsFailed", logs.countByEventType("VALIDATION_FAILED"));
        result.put("batteryRiskRecall", "not measured: no labeled independent evaluation dataset");
        return result;
    }

    static Double median(List<Long> values) {
        if (values.isEmpty()) {
            return null;
        }
        List<Long> sorted = values.stream().sorted().toList();
        int middle = sorted.size() / 2;
        return sorted.size() % 2 == 0
                ? sorted.get(middle - 1) / 2.0 + sorted.get(middle) / 2.0
                : sorted.get(middle).doubleValue();
    }
}
