package com.astra.command.config;

import java.util.Map;
import javax.sql.DataSource;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
public class HealthController {
    private final DataSource database;
    private final StringRedisTemplate redis;

    public HealthController(DataSource database, StringRedisTemplate redis) {
        this.database = database;
        this.redis = redis;
    }
    @GetMapping("/api/health")
    Map<String, Object> health() {
        String db = "DOWN";
        String queue = "DATABASE_FALLBACK";
        try (var connection = database.getConnection()) {
            db = connection.isValid(1) ? connection.getMetaData().getDatabaseProductName() : "DOWN";
        } catch (Exception ignored) { }
        try { if ("PONG".equals(redis.execute(connection -> connection.ping(), true))) queue = "CONNECTED"; }
        catch (Exception ignored) { }
        return Map.of("status", "DOWN".equals(db) ? "DEGRADED" : "UP", "mode", "SIMULATION_SITL",
            "database", db, "redis", queue, "simulator", "DETERMINISTIC_SITL", "version", "1.0.0");
    }
}
