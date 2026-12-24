package com.geosense.authority;

import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.time.Duration;
import java.util.ArrayList;
import java.util.List;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Java 17 HttpClient wrapper connecting the JavaFX Authority Command Center
 * to the GeoSense FastAPI Backend (Phases 1-9).
 */
public class ApiClient {
    private String baseUrl;
    private String jwtToken;
    private final HttpClient http;

    public ApiClient(String baseUrl) {
        this.baseUrl = baseUrl.replaceAll("/+$", "");
        this.http = HttpClient.newBuilder()
                .version(HttpClient.Version.HTTP_1_1)
                .connectTimeout(Duration.ofSeconds(10))
                .build();
    }

    public void setBaseUrl(String baseUrl) {
        this.baseUrl = baseUrl.replaceAll("/+$", "");
    }

    public String getBaseUrl() {
        return baseUrl;
    }

    public String getToken() {
        return jwtToken;
    }

    public void clearToken() {
        this.jwtToken = null;
    }

    public String request(String method, String path, String jsonBody) throws Exception {
        HttpRequest.Builder builder = HttpRequest.newBuilder()
                .uri(URI.create(baseUrl + path))
                .timeout(Duration.ofSeconds(25))
                .header("Content-Type", "application/json");

        if (jwtToken != null && !jwtToken.isEmpty()) {
            builder.header("Authorization", "Bearer " + jwtToken);
        }

        if ("POST".equalsIgnoreCase(method) || "PATCH".equalsIgnoreCase(method)) {
            builder.method(method.toUpperCase(), HttpRequest.BodyPublishers.ofString(jsonBody == null ? "{}" : jsonBody));
        } else if ("DELETE".equalsIgnoreCase(method)) {
            builder.DELETE();
        } else {
            builder.GET();
        }

        HttpResponse<String> resp = http.send(builder.build(), HttpResponse.BodyHandlers.ofString());
        if (resp.statusCode() >= 400) {
            throw new RuntimeException("HTTP " + resp.statusCode() + ": " + resp.body());
        }
        return resp.body();
    }

    public String login(String email, String password) throws Exception {
        String body = String.format("{\"email\":\"%s\",\"password\":\"%s\"}", escapeJson(email), escapeJson(password));
        String resp = request("POST", "/auth/login", body);
        this.jwtToken = extractJsonString(resp, "access_token");
        return resp;
    }

    public String registerAuthority(String email, String password, String fullName, String provisionSecret) throws Exception {
        String body = String.format(
                "{\"email\":\"%s\",\"password\":\"%s\",\"full_name\":\"%s\",\"role\":\"AUTHORITY\",\"provision_secret\":\"%s\"}",
                escapeJson(email), escapeJson(password), escapeJson(fullName), escapeJson(provisionSecret)
        );
        String resp = request("POST", "/auth/register", body);
        this.jwtToken = extractJsonString(resp, "access_token");
        return resp;
    }

    public String getAuthorityDashboard() throws Exception {
        return request("GET", "/authority/dashboard", null);
    }

    public String getAuthorityAnalytics() throws Exception {
        return request("GET", "/authority/analytics", null);
    }

    public String getAuthorityIncidents() throws Exception {
        return request("GET", "/authority/incidents", null);
    }

    public String verifyIncident(String incidentId, String status, String notes) throws Exception {
        String body = String.format("{\"status\":\"%s\",\"verification_notes\":\"%s\"}", escapeJson(status), escapeJson(notes));
        return request("POST", "/incidents/" + incidentId + "/verify", body);
    }

    public String assignIncident(String incidentId, String officerId, String notes) throws Exception {
        String body = String.format("{\"officer_id\":\"%s\",\"notes\":\"%s\"}", escapeJson(officerId), escapeJson(notes));
        return request("POST", "/authority/incidents/" + incidentId + "/assign", body);
    }

    public String getInspections() throws Exception {
        return request("GET", "/inspections", null);
    }

