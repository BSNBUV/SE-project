package com.astra.command.simulation;

import com.astra.command.adapter.CommonMission;
import com.astra.command.alert.Alert;
import com.astra.command.alert.AlertRepository;
import com.astra.command.common.AlertSeverity;
import com.astra.command.common.MissionStatus;
import com.astra.command.common.ValidationOutcome;
import com.astra.command.log.MissionLog;
import com.astra.command.log.MissionLogRepository;
import com.astra.command.mission.Mission;
import com.astra.command.mission.MissionRepository;
import com.astra.command.telemetry.CommonTelemetry;
import com.astra.command.telemetry.SimulatedTelemetryParser;
import com.astra.command.telemetry.Telemetry;
import com.astra.command.telemetry.TelemetryRepository;
import jakarta.annotation.PreDestroy;
import java.time.Instant;
import java.util.Map;
import java.util.concurrent.*;
import java.util.concurrent.atomic.AtomicLong;
import org.springframework.boot.context.properties.EnableConfigurationProperties;
import org.springframework.boot.context.event.ApplicationReadyEvent;
import org.springframework.context.event.EventListener;
import org.springframework.stereotype.Service;

@Service
@EnableConfigurationProperties(SimulatorProperties.class)
public class SimulatorService {
    private final MissionRepository missions;
    private final TelemetryRepository telemetry;
    private final AlertRepository alerts;
    private final MissionLogRepository logs;
    private final SimulatedTelemetryParser parser;
    private final SimulatorProperties props;
    private final ScheduledExecutorService scheduler = Executors.newScheduledThreadPool(2);
    private final Map<Long, Session> sessions = new ConcurrentHashMap<>();
    private final AtomicLong received = new AtomicLong();
    private final AtomicLong parsedCount = new AtomicLong();
    private final AtomicLong persisted = new AtomicLong();

    public SimulatorService(MissionRepository missions, TelemetryRepository telemetry, AlertRepository alerts,
            MissionLogRepository logs, SimulatedTelemetryParser parser, SimulatorProperties props) {
        this.missions = missions;
        this.telemetry = telemetry;
        this.alerts = alerts;
        this.logs = logs;
        this.parser = parser;
        this.props = props;
    }

    @EventListener(ApplicationReadyEvent.class)
    public synchronized void recoverInterruptedFlights() {
        for (Mission mission : missions.findAll()) {
            if (mission.getVehicleId().startsWith("ArduPilot-")) continue;
            if (mission.getStatus() == MissionStatus.EXECUTING || mission.getStatus() == MissionStatus.PAUSED) {
                setStatus(mission.getId(), MissionStatus.FAILURE, "SERVER_RESTART", "Execution interrupted by server restart; reset to fly again");
                alerts.save(new Alert(mission.getId(), AlertSeverity.CRITICAL, "SERVER_RESTART", "Simulator session interrupted by server restart."));
            }
        }
    }

    public synchronized void start(CommonMission plan) {
        Mission mission = missions.findById(plan.id()).orElseThrow();
        if (mission.getStatus() != MissionStatus.VALIDATED || sessions.containsKey(plan.id())) {
            throw new IllegalStateException("Mission must be VALIDATED before execution");
        }
        if (plan.waypoints().size() < 2) throw new IllegalStateException("Mission requires two waypoints");
        if (sessions.values().stream().anyMatch(s -> s.mission.vehicleId().equals(plan.vehicleId()))) {
            throw new IllegalStateException("This simulated vehicle already has an active mission");
        }
        mission.setStatus(MissionStatus.EXECUTING);
        mission.setExecutionStartedAt(Instant.now());
        mission.setExecutionCompletedAt(null);
        missions.save(mission);
        Session session = new Session(plan, Math.max(10, (plan.waypoints().size() - 1) * 20), mission.getEstimatedBatteryUsage());
        sessions.put(plan.id(), session);
        logs.save(new MissionLog(plan.id(), "ADAPTER_EXECUTE", "SimulatedSITLAdapter accepted common mission", "{}"));
        session.future = scheduler.scheduleAtFixedRate(() -> tick(session), props.getTickMs(), props.getTickMs(), TimeUnit.MILLISECONDS);
    }

