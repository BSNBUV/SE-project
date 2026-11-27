package com.astra.command.adapter;

import static org.assertj.core.api.Assertions.assertThat;
import com.sun.net.httpserver.HttpServer;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.concurrent.atomic.AtomicReference;
import org.junit.jupiter.api.Test;

class SitlBridgeClientTest {
    @Test
    void sendsLengthDelimitedAuthenticatedJsonForMissionRecords() throws Exception {
        // Use a random local port so this test never contacts the real bridge.
        var server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        var body = new AtomicReference<String>();
        var key = new AtomicReference<String>();
        var length = new AtomicReference<String>();
        server.createContext("/execute", exchange -> {
            body.set(new String(exchange.getRequestBody().readAllBytes(), StandardCharsets.UTF_8));
            key.set(exchange.getRequestHeaders().getFirst("X-Astra-Bridge-Key"));
            length.set(exchange.getRequestHeaders().getFirst("Content-Length"));
            byte[] result = "{\"simulationOnly\":true}".getBytes(StandardCharsets.UTF_8);
            exchange.getResponseHeaders().set("Content-Type", "application/json");
            exchange.sendResponseHeaders(200, result.length);
            exchange.getResponseBody().write(result);
            exchange.close();
        });
        server.start();
        try {
            var bridge = new SitlBridgeClient("test-key", "http://127.0.0.1:" + server.getAddress().getPort());
            var result = bridge.post("/execute", new CommonMission(1L, "Route", "ArduPilot-01", List.of(new CommonMission.CommonWaypoint(1, 12, 77, 15))));
            assertThat(result.get("simulationOnly")).isEqualTo(true);
            assertThat(body.get()).contains("\"waypoints\"", "\"vehicleId\":\"ArduPilot-01\"");
            assertThat(key.get()).isEqualTo("test-key");
            assertThat(Integer.parseInt(length.get())).isEqualTo(body.get().getBytes(StandardCharsets.UTF_8).length);
        } finally { server.stop(0); }
    }
}