    public String getResources() throws Exception {
        return request("GET", "/resources?role=authority", null);
    }

    public String getHotspotExposure(double lat, double lon, double radiusKm) throws Exception {
        return request("GET", String.format("/resources/exposure?latitude=%f&longitude=%f&radius_km=%f", lat, lon, radiusKm), null);
    }

    public String getResponsePriority(double lat, double lon, double radiusKm) throws Exception {
        return request("GET", String.format("/resources/response-priority?latitude=%f&longitude=%f&radius_km=%f&role=authority", lat, lon, radiusKm), null);
    }

    public String createResource(String name, String type, String state, double lat, double lon) throws Exception {
        return createResourceFull(name, type, "", "", state, "", lat, lon, "", true, null, null);
    }

    public String createResourceFull(
            String name, String type, String description, String address,
            String state, String district, double lat, double lon,
            String contactNumber, boolean isPublicContact, Integer capacity, Integer occupancy
    ) throws Exception {
        StringBuilder sb = new StringBuilder("{");
        sb.append("\"resource_name\":\"").append(escapeJson(name)).append("\",");
        sb.append("\"resource_type\":\"").append(escapeJson(type)).append("\",");
        if (description != null && !description.isBlank()) sb.append("\"description\":\"").append(escapeJson(description)).append("\",");
        if (address != null && !address.isBlank()) sb.append("\"address\":\"").append(escapeJson(address)).append("\",");
        if (state != null && !state.isBlank()) sb.append("\"state\":\"").append(escapeJson(state)).append("\",");
        if (district != null && !district.isBlank()) sb.append("\"district\":\"").append(escapeJson(district)).append("\",");
        if (contactNumber != null && !contactNumber.isBlank()) sb.append("\"contact_number\":\"").append(escapeJson(contactNumber)).append("\",");
        if (capacity != null) sb.append("\"capacity\":").append(capacity).append(",");
        if (occupancy != null) sb.append("\"current_occupancy\":").append(occupancy).append(",");
        sb.append("\"is_public_contact\":").append(isPublicContact).append(",");
        sb.append(String.format(java.util.Locale.US, "\"latitude\":%f,\"longitude\":%f}", lat, lon));
        return request("POST", "/resources?role=authority", sb.toString());
    }

    public String updateResource(
            String resourceId, String name, String type, String description, String address,
            String state, String district, double lat, double lon,
            String contactNumber, boolean isPublicContact, Integer capacity, Integer occupancy
    ) throws Exception {
        StringBuilder sb = new StringBuilder("{");
        sb.append("\"resource_name\":\"").append(escapeJson(name)).append("\",");
        sb.append("\"resource_type\":\"").append(escapeJson(type)).append("\",");
        if (description != null) sb.append("\"description\":\"").append(escapeJson(description)).append("\",");
        if (address != null) sb.append("\"address\":\"").append(escapeJson(address)).append("\",");
        if (state != null) sb.append("\"state\":\"").append(escapeJson(state)).append("\",");
        if (district != null) sb.append("\"district\":\"").append(escapeJson(district)).append("\",");
        if (contactNumber != null) sb.append("\"contact_number\":\"").append(escapeJson(contactNumber)).append("\",");
        if (capacity != null) sb.append("\"capacity\":").append(capacity).append(",");
        if (occupancy != null) sb.append("\"current_occupancy\":").append(occupancy).append(",");
        sb.append("\"is_public_contact\":").append(isPublicContact).append(",");
        sb.append(String.format(java.util.Locale.US, "\"latitude\":%f,\"longitude\":%f}", lat, lon));
        return request("PATCH", "/resources/" + resourceId + "?role=authority", sb.toString());
    }

