package com.astra.command.validation;

import static org.assertj.core.api.Assertions.assertThat;

import com.astra.command.common.ValidationOutcome;
import com.astra.command.mission.Mission;
import com.astra.command.mission.Waypoint;
import java.util.List;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;

class ValidationEngineTest {
    private final ValidationEngine engine = new ValidationEngine(props());

    @Test
    void validatesSafeRoute() {
        Mission mission = mission(List.of(
                new Waypoint(1, 12.97160, 77.59460, 40),
                new Waypoint(2, 12.97300, 77.59610, 45),
                new Waypoint(3, 12.97420, 77.59380, 42)));

        ValidationResult result = engine.validate(mission);

        assertThat(result.overall()).isEqualTo(ValidationOutcome.PASS);
        assertThat(result.distanceKm()).isGreaterThan(0);
        assertThat(result.summary()).contains("BATTERY FEASIBILITY");
    }

    @Test
    void rejectsDuplicateConsecutiveWaypoint() {
        Mission mission = mission(List.of(
                new Waypoint(1, 12.97160, 77.59460, 40),
                new Waypoint(2, 12.97160, 77.59460, 40)));

        assertThat(engine.validate(mission).overall()).isEqualTo(ValidationOutcome.REJECT);
    }

    @Test
    void warnsForFeasibleRouteWithInsufficientPreferredReserve() {
        ValidationResult result = engine.validate(mission(List.of(
                new Waypoint(1, 12.9716, 77.5946, 80),
                new Waypoint(2, 13.0166, 77.5946, 90),
                new Waypoint(3, 13.0616, 77.5946, 90))));
        assertThat(result.overall()).isEqualTo(ValidationOutcome.WARNING);
        assertThat(result.estimatedBatteryReserve()).isBetween(10.0, 25.0);
        assertThat(result.summary()).contains("BATTERY FEASIBILITY WARNING");
    }

    @Test
    void rejectsBatteryInfeasibleRouteDespiteSafeGeometryAndAltitude() {
        ValidationResult result = engine.validate(mission(List.of(
                new Waypoint(1, 12.97, 77.59, 40), new Waypoint(2, 13.17, 77.59, 40))));
        assertThat(result.overall()).isEqualTo(ValidationOutcome.REJECT);
        assertThat(result.summary()).contains("ALTITUDE SAFETY PASS", "ROUTE CONSISTENCY PASS", "BATTERY FEASIBILITY REJECT");
        assertThat(result.estimatedBatteryReserve()).isZero();
    }

    @Test
    void rejectsEmptySingleAndNonContiguousRoutes() {
        for (List<Waypoint> route : List.of(List.<Waypoint>of(), List.of(new Waypoint(1, 12.97, 77.59, 40)),
                List.of(new Waypoint(1, 12.97, 77.59, 40), new Waypoint(3, 12.98, 77.59, 40)),
                List.of(new Waypoint(1, 12.97, 77.59, 40), new Waypoint(1, 12.98, 77.59, 40)))) {
            assertThat(engine.validate(mission(route)).summary()).contains("WAYPOINT CHECK REJECT");
        }
    }

    @ParameterizedTest
    @ValueSource(doubles = {-1, 0, 4.99, 120.01, 250, Double.NaN, Double.POSITIVE_INFINITY, Double.NEGATIVE_INFINITY})
    void rejectsUnsafeAndNonFiniteAltitude(double altitude) {
        ValidationResult result = engine.validate(mission(List.of(
                new Waypoint(1, 12.97, 77.59, 40), new Waypoint(2, 12.98, 77.59, altitude))));
        assertThat(result.overall()).isEqualTo(ValidationOutcome.REJECT);
        assertThat(result.summary()).contains("ALTITUDE SAFETY REJECT");
    }

    @ParameterizedTest
    @ValueSource(doubles = {5, 120})
    void acceptsInclusiveAltitudeBounds(double altitude) {
        assertThat(engine.validate(mission(List.of(new Waypoint(1, 12.97, 77.59, altitude),
                new Waypoint(2, 12.971, 77.59, altitude)))).overall()).isEqualTo(ValidationOutcome.PASS);
    }

    @ParameterizedTest
    @ValueSource(doubles = {-181, 181, Double.NaN, Double.POSITIVE_INFINITY, Double.NEGATIVE_INFINITY})
    void rejectsMalformedCoordinates(double coordinate) {
        assertThat(engine.validate(mission(List.of(new Waypoint(1, 12.97, 77.59, 40),
                new Waypoint(2, coordinate, 77.59, 40)))).summary()).contains("WAYPOINT CHECK REJECT");
        assertThat(engine.validate(mission(List.of(new Waypoint(1, 12.97, 77.59, 40),
                new Waypoint(2, 12.98, coordinate, 40)))).summary()).contains("WAYPOINT CHECK REJECT");
    }

    private Mission mission(List<Waypoint> waypoints) {
        Mission mission = new Mission("T", "T", "tester", "Astra-SITL-01");
        mission.replaceWaypoints(waypoints);
        return mission;
    }

    private ValidationProperties props() {
        ValidationProperties p = new ValidationProperties();
        p.setMinWaypoints(2);
        p.setMinAltitudeMeters(5);
        p.setMaxAltitudeMeters(120);
        p.setBaseBatteryCost(4);
        p.setCostPerKm(7.5);
        p.setAltitudeCostFactor(0.025);
        p.setWarningReserve(25);
        p.setRejectReserve(10);
        return p;
    }
}