    public synchronized void pause(Long id) {
        Session s = active(id);
        if (s.paused || s.connectionLost) throw new IllegalStateException("Only a connected executing mission can be paused");
        s.paused = true;
        setStatus(id, MissionStatus.PAUSED, "MISSION_PAUSED", "Simulation paused");
    }

    public synchronized void resume(Long id) {
        Session s = active(id);
        if (!s.paused || s.connectionLost) throw new IllegalStateException("Only a connected paused mission can be resumed");
        s.paused = false;
        s.lastPacketAt = System.nanoTime();
        setStatus(id, MissionStatus.EXECUTING, "MISSION_RESUMED", "Simulation resumed");
    }

    public synchronized void emergencyStop(Long id) {
        Session s = active(id);
        stopSession(s);
        setStatus(id, MissionStatus.STOPPED, "EMERGENCY_STOP", "Emergency stop requested by operator");
        alerts.save(new Alert(id, AlertSeverity.CRITICAL, "EMERGENCY_STOP", "Mission stopped by emergency control."));
    }

    public synchronized void simulateLowBattery(Long id) {
        Session s = active(id);
        if (s.connectionLost) throw new IllegalStateException("Telemetry connection is lost; reset simulation first");
        s.forceLowBattery = true;
        logs.save(new MissionLog(id, "SIM_LOW_BATTERY", "Low battery scenario injected", "{}"));
    }

    public synchronized void simulateConnectionLoss(Long id) {
        Session s = active(id);
        if (s.connectionLost) throw new IllegalStateException("Connection loss already injected");
        s.connectionLost = true;
        s.lastPacketAt = System.nanoTime();
        logs.save(new MissionLog(id, "SIM_CONNECTION_LOSS", "Telemetry stream interrupted; awaiting heartbeat timeout", "{}"));
    }

    public synchronized void reset(Long id) {
        Mission m = missions.findById(id).orElseThrow();
        if (m.getStatus() == MissionStatus.VALIDATING) throw new IllegalStateException("Wait for validation to finish");
        Session s = sessions.get(id);
        if (s != null) stopSession(s);
        boolean accepted = m.getValidationResult() == ValidationOutcome.PASS || m.getValidationResult() == ValidationOutcome.WARNING;
        m.setStatus(accepted ? MissionStatus.VALIDATED : MissionStatus.CREATED);
        m.setExecutionCompletedAt(null);
        missions.save(m);
        logs.save(new MissionLog(id, "SIM_RESET", "Simulation reset; telemetry history retained", "{}"));
    }

    public synchronized String connectionStatus(Long id) {
        Session s = sessions.get(id);
        if (s == null) {
            return missions.findById(id).filter(m -> m.getStatus() == MissionStatus.FAILURE).isPresent() ? "LOST" : "IDLE";
        }
        return s.connectionLost ? "DEGRADED" : s.paused ? "PAUSED" : "CONNECTED";
    }

    public Map<String, Object> metrics() {
        long total = received.get();
        return Map.of("telemetryFramesReceivedThisProcess", total,
            "telemetryFramesParsedThisProcess", parsedCount.get(),
            "telemetryPacketsPersistedThisProcess", persisted.get(),
            "parsingSuccessRateThisProcess", total == 0 ? "not measured" : (double) parsedCount.get() / total,
            "telemetryCaptureRateThisProcess", total == 0 ? "not measured" : (double) persisted.get() / total,
            "activeSessions", sessions.size());
    }

