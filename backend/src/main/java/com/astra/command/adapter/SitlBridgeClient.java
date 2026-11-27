package com.astra.command.adapter;

import java.net.http.HttpClient;
import java.time.Duration;
import java.util.Map;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.client.JdkClientHttpRequestFactory;
import org.springframework.http.MediaType;
import org.springframework.stereotype.Component;
import org.springframework.web.client.RestClient;
import org.springframework.web.client.RestClientException;
import org.springframework.web.client.RestClientResponseException;

@Component
public class SitlBridgeClient {
    private final RestClient client;

    @Autowired
    public SitlBridgeClient(@Value("${astra.sitl.bridge-token:}") String token) {
        this(token, "http://127.0.0.1:8091");
    }

    SitlBridgeClient(String token, String baseUrl) {
        var factory = new JdkClientHttpRequestFactory(HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(2)).build());
        factory.setReadTimeout(Duration.ofSeconds(45));
        client = RestClient.builder().baseUrl(baseUrl)
            .requestInterceptor((request, body, execution) -> {
                request.getHeaders().setContentLength(body.length);
                return execution.execute(request, body);
            })
            .defaultHeader("X-Astra-Bridge-Key", token).requestFactory(factory).build();
    }

    @SuppressWarnings("unchecked")
    public Map<String, Object> get(String path) {
        try { return client.get().uri(path).retrieve().body(Map.class); }
        catch (RestClientException ex) { throw failure(ex); }
    }

    @SuppressWarnings("unchecked")
    public Map<String, Object> post(String path, Object body) {
        try { return client.post().uri(path).contentType(MediaType.APPLICATION_JSON).body(body).retrieve().body(Map.class); }
        catch (RestClientException ex) { throw failure(ex); }
    }

    private IllegalStateException failure(RestClientException ex) {
        if (ex instanceof RestClientResponseException response) {
            return new IllegalStateException("Autopilot: " + response.getResponseBodyAsString());
        }
        return new IllegalStateException("ArduPilot SITL service is unavailable. Start the local SITL service.");
    }
}