    public String updateResourceAvailability(
            String resourceId, String operationalStatus, String availabilityStatus,
            Integer capacity, Integer occupancy, String notes
    ) throws Exception {
        StringBuilder sb = new StringBuilder("{");
        sb.append("\"operational_status\":\"").append(escapeJson(operationalStatus)).append("\",");
        sb.append("\"availability_status\":\"").append(escapeJson(availabilityStatus)).append("\",");
        if (capacity != null) sb.append("\"capacity\":").append(capacity).append(",");
        if (occupancy != null) sb.append("\"current_occupancy\":").append(occupancy).append(",");
        sb.append("\"notes\":\"").append(escapeJson(notes == null ? "" : notes)).append("\"}");
        return request("PATCH", "/resources/" + resourceId + "/availability?role=authority", sb.toString());
    }

    public String deleteResource(String resourceId) throws Exception {
        return request("DELETE", "/resources/" + resourceId + "?role=authority", null);
    }

    // ---- Field Officer User Management ----
    public String getFieldOfficers() throws Exception {
        return request("GET", "/authority/officers", null);
    }

    public String createFieldOfficer(
            String fullName, String email, String password, String officerCode,
            String assignedState, String assignedDistrict, String phone
    ) throws Exception {
        String body = String.format(
                "{\"full_name\":\"%s\",\"email\":\"%s\",\"password\":\"%s\",\"officer_code\":\"%s\",\"assigned_state\":\"%s\",\"assigned_district\":\"%s\",\"phone\":\"%s\"}",
                escapeJson(fullName), escapeJson(email), escapeJson(password), escapeJson(officerCode),
                escapeJson(assignedState), escapeJson(assignedDistrict == null ? "" : assignedDistrict),
                escapeJson(phone == null ? "" : phone)
        );
        return request("POST", "/authority/officers", body);
    }

    public String updateFieldOfficer(
            String userId, String fullName, String officerCode, String assignedState,
            String assignedDistrict, String phone, Integer isActive, String newPassword
    ) throws Exception {
        StringBuilder sb = new StringBuilder("{");
        if (fullName != null) sb.append("\"full_name\":\"").append(escapeJson(fullName)).append("\",");
        if (officerCode != null) sb.append("\"officer_code\":\"").append(escapeJson(officerCode)).append("\",");
        if (assignedState != null) sb.append("\"assigned_state\":\"").append(escapeJson(assignedState)).append("\",");
        if (assignedDistrict != null) sb.append("\"assigned_district\":\"").append(escapeJson(assignedDistrict)).append("\",");
        if (phone != null) sb.append("\"phone\":\"").append(escapeJson(phone)).append("\",");
        if (isActive != null) sb.append("\"is_active\":").append(isActive).append(",");
        if (newPassword != null && !newPassword.isEmpty()) sb.append("\"password\":\"").append(escapeJson(newPassword)).append("\",");
        if (sb.charAt(sb.length() - 1) == ',') sb.deleteCharAt(sb.length() - 1);
        sb.append("}");
        return request("PATCH", "/authority/officers/" + userId, sb.toString());
    }

    public String deleteFieldOfficer(String userId) throws Exception {
        return request("DELETE", "/authority/officers/" + userId, null);
    }

    public String getResourceHistory(String resourceId) throws Exception {
        return request("GET", "/resources/" + resourceId + "/history?role=authority", null);
    }

    public String importOsmResources(double lat, double lon, double radiusKm) throws Exception {
        return request("POST", String.format(java.util.Locale.US, "/resources/import-osm?latitude=%f&longitude=%f&radius_km=%f&role=authority", lat, lon, radiusKm), "{}");
    }

    public String verifyResource(String resourceId, String verificationStatus, String notes) throws Exception {
        String op = "VERIFIED".equals(verificationStatus) ? "OPERATIONAL" : "CLOSED";
        String avail = "VERIFIED".equals(verificationStatus) ? "AVAILABLE" : "UNAVAILABLE";
        String body = String.format(
                "{\"verification_status\":\"%s\",\"operational_status\":\"%s\",\"availability_status\":\"%s\",\"notes\":\"%s\"}",
                verificationStatus, op, avail, escapeJson(notes == null ? "" : notes)
        );
        return request("POST", "/resources/" + resourceId + "/verify?role=authority", body);
    }

