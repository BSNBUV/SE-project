package com.astra.command.telemetry;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.astra.command.common.MissionStatus;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import java.time.Instant;

class SimulatedTelemetryParserTest {
    @Test
    void parsesSimulatorFrame() {
        CommonTelemetry telemetry = new SimulatedTelemetryParser()
                .parse("SITL,7,1700000000000,12.9,77.5,42.0,88.5,EXECUTING:33.0");

        assertThat(telemetry.missionId()).isEqualTo(7);
        assertThat(telemetry.missionStatus()).isEqualTo(MissionStatus.EXECUTING);
        assertThat(telemetry.progress()).isEqualTo(33.0);
        assertThat(telemetry.timestamp()).isEqualTo(Instant.ofEpochMilli(1700000000000L));
        assertThat(telemetry.latitude()).isEqualTo(12.9);
        assertThat(telemetry.longitude()).isEqualTo(77.5);
        assertThat(telemetry.altitude()).isEqualTo(42);
        assertThat(telemetry.battery()).isEqualTo(88.5);
    }

    @Test
    void acceptsBoundaryValuesAndCompletedFinalProgress() {
        CommonTelemetry telemetry = new SimulatedTelemetryParser()
                .parse("SITL,7,1700000000000,-90,180,0,0,COMPLETED:100");
        assertThat(telemetry.missionStatus()).isEqualTo(MissionStatus.COMPLETED);
        assertThat(telemetry.progress()).isEqualTo(100);
        assertThat(telemetry.battery()).isZero();
        assertThat(new SimulatedTelemetryParser().parse("SITL,7,1700000000000,90,-180,0,100,EXECUTING:0").progress()).isZero();
    }

    @ParameterizedTest
    @ValueSource(strings = {
        "", "OTHER,7,1700000000000,12,77,40,90,EXECUTING:0",
        "SITL,7,1700000000000,12,77,40,90", "SITL,7,1700000000000,12,77,40,90,EXECUTING:0,extra",
        "SITL,no-id,1700000000000,12,77,40,90,EXECUTING:0",
        "SITL,7,no-time,12,77,40,90,EXECUTING:0",
        "SITL,7,1700000000000,91,77,40,90,EXECUTING:0",
        "SITL,7,1700000000000,12,-181,40,90,EXECUTING:0",
        "SITL,7,1700000000000,NaN,77,40,90,EXECUTING:0",
        "SITL,7,1700000000000,12,Infinity,40,90,EXECUTING:0",
        "SITL,7,1700000000000,12,77,-1,90,EXECUTING:0",
        "SITL,7,1700000000000,12,77,NaN,90,EXECUTING:0",
        "SITL,7,1700000000000,12,77,40,-1,EXECUTING:0",
        "SITL,7,1700000000000,12,77,40,101,EXECUTING:0",
        "SITL,7,1700000000000,12,77,40,Infinity,EXECUTING:0",
        "SITL,7,1700000000000,12,77,40,90,UNKNOWN:0",
        "SITL,7,1700000000000,12,77,40,90,EXECUTING:-1",
        "SITL,7,1700000000000,12,77,40,90,EXECUTING:101",
        "SITL,7,1700000000000,12,77,40,90,EXECUTING:NaN"
    })
    void rejectsMalformedAndOutOfRangeFrames(String frame) {
        assertThatThrownBy(() -> new SimulatedTelemetryParser().parse(frame)).isInstanceOf(IllegalArgumentException.class);
    }
}
