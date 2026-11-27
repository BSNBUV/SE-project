package com.astra.command;

import static org.assertj.core.api.Assertions.assertThat;
import static org.awaitility.Awaitility.await;

import com.lowagie.text.pdf.PdfReader;
import com.lowagie.text.pdf.parser.PdfTextExtractor;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.Timeout;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.web.server.LocalServerPort;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT)
@Timeout(40)
class AstraCommandApplicationTests {
    @LocalServerPort private int port;
    private final HttpClient client = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(3)).build();
    private final ObjectMapper json = new ObjectMapper();
    private String operator;

    @BeforeEach
    void login() throws Exception {
        operator = login("operator", "AstraOperator!2026", "OPERATOR");
    }

    @Test
    void authenticatesAndEnforcesAdminRole() throws Exception {
        assertThat(request("GET", "/health", null, null).statusCode()).isEqualTo(200);
        assertThat(request("GET", "/missions", null, null).statusCode()).isEqualTo(401);
        assertThat(request("GET", "/missions", null, "invalid-token").statusCode()).isEqualTo(401);
        expect("POST", "/auth/login", Map.of("username", "operator", "password", "wrong"), null, 401);
        expect("POST", "/auth/login", Map.of("username", "missing", "password", "wrong"), null, 401);
        expect("POST", "/auth/login", Map.of("username", "", "password", ""), null, 400);
        expect("GET", "/admin/audit", null, operator, 403);
        String admin = login("admin", "AstraAdmin!2026", "ADMIN");
        assertThat(expect("GET", "/admin/audit", null, admin, 200).isArray()).isTrue();
        assertThat(get("/dashboard").path("systemStatus").asText()).isEqualTo("OPERATIONAL");
        assertThat(get("/metrics").isObject()).isTrue();
    }

    @Test
    void benchmarkReportsMeasuredLatenciesForPersistedValidatedPlans() throws Exception {
        JsonNode result = expect("POST", "/benchmarks/validation", null, operator, 200);
        assertThat(result.path("status").asText()).isEqualTo("COMPLETED");
        assertThat(result.path("samples").asInt()).isEqualTo(5);
        assertThat(result.path("requestedSamples").asInt()).isEqualTo(5);
        assertThat(result.path("waypointCount").asInt()).isEqualTo(20);
        assertThat(result.path("missionIds").size()).isEqualTo(5);
        List<Long> latencies = new ArrayList<>();
        for (JsonNode latency : result.path("sampleLatencyMs")) {
            assertThat(latency.asLong()).isGreaterThanOrEqualTo(0);
            latencies.add(latency.asLong());
        }
        assertThat(latencies).hasSize(5);
        latencies.sort(Long::compareTo);
        assertThat(result.path("medianLatencyMs").asDouble()).isEqualTo(latencies.get(2).doubleValue());
        assertThat(result.path("targetMet").asBoolean()).isEqualTo(
                latencies.get(2) <= result.path("targetMs").asLong());
        for (JsonNode missionId : result.path("missionIds")) {
            JsonNode persisted = get(path(missionId.asLong()));
            assertThat(persisted.path("status").asText()).isEqualTo("VALIDATED");
            assertThat(persisted.path("validationResult").asText()).isEqualTo("PASS");
            assertThat(persisted.path("validationLatencyMs").asLong()).isGreaterThanOrEqualTo(0);
            assertThat(persisted.path("waypoints").size()).isEqualTo(20);
        }
    }

    @Test
    void createsReadsUpdatesDeletesAndInvalidatesValidation() throws Exception {
        JsonNode created = create(route(4));
        long id = created.path("id").asLong();
        assertThat(created.path("createdBy").asText()).isEqualTo("operator");
        assertThat(created.path("status").asText()).isEqualTo("CREATED");
        assertThat(get(path(id)).path("waypoints").size()).isEqualTo(4);
        assertThat(values(get("/missions"), "id")).contains(Long.toString(id));
        expect("PUT", path(id), "{\"name\":\"Bad\",\"waypoints\":[]}", operator, 400);
        assertThat(get(path(id)).path("waypoints").size()).isEqualTo(4);
        assertThat(get(path(id)).path("name").asText()).isEqualTo(created.path("name").asText());
        validate(id, "PASS");
        JsonNode updated = expect("PUT", path(id), plan("Edited route", route(3)), operator, 200);
        assertThat(updated.path("name").asText()).isEqualTo("Edited route");
        assertThat(updated.path("status").asText()).isEqualTo("CREATED");
        assertThat(updated.path("validationResult").isNull()).isTrue();
        assertThat(updated.path("waypoints").size()).isEqualTo(3);
        expect("POST", path(id) + "/execute", null, operator, 409);
        expect("DELETE", path(id), null, operator, 200);
        expect("GET", path(id), null, operator, 404);
        expect("GET", path(id) + "/report", null, operator, 404);
        expect("POST", "/alerts/9223372036854775807/acknowledge", null, operator, 404);
    }

    @ParameterizedTest
    @ValueSource(strings = {
        "{}", "{", "{\"name\":\"\",\"waypoints\":[]}",
        "{\"name\":\"Bad\",\"waypoints\":[null]}",
        "{\"name\":\"Bad\",\"waypoints\":[{\"sequence\":0,\"latitude\":12,\"longitude\":77,\"altitude\":40}]}",
        "{\"name\":\"Bad\",\"waypoints\":[{\"sequence\":1,\"latitude\":91,\"longitude\":77,\"altitude\":40}]}",
        "{\"name\":\"Bad\",\"waypoints\":[{\"sequence\":1,\"latitude\":12,\"longitude\":181,\"altitude\":40}]}",
        "{\"name\":\"Bad\",\"waypoints\":[{\"sequence\":1,\"latitude\":12,\"longitude\":77,\"altitude\":-1}]}",
        "{\"name\":\"Bad\",\"waypoints\":[{\"sequence\":1,\"latitude\":\"NaN\",\"longitude\":77,\"altitude\":40}]}"
    })
    void rejectsMalformedPlansWithoutPersistingThem(String body) throws Exception {
        int before = get("/missions").size();
        expect("POST", "/missions", body, operator, 400);
        assertThat(get("/missions").size()).isEqualTo(before);
    }

    @Test
    void persistsWarningAndRejectionAndResetCannotBypassRejection() throws Exception {
        long warning = create(List.of(point(1, 12.9716, 77.5946, 80),
                point(2, 13.0166, 77.5946, 90), point(3, 13.0616, 77.5946, 90))).path("id").asLong();
        assertThat(validate(warning, "WARNING").path("estimatedBatteryReserve").asDouble()).isBetween(10.0, 25.0);
        try {
            assertThat(post(warning, "execute").path("status").asText()).isEqualTo("EXECUTING");
            assertThat(post(warning, "emergency-stop").path("status").asText()).isEqualTo("STOPPED");
        } finally { post(warning, "reset"); }
        long rejected = create(List.of(point(1, 12.97, 77.59, 40), point(2, 12.97, 77.59, 250))).path("id").asLong();
        assertThat(validate(rejected, "REJECT").path("status").asText()).isEqualTo("CREATED");
        expect("POST", path(rejected) + "/execute", null, operator, 409);
        assertThat(post(rejected, "reset").path("status").asText()).isEqualTo("CREATED");
        expect("POST", path(rejected) + "/execute", null, operator, 409);
        assertThat(get(path(rejected)).path("validationResult").asText()).isEqualTo("REJECT");
        assertThat(get(path(rejected) + "/telemetry").isEmpty()).isTrue();
    }

    @Test
    void completesAtFinalWaypointWithFullProgressAndReadablePdf() throws Exception {
        long id = create(route(4)).path("id").asLong();
        validate(id, "PASS");
        assertThat(post(id, "execute").path("status").asText()).isEqualTo("EXECUTING");
        waitStatus(id, "COMPLETED");
        JsonNode packets = get(path(id) + "/telemetry");
        assertThat(packets.size()).isGreaterThan(2);
        JsonNode last = packets.get(packets.size() - 1);
        assertThat(last.path("progress").asDouble()).isEqualTo(100);
        assertThat(last.path("missionStatus").asText()).isEqualTo("COMPLETED");
        assertThat(last.path("latitude").asDouble()).isCloseTo(12.9719, org.assertj.core.data.Offset.offset(1e-9));
        assertThat(last.path("longitude").asDouble()).isEqualTo(77.5946);
        assertThat(last.path("altitude").asDouble()).isEqualTo(40);
        assertThat(get(path(id)).path("executionCompletedAt").isNull()).isFalse();
        await().atMost(Duration.ofSeconds(3)).untilAsserted(() -> assertThat(events(id)).contains("MISSION_COMPLETED"));
        HttpResponse<byte[]> pdf = request("GET", path(id) + "/report", null, operator);
        assertThat(pdf.statusCode()).isEqualTo(200);
        assertThat(pdf.headers().firstValue("content-type").orElse("")).contains("application/pdf");
        assertThat(pdf.headers().firstValue("content-disposition").orElse("")).contains(".pdf");
        assertThat(new String(pdf.body(), 0, 5, StandardCharsets.US_ASCII)).isEqualTo("%PDF-");
        try (PdfReader reader = new PdfReader(pdf.body())) {
            StringBuilder text = new StringBuilder();
            PdfTextExtractor extractor = new PdfTextExtractor(reader);
            for (int page = 1; page <= reader.getNumberOfPages(); page++) text.append(extractor.getTextFromPage(page));
            assertThat(text.toString()).contains("COMPLETED", "Validation summary", "Telemetry summary", "MISSION_COMPLETED");
        }
    }

    @Test
    void pausesResumesStopsResetsAndGuardsActiveFlight() throws Exception {
        long id = readyLongFlight();
        try {
            expect("POST", path(id) + "/resume", null, operator, 409);
            assertThat(post(id, "pause").path("status").asText()).isEqualTo("PAUSED");
            assertThat(get(path(id) + "/connection").path("status").asText()).isEqualTo("PAUSED");
            int count = get(path(id) + "/telemetry").size();
            await().during(Duration.ofMillis(160)).atMost(Duration.ofSeconds(2)).untilAsserted(() ->
                    assertThat(get(path(id) + "/telemetry").size()).isEqualTo(count));
            expect("POST", path(id) + "/pause", null, operator, 409);
            expect("PUT", path(id), plan("Forbidden edit", route(4)), operator, 409);
            expect("DELETE", path(id), null, operator, 409);
            expect("POST", path(id) + "/validate", null, operator, 409);
            assertThat(post(id, "resume").path("status").asText()).isEqualTo("EXECUTING");
            await().atMost(Duration.ofSeconds(3)).untilAsserted(() ->
                    assertThat(get(path(id) + "/telemetry").size()).isGreaterThan(count));
            assertThat(post(id, "emergency-stop").path("status").asText()).isEqualTo("STOPPED");
            assertThat(get(path(id) + "/connection").path("status").asText()).isEqualTo("IDLE");
            acknowledge(id, "EMERGENCY_STOP");
            assertThat(post(id, "reset").path("status").asText()).isEqualTo("VALIDATED");
            assertThat(events(id)).contains("MISSION_PAUSED", "MISSION_RESUMED", "EMERGENCY_STOP", "SIM_RESET", "ALERT_ACKNOWLEDGED");
        } finally { post(id, "reset"); }
    }

    @Test
    void connectionLossFailsAfterWatchdogAndPersistsCriticalAlert() throws Exception {
        long id = readyLongFlight();
        try {
            post(id, "simulate-connection-loss");
            assertThat(get(path(id) + "/connection").path("status").asText()).isIn("DEGRADED", "LOST");
            waitStatus(id, "FAILURE");
            assertThat(get(path(id) + "/connection").path("status").asText()).isEqualTo("LOST");
            acknowledge(id, "CONNECTION_LOSS");
            expect("POST", path(id) + "/resume", null, operator, 409);
            assertThat(events(id)).contains("SIM_CONNECTION_LOSS", "CONNECTION_LOSS");
        } finally { post(id, "reset"); }
    }

    @Test
    void lowBatteryPersistsParsedTelemetryAndPausesForSafety() throws Exception {
        long id = readyLongFlight();
        try {
            post(id, "simulate-low-battery");
            waitStatus(id, "PAUSED");
            JsonNode packets = get(path(id) + "/telemetry");
            assertThat(packets.get(packets.size() - 1).path("battery").asDouble()).isEqualTo(14);
            acknowledge(id, "LOW_BATTERY");
            assertThat(events(id)).contains("SIM_LOW_BATTERY", "LOW_BATTERY");
            post(id, "emergency-stop");
        } finally { post(id, "reset"); }
    }

    private long readyLongFlight() throws Exception {
        long id = create(route(60)).path("id").asLong();
        validate(id, "PASS");
        post(id, "execute");
        return id;
    }

    private void acknowledge(long id, String type) throws Exception {
        await().atMost(Duration.ofSeconds(3)).untilAsserted(() ->
                assertThat(values(get(path(id) + "/alerts"), "type")).contains(type));
        JsonNode alert = null;
        for (JsonNode candidate : get(path(id) + "/alerts")) if (candidate.path("type").asText().equals(type)) alert = candidate;
        assertThat(alert).isNotNull();
        assertThat(alert.path("severity").asText()).isEqualTo("CRITICAL");
        long alertId = alert.path("id").asLong();
        assertThat(expect("POST", "/alerts/" + alertId + "/acknowledge", null, operator, 200).path("acknowledged").asBoolean()).isTrue();
        for (JsonNode persisted : get(path(id) + "/alerts")) {
            if (persisted.path("id").asLong() == alertId) assertThat(persisted.path("acknowledged").asBoolean()).isTrue();
        }
    }

    private JsonNode validate(long id, String expected) throws Exception {
        assertThat(post(id, "validate").path("status").asText()).isEqualTo("VALIDATING");
        await().pollInterval(Duration.ofMillis(30)).atMost(Duration.ofSeconds(10)).untilAsserted(() -> {
            JsonNode result = get(path(id) + "/validation");
            assertThat(result.path("validationResult").asText()).isEqualTo(expected);
            assertThat(result.path("validationLatencyMs").isNumber()).isTrue();
            assertThat(result.path("validationSummary").asText()).contains("BATTERY FEASIBILITY");
        });
        assertThat(events(id)).contains("VALIDATION_QUEUED", "VALIDATION_COMPLETED");
        return get(path(id));
    }

    private void waitStatus(long id, String status) {
        await().pollInterval(Duration.ofMillis(25)).atMost(Duration.ofSeconds(8)).untilAsserted(() ->
                assertThat(get(path(id)).path("status").asText()).isEqualTo(status));
    }

    private List<String> values(JsonNode array, String field) {
        List<String> values = new ArrayList<>();
        for (JsonNode entry : array) values.add(entry.path(field).asText());
        return values;
    }
    private List<String> events(long id) throws Exception { return values(get(path(id) + "/logs"), "eventType"); }
    private String path(long id) { return "/missions/" + id; }
    private JsonNode post(long id, String action) throws Exception { return expect("POST", path(id) + "/" + action, null, operator, 200); }
    private JsonNode get(String path) throws Exception { return expect("GET", path, null, operator, 200); }
    private JsonNode create(List<Map<String, Object>> points) throws Exception { return expect("POST", "/missions", plan("Integration flight", points), operator, 200); }
    private Map<String, Object> plan(String name, List<Map<String, Object>> points) {
        return Map.of("name", name, "description", "HTTP integration", "vehicleId", "test-" + UUID.randomUUID(), "waypoints", points);
    }
    private List<Map<String, Object>> route(int count) {
        List<Map<String, Object>> points = new ArrayList<>();
        for (int i = 0; i < count; i++) points.add(point(i + 1, 12.9716 + i * 0.0001, 77.5946, 40));
        return points;
    }
    private Map<String, Object> point(int sequence, double latitude, double longitude, double altitude) {
        return Map.of("sequence", sequence, "latitude", latitude, "longitude", longitude, "altitude", altitude);
    }
    private String login(String username, String password, String role) throws Exception {
        JsonNode response = expect("POST", "/auth/login", Map.of("username", username, "password", password), null, 200);
        assertThat(response.path("role").asText()).isEqualTo(role);
        assertThat(response.path("username").asText()).isEqualTo(username);
        assertThat(response.path("token").asText()).isNotBlank();
        return response.path("token").asText();
    }
    private JsonNode expect(String method, String path, Object body, String token, int status) throws Exception {
        HttpResponse<byte[]> response = request(method, path, body, token);
        String text = new String(response.body(), StandardCharsets.UTF_8);
        assertThat(response.statusCode()).as("%s %s: %s", method, path, text).isEqualTo(status);
        return text.isBlank() ? json.nullNode() : json.readTree(text);
    }
    private HttpResponse<byte[]> request(String method, String path, Object body, String token) throws Exception {
        HttpRequest.Builder request = HttpRequest.newBuilder(URI.create("http://localhost:" + port + "/api" + path))
                .timeout(Duration.ofSeconds(8)).header("Content-Type", "application/json");
        if (token != null) request.header("Authorization", "Bearer " + token);
        String payload = body instanceof String raw ? raw : body == null ? null : json.writeValueAsString(body);
        request.method(method, payload == null ? HttpRequest.BodyPublishers.noBody() : HttpRequest.BodyPublishers.ofString(payload));
        return client.send(request.build(), HttpResponse.BodyHandlers.ofByteArray());
    }
}