    public String verifyResource(String resourceId, String verificationStatus) throws Exception {
        return verifyResource(resourceId, verificationStatus, "Verified in Authority Command Center");
    }

    public String geocodeLocation(String query) throws Exception {
        String encoded = java.net.URLEncoder.encode(query == null ? "" : query.trim(), java.nio.charset.StandardCharsets.UTF_8);
        return request("GET", "/satellite/geocode?q=" + encoded + "&limit=5", null);
    }

    public String getSatelliteModelStatus() throws Exception {
        return request("GET", "/model/status", null);
    }

    public String getSusceptibilityModelStatus() throws Exception {
        return request("GET", "/susceptibility/model/status", null);
    }

    public String getSatelliteDetections() throws Exception {
        return request("GET", "/satellite/detections", null);
    }

    public String searchSatelliteScenes(double lat, double lon, double radiusKm, double maxCloud) throws Exception {
        return searchSatelliteScenes(lat, lon, radiusKm, maxCloud, null, null);
    }

    public String searchSatelliteScenes(double lat, double lon, double radiusKm, double maxCloud, String startDate, String endDate) throws Exception {
        StringBuilder sb = new StringBuilder();
        sb.append(String.format(java.util.Locale.US, "{\"latitude\":%f,\"longitude\":%f,\"aoi_radius_km\":%f,\"max_cloud_cover\":%f", lat, lon, radiusKm, maxCloud));
        if (startDate != null && !startDate.isBlank()) sb.append(",\"start_date\":\"").append(escapeJson(startDate)).append("\"");
        if (endDate != null && !endDate.isBlank()) sb.append(",\"end_date\":\"").append(escapeJson(endDate)).append("\"");
        sb.append("}");
        return request("POST", "/satellite/scenes/search", sb.toString());
    }

    public String analyzeSatelliteLocation(double lat, double lon, double radiusKm, double maxCloud, String sceneId) throws Exception {
        return analyzeSatelliteLocation(lat, lon, radiusKm, maxCloud, sceneId, null, null);
    }

    public String analyzeSatelliteLocation(double lat, double lon, double radiusKm, double maxCloud, String sceneId, String startDate, String endDate) throws Exception {
        StringBuilder sb = new StringBuilder();
        sb.append(String.format(java.util.Locale.US, "{\"latitude\":%f,\"longitude\":%f,\"aoi_radius_km\":%f,\"max_cloud_cover\":%f", lat, lon, radiusKm, maxCloud));
        if (sceneId != null && !sceneId.isBlank()) sb.append(",\"scene_id\":\"").append(escapeJson(sceneId)).append("\"");
        if (startDate != null && !startDate.isBlank()) sb.append(",\"start_date\":\"").append(escapeJson(startDate)).append("\"");
        if (endDate != null && !endDate.isBlank()) sb.append(",\"end_date\":\"").append(escapeJson(endDate)).append("\"");
        sb.append("}");
        return request("POST", "/satellite/analyze-location", sb.toString());
    }

