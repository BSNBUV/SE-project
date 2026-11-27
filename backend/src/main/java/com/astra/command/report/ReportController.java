package com.astra.command.report;

import com.astra.command.alert.AlertRepository;
import com.astra.command.log.MissionLogRepository;
import com.astra.command.mission.Mission;
import com.astra.command.mission.MissionRepository;
import com.astra.command.telemetry.TelemetryRepository;
import com.astra.command.telemetry.Telemetry;
import com.lowagie.text.Document;
import com.lowagie.text.Element;
import com.lowagie.text.Font;
import com.lowagie.text.Phrase;
import com.lowagie.text.Paragraph;
import com.lowagie.text.pdf.ColumnText;
import com.lowagie.text.pdf.PdfPCell;
import com.lowagie.text.pdf.PdfPTable;
import com.lowagie.text.pdf.PdfPageEventHelper;
import com.lowagie.text.pdf.PdfWriter;
import java.io.ByteArrayOutputStream;
import java.time.Duration;
import java.time.Instant;
import java.util.Comparator;
import java.util.List;
import java.util.Locale;
import java.util.function.ToDoubleFunction;
import org.springframework.http.HttpStatus;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.server.ResponseStatusException;

@RestController
@RequestMapping("/api/missions/{id}/report")
public class ReportController {
    private final MissionRepository missions;
    private final TelemetryRepository telemetry;
    private final AlertRepository alerts;
    private final MissionLogRepository logs;

    public ReportController(MissionRepository missions, TelemetryRepository telemetry,
                            AlertRepository alerts, MissionLogRepository logs) {
        this.missions = missions;
        this.telemetry = telemetry;
        this.alerts = alerts;
        this.logs = logs;
    }