    private synchronized void tick(Session s) {
        if (sessions.get(s.mission.id()) != s) return;
        try {
            if (s.connectionLost) {
                if (TimeUnit.NANOSECONDS.toMillis(System.nanoTime() - s.lastPacketAt) >= props.getTelemetryTimeoutMs()) {
                    stopSession(s);
                    setStatus(s.mission.id(), MissionStatus.FAILURE, "CONNECTION_LOSS", "Telemetry heartbeat timed out");
                    alerts.save(new Alert(s.mission.id(), AlertSeverity.CRITICAL, "CONNECTION_LOSS", "Simulator heartbeat timed out; mission failed."));
                }
                return;
            }
            if (s.paused) return;
            int last = s.mission.waypoints().size() - 1;
            double position = ((double) s.step / s.totalSteps) * last;
            int segment = Math.min((int) position, last - 1);
            double fraction = position - segment;
            var a = s.mission.waypoints().get(segment);
            var b = s.mission.waypoints().get(segment + 1);
            double progress = 100.0 * s.step / s.totalSteps;
            MissionStatus state = s.step == s.totalSteps ? MissionStatus.COMPLETED : MissionStatus.EXECUTING;
            s.battery = s.forceLowBattery ? Math.min(s.battery, 14) : Math.max(0, 100 - s.expectedUsage * progress / 100);
            String frame = "SITL," + s.mission.id() + "," + Instant.now().toEpochMilli() + ","
                + interpolate(a.latitude(), b.latitude(), fraction) + "," + interpolate(a.longitude(), b.longitude(), fraction) + ","
                + interpolate(a.altitude(), b.altitude(), fraction) + "," + s.battery + "," + state + ":" + progress;
            received.incrementAndGet();
            CommonTelemetry p = parser.parse(frame);
            parsedCount.incrementAndGet();
            telemetry.save(new Telemetry(p.missionId(), p.timestamp(), p.latitude(), p.longitude(), p.altitude(), p.battery(), p.missionStatus(), p.progress()));
            persisted.incrementAndGet();
            s.lastPacketAt = System.nanoTime();
            if (p.battery() < props.getLowBatteryThreshold() && !s.lowBatteryAlerted) {
                s.lowBatteryAlerted = true;
                alerts.save(new Alert(p.missionId(), AlertSeverity.CRITICAL, "LOW_BATTERY", "Battery " + p.battery() + "% below " + props.getLowBatteryThreshold() + "% threshold. Simulation paused."));
                setStatus(p.missionId(), MissionStatus.PAUSED, "LOW_BATTERY", "Parsed telemetry triggered battery safety pause");
                s.paused = true;
            }
            int reached = (int) Math.floor(position);
            if (reached > s.lastWaypoint) {
                s.lastWaypoint = reached;
                logs.save(new MissionLog(p.missionId(), "WAYPOINT_REACHED", "Reached waypoint " + (reached + 1), "{}"));
            }
            if (state == MissionStatus.COMPLETED) {
                stopSession(s);
                setStatus(p.missionId(), MissionStatus.COMPLETED, "MISSION_COMPLETED", "Final waypoint reached at 100% progress");
                alerts.save(new Alert(p.missionId(), AlertSeverity.INFO, "MISSION_COMPLETED", "Simulated mission completed."));
            }
            s.step++;
        } catch (Exception ex) {
            stopSession(s);
            setStatus(s.mission.id(), MissionStatus.FAILURE, "SIMULATOR_ERROR", ex.getClass().getSimpleName() + ": " + ex.getMessage());
            alerts.save(new Alert(s.mission.id(), AlertSeverity.CRITICAL, "SIMULATOR_ERROR", "Simulation failed; inspect mission logs."));
        }
    }

    private Session active(Long id) {
        Session s = sessions.get(id);
        if (s == null) throw new IllegalStateException("Mission has no active simulation; validate and start it first");
        return s;
    }

    private void stopSession(Session s) {
        sessions.remove(s.mission.id());
        if (s.future != null) s.future.cancel(false);
    }

    private void setStatus(Long id, MissionStatus state, String event, String message) {
        Mission m = missions.findById(id).orElseThrow();
        m.setStatus(state);
        if (state == MissionStatus.COMPLETED || state == MissionStatus.FAILURE || state == MissionStatus.STOPPED) {
            m.setExecutionCompletedAt(Instant.now());
        }
        missions.save(m);
        logs.save(new MissionLog(id, event, message, "{}"));
    }

    private double interpolate(double a, double b, double fraction) { return a + (b - a) * fraction; }

    @PreDestroy
    public void shutdown() { scheduler.shutdownNow(); }

    private static class Session {
        final CommonMission mission;
        final int totalSteps;
        final double expectedUsage;
        boolean paused, forceLowBattery, connectionLost, lowBatteryAlerted;
        int step, lastWaypoint;
        double battery = 100;
        long lastPacketAt = System.nanoTime();
        ScheduledFuture<?> future;
        Session(CommonMission mission, int totalSteps, double expectedUsage) {
            this.mission = mission;
            this.totalSteps = totalSteps;
            this.expectedUsage = expectedUsage;
        }
    }
}