    public String uploadFileMultipart(String path, String fieldName, java.io.File file) throws Exception {
        String boundary = "----GeoSenseBoundary" + System.currentTimeMillis();
        byte[] fileBytes = java.nio.file.Files.readAllBytes(file.toPath());
        String header = "--" + boundary + "\r\n"
                + "Content-Disposition: form-data; name=\"" + fieldName + "\"; filename=\"" + file.getName() + "\"\r\n"
                + "Content-Type: application/octet-stream\r\n\r\n";
        String footer = "\r\n--" + boundary + "--\r\n";
        byte[] hBytes = header.getBytes(java.nio.charset.StandardCharsets.UTF_8);
        byte[] fBytes = footer.getBytes(java.nio.charset.StandardCharsets.UTF_8);
        byte[] body = new byte[hBytes.length + fileBytes.length + fBytes.length];
        System.arraycopy(hBytes, 0, body, 0, hBytes.length);
        System.arraycopy(fileBytes, 0, body, hBytes.length, fileBytes.length);
        System.arraycopy(fBytes, 0, body, hBytes.length + fileBytes.length, fBytes.length);

        HttpRequest.Builder builder = HttpRequest.newBuilder()
                .uri(URI.create(baseUrl + path))
                .timeout(Duration.ofSeconds(120))
                .header("Content-Type", "multipart/form-data; boundary=" + boundary)
                .POST(HttpRequest.BodyPublishers.ofByteArray(body));
        if (jwtToken != null && !jwtToken.isBlank()) {
            builder.header("Authorization", "Bearer " + jwtToken);
        }
        HttpResponse<String> resp = http.send(builder.build(), HttpResponse.BodyHandlers.ofString());
        if (resp.statusCode() >= 400) {
            throw new RuntimeException("HTTP " + resp.statusCode() + ": " + resp.body());
        }
        return resp.body();
    }

    public String getSusceptibilityInfo() throws Exception {
        return request("GET", "/susceptibility/model/info", null);
    }

    public String analyzeSusceptibilityLocation(double lat, double lon, double radiusKm, double maxCloud, String sceneId) throws Exception {
        String scenePart = (sceneId == null || sceneId.isBlank()) ? "" : ",\"scene_id\":\"" + escapeJson(sceneId) + "\"";
        String body = String.format(java.util.Locale.US, "{\"latitude\":%f,\"longitude\":%f,\"aoi_radius_km\":%f,\"max_cloud_cover\":%f%s}", lat, lon, radiusKm, maxCloud, scenePart);
        return request("POST", "/susceptibility/analyze-location", body);
    }

    public String getGisSummary() throws Exception {
        return request("GET", "/gis/summary", null);
    }

    public String getWeatherCurrent(double lat, double lon) throws Exception {
        return request("GET", String.format(java.util.Locale.US, "/weather/current?latitude=%f&longitude=%f", lat, lon), null);
    }

    public String cancelAlert(String alertId, String notes) throws Exception {
        String body = String.format("{\"admin_notes\":\"%s\"}", escapeJson(notes));
        return request("POST", "/alerts/" + alertId + "/cancel", body);
    }

    public String analyzeRisk(double lat, double lon, String locName, double elev, double slope) throws Exception {
        String body = String.format(
                "{\"latitude\":%f,\"longitude\":%f,\"location_name\":\"%s\",\"elevation_m\":%f,\"slope_deg\":%f}",
                lat, lon, escapeJson(locName), elev, slope
        );
        return request("POST", "/risk/analyze", body);
    }

    public String getRiskTrends(String locationId) throws Exception {
        return request("GET", "/risk/" + locationId + "/trends", null);
    }

    public String getContributingFactors(String assessmentId) throws Exception {
        return request("GET", "/risk/" + assessmentId + "/contributing-factors", null);
    }

    public String getGisHotspots() throws Exception {
        return request("GET", "/gis/hotspots", null);
    }

    public String getGisRiskFeatures() throws Exception {
        return request("GET", "/gis/layers/phase3_dynamic_risk/features?limit=50", null);
    }

    public String generateSituationReport(String regionId) throws Exception {
        String regPart = (regionId == null || regionId.isBlank()) ? "null" : "\"" + escapeJson(regionId) + "\"";
        String body = String.format("{\"region_id\":%s,\"role\":\"authority\"}", regPart);
        return request("POST", "/authority/situation-reports", body);
    }

    public String getAuditLogs() throws Exception {
        return request("GET", "/authority/audit-logs?limit=25", null);
    }

    public String askAgent(String message) throws Exception {
        String body = String.format("{\"message\":\"%s\",\"role\":\"authority\"}", escapeJson(message));
        return request("POST", "/agent/chat", body);
    }

    public String getAlerts() throws Exception {
        return request("GET", "/alerts", null);
    }

