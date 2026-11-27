package com.astra.command.adapter;

import com.astra.command.alert.Alert;
import com.astra.command.alert.AlertRepository;
import com.astra.command.common.AlertSeverity;
import com.astra.command.common.MissionStatus;
import com.astra.command.common.ValidationOutcome;
import com.astra.command.log.MissionLog;
import com.astra.command.log.MissionLogRepository;
import com.astra.command.mission.Mission;
import com.astra.command.mission.MissionRepository;
import com.astra.command.telemetry.Telemetry;
import com.astra.command.telemetry.TelemetryRepository;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;
import org.springframework.context.event.EventListener;
import org.springframework.boot.context.event.ApplicationReadyEvent;

@Component
public class ArduPilotSITLAdapter implements MissionAdapter {
    private final SitlBridgeClient bridge;
    private final MissionRepository missions;
    private final TelemetryRepository telemetry;
    private final MissionLogRepository logs;
    private final AlertRepository alerts;
    private final Map<Long, Double> packetTimes = new ConcurrentHashMap<>();
    private final Map<Long, Double> eventTimes = new ConcurrentHashMap<>();
    private final Map<Long, String> tracking = new ConcurrentHashMap<>();

    public ArduPilotSITLAdapter(SitlBridgeClient bridge, MissionRepository missions, TelemetryRepository telemetry,
            MissionLogRepository logs, AlertRepository alerts) {
        this.bridge = bridge; this.missions = missions; this.telemetry = telemetry; this.logs = logs; this.alerts = alerts;
    }

    public String name() { return "ArduPilotSITLAdapter"; }

    @EventListener(ApplicationReadyEvent.class)
    public void recover() {
        for (Mission mission : missions.findAll()) {
            if (!mission.getVehicleId().startsWith("ArduPilot-") || mission.getExecutionStartedAt() == null || mission.getExecutionCompletedAt() != null) continue;
            tracking.put(mission.getId(), mission.getVehicleId());
        }
    }

    public synchronized void execute(CommonMission plan) {
        Mission mission = missions.findById(plan.id()).orElseThrow();
        if (mission.getStatus() != MissionStatus.VALIDATED) throw new IllegalStateException("Validate the mission first");
        var accepted = bridge.post("/vehicles/" + plan.vehicleId() + "/execute", plan);
        if (!Boolean.TRUE.equals(accepted.get("simulationOnly"))) throw new IllegalStateException("Only managed SITL vehicles are supported");
        mission.setExecutionStartedAt(Instant.now());
        mission.setExecutionCompletedAt(null);
        mission.setStatus(MissionStatus.EXECUTING);
        missions.save(mission);
        packetTimes.remove(plan.id());
        eventTimes.put(plan.id(), Instant.now().minusSeconds(30).toEpochMilli() / 1000.0);
        tracking.put(plan.id(), plan.vehicleId());
        logs.save(new MissionLog(plan.id(), "ADAPTER_EXECUTE", "ArduPilot acknowledged mission upload and start over MAVLink", "{\"adapter\":\"ArduPilotSITLAdapter\"}"));
    }

    public void pause(Long id) { action(id, "pause", MissionStatus.PAUSED, "MISSION_PAUSED", "Autopilot acknowledged pause"); }
    public void resume(Long id) { action(id, "resume", MissionStatus.EXECUTING, "MISSION_RESUMED", "Autopilot acknowledged resume"); }
    public void emergencyStop(Long id) { action(id, "emergency-stop", MissionStatus.STOPPED, "EMERGENCY_STOP", "Autopilot acknowledged LAND; waiting for touchdown and disarm"); }
    public void simulateLowBattery(Long id) { throw new IllegalStateException("Fault injection is available in the embedded simulator; SITL uses autopilot battery telemetry"); }
    public void simulateConnectionLoss(Long id) { throw new IllegalStateException("Fault injection is available in the embedded simulator; SITL connection loss uses heartbeat detection"); }

    public synchronized void reset(Long id) {
        Mission mission = missions.findById(id).orElseThrow();
        var vehicle = bridge.get("/vehicles/" + mission.getVehicleId());
        if (Boolean.TRUE.equals(vehicle.get("armed"))) throw new IllegalStateException("Wait until the autopilot lands and disarms before reset");
        if (vehicle.get("missionId") instanceof Number assigned && assigned.longValue() != id) {
            throw new IllegalStateException("This vehicle is assigned to another mission");
        }
        bridge.post("/vehicles/" + mission.getVehicleId() + "/reset", Map.of());
        tracking.remove(id);
        mission.setStatus(mission.getValidationResult() == ValidationOutcome.PASS || mission.getValidationResult() == ValidationOutcome.WARNING
            ? MissionStatus.VALIDATED : MissionStatus.CREATED);
        missions.save(mission);
        logs.save(new MissionLog(id, "SIM_RESET", "Autopilot session released; telemetry history retained", "{}"));
    }

