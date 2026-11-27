package com.astra.command.adapter;

import jakarta.validation.Valid;
import jakarta.validation.constraints.DecimalMax;
import jakarta.validation.constraints.DecimalMin;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Size;
import java.util.List;
import java.util.Map;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api/vehicles")
public class VehicleController {
    private final SitlBridgeClient bridge;
    public VehicleController(SitlBridgeClient bridge) { this.bridge = bridge; }

    public record CreateVehicle(@NotBlank @Size(max=100) String name,
        @DecimalMin("-85") @DecimalMax("85") double latitude,
        @DecimalMin("-180") @DecimalMax("180") double longitude) { }

    @GetMapping
    public Map<String, Object> list() {
        try {
            var response = bridge.get("/vehicles");
            return Map.of("bridgeAvailable", true, "vehicles", response.get("vehicles"), "simulationOnly", true);
        } catch (IllegalStateException ex) {
            return Map.of("bridgeAvailable", false, "vehicles", List.of(), "message", ex.getMessage(), "simulationOnly", true);
        }
    }

    @PostMapping
    public Map<String, Object> create(@Valid @RequestBody CreateVehicle request) { return bridge.post("/vehicles", request); }

    @PostMapping("/{id}/close")
    public Map<String, Object> close(@PathVariable String id) {
        if (!id.matches("ArduPilot-[0-9]{2}")) throw new IllegalArgumentException("Invalid virtual vehicle ID");
        return bridge.post("/vehicles/" + id + "/close", Map.of());
    }
}