    public String generateAlertsForAssessment(String assessmentId) throws Exception {
        String body = String.format("{\"assessment_id\":\"%s\"}", escapeJson(assessmentId));
        return request("POST", "/alerts/generate", body);
    }

    public String approveAlert(String alertId, String notes) throws Exception {
        String body = String.format("{\"admin_notes\":\"%s\",\"expiry_hours\":24}", escapeJson(notes));
        return request("POST", "/alerts/" + alertId + "/approve", body);
    }

    public String rejectAlert(String alertId, String notes) throws Exception {
        String body = String.format("{\"admin_notes\":\"%s\"}", escapeJson(notes));
        return request("POST", "/alerts/" + alertId + "/reject", body);
    }

    public String publishAlert(String alertId, String notes) throws Exception {
        String body = String.format("{\"admin_notes\":\"%s\"}", escapeJson(notes));
        return request("POST", "/alerts/" + alertId + "/publish", body);
    }

    public String createManualAlert(
            String title,
            String message,
            String severity,
            String locationName,
            String state,
            String district,
            Double latitude,
            Double longitude,
            boolean publishImmediately
    ) throws Exception {
        StringBuilder sb = new StringBuilder("{");
        sb.append("\"title\":\"").append(escapeJson(title)).append("\",");
        sb.append("\"message\":\"").append(escapeJson(message)).append("\",");
        sb.append("\"severity\":\"").append(escapeJson(severity)).append("\",");
        sb.append("\"alert_type\":\"OFFICIAL_ADVISORY\",");
        sb.append("\"location_name\":\"").append(escapeJson(locationName)).append("\",");
        sb.append("\"state\":\"").append(escapeJson(state)).append("\",");
        if (district != null && !district.isBlank()) {
            sb.append("\"district\":\"").append(escapeJson(district)).append("\",");
        }
        if (latitude != null && longitude != null) {
            sb.append(String.format(java.util.Locale.US, "\"latitude\":%.6f,\"longitude\":%.6f,", latitude, longitude));
        }
        sb.append("\"publish_immediately\":").append(publishImmediately);
        sb.append("}");
        return request("POST", "/alerts/manual", sb.toString());
    }

    public String getAlertDeliveries(String alertId) throws Exception {
        return request("GET", "/alerts/" + alertId + "/deliveries", null);
    }

    public String getChannelStatus() throws Exception {
        return request("GET", "/alerts/status", null);
    }

    public static String extractJsonString(String json, String key) {
        Matcher m = Pattern.compile("\"" + Pattern.quote(key) + "\"\\s*:\\s*\"([^\"]*)\"").matcher(json);
        return m.find() ? m.group(1) : "";
    }

    public static String extractJsonNumber(String json, String key) {
        Matcher m = Pattern.compile("\"" + Pattern.quote(key) + "\"\\s*:\\s*(-?\\d+(?:\\.\\d+)?)").matcher(json);
        return m.find() ? m.group(1) : "0";
    }

    public static List<String> splitJsonObjectsInArray(String json, String arrayKey) {
        List<String> items = new ArrayList<>();
        int keyIdx = json.indexOf("\"" + arrayKey + "\"");
        if (keyIdx < 0) return items;
        int arrStart = json.indexOf('[', keyIdx);
        if (arrStart < 0) return items;
        int depth = 0;
        int objStart = -1;
        for (int i = arrStart + 1; i < json.length(); i++) {
            char c = json.charAt(i);
            if (c == '{') {
                if (depth == 0) objStart = i;
                depth++;
            } else if (c == '}') {
                depth--;
                if (depth == 0 && objStart >= 0) {
                    items.add(json.substring(objStart, i + 1));
                    objStart = -1;
                }
            } else if (c == ']' && depth == 0) {
                break;
            }
        }
        return items;
    }

    private static String escapeJson(String s) {
        return s == null ? "" : s.replace("\\", "\\\\").replace("\"", "\\\"").replace("\n", "\\n");
    }
}
