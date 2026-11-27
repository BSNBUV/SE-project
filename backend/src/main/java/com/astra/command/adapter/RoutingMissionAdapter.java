package com.astra.command.adapter;

import com.astra.command.mission.MissionRepository;
import org.springframework.context.annotation.Primary;
import org.springframework.stereotype.Component;

@Primary
@Component
public class RoutingMissionAdapter implements MissionAdapter {
    private final SimulatedSITLAdapter embedded;
    private final ArduPilotSITLAdapter autopilot;
    private final MissionRepository missions;
    public RoutingMissionAdapter(SimulatedSITLAdapter embedded, ArduPilotSITLAdapter autopilot, MissionRepository missions) {
        this.embedded = embedded; this.autopilot = autopilot; this.missions = missions;
    }
    private MissionAdapter select(String vehicle) { return vehicle.startsWith("ArduPilot-") ? autopilot : embedded; }
    private MissionAdapter select(Long id) { return select(missions.findById(id).orElseThrow().getVehicleId()); }
    public String name() { return "MissionAdapterRouter"; }
    public String name(Long id) { return select(id).name(); }
    public void execute(CommonMission mission) { select(mission.vehicleId()).execute(mission); }
    public void pause(Long id) { select(id).pause(id); }
    public void resume(Long id) { select(id).resume(id); }
    public void emergencyStop(Long id) { select(id).emergencyStop(id); }
    public void reset(Long id) { select(id).reset(id); }
    public void simulateLowBattery(Long id) { select(id).simulateLowBattery(id); }
    public void simulateConnectionLoss(Long id) { select(id).simulateConnectionLoss(id); }
    public String connectionStatus(Long id) { return select(id).connectionStatus(id); }
}
