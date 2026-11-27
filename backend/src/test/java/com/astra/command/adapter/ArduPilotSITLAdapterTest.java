package com.astra.command.adapter;

import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;
import com.astra.command.alert.AlertRepository;
import com.astra.command.common.MissionStatus;
import com.astra.command.log.MissionLogRepository;
import com.astra.command.mission.Mission;
import com.astra.command.mission.MissionRepository;
import com.astra.command.telemetry.TelemetryRepository;
import java.util.Map;
import java.util.Optional;
import org.junit.jupiter.api.Test;

class ArduPilotSITLAdapterTest {
    private final SitlBridgeClient bridge = mock(SitlBridgeClient.class);
    private final MissionRepository missions = mock(MissionRepository.class);
    private final ArduPilotSITLAdapter adapter = new ArduPilotSITLAdapter(bridge, missions,
        mock(TelemetryRepository.class), mock(MissionLogRepository.class), mock(AlertRepository.class));

    private Mission mission(MissionStatus state) {
        var mission = new Mission("Route", "", "operator", "ArduPilot-01");
        mission.setStatus(state);
        when(missions.findById(1L)).thenReturn(Optional.of(mission));
        return mission;
    }

    @Test
    void oldMissionCannotPauseAnotherMissionUsingTheSameVehicle() {
        mission(MissionStatus.EXECUTING);
        when(bridge.get("/vehicles/ArduPilot-01")).thenReturn(Map.of("missionId", 2, "armed", true));
        assertThatThrownBy(() -> adapter.pause(1L)).isInstanceOf(IllegalStateException.class).hasMessageContaining("active assignment");
        verify(bridge, never()).post(anyString(), any());
    }

    @Test
    void resetCannotReleaseAnArmedVehicle() {
        mission(MissionStatus.STOPPED);
        when(bridge.get("/vehicles/ArduPilot-01")).thenReturn(Map.of("missionId", 1, "armed", true));
        assertThatThrownBy(() -> adapter.reset(1L)).isInstanceOf(IllegalStateException.class).hasMessageContaining("lands and disarms");
        verify(bridge, never()).post(anyString(), any());
    }

    @Test
    void completedMissionCannotIssueStopCommands() {
        mission(MissionStatus.COMPLETED);
        assertThatThrownBy(() -> adapter.emergencyStop(1L)).isInstanceOf(IllegalStateException.class).hasMessageContaining("mission state");
        verifyNoInteractions(bridge);
    }
}