    @GetMapping
    public ResponseEntity<byte[]> report(@PathVariable Long id) {
        Mission mission = missions.findById(id).orElseThrow(
                () -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Mission not found"));
        List<Telemetry> packets = telemetry.findByMissionIdOrderByTimestampAsc(id);
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        Document document = new Document(com.lowagie.text.PageSize.A4, 36, 36, 48, 48);
        PdfWriter writer = PdfWriter.getInstance(document, out);
        writer.setPageEvent(new PdfPageEventHelper() {
            @Override
            public void onEndPage(PdfWriter pdf, Document page) {
                ColumnText.showTextAligned(pdf.getDirectContent(), Element.ALIGN_LEFT,
                        new Phrase("Astra Command | Mission " + id, new Font(Font.HELVETICA, 9)),
                        page.left(), page.top() + 18, 0);
                ColumnText.showTextAligned(pdf.getDirectContent(), Element.ALIGN_RIGHT,
                        new Phrase("Page " + pdf.getPageNumber(), new Font(Font.HELVETICA, 9)),
                        page.right(), page.bottom() - 20, 0);
            }
        });
        document.open();
        heading(document, "Astra Command Mission Report");
        document.add(new Paragraph("Generated at (UTC): " + Instant.now()));
        document.add(new Paragraph("Mission: " + mission.getName()));
        document.add(new Paragraph("Status: " + mission.getStatus()));
        document.add(new Paragraph("Creator: " + mission.getCreatedBy()));
        document.add(new Paragraph("Vehicle: " + mission.getVehicleId()));
        document.add(new Paragraph("Description: " + value(mission.getDescription())));
        heading(document, "Timeline (UTC)");
        PdfPTable timeline = table("Event", "Timestamp / duration");
        row(timeline, "Created", mission.getCreatedAt());
        row(timeline, "Last updated", mission.getUpdatedAt());
        row(timeline, "Validation requested", mission.getValidationRequestedAt());
        row(timeline, "Validation started", mission.getValidationStartedAt());
        row(timeline, "Validation completed", mission.getValidationCompletedAt());
        row(timeline, "Validation total duration", duration(mission.getValidationRequestedAt(), mission.getValidationCompletedAt()));
        row(timeline, "Validation queue duration", duration(mission.getValidationRequestedAt(), mission.getValidationStartedAt()));
        row(timeline, "Validation processing duration", duration(mission.getValidationStartedAt(), mission.getValidationCompletedAt()));
        row(timeline, "Execution started", mission.getExecutionStartedAt());
        row(timeline, "Execution completed", mission.getExecutionCompletedAt());
        row(timeline, "Execution elapsed duration (includes pauses)", duration(mission.getExecutionStartedAt(), mission.getExecutionCompletedAt()));
        document.add(timeline);

        heading(document, "Validation summary");
        boolean validated = mission.getValidationCompletedAt() != null;
        document.add(new Paragraph("Validation: " + value(mission.getValidationResult())));
        document.add(new Paragraph("Estimated distance (km): " + (validated ? number(mission.getEstimatedDistance()) : "Not measured")));
        document.add(new Paragraph("Estimated battery used / reserve (%): " + (validated
                ? number(mission.getEstimatedBatteryUsage()) + " / " + number(mission.getEstimatedBatteryReserve()) : "Not measured")));
        document.add(new Paragraph(value(mission.getValidationSummary())));

        heading(document, "Waypoint route (" + mission.getWaypoints().size() + ")");
        PdfPTable route = table("Sequence", "Latitude (deg)", "Longitude (deg)", "Altitude (m)");
        mission.getWaypoints().stream().sorted(Comparator.comparingInt(com.astra.command.mission.Waypoint::getSequence))
                .forEach(w -> row(route, w.getSequence(), String.format(Locale.ROOT, "%.6f", w.getLatitude()),
                        String.format(Locale.ROOT, "%.6f", w.getLongitude()), number(w.getAltitude())));
        if (mission.getWaypoints().isEmpty()) {
            row(route, "No waypoints", "-", "-", "-");
        }
        document.add(route);

        heading(document, "Telemetry summary");
        document.add(new Paragraph("Persisted samples: " + packets.size()));
        if (!packets.isEmpty()) {
            document.add(new Paragraph("First sample (UTC): " + packets.getFirst().getTimestamp()));
            document.add(new Paragraph("Last sample (UTC): " + packets.getLast().getTimestamp()));
            document.add(new Paragraph("Observed telemetry span: " + duration(packets.getFirst().getTimestamp(), packets.getLast().getTimestamp())));
            PdfPTable summary = table("Measurement", "Minimum", "Average", "Maximum");
            statistics(summary, packets, "Battery (%)", Telemetry::getBattery);
            statistics(summary, packets, "Altitude (m)", Telemetry::getAltitude);
            statistics(summary, packets, "Progress (%)", Telemetry::getProgress);
            document.add(summary);
            Telemetry last = packets.getLast();
            document.add(new Paragraph("Last position: " + last.getLatitude() + ", " + last.getLongitude()
                    + "; status: " + value(last.getMissionStatus())));
        } else {
            document.add(new Paragraph("No telemetry samples recorded."));
        }

        var missionAlerts = alerts.findByMissionIdOrderByTimestampAsc(id);
        heading(document, "Alerts (" + missionAlerts.size() + ")");
        PdfPTable alertTable = table("Timestamp (UTC)", "Severity / type", "Message", "Acknowledged");
        missionAlerts.forEach(a -> row(alertTable, a.getTimestamp(), a.getSeverity() + " / " + a.getType(),
                a.getMessage(), a.isAcknowledged() ? "Yes" : "No"));
        if (missionAlerts.isEmpty()) {
            row(alertTable, "-", "-", "No alerts recorded", "-");
        }
        document.add(alertTable);

        var missionLogs = logs.findByMissionIdOrderByTimestampAsc(id);
        heading(document, "Mission logs (" + missionLogs.size() + ")");
        PdfPTable logTable = table("Timestamp (UTC)", "Event", "Message / metadata");
        missionLogs.forEach(log -> row(logTable, log.getTimestamp(), log.getEventType(),
                value(log.getMessage()) + "\nMetadata: " + value(log.getMetadata())));
        if (missionLogs.isEmpty()) {
            row(logTable, "-", "-", "No logs recorded");
        }
        document.add(logTable);
        document.close();
        return ResponseEntity.ok()
                .header(HttpHeaders.CONTENT_DISPOSITION, "attachment; filename=astra-mission-" + id + "-report.pdf")
                .contentType(MediaType.APPLICATION_PDF)
                .body(out.toByteArray());
    }

    private static void heading(Document document, String title) {
        Paragraph heading = new Paragraph(title, new Font(Font.HELVETICA, 13, Font.BOLD));
        heading.setSpacingBefore(14);
        heading.setSpacingAfter(8);
        heading.setKeepTogether(true);
        document.add(heading);
    }

    private static PdfPTable table(String... headers) {
        PdfPTable table = new PdfPTable(headers.length);
        table.setWidthPercentage(100);
        table.setHeaderRows(1);
        table.setSplitLate(false);
        for (String header : headers) {
            PdfPCell cell = new PdfPCell(new Phrase(header, new Font(Font.HELVETICA, 9, Font.BOLD)));
            cell.setPadding(6);
            cell.setBackgroundColor(new java.awt.Color(230, 235, 239));
            table.addCell(cell);
        }
        return table;
    }

    private static void row(PdfPTable table, Object... values) {
        for (Object item : values) {
            PdfPCell cell = new PdfPCell(new Phrase(value(item), new Font(Font.HELVETICA, 9)));
            cell.setPadding(5);
            table.addCell(cell);
        }
    }

    private static void statistics(PdfPTable table, List<Telemetry> packets, String label,
                                   ToDoubleFunction<Telemetry> measurement) {
        var stats = packets.stream().mapToDouble(measurement).filter(Double::isFinite).summaryStatistics();
        if (stats.getCount() == 0) {
            row(table, label, "Not measured", "Not measured", "Not measured");
        } else {
            row(table, label, number(stats.getMin()), number(stats.getAverage()), number(stats.getMax()));
        }
    }

    private static String duration(Instant start, Instant end) {
        return start == null || end == null || end.isBefore(start)
                ? "Not measured" : Duration.between(start, end).toMillis() + " ms";
    }

    private static String number(double number) {
        return Double.isFinite(number) ? String.format(Locale.ROOT, "%.2f", number) : "Not measured";
    }

    private static String value(Object item) {
        return item == null ? "Not recorded" : item.toString();
    }
}