    private synchronized void action(Long id, String action, MissionStatus state, String event, String message) {
        Mission mission = missions.findById(id).orElseThrow();
        if (action.equals("pause") && mission.getStatus() != MissionStatus.EXECUTING
                || action.equals("resume") && mission.getStatus() != MissionStatus.PAUSED
                || action.equals("emergency-stop") && mission.getStatus() != MissionStatus.EXECUTING && mission.getStatus() != MissionStatus.PAUSED) {
            throw new IllegalStateException("Command is not valid for this mission state");
        }
        var vehicle = bridge.get("/vehicles/" + mission.getVehicleId());
        if (!(vehicle.get("missionId") instanceof Number assigned) || assigned.longValue() != id) {
            throw new IllegalStateException("This mission is not the vehicle's active assignment");
        }
        bridge.post("/vehicles/" + mission.getVehicleId() + "/" + action, Map.of());
        mission.setStatus(state);
        missions.save(mission);
        logs.save(new MissionLog(id, event, message, "{}"));
        if (state == MissionStatus.STOPPED) alerts.save(new Alert(id, AlertSeverity.WARNING, "LAND_REQUESTED", "SITL landing requested. Wait for disarm before resetting."));
    }

    public String connectionStatus(Long id) {
        Mission mission = missions.findById(id).orElseThrow();
        try { return String.valueOf(bridge.get("/vehicles/" + mission.getVehicleId()).get("status")); }
        catch (IllegalStateException ex) { return "LOST"; }
    }

    @Scheduled(fixedDelay = 500, initialDelay = 1000)
    public synchronized void receiveTelemetry() {
        if (tracking.isEmpty()) return;
        for (var entry : List.copyOf(tracking.entrySet())) {
            Long id = entry.getKey();
            try {
                var vehicle = bridge.get("/vehicles/" + entry.getValue());
                if ("LOST".equals(vehicle.get("status")) || "ERROR".equals(vehicle.get("status"))) {
                    fail(id, "ArduPilot heartbeat lost");
                    continue;
                }
                if (!(vehicle.get("missionId") instanceof Number assigned) || assigned.longValue() != id) continue;
                Mission mission = missions.findById(id).orElseThrow();
                String state = String.valueOf(vehicle.get("missionStatus"));
                boolean landed = !Boolean.TRUE.equals(vehicle.get("armed"));
                boolean terminal = landed && ("COMPLETED".equals(state) || "STOPPED".equals(state) || "FAILURE".equals(state));
                MissionStatus status = MissionStatus.valueOf(state);
                double stamp = number(vehicle, "lastPositionAt");
                if (stamp > packetTimes.getOrDefault(id, 0.0) || terminal) {
                    telemetry.save(new Telemetry(id, Instant.now(), number(vehicle, "latitude"), number(vehicle, "longitude"),
                        number(vehicle, "altitude"), number(vehicle, "battery"), status, number(vehicle, "progress")));
                    packetTimes.put(id, stamp);
                }
                @SuppressWarnings("unchecked") var events = (List<Map<String, Object>>) vehicle.getOrDefault("events", List.of());
                double last = eventTimes.getOrDefault(id, 0.0);
                for (var event : events) {
                    double timestamp = number(event, "timestamp");
                    if (timestamp > last) {
                        logs.save(new MissionLog(id, String.valueOf(event.get("type")), String.valueOf(event.get("message")), "{}"));
                        last = timestamp;
                    }
                }
                eventTimes.put(id, last);
                if (mission.getStatus() != status) { mission.setStatus(status); missions.save(mission); }
                if (terminal) {
                    mission.setStatus(status);
                    mission.setExecutionCompletedAt(Instant.now());
                    missions.save(mission);
                    logs.save(new MissionLog(id, "COMPLETED".equals(state) ? "MISSION_COMPLETED" : "AUTOPILOT_DISARMED", "ArduPilot disarmed; final state " + state, "{}"));
                    alerts.save(new Alert(id, status == MissionStatus.COMPLETED ? AlertSeverity.INFO : AlertSeverity.WARNING,
                        status == MissionStatus.COMPLETED ? "MISSION_COMPLETED" : "SITL_STOPPED", "Autopilot landed and disarmed: " + state));
                    tracking.remove(id);
                }
            } catch (Exception ex) { fail(id, ex.getMessage()); }
        }
    }

    private void fail(Long id, String message) {
        tracking.remove(id);
        missions.findById(id).ifPresent(m -> {
            m.setStatus(MissionStatus.FAILURE); m.setExecutionCompletedAt(Instant.now()); missions.save(m);
            logs.save(new MissionLog(id, "CONNECTION_LOSS", message, "{}"));
            alerts.save(new Alert(id, AlertSeverity.CRITICAL, "CONNECTION_LOSS", "SITL telemetry connection lost. Inspect the virtual vehicle before reset."));
        });
    }

    private static double number(Map<String, Object> map, String field) {
        Object value = map.get(field);
        if (!(value instanceof Number number) || !Double.isFinite(number.doubleValue())) throw new IllegalArgumentException("Invalid autopilot telemetry: " + field);
        return number.doubleValue();
    }
}
