package com.geosense.authority;

import javafx.application.Application;
import javafx.application.Platform;
import javafx.beans.property.SimpleStringProperty;
import javafx.collections.FXCollections;
import javafx.collections.ObservableList;
import javafx.collections.transformation.FilteredList;
import javafx.geometry.Insets;
import javafx.geometry.Pos;
import javafx.scene.Node;
import javafx.scene.Scene;
import javafx.scene.canvas.Canvas;
import javafx.scene.canvas.GraphicsContext;
import javafx.scene.chart.*;
import javafx.scene.control.*;
import javafx.scene.image.Image;
import javafx.scene.image.ImageView;
import javafx.scene.layout.*;
import javafx.scene.paint.Color;
import javafx.scene.shape.Arc;
import javafx.scene.shape.ArcType;
import javafx.scene.shape.Circle;
import javafx.scene.shape.StrokeLineCap;
import javafx.stage.Stage;

import java.time.LocalDateTime;
import java.time.format.DateTimeFormatter;
import java.util.*;

/**
 * GeoSense — Authority Command Center (JavaFX Desktop Application).
 * Implements the 9-screen Emerald Forest & Mint-White UI/UX from GeoSense Desktop UIUX.pdf,
 * connected to the GeoSense FastAPI Backend.
 */
public class GeoSenseAuthorityApp extends Application {

    private static final String NAVY_BG = "#F4F7F5";
    private static final String NAVY_SIDEBAR = "#053324";
    private static final String NAVY_CARD = "#FFFFFF";
    private static final String CYAN_PRIMARY = "#0D8A5E";
    private static final String CARD_STYLE = "-fx-background-color: #FFFFFF; -fx-background-radius: 12; -fx-border-color: #E2E8F0; -fx-border-radius: 12; -fx-padding: 16; -fx-effect: dropshadow(gaussian, rgba(15,23,42,0.05), 8, 0, 0, 2);";
    private static final String BTN_PRIMARY = "-fx-background-color: #0D8A5E; -fx-text-fill: #FFFFFF; -fx-font-weight: bold; -fx-background-radius: 8; -fx-padding: 8 14; -fx-cursor: hand;";
    private static final String BTN_SECONDARY = "-fx-background-color: #F8FAFC; -fx-text-fill: #0F172A; -fx-border-color: #CBD5E1; -fx-border-radius: 8; -fx-background-radius: 8; -fx-padding: 7 12; -fx-cursor: hand;";
    private static final String BTN_DANGER = "-fx-background-color: rgba(239,68,68,0.18); -fx-text-fill: #FCA5A5; -fx-border-color: rgba(239,68,68,0.45); -fx-border-radius: 8; -fx-font-weight: bold; -fx-background-radius: 8; -fx-padding: 8 14; -fx-cursor: hand;";
    private Label livePill = new Label("● CONNECTING");

    private final ApiClient api = new ApiClient(resolveBackendUrl());

    private static String resolveBackendUrl() {
        String envVal = System.getenv("GEOSENSE_API_URL");
        if (envVal != null && !envVal.isBlank()) {
            return envVal.trim();
        }
        String[] candidates = {".env", "desktopapp/.env", "../backend/.env"};
        for (String path : candidates) {
            java.io.File f = new java.io.File(path);
            if (f.isFile()) {
                try (java.util.Scanner sc = new java.util.Scanner(f, java.nio.charset.StandardCharsets.UTF_8)) {
                    while (sc.hasNextLine()) {
                        String line = sc.nextLine().trim();
                        if (line.isEmpty() || line.startsWith("#")) continue;
                        if (line.startsWith("GEOSENSE_API_URL=")) {
                            String val = line.substring("GEOSENSE_API_URL=".length()).trim();
                            if (!val.isEmpty()) return val;
                        }
                    }
                } catch (Exception ignored) {
                }
            }
        }
        return "http://localhost:8000";
    }

    private Stage primaryStage;
    private Scene loginScene;
    private Scene dashboardScene;

    private final StackPane contentHost = new StackPane();
    private final Map<String, Button> navButtons = new LinkedHashMap<>();
    private final Map<String, Node> pages = new LinkedHashMap<>();

    private Label headerTitle;
    private Label headerSubtitle;
    private Label syncLabel;
    private Label userAvatarLabel;
    private Label userNameLabel;
    private Label userRoleLabel;
    private Label incidentBadge;

    // Live bound KPI & detail nodes
    private Label kpiHighRisk = new Label("0");
    private Label kpiModRisk = new Label("0");
    private Label kpiLowRisk = new Label("0");
    private Label kpiActiveInc = new Label("0");
    private Label kpiShelters = new Label("0");
    private Label gaugeScoreLabel = new Label("--");
    private Arc gaugeArc = new Arc(46, 46, 38, 38, 90, 0);
    private Label xaiWhyLabel = new Label("Connect and run prediction to view live XAI explanation.");
    private Label rain24Label = new Label("-- mm");
    private Label slopeLabel = new Label("--");
    private Canvas dashMapCanvas = new Canvas(600, 260);
    private Canvas monitorMapCanvas = new Canvas(640, 280);
    private final MapState dashMapState = new MapState();
    private final MapState monitorMapState = new MapState();
    private List<String> lastHotspots = new ArrayList<>();
    private final Map<String, Image> osmTileCache = new java.util.concurrent.ConcurrentHashMap<>();
    private final Set<String> osmLoadingTiles = java.util.concurrent.ConcurrentHashMap.newKeySet();
    private final java.net.http.HttpClient tileHttp = java.net.http.HttpClient.newBuilder()
            .connectTimeout(java.time.Duration.ofSeconds(8))
            .build();

    private final ObservableList<IncidentRow> incidentRows = FXCollections.observableArrayList();
    private final ObservableList<ResourceRow> resourceRows = FXCollections.observableArrayList();
    private final ObservableList<AlertRow> alertRows = FXCollections.observableArrayList();
    private final ObservableList<InspectionRow> inspectionRows = FXCollections.observableArrayList();
    private final ObservableList<AnalyticsRow> analyticsRows = FXCollections.observableArrayList();
    private final ObservableList<RegionalRow> regionalRows = FXCollections.observableArrayList();
    private final ObservableList<AuditRow> auditRows = FXCollections.observableArrayList();

    private Label repKpiAssessed = new Label("0");
    private Label repKpiHighCrit = new Label("0");
    private Label repKpiIncidents = new Label("0");
    private Label repKpiShelters = new Label("0");
    private Label repKpiPending = new Label("0");
    private LineChart<String, Number> analyticsTrendChart;
    private Label incidentResponseLabel = new Label("Syncing incident and resource metrics...");
    private Runnable refreshAnalyticsFilters = () -> {};

    private VBox recentIncidentsBox = new VBox(10);
    private TextArea reportPreviewArea = new TextArea();
    private TextArea auditLogArea = new TextArea();
    private TextArea deliveryTrackArea = new TextArea();
    private TextArea agentChatArea = new TextArea();
    private Label channelStatusLabel = new Label("Email: Checking... | FCM: Checking...");

    private LineChart<String, Number> riskTrendChart;
    private BarChart<String, Number> stateBarChart;

    private String resolveStylesheetUrl() {
        var res = GeoSenseAuthorityApp.class.getResource("/styles/geosense-dark.css");
        if (res != null) return res.toExternalForm();
        java.io.File f = new java.io.File("src/main/resources/styles/geosense-dark.css");
        return f.exists() ? f.toURI().toString() : null;
    }

    @Override
    public void start(Stage stage) {
        this.primaryStage = stage;
        stage.setTitle("GeoSense — Authority Command Center");

        BorderPane root = new BorderPane();
        root.setStyle("-fx-background-color: " + NAVY_BG + ";");

        root.setLeft(buildSidebar(stage));

        BorderPane mainShell = new BorderPane();
        mainShell.setTop(buildTopBanner(stage));

        ScrollPane scroll = new ScrollPane(contentHost);
        scroll.setFitToWidth(true);
        scroll.getStyleClass().add("workspace-scroll");
        contentHost.setPadding(new Insets(20));
        mainShell.setCenter(scroll);

        root.setCenter(mainShell);

        initPages();
        switchPage("Overview", "Real-time landslide intelligence, early warning & coordinated response");

        dashboardScene = new Scene(root, 1380, 840);
        loginScene = buildLoginScene(stage);
        String cssUrl = resolveStylesheetUrl();
        if (cssUrl != null) {
            dashboardScene.getStylesheets().add(cssUrl);
            loginScene.getStylesheets().add(cssUrl);
        }

        // Always show Login screen first before entering the Command Center
        stage.setScene(loginScene);
        stage.setMinWidth(1040);
        stage.setMinHeight(700);
        stage.show();
    }

    private Scene buildLoginScene(Stage stage) {
        StackPane rootStack = new StackPane();
        rootStack.setStyle("-fx-background-color: " + NAVY_BG + ";");

        // Background mountain hero image (matching mobile app)
        try {
            Image bgImg = null;
            var resStream = GeoSenseAuthorityApp.class.getResourceAsStream("/images/officer_hero_bg.jpg");
            if (resStream != null) {
                bgImg = new Image(resStream);
            } else {
                java.io.File fallbackFile = new java.io.File("src/main/resources/images/officer_hero_bg.jpg");
                if (fallbackFile.exists()) {
                    bgImg = new Image(fallbackFile.toURI().toString());
                }
            }
            if (bgImg != null && !bgImg.isError()) {
                ImageView bgView = new ImageView(bgImg);
                bgView.setPreserveRatio(false);
                bgView.fitWidthProperty().bind(rootStack.widthProperty());
                bgView.fitHeightProperty().bind(rootStack.heightProperty());
                rootStack.getChildren().add(bgView);
            }
        } catch (Exception ignored) {
            // Fallback to solid emerald background
        }

        // Dark Navy gradient overlay
        Region overlay = new Region();
        overlay.setStyle("-fx-background-color: linear-gradient(to bottom, rgba(4, 34, 24, 0.78), rgba(6, 78, 59, 0.70));");
        rootStack.getChildren().add(overlay);

        VBox wrapper = new VBox(16);
        wrapper.setAlignment(Pos.CENTER);
        wrapper.setPadding(new Insets(32));

        VBox card = new VBox(14);
        card.setMaxWidth(440);
        card.setPrefWidth(440);
        card.setPadding(new Insets(28, 30, 28, 30));
        card.setStyle("-fx-background-color: #FFFFFF; -fx-background-radius: 16; -fx-border-color: #E2E8F0; -fx-border-radius: 16; -fx-effect: dropshadow(gaussian, rgba(0,0,0,0.28), 24, 0, 0, 8);");

        Label badge = new Label("SDMA AUTHORITY COMMAND CENTER");
        badge.setStyle("-fx-background-color: rgba(13,138,94,0.12); -fx-text-fill: #053324; -fx-font-size: 10px; -fx-font-weight: bold; -fx-padding: 4 10; -fx-background-radius: 12;");

        Label title = new Label("GeoSense Authority Sign In");
        title.setStyle("-fx-font-size: 22px; -fx-font-weight: bold; -fx-text-fill: #0F172A;");

        Label subtitle = new Label("Sign in with an authorized Disaster Management Authority account to access live telemetry, incidents, and alert publishing.");
        subtitle.setWrapText(true);
        subtitle.setStyle("-fx-font-size: 12px; -fx-text-fill: #475569;");

        TextField emailField = new TextField("authority@geosense.in");
        emailField.setPromptText("authority@geosense.in");
        emailField.setStyle("-fx-padding: 10 12; -fx-background-radius: 8; -fx-border-color: #CBD5E1; -fx-border-radius: 8;");

        PasswordField passField = new PasswordField();
        passField.setText("password123");
        passField.setPromptText("Password");
        passField.setStyle("-fx-padding: 10 12; -fx-background-radius: 8; -fx-border-color: #CBD5E1; -fx-border-radius: 8;");

        Label errorLabel = new Label();
        errorLabel.setWrapText(true);
        errorLabel.setVisible(false);
        errorLabel.setManaged(false);
        errorLabel.setStyle("-fx-background-color: #FEE2E2; -fx-text-fill: #B91C1C; -fx-font-size: 12px; -fx-font-weight: bold; -fx-padding: 10 12; -fx-background-radius: 8;");

        Button signInBtn = new Button("Sign In to Command Center");
        signInBtn.setMaxWidth(Double.MAX_VALUE);
        signInBtn.setStyle(BTN_PRIMARY + " -fx-padding: 12 16; -fx-font-size: 14px;");

        Runnable doLogin = () -> {
            String email = emailField.getText().trim();
            String pass = passField.getText();
            if (email.isEmpty() || pass.isEmpty()) {
                errorLabel.setText("Please enter your email/ID and password.");
                errorLabel.setVisible(true);
                errorLabel.setManaged(true);
                return;
            }
            errorLabel.setVisible(false);
            errorLabel.setManaged(false);
            signInBtn.setDisable(true);
            signInBtn.setText("Signing in...");

            new Thread(() -> {
                try {
                    String resp = api.login(email, pass);
                    String role = ApiClient.extractJsonString(resp, "role");
                    String fullName = ApiClient.extractJsonString(resp, "full_name");
                    if (!"AUTHORITY".equalsIgnoreCase(role) && !"ADMIN".equalsIgnoreCase(role)) {
                        api.clearToken();
                        throw new RuntimeException("Access denied: role '" + role + "' cannot access Authority Command Center.");
                    }
                    String ch = api.getChannelStatus();
                    Platform.runLater(() -> {
                        String displayName = fullName.isEmpty() ? email : fullName;
                        userNameLabel.setText(displayName);
                        userRoleLabel.setText(role);
                        String[] parts = displayName.trim().split("\\s+");
                        String initials = parts.length >= 2
                                ? ("" + parts[0].charAt(0) + parts[1].charAt(0)).toUpperCase()
                                : displayName.substring(0, Math.min(2, displayName.length())).toUpperCase();
                        userAvatarLabel.setText(initials);
                        boolean emailOk = ch.contains("\"email_smtp_configured\":true");
                        boolean fcmOk = ch.contains("\"fcm_configured\":true");
                        boolean smsOk = ch.contains("\"sms_provider_configured\":true");
                        String smsMode = ApiClient.extractJsonString(ch, "sms_provider_mode");
                        channelStatusLabel.setText(String.format(
                                "Notification Channels  |  Email (SMTP): %s  |  Firebase Push (FCM): %s  |  SMS: %s%s",
                                emailOk ? "Configured" : "Not configured",
                                fcmOk ? "Configured" : "Not configured",
                                smsOk ? "Configured" : "Not configured",
                                smsMode.isEmpty() ? "" : " (mode: " + smsMode + ")"
                        ));
                        channelStatusLabel.setWrapText(true);
                        channelStatusLabel.setStyle("-fx-font-size: 12.5px; -fx-font-weight: bold; -fx-text-fill: #053324; -fx-background-color: #ECFDF5; -fx-border-color: #A7F3D0; -fx-border-radius: 8; -fx-background-radius: 8; -fx-padding: 8 12;");
                        signInBtn.setDisable(false);
                        signInBtn.setText("Sign In to Command Center");
                        stage.setScene(dashboardScene);
                    });
                    refreshAllData();
                } catch (Exception ex) {
                    Platform.runLater(() -> {
                        errorLabel.setText("Login failed: " + ex.getMessage());
                        errorLabel.setVisible(true);
                        errorLabel.setManaged(true);
                        signInBtn.setDisable(false);
                        signInBtn.setText("Sign In to Command Center");
                    });
                }
            }).start();
        };

        signInBtn.setOnAction(e -> doLogin.run());
        passField.setOnAction(e -> doLogin.run());

        Label footerNote = new Label("Meghalaya State Disaster Management Authority • GeoSense");
        footerNote.setStyle("-fx-font-size: 11px; -fx-text-fill: #94A3B8; -fx-padding: 6 0 0 0;");

        card.getChildren().addAll(
                badge, title, subtitle,
                new Label("Authority Email or ID") {{ setStyle("-fx-font-size:12px; -fx-font-weight:bold; -fx-text-fill:#334155;"); }}, emailField,
                new Label("Password") {{ setStyle("-fx-font-size:12px; -fx-font-weight:bold; -fx-text-fill:#334155;"); }}, passField,
                errorLabel,
                signInBtn,
                footerNote
        );

        wrapper.getChildren().add(card);
        rootStack.getChildren().add(wrapper);
        return new Scene(rootStack, 1360, 820);
    }

    private VBox buildSidebar(Stage stage) {
        VBox sidebar = new VBox(4);
        sidebar.setPrefWidth(250);
        sidebar.setPadding(new Insets(16, 12, 14, 12));
        sidebar.getStyleClass().add("sidebar");

        Label brand = new Label("GeoSense");
        brand.setStyle("-fx-text-fill: #FFFFFF; -fx-font-size: 20px; -fx-font-weight: bold;");
        Label subBrand = new Label("AUTHORITY COMMAND CENTER");
        subBrand.setStyle("-fx-text-fill: #6EE7B7; -fx-font-size: 10px; -fx-font-weight: bold;");
        VBox brandBox = new VBox(2, brand, subBrand);
        brandBox.setPadding(new Insets(0, 4, 12, 4));

        Label secLbl = new Label("OPERATIONS WORKSPACE");
        secLbl.setStyle("-fx-text-fill: #A7F3D0; -fx-font-size: 10px; -fx-font-weight: bold; -fx-padding: 4 8 4 8;");

        sidebar.getChildren().addAll(brandBox, secLbl);

        String[][] navItems = {
                {"Overview", "Real-time landslide intelligence, early warning & coordinated response"},
                {"Satellite Detection", "Prithvi-EO-2.0-300M Sentinel-2 L2A scene search & landslide segmentation"},
                {"Susceptibility Analysis", "Multimodal baseline landslide susceptibility (ResNet50 + TerrainCNN)"},
                {"Dynamic Risk Assessment", "6-factor weather, soil moisture, terrain & satellite risk fusion"},
                {"GIS Map", "Regional OpenStreetMap GIS layers, hotspots & spatial exposure"},
                {"Explainable AI & Trends", "Factor contributions, historical trends & assessment comparisons"},
                {"AI Decision-Support Agent", "Grounded operational Q&A assistant (read-only safety guardrails)"},
                {"Incidents", "Verify ground reports, prioritize response & track incidents to resolution"},
                {"Alerts & Notifications", "Review risk alerts, approve public advisories & track Email + FCM + SMS delivery"},
                {"Resources & Shelters", "Create, edit, verify, reject & manage emergency resources and shelters"},
                {"Field Operations", "Coordinate field officers, deploy response teams & monitor inspections"},
                {"Reports & Analytics", "Evaluate district exposure, response outcomes & generate situation reports"},
                {"Settings", "Govern access, configure AI thresholds & inspect audit logs"}
        };

        incidentBadge = new Label("0");
        incidentBadge.setStyle("-fx-background-color: #EF4444; -fx-text-fill: white; -fx-font-size: 10px; -fx-font-weight: bold; -fx-padding: 1 6; -fx-background-radius: 10;");

        for (String[] item : navItems) {
            String title = item[0];
            String sub = item[1];
            Button btn = new Button(title);
            btn.setMaxWidth(Double.MAX_VALUE);
            btn.setAlignment(Pos.CENTER_LEFT);
            btn.getStyleClass().add("nav-btn");
            btn.setOnAction(e -> switchPage(title, sub));
            navButtons.put(title, btn);

            if ("Incidents".equals(title)) {
                HBox row = new HBox(btn, incidentBadge);
                HBox.setHgrow(btn, Priority.ALWAYS);
                row.setAlignment(Pos.CENTER_LEFT);
                sidebar.getChildren().add(row);
            } else {
                sidebar.getChildren().add(btn);
            }
        }

        Region spacer = new Region();
        VBox.setVgrow(spacer, Priority.ALWAYS);

        Label opsDot = new Label("● Backend Telemetry");
        opsDot.setStyle("-fx-text-fill: #34D399; -fx-font-size: 11px; -fx-font-weight: bold;");
        syncLabel = new Label("Last sync: Not connected");
        syncLabel.setStyle("-fx-text-fill: #D1FAE5; -fx-font-size: 10px;");
        Label tagline = new Label("Predict Early. Monitor Continuously.\nRespond Intelligently. Save Lives.");
        tagline.setStyle("-fx-text-fill: #6EE7B7; -fx-font-size: 10px; -fx-padding: 6 0 0 0;");

        VBox footer = new VBox(4, opsDot, syncLabel, tagline);
        footer.setPadding(new Insets(10, 8, 6, 8));
        footer.setStyle("-fx-background-color: #04281C; -fx-background-radius: 8; -fx-border-color: #0D6E4E; -fx-border-radius: 8;");

        sidebar.getChildren().addAll(spacer, footer);
        return sidebar;
    }

    private HBox buildTopBanner(Stage stage) {
        Label stateTop = new Label("NORTH EASTERN REGION / STATE DISASTER MANAGEMENT AUTHORITY");
        stateTop.setStyle("-fx-text-fill: #6EE7B7; -fx-font-size: 10px; -fx-font-weight: bold;");
        headerTitle = new Label("Overview");
        headerTitle.setStyle("-fx-text-fill: #FFFFFF; -fx-font-size: 20px; -fx-font-weight: bold;");
        headerSubtitle = new Label("Real-time landslide intelligence, early warning & coordinated response");
        headerSubtitle.setStyle("-fx-text-fill: #D1FAE5; -fx-font-size: 12px;");
        VBox left = new VBox(2, stateTop, headerTitle, headerSubtitle);

        Region spacer = new Region();
        HBox.setHgrow(spacer, Priority.ALWAYS);

        Label clock = new Label(LocalDateTime.now().format(DateTimeFormatter.ofPattern("dd MMM yyyy · HH:mm")));
        clock.setStyle("-fx-text-fill: #D1FAE5; -fx-font-weight: bold; -fx-font-size: 12px;");
        clock.setMinWidth(Region.USE_PREF_SIZE);
        livePill.setStyle("-fx-background-color: #0A4F38; -fx-text-fill: #FFFFFF; -fx-font-size: 10px; -fx-font-weight: bold; -fx-padding: 4 10; -fx-background-radius: 12;");
        livePill.setMinWidth(Region.USE_PREF_SIZE);

        Button refreshBtn = new Button("Refresh");
        refreshBtn.setStyle(BTN_PRIMARY);
        refreshBtn.setMinWidth(Region.USE_PREF_SIZE);
        refreshBtn.setOnAction(e -> runAsync(this::refreshAllData));

        Button signOutBtn = new Button("Sign Out");
        signOutBtn.setStyle("-fx-background-color: rgba(255,255,255,0.12); -fx-text-fill: #FFFFFF; -fx-border-color: rgba(255,255,255,0.28); -fx-border-radius: 8; -fx-background-radius: 8; -fx-padding: 7 12; -fx-cursor: hand;");
        signOutBtn.setMinWidth(Region.USE_PREF_SIZE);
        signOutBtn.setOnAction(e -> {
            api.clearToken();
            stage.setScene(loginScene);
        });

        userAvatarLabel = new Label("SD");
        userAvatarLabel.setStyle("-fx-background-color: #0D8A5E; -fx-text-fill: #FFFFFF; -fx-font-weight: bold; -fx-font-size: 12px; -fx-background-radius: 18;");
        userAvatarLabel.setPrefSize(34, 34);
        userAvatarLabel.setMinSize(34, 34);
        userAvatarLabel.setMaxSize(34, 34);
        userAvatarLabel.setAlignment(Pos.CENTER);

        userNameLabel = new Label("SDMA Director");
        userNameLabel.setStyle("-fx-text-fill: #FFFFFF; -fx-font-weight: bold; -fx-font-size: 12px;");
        userNameLabel.setMinWidth(Region.USE_PREF_SIZE);
        userRoleLabel = new Label("AUTHORITY");
        userRoleLabel.setStyle("-fx-text-fill: #A7F3D0; -fx-font-size: 10px;");
        userRoleLabel.setMinWidth(Region.USE_PREF_SIZE);
        VBox userInfo = new VBox(1, userNameLabel, userRoleLabel);
        userInfo.setAlignment(Pos.CENTER_LEFT);
        userInfo.setMinWidth(Region.USE_PREF_SIZE);
        userInfo.setMaxHeight(Region.USE_PREF_SIZE);

        HBox right = new HBox(10, clock, livePill, refreshBtn, signOutBtn, userAvatarLabel, userInfo);
        right.setAlignment(Pos.CENTER_RIGHT);
        right.setMinWidth(Region.USE_PREF_SIZE);
        right.setMaxHeight(Region.USE_PREF_SIZE);

        HBox banner = new HBox(16, left, spacer, right);
        banner.setAlignment(Pos.CENTER_LEFT);
        banner.setPadding(new Insets(12, 22, 12, 22));
        banner.getStyleClass().add("top-banner");
        return banner;
    }

    private void switchPage(String name, String subtitle) {
        headerTitle.setText(name);
        headerSubtitle.setText(subtitle);
        for (Map.Entry<String, Button> e : navButtons.entrySet()) {
            boolean active = e.getKey().equals(name);
            e.getValue().getStyleClass().setAll(active ? "nav-btn-active" : "nav-btn");
        }
        contentHost.getChildren().setAll(pages.get(name));
    }

    private void initPages() {
        pages.put("Overview", buildDashboardPage());
        pages.put("Satellite Detection", buildSatellitePage());
        pages.put("Susceptibility Analysis", buildSusceptibilityPage());
        pages.put("Dynamic Risk Assessment", buildDynamicRiskPage());
        pages.put("GIS Map", buildRiskMonitoringPage());
        pages.put("Explainable AI & Trends", buildXaiTrendsPage());
        pages.put("AI Decision-Support Agent", buildPredictionPage());
        pages.put("Incidents", buildIncidentsPage());
        pages.put("Alerts & Notifications", buildAlertsPage());
        pages.put("Resources & Shelters", buildResourcesPage());
        pages.put("Field Operations", buildFieldOpsPage());
        pages.put("Reports & Analytics", buildReportsPage());
        pages.put("Settings", buildAdminPage());
    }

    // =========================================================
    // PAGE 1: AUTHORITY DASHBOARD
    // =========================================================
    private Node buildDashboardPage() {
        HBox kpis = new HBox(12,
                makeKpiCard("High / Critical risk", kpiHighRisk, "#DC2626", "Active hotspots"),
                makeKpiCard("Moderate risk locations", kpiModRisk, "#D97706", "Monitored points"),
                makeKpiCard("Low risk locations", kpiLowRisk, "#059669", "Baseline locations"),
                makeKpiCard("Active incidents", kpiActiveInc, "#EA580C", "Citizen + Officer"),
                makeKpiCard("Verified shelters & assets", kpiShelters, "#0D8A5E", "Verified assets")
        );

        // Left: GIS Map Card
        VBox mapCard = new VBox(10);
        mapCard.setStyle(CARD_STYLE);
        mapCard.setMinWidth(0);
        HBox.setHgrow(mapCard, Priority.ALWAYS);
        Label mTitle = new Label("Landslide risk map");
        mTitle.setStyle("-fx-font-size: 15px; -fx-font-weight: bold; -fx-text-fill: #0F172A;");
        Label mSub = new Label("North Eastern India • Regional risk zones & verified hotspots (EPSG:4326)");
        mSub.setStyle("-fx-font-size: 11px; -fx-text-fill: #475569;");
        Node dashMapView = wrapInteractiveOsmMap(dashMapCanvas, dashMapState, 270, null);
        Label legend = new Label("● Critical   ● High   ● Moderate   ● Low   (Drag to pan • Scroll or +/- to zoom • Click pin for details)");
        legend.setStyle("-fx-font-size: 11px; -fx-text-fill: #475569;");
        mapCard.getChildren().addAll(mTitle, mSub, dashMapView, legend);

        // Right: AI Risk Prediction Card (with circular gauge + XAI box)
        VBox aiCard = new VBox(12);
        aiCard.setPrefWidth(390);
        aiCard.setStyle(CARD_STYLE);
        Label aTitle = new Label("AI risk index");
        aTitle.setStyle("-fx-font-size: 15px; -fx-font-weight: bold; -fx-text-fill: #0F172A;");

        Circle bgCircle = new Circle(46, 46, 38);
        bgCircle.setFill(Color.TRANSPARENT);
        bgCircle.setStroke(Color.web("#E2E8F0"));
        bgCircle.setStrokeWidth(8);
        gaugeArc.setFill(Color.TRANSPARENT);
        gaugeArc.setStroke(Color.web("#0D8A5E"));
        gaugeArc.setStrokeWidth(8);
        gaugeArc.setStrokeLineCap(StrokeLineCap.ROUND);
        gaugeArc.setType(ArcType.OPEN);
        gaugeScoreLabel.setStyle("-fx-font-size: 22px; -fx-font-weight: bold; -fx-text-fill: #0F172A;");
        StackPane gaugePane = new StackPane(new Pane(bgCircle, gaugeArc), gaugeScoreLabel);
        gaugePane.setPrefSize(96, 96);

        VBox statsCol = new VBox(6,
                new HBox(8, new Label("Rainfall / 24h:") {{ setStyle("-fx-text-fill:#475569;"); }}, rain24Label),
                new HBox(8, new Label("Slope / Elevation:") {{ setStyle("-fx-text-fill:#475569;"); }}, slopeLabel)
        );
        HBox gaugeRow = new HBox(16, gaugePane, statsCol);
        gaugeRow.setAlignment(Pos.CENTER_LEFT);

        VBox whyBox = new VBox(4,
                new Label("WHY THIS RISK INDEX?") {{ setStyle("-fx-text-fill:#0D8A5E; -fx-font-weight:bold; -fx-font-size:11px;"); }},
                xaiWhyLabel
        );
        xaiWhyLabel.setWrapText(true);
        xaiWhyLabel.setStyle("-fx-text-fill: #334155; -fx-font-size: 12px;");
        whyBox.setStyle("-fx-background-color: #F8FAFC; -fx-border-color: #E2E8F0; -fx-border-radius: 8; -fx-background-radius: 8; -fx-padding: 10;");

        Button runBtn = new Button("Assess Shillong (Live Open-Meteo)");
        runBtn.setStyle(BTN_PRIMARY);
        runBtn.setMaxWidth(Double.MAX_VALUE);
        runBtn.setOnAction(e -> runAsync(() -> {
            String res = api.analyzeRisk(25.5788, 91.8933, "Shillong, Meghalaya", 1496, 28);
            double score = Double.parseDouble(ApiClient.extractJsonNumber(res, "risk_score"));
            String explain = ApiClient.extractJsonString(res, "explanation");
            String r24 = ApiClient.extractJsonNumber(res, "rainfall_mm");
            Platform.runLater(() -> {
                gaugeScoreLabel.setText(String.format("%.0f", score));
                gaugeArc.setLength(-(score / 100.0) * 360.0);
                rain24Label.setText(r24 + " mm");
                slopeLabel.setText("28° / 1496 m");
                xaiWhyLabel.setText(explain);
            });
            refreshAllData();
        }));
        aiCard.getChildren().addAll(aTitle, gaugeRow, whyBox, runBtn);

        HBox middleRow = new HBox(16, mapCard, aiCard);

        // Bottom 3 cards: Trend Chart, Recent Incidents, Quick Actions
        CategoryAxis xAx = new CategoryAxis();
        NumberAxis yAx = new NumberAxis(0, 100, 25);
        riskTrendChart = new LineChart<>(xAx, yAx);
        riskTrendChart.setPrefHeight(200);
        riskTrendChart.setLegendVisible(false);
        riskTrendChart.setAnimated(false);
        VBox trendCard = new VBox(8, new Label("Risk trend (Cherrapunji)") {{ setStyle("-fx-font-weight:bold; -fx-font-size:14px;"); }}, riskTrendChart);
        trendCard.setStyle(CARD_STYLE);
        HBox.setHgrow(trendCard, Priority.ALWAYS);

        VBox recentCard = new VBox(8, new Label("Recent incidents") {{ setStyle("-fx-font-weight:bold; -fx-font-size:14px;"); }}, recentIncidentsBox);
        recentCard.setStyle(CARD_STYLE);
        recentCard.setPrefWidth(320);
        recentCard.setMinWidth(280);

        Button qaWarn = new Button("Issue warning"); qaWarn.setStyle(BTN_SECONDARY);
        qaWarn.setMaxWidth(Double.MAX_VALUE); qaWarn.setMinWidth(Region.USE_PREF_SIZE);
        qaWarn.setOnAction(e -> switchPage("Alerts & Notifications", "Review risk alerts, approve public advisories & track Email + FCM + SMS delivery"));

        Button qaOps = new Button("Deploy officer"); qaOps.setStyle(BTN_SECONDARY);
        qaOps.setMaxWidth(Double.MAX_VALUE); qaOps.setMinWidth(Region.USE_PREF_SIZE);
        qaOps.setOnAction(e -> switchPage("Field Operations", "Coordinate field officers, deploy response teams & monitor inspections"));

        Button qaRes = new Button("Allocate relief"); qaRes.setStyle(BTN_SECONDARY);
        qaRes.setMaxWidth(Double.MAX_VALUE); qaRes.setMinWidth(Region.USE_PREF_SIZE);
        qaRes.setOnAction(e -> switchPage("Resources & Shelters", "Create, edit, verify, reject & manage emergency resources and shelters"));

        Button qaRep = new Button("Generate report"); qaRep.setStyle(BTN_PRIMARY);
        qaRep.setMaxWidth(Double.MAX_VALUE); qaRep.setMinWidth(Region.USE_PREF_SIZE);
        qaRep.setOnAction(e -> switchPage("Reports & Analytics", "Evaluate district exposure, response outcomes & generate situation reports"));

        GridPane qaGrid = new GridPane();
        qaGrid.setHgap(10); qaGrid.setVgap(10);
        ColumnConstraints col1 = new ColumnConstraints(); col1.setPercentWidth(50);
        ColumnConstraints col2 = new ColumnConstraints(); col2.setPercentWidth(50);
        qaGrid.getColumnConstraints().addAll(col1, col2);
        qaGrid.add(qaWarn, 0, 0); qaGrid.add(qaOps, 1, 0);
        qaGrid.add(qaRes, 0, 1); qaGrid.add(qaRep, 1, 1);

        VBox qaCard = new VBox(10, new Label("Quick actions") {{ setStyle("-fx-font-weight:bold; -fx-font-size:14px;"); }}, qaGrid);
        qaCard.setStyle(CARD_STYLE);
        qaCard.setPrefWidth(330);
        qaCard.setMinWidth(310);

        HBox bottomRow = new HBox(16, trendCard, recentCard, qaCard);
        return new VBox(16, kpis, middleRow, bottomRow);
    }

    // =========================================================
    // SATELLITE DETECTION (TWO-COLUMN LAYOUT MATCHING WEB CONTENT)
    // =========================================================
    private Node buildSatellitePage() {
        Label scopeBanner = new Label("Scope: Detects currently visible landslides in Sentinel-2 multispectral imagery. Not a predictive hazard forecasting tool.");
        scopeBanner.setWrapText(true);
        scopeBanner.setStyle("-fx-background-color:#FEF3C7;-fx-border-color:#FDE68A;-fx-border-radius:8;-fx-background-radius:8;-fx-padding:8 12;-fx-text-fill:#92400E;-fx-font-size:12px;-fx-font-weight:bold;");
        Label modelBadge = new Label("Model Status: Checking...");
        modelBadge.setStyle("-fx-background-color:#F1F5F9;-fx-border-color:#CBD5E1;-fx-border-radius:12;-fx-background-radius:12;-fx-padding:6 12;-fx-text-fill:#334155;-fx-font-size:11px;-fx-font-weight:bold;");
        HBox topNotice = new HBox(12, scopeBanner, modelBadge);
        HBox.setHgrow(scopeBanner, Priority.ALWAYS);
        topNotice.setAlignment(Pos.CENTER_LEFT);

        runAsync(() -> {
            try {
                String st = api.getSatelliteModelStatus();
                boolean loaded = st.contains("\"model_loaded\":true") || st.contains("\"status\":\"loaded\"") || st.contains("\"is_loaded\":true");
                String dev = ApiClient.extractJsonString(st, "device");
                Platform.runLater(() -> {
                    modelBadge.setText("Prithvi: " + (loaded ? "Loaded (" + (dev.isEmpty() ? "CPU" : dev) + ")" : "Not loaded"));
                    modelBadge.setStyle(loaded
                            ? "-fx-background-color:#ECFDF5;-fx-border-color:#A7F3D0;-fx-border-radius:12;-fx-background-radius:12;-fx-padding:6 12;-fx-text-fill:#065F46;-fx-font-size:11px;-fx-font-weight:bold;"
                            : "-fx-background-color:#FEF3C7;-fx-border-color:#FDE68A;-fx-border-radius:12;-fx-background-radius:12;-fx-padding:6 12;-fx-text-fill:#92400E;-fx-font-size:11px;-fx-font-weight:bold;");
                });
            } catch (Exception ignored) {
                Platform.runLater(() -> modelBadge.setText("Prithvi: Offline"));
            }
        });

        VBox left = new VBox(10);
        left.setPrefWidth(340);
        left.setMinWidth(320);
        left.setMaxWidth(360);
        left.setStyle(CARD_STYLE);
        Label lTitle = new Label("Satellite Input");
        lTitle.setStyle("-fx-font-size: 14px; -fx-font-weight: bold; -fx-text-fill: #0D8A5E;");

        ToggleButton stacTab = new ToggleButton("Location (STAC)");
        ToggleButton uploadTab = new ToggleButton("Upload GeoTIFF/H5");
        ToggleGroup modeGroup = new ToggleGroup();
        stacTab.setToggleGroup(modeGroup);
        uploadTab.setToggleGroup(modeGroup);
        stacTab.setSelected(true);
        stacTab.setStyle(BTN_PRIMARY);
        uploadTab.setStyle(BTN_SECONDARY);
        HBox modeRow = new HBox(8, stacTab, uploadTab);
        HBox.setHgrow(stacTab, Priority.ALWAYS);
        HBox.setHgrow(uploadTab, Priority.ALWAYS);
        stacTab.setMaxWidth(Double.MAX_VALUE);
        uploadTab.setMaxWidth(Double.MAX_VALUE);

        TextField locSearchF = new TextField("Cherrapunji, Meghalaya");
        Button findLocBtn = new Button("Find");
        findLocBtn.setStyle(BTN_SECONDARY);
        HBox locSearchRow = new HBox(6, locSearchF, findLocBtn);
        HBox.setHgrow(locSearchF, Priority.ALWAYS);

        TextField latF = new TextField("25.2702");
        TextField lonF = new TextField("91.7323");
        TextField radF = new TextField("2.0");
        TextField cloudF = new TextField("30");
        DatePicker startPicker = new DatePicker();
        startPicker.setPromptText("Start Date");
        DatePicker endPicker = new DatePicker();
        endPicker.setPromptText("End Date");
        TextField sceneF = new TextField();
        sceneF.setPromptText("Optional Scene ID (auto if blank)");

        Label statusLbl = new Label("Enter a location name or click on the map to retrieve real Sentinel-2 L2A imagery from Microsoft Planetary Computer.");
        statusLbl.setWrapText(true);
        statusLbl.setStyle("-fx-text-fill: #475569; -fx-font-size: 12px;");

        Label kpiDet = new Label("--");
        Label kpiPct = new Label("--");
        Label kpiCrs = new Label("--");
        HBox kpiRow = new HBox(10,
                makeKpiCard("Landslide Detected", kpiDet, "#EF4444", "Prithvi-EO-2.0"),
                makeKpiCard("Affected Area %", kpiPct, "#F97316", "Visible pixels"),
                makeKpiCard("CRS / Resolution", kpiCrs, "#0D8A5E", "10m Sentinel-2"));

        Canvas satMapCanvas = new Canvas(560, 220);
        MapState satMapState = new MapState();
        Node satMapView = wrapInteractiveOsmMap(satMapCanvas, satMapState, 220, (pickedLat, pickedLon) -> {
            latF.setText(String.format(java.util.Locale.US, "%.4f", pickedLat));
            lonF.setText(String.format(java.util.Locale.US, "%.4f", pickedLon));
        });

        findLocBtn.setOnAction(e -> {
            String q = locSearchF.getText().trim();
            if (q.isEmpty()) return;
            runAsync(() -> {
                Platform.runLater(() -> statusLbl.setText("Geocoding '" + q + "'..."));
                String resp = api.geocodeLocation(q);
                List<String> results = ApiClient.splitJsonObjectsInArray(resp, "results");
                if (results.isEmpty()) {
                    Platform.runLater(() -> statusLbl.setText("No matching location found for '" + q + "'."));
                    return;
                }
                String first = results.get(0);
                String la = ApiClient.extractJsonNumber(first, "latitude");
                String lo = ApiClient.extractJsonNumber(first, "longitude");
                String disp = ApiClient.extractJsonString(first, "display_name");
                Platform.runLater(() -> {
                    latF.setText(la);
                    lonF.setText(lo);
                    try {
                        satMapState.centerLat = Double.parseDouble(la);
                        satMapState.centerLon = Double.parseDouble(lo);
                        satMapState.selectedLat = satMapState.centerLat;
                        satMapState.selectedLon = satMapState.centerLon;
                        satMapState.selectedInfo = disp.isEmpty() ? q : disp;
                        drawMapCanvas(satMapCanvas, satMapState, lastHotspots);
                    } catch (Exception ignored) {}
                    statusLbl.setText("Selected: " + (disp.isEmpty() ? q : disp) + " (" + la + ", " + lo + ")");
                });
            });
        });

        ObservableList<String[]> sceneRows = FXCollections.observableArrayList();
        TableView<String[]> sceneTable = new TableView<>(sceneRows);
        sceneTable.setColumnResizePolicy(TableView.CONSTRAINED_RESIZE_POLICY);
        sceneTable.setPrefHeight(165);
        TableColumn<String[], String> sc1 = new TableColumn<>("Scene ID"); sc1.setCellValueFactory(d -> new SimpleStringProperty(d.getValue()[0]));
        TableColumn<String[], String> sc2 = new TableColumn<>("Date"); sc2.setCellValueFactory(d -> new SimpleStringProperty(d.getValue()[1]));
        TableColumn<String[], String> sc3 = new TableColumn<>("Cloud %"); sc3.setCellValueFactory(d -> new SimpleStringProperty(d.getValue()[2]));
        TableColumn<String[], String> sc4 = new TableColumn<>("Platform"); sc4.setCellValueFactory(d -> new SimpleStringProperty(d.getValue()[3]));
        sceneTable.getColumns().addAll(sc1, sc2, sc3, sc4);
        sceneTable.getSelectionModel().selectedItemProperty().addListener((o, ov, sel) -> {
            if (sel != null) sceneF.setText(sel[0]);
        });

        ImageView origImgView = new ImageView(); origImgView.setFitHeight(130); origImgView.setPreserveRatio(true);
        ImageView maskImgView = new ImageView(); maskImgView.setFitHeight(130); maskImgView.setPreserveRatio(true);
        ImageView overlayImgView = new ImageView(); overlayImgView.setFitHeight(130); overlayImgView.setPreserveRatio(true);
        HBox visualsRow = new HBox(10,
                new VBox(4, new Label("Original") {{ setStyle("-fx-font-size:11px;-fx-font-weight:bold;"); }}, origImgView),
                new VBox(4, new Label("Mask") {{ setStyle("-fx-font-size:11px;-fx-font-weight:bold;"); }}, maskImgView),
                new VBox(4, new Label("Overlay") {{ setStyle("-fx-font-size:11px;-fx-font-weight:bold;"); }}, overlayImgView));
        visualsRow.setVisible(false);
        visualsRow.setManaged(false);

        Label summaryCardLbl = new Label("Search a location or upload a GeoTIFF/HDF5 patch, then click Analyze with Prithvi.");
        summaryCardLbl.setWrapText(true);
        summaryCardLbl.setStyle("-fx-text-fill: #334155; -fx-font-size: 12.5px;");
        VBox detailBox = new VBox(8, summaryCardLbl, visualsRow);
        detailBox.setStyle("-fx-background-color:#F8FAFC;-fx-border-color:#E2E8F0;-fx-border-radius:8;-fx-background-radius:8;-fx-padding:12;");

        Button searchBtn = new Button("Search Satellite Scenes"); searchBtn.setStyle(BTN_SECONDARY); searchBtn.setMaxWidth(Double.MAX_VALUE);
        searchBtn.setOnAction(e -> runAsync(() -> {
            Platform.runLater(() -> statusLbl.setText("Searching Planetary Computer STAC..."));
            String sDate = startPicker.getValue() != null ? startPicker.getValue().toString() : null;
            String eDate = endPicker.getValue() != null ? endPicker.getValue().toString() : null;
            String resp = api.searchSatelliteScenes(
                    Double.parseDouble(latF.getText().trim()), Double.parseDouble(lonF.getText().trim()),
                    Double.parseDouble(radF.getText().trim()), Double.parseDouble(cloudF.getText().trim()), sDate, eDate);
            List<String> scenes = ApiClient.splitJsonObjectsInArray(resp, "scenes");
            Platform.runLater(() -> {
                sceneRows.clear();
                for (String s : scenes) {
                    sceneRows.add(new String[]{
                            ApiClient.extractJsonString(s, "scene_id"),
                            ApiClient.extractJsonString(s, "datetime"),
                            ApiClient.extractJsonNumber(s, "cloud_cover") + "%",
                            ApiClient.extractJsonString(s, "platform")
                    });
                }
                statusLbl.setText("Found " + scenes.size() + " Sentinel-2 L2A scene(s). Click any row to select.");
            });
        }));

        Button runBtn = new Button("Analyze with Prithvi"); runBtn.setStyle(BTN_PRIMARY); runBtn.setMaxWidth(Double.MAX_VALUE);
        Runnable populateDetection = () -> {};
        runBtn.setOnAction(e -> {
            runBtn.setDisable(true);
            Platform.runLater(() -> statusLbl.setText("Fetching 6-band Sentinel-2 raster & running Prithvi inference..."));
            runAsync(() -> {
                try {
                    String sDate = startPicker.getValue() != null ? startPicker.getValue().toString() : null;
                    String eDate = endPicker.getValue() != null ? endPicker.getValue().toString() : null;
                    String resp = api.analyzeSatelliteLocation(
                            Double.parseDouble(latF.getText().trim()), Double.parseDouble(lonF.getText().trim()),
                            Double.parseDouble(radF.getText().trim()), Double.parseDouble(cloudF.getText().trim()),
                            sceneF.getText().trim(), sDate, eDate);
                    boolean det = resp.contains("\"landslide_detected\":true");
                    String pct = ApiClient.extractJsonNumber(resp, "landslide_percentage");
                    if ("0".equals(pct)) pct = ApiClient.extractJsonNumber(resp, "landslide_pixel_percentage");
                    String crs = ApiClient.extractJsonString(resp, "crs");
                    String did = ApiClient.extractJsonString(resp, "detection_id");
                    String sid = ApiClient.extractJsonString(resp, "scene_id");
                    String origUrl = ApiClient.extractJsonString(resp, "original_image");
                    String maskUrl = ApiClient.extractJsonString(resp, "segmentation_mask");
                    String ovlUrl = ApiClient.extractJsonString(resp, "overlay");
                    final String finalPct = pct;
                    Platform.runLater(() -> {
                        kpiDet.setText(det ? "YES" : "NO");
                        kpiPct.setText(finalPct + "%");
                        kpiCrs.setText(crs.isEmpty() ? "EPSG:4326" : crs);
                        summaryCardLbl.setText(String.format(
                                "Detection ID: %s\nScene ID: %s\nLandslide Features Detected: %s (%s%% of AOI pixels)\nCRS: %s\nNote: Detects visible surface landslide scars in optical imagery; does not forecast future events.",
                                did, sid, det ? "Yes" : "No", finalPct, crs));
                        if (!ovlUrl.isEmpty()) {
                            String base = api.getBaseUrl();
                            if (!origUrl.isEmpty()) origImgView.setImage(new Image(base + origUrl, true));
                            if (!maskUrl.isEmpty()) maskImgView.setImage(new Image(base + maskUrl, true));
                            overlayImgView.setImage(new Image(base + ovlUrl, true));
                            visualsRow.setVisible(true);
                            visualsRow.setManaged(true);
                        }
                        statusLbl.setText("Prithvi detection completed.");
                    });
                } finally {
                    Platform.runLater(() -> runBtn.setDisable(false));
                }
            });
        });

        final java.io.File[] chosenSatFile = new java.io.File[1];
        Label chosenSatLbl = new Label("No GeoTIFF (.tif) or HDF5 (.h5) file selected.");
        chosenSatLbl.setWrapText(true);
        chosenSatLbl.setStyle("-fx-font-size:11.5px;-fx-text-fill:#475569;");
        Button pickFileBtn = new Button("Choose GeoTIFF / H5 File");
        pickFileBtn.setStyle(BTN_SECONDARY);
        pickFileBtn.setMaxWidth(Double.MAX_VALUE);
        pickFileBtn.setOnAction(e -> {
            javafx.stage.FileChooser fc = new javafx.stage.FileChooser();
            fc.setTitle("Select Multi-Band GeoTIFF or HDF5");
            fc.getExtensionFilters().add(new javafx.stage.FileChooser.ExtensionFilter("Satellite Rasters", "*.tif", "*.tiff", "*.h5", "*.hdf5"));
            java.io.File f = fc.showOpenDialog(left.getScene().getWindow());
            if (f != null) {
                chosenSatFile[0] = f;
                chosenSatLbl.setText("Selected: " + f.getName());
            }
        });
        Button uploadRunBtn = new Button("Upload & Detect with Prithvi");
        uploadRunBtn.setStyle(BTN_PRIMARY);
        uploadRunBtn.setMaxWidth(Double.MAX_VALUE);
        uploadRunBtn.setOnAction(e -> {
            if (chosenSatFile[0] == null) {
                statusLbl.setText("Select a .tif or .h5 file first.");
                return;
            }
            uploadRunBtn.setDisable(true);
            statusLbl.setText("Uploading " + chosenSatFile[0].getName() + " & running Prithvi...");
            runAsync(() -> {
                try {
                    String resp = api.uploadFileMultipart("/detect", "file", chosenSatFile[0]);
                    boolean det = resp.contains("\"landslide_detected\":true");
                    String pct = ApiClient.extractJsonNumber(resp, "landslide_percentage");
                    String did = ApiClient.extractJsonString(resp, "detection_id");
                    String ovlUrl = ApiClient.extractJsonString(resp, "overlay");
                    String origUrl = ApiClient.extractJsonString(resp, "original_image");
                    String maskUrl = ApiClient.extractJsonString(resp, "segmentation_mask");
                    Platform.runLater(() -> {
                        kpiDet.setText(det ? "YES" : "NO");
                        kpiPct.setText(pct + "%");
                        kpiCrs.setText("Raster Upload");
                        summaryCardLbl.setText("Detection ID: " + did + "\nFile: " + chosenSatFile[0].getName() + "\nLandslide Features Detected: " + (det ? "Yes" : "No") + " (" + pct + "%)");
                        if (!ovlUrl.isEmpty()) {
                            String base = api.getBaseUrl();
                            if (!origUrl.isEmpty()) origImgView.setImage(new Image(base + origUrl, true));
                            if (!maskUrl.isEmpty()) maskImgView.setImage(new Image(base + maskUrl, true));
                            overlayImgView.setImage(new Image(base + ovlUrl, true));
                            visualsRow.setVisible(true);
                            visualsRow.setManaged(true);
                        }
                        statusLbl.setText("Upload detection completed.");
                    });
                } finally {
                    Platform.runLater(() -> uploadRunBtn.setDisable(false));
                }
            });
        });

        VBox stacBox = new VBox(8,
                new Label("Location Name:"), locSearchRow,
                new HBox(8, new VBox(4, new Label("Latitude:"), latF), new VBox(4, new Label("Longitude:"), lonF)),
                new HBox(8, new VBox(4, new Label("AOI Radius (km):"), radF), new VBox(4, new Label("Max Cloud (%):"), cloudF)),
                new HBox(8, new VBox(4, new Label("Start Date:"), startPicker), new VBox(4, new Label("End Date:"), endPicker)),
                new Label("Scene ID (optional):"), sceneF, searchBtn, runBtn);
        VBox uploadBox = new VBox(10,
                new Label("Upload 6-Band GeoTIFF (.tif) or HDF5 (.h5) [B2, B3, B4, B8A, B11, B12]:") {{ setWrapText(true); }},
                pickFileBtn, chosenSatLbl, uploadRunBtn);
        uploadBox.setVisible(false);
        uploadBox.setManaged(false);

        stacTab.setOnAction(e -> {
            stacTab.setSelected(true);
            stacTab.setStyle(BTN_PRIMARY);
            uploadTab.setStyle(BTN_SECONDARY);
            stacBox.setVisible(true); stacBox.setManaged(true);
            uploadBox.setVisible(false); uploadBox.setManaged(false);
        });
        uploadTab.setOnAction(e -> {
            uploadTab.setSelected(true);
            uploadTab.setStyle(BTN_PRIMARY);
            stacTab.setStyle(BTN_SECONDARY);
            stacBox.setVisible(false); stacBox.setManaged(false);
            uploadBox.setVisible(true); uploadBox.setManaged(true);
        });

        left.getChildren().addAll(lTitle, modeRow, stacBox, uploadBox, statusLbl);

        VBox right = new VBox(12,
                new Label("Location AOI & Georeferenced Detection Map") {{ setStyle("-fx-font-weight:bold;-fx-font-size:15px;-fx-text-fill:#0F172A;"); }},
                satMapView, kpiRow, sceneTable, detailBox);
        right.setStyle(CARD_STYLE);
        HBox.setHgrow(right, Priority.ALWAYS);

        return new VBox(12, topNotice, new HBox(14, left, right));
    }

    // =========================================================
    // SUSCEPTIBILITY ANALYSIS (TWO-COLUMN LAYOUT MATCHING WEB CONTENT)
    // =========================================================
    private Node buildSusceptibilityPage() {
        Label scopeBanner = new Label("Scope & Coverage Notice: Runs vinukatashidu/landslide-detection-multimodal (ResNet50 + TerrainCNN) on 6-channel [B4, B3, B2, B8, DEM, Slope] inputs. Experimental academic weights — not locally calibrated for North Eastern India or live rainfall.");
        scopeBanner.setWrapText(true);
        scopeBanner.setStyle("-fx-background-color:#FEF3C7;-fx-border-color:#FDE68A;-fx-border-radius:8;-fx-background-radius:8;-fx-padding:8 12;-fx-text-fill:#92400E;-fx-font-size:12px;-fx-font-weight:bold;");
        Label modelBadge = new Label("Multimodal: Checking...");
        modelBadge.setStyle("-fx-background-color:#F1F5F9;-fx-border-color:#CBD5E1;-fx-border-radius:12;-fx-background-radius:12;-fx-padding:6 12;-fx-text-fill:#334155;-fx-font-size:11px;-fx-font-weight:bold;");
        HBox topNotice = new HBox(12, scopeBanner, modelBadge);
        HBox.setHgrow(scopeBanner, Priority.ALWAYS);
        topNotice.setAlignment(Pos.CENTER_LEFT);

        runAsync(() -> {
            try {
                String st = api.getSusceptibilityModelStatus();
                boolean loaded = st.contains("\"model_loaded\":true") || st.contains("\"status\":\"loaded\"") || st.contains("\"is_loaded\":true");
                String dev = ApiClient.extractJsonString(st, "device");
                Platform.runLater(() -> {
                    modelBadge.setText(loaded ? "Multimodal Ready (" + (dev.isEmpty() ? "CPU" : dev) + ")" : "Multimodal: Not loaded");
                    modelBadge.setStyle(loaded
                            ? "-fx-background-color:#ECFDF5;-fx-border-color:#A7F3D0;-fx-border-radius:12;-fx-background-radius:12;-fx-padding:6 12;-fx-text-fill:#065F46;-fx-font-size:11px;-fx-font-weight:bold;"
                            : "-fx-background-color:#FEF3C7;-fx-border-color:#FDE68A;-fx-border-radius:12;-fx-background-radius:12;-fx-padding:6 12;-fx-text-fill:#92400E;-fx-font-size:11px;-fx-font-weight:bold;");
                });
            } catch (Exception ignored) {
                Platform.runLater(() -> modelBadge.setText("Multimodal: Offline"));
            }
        });

        VBox left = new VBox(10);
        left.setPrefWidth(340);
        left.setMinWidth(320);
        left.setMaxWidth(360);
        left.setStyle(CARD_STYLE);
        Label lTitle = new Label("Multimodal Input & Location");
        lTitle.setStyle("-fx-font-size: 14px; -fx-font-weight: bold; -fx-text-fill: #0D8A5E;");

        ToggleButton locTab = new ToggleButton("Location Search");
        ToggleButton uploadTab = new ToggleButton("Upload 6-Band");
        ToggleGroup modeGroup = new ToggleGroup();
        locTab.setToggleGroup(modeGroup);
        uploadTab.setToggleGroup(modeGroup);
        locTab.setSelected(true);
        locTab.setStyle(BTN_PRIMARY);
        uploadTab.setStyle(BTN_SECONDARY);
        HBox modeRow = new HBox(8, locTab, uploadTab);
        HBox.setHgrow(locTab, Priority.ALWAYS);
        HBox.setHgrow(uploadTab, Priority.ALWAYS);
        locTab.setMaxWidth(Double.MAX_VALUE);
        uploadTab.setMaxWidth(Double.MAX_VALUE);

        TextField locSearchF = new TextField("Cherrapunji, Meghalaya");
        Button findLocBtn = new Button("Find");
        findLocBtn.setStyle(BTN_SECONDARY);
        HBox locSearchRow = new HBox(6, locSearchF, findLocBtn);
        HBox.setHgrow(locSearchF, Priority.ALWAYS);

        TextField latF = new TextField("25.2702");
        TextField lonF = new TextField("91.7323");
        TextField radF = new TextField("2.0");
        TextField cloudF = new TextField("30");
        TextField sceneF = new TextField();
        sceneF.setPromptText("Auto-select clearest scene if blank");

        Label statusLbl = new Label("Search a location name or click the map, then click Analyze Baseline Susceptibility to retrieve Sentinel-2 + Copernicus DEM/Slope.");
        statusLbl.setWrapText(true);
        statusLbl.setStyle("-fx-text-fill: #475569; -fx-font-size: 12px;");

        Label kpiLevel = new Label("--");
        Label kpiScore = new Label("--");
        Label kpiTiles = new Label("--");
        HBox kpiRow = new HBox(10,
                makeKpiCard("Susceptibility Tier", kpiLevel, "#F97316", "Threshold 0.291"),
                makeKpiCard("Score (0–1)", kpiScore, "#0D8A5E", "Uncalibrated index"),
                makeKpiCard("Tiles Processed", kpiTiles, "#22C55E", "224x224 multimodal"));

        Canvas suscMapCanvas = new Canvas(560, 210);
        MapState suscMapState = new MapState();
        Node suscMapView = wrapInteractiveOsmMap(suscMapCanvas, suscMapState, 210, (pickedLat, pickedLon) -> {
            latF.setText(String.format(java.util.Locale.US, "%.4f", pickedLat));
            lonF.setText(String.format(java.util.Locale.US, "%.4f", pickedLon));
        });

        findLocBtn.setOnAction(e -> {
            String q = locSearchF.getText().trim();
            if (q.isEmpty()) return;
            runAsync(() -> {
                Platform.runLater(() -> statusLbl.setText("Geocoding '" + q + "'..."));
                String resp = api.geocodeLocation(q);
                List<String> results = ApiClient.splitJsonObjectsInArray(resp, "results");
                if (results.isEmpty()) {
                    Platform.runLater(() -> statusLbl.setText("No matching location found for '" + q + "'."));
                    return;
                }
                String first = results.get(0);
                String la = ApiClient.extractJsonNumber(first, "latitude");
                String lo = ApiClient.extractJsonNumber(first, "longitude");
                String disp = ApiClient.extractJsonString(first, "display_name");
                Platform.runLater(() -> {
                    latF.setText(la);
                    lonF.setText(lo);
                    try {
                        suscMapState.centerLat = Double.parseDouble(la);
                        suscMapState.centerLon = Double.parseDouble(lo);
                        suscMapState.selectedLat = suscMapState.centerLat;
                        suscMapState.selectedLon = suscMapState.centerLon;
                        suscMapState.selectedInfo = disp.isEmpty() ? q : disp;
                        drawMapCanvas(suscMapCanvas, suscMapState, lastHotspots);
                    } catch (Exception ignored) {}
                    statusLbl.setText("Selected: " + (disp.isEmpty() ? q : disp) + " (" + la + ", " + lo + ")");
                });
            });
        });

        ObservableList<String[]> tileRows = FXCollections.observableArrayList();
        TableView<String[]> tileTable = new TableView<>(tileRows);
        tileTable.setColumnResizePolicy(TableView.CONSTRAINED_RESIZE_POLICY);
        tileTable.setPrefHeight(175);
        TableColumn<String[], String> tc1 = new TableColumn<>("Tile (Row, Col)"); tc1.setCellValueFactory(d -> new SimpleStringProperty(d.getValue()[0]));
        TableColumn<String[], String> tc2 = new TableColumn<>("Score (0–1)"); tc2.setCellValueFactory(d -> new SimpleStringProperty(d.getValue()[1]));
        TableColumn<String[], String> tc3 = new TableColumn<>("Tier"); tc3.setCellValueFactory(d -> new SimpleStringProperty(d.getValue()[2]));
        TableColumn<String[], String> tc4 = new TableColumn<>("Susceptible?"); tc4.setCellValueFactory(d -> new SimpleStringProperty(d.getValue()[3]));
        tileTable.getColumns().addAll(tc1, tc2, tc3, tc4);

        Label detailLbl = new Label("Run baseline susceptibility analysis to view tile scores, CRS bounds, and model caveats.");
        detailLbl.setWrapText(true);
        detailLbl.setStyle("-fx-text-fill: #334155; -fx-font-size: 12.5px;");
        VBox detailBox = new VBox(6, detailLbl);
        detailBox.setStyle("-fx-background-color:#F8FAFC;-fx-border-color:#E2E8F0;-fx-border-radius:8;-fx-background-radius:8;-fx-padding:12;");

        Button runBtn = new Button("Analyze Baseline Susceptibility"); runBtn.setStyle(BTN_PRIMARY); runBtn.setMaxWidth(Double.MAX_VALUE);
        runBtn.setOnAction(e -> {
            runBtn.setDisable(true);
            Platform.runLater(() -> statusLbl.setText("Fetching Sentinel-2 + DEM/Slope & running multimodal model..."));
            runAsync(() -> {
                try {
                    String resp = api.analyzeSusceptibilityLocation(
                            Double.parseDouble(latF.getText().trim()), Double.parseDouble(lonF.getText().trim()),
                            Double.parseDouble(radF.getText().trim()), Double.parseDouble(cloudF.getText().trim()),
                            sceneF.getText().trim());
                    String aid = ApiClient.extractJsonString(resp, "analysis_id");
                    String lvl = ApiClient.extractJsonString(resp, "susceptibility_level");
                    String sc = ApiClient.extractJsonNumber(resp, "susceptibility_score");
                    String tcnt = ApiClient.extractJsonNumber(resp, "tile_count");
                    String crs = ApiClient.extractJsonString(resp, "crs");
                    String lim = ApiClient.extractJsonString(resp, "coverage_limitations");
                    List<String> tiles = ApiClient.splitJsonObjectsInArray(resp, "tile_scores");
                    Platform.runLater(() -> {
                        kpiLevel.setText(lvl.isEmpty() ? "--" : lvl);
                        kpiScore.setText(String.format("%.4f", Double.parseDouble(sc)));
                        kpiTiles.setText(tcnt);
                        tileRows.clear();
                        for (String t : tiles) {
                            tileRows.add(new String[]{
                                    "(" + ApiClient.extractJsonNumber(t, "row") + ", " + ApiClient.extractJsonNumber(t, "col") + ")",
                                    ApiClient.extractJsonNumber(t, "susceptibility_score"),
                                    ApiClient.extractJsonString(t, "susceptibility_level"),
                                    t.contains("\"is_susceptible\":true") ? "Yes" : "No"
                            });
                        }
                        detailLbl.setText(String.format("Analysis ID: %s | CRS: %s\nModel: vinukatashidu/landslide-detection-multimodal\nLimitation: %s", aid, crs, lim));
                        statusLbl.setText("Susceptibility analysis completed.");
                    });
                } finally {
                    Platform.runLater(() -> runBtn.setDisable(false));
                }
            });
        });

        final java.io.File[] chosenSuscFile = new java.io.File[1];
        Label chosenSuscLbl = new Label("No 6-band GeoTIFF (.tif) or NumPy (.npy) file selected.");
        chosenSuscLbl.setWrapText(true);
        chosenSuscLbl.setStyle("-fx-font-size:11.5px;-fx-text-fill:#475569;");
        Button pickSuscBtn = new Button("Choose 6-Band .tif / .npy");
        pickSuscBtn.setStyle(BTN_SECONDARY);
        pickSuscBtn.setMaxWidth(Double.MAX_VALUE);
        pickSuscBtn.setOnAction(e -> {
            javafx.stage.FileChooser fc = new javafx.stage.FileChooser();
            fc.setTitle("Select 6-Band Multimodal Patch");
            fc.getExtensionFilters().add(new javafx.stage.FileChooser.ExtensionFilter("Multimodal Patches", "*.tif", "*.tiff", "*.npy"));
            java.io.File f = fc.showOpenDialog(left.getScene().getWindow());
            if (f != null) {
                chosenSuscFile[0] = f;
                chosenSuscLbl.setText("Selected: " + f.getName());
            }
        });
        Button uploadSuscBtn = new Button("Upload & Analyze Patch");
        uploadSuscBtn.setStyle(BTN_PRIMARY);
        uploadSuscBtn.setMaxWidth(Double.MAX_VALUE);
        uploadSuscBtn.setOnAction(e -> {
            if (chosenSuscFile[0] == null) {
                statusLbl.setText("Select a 6-band .tif or .npy file first.");
                return;
            }
            uploadSuscBtn.setDisable(true);
            statusLbl.setText("Uploading " + chosenSuscFile[0].getName() + " & running multimodal model...");
            runAsync(() -> {
                try {
                    String resp = api.uploadFileMultipart("/susceptibility/analyze", "file", chosenSuscFile[0]);
                    String aid = ApiClient.extractJsonString(resp, "analysis_id");
                    String lvl = ApiClient.extractJsonString(resp, "susceptibility_level");
                    String sc = ApiClient.extractJsonNumber(resp, "susceptibility_score");
                    String tcnt = ApiClient.extractJsonNumber(resp, "tile_count");
                    Platform.runLater(() -> {
                        kpiLevel.setText(lvl.isEmpty() ? "--" : lvl);
                        kpiScore.setText(String.format("%.4f", Double.parseDouble(sc)));
                        kpiTiles.setText(tcnt);
                        detailLbl.setText("Analysis ID: " + aid + "\nFile: " + chosenSuscFile[0].getName() + "\nModel: vinukatashidu/landslide-detection-multimodal");
                        statusLbl.setText("Patch susceptibility analysis completed.");
                    });
                } finally {
                    Platform.runLater(() -> uploadSuscBtn.setDisable(false));
                }
            });
        });

        Label specsBox = new Label("Model & Data Specs:\nRepo: vinukatashidu/landslide-detection-multimodal\nInputs: Sentinel-2 L2A (B4, B3, B2, B8) + Copernicus GLO-30 DEM & Slope\nThreshold: 0.291 (Relative baseline score, not calibrated probability).");
        specsBox.setWrapText(true);
        specsBox.setStyle("-fx-background-color:#F8FAFC;-fx-border-color:#E2E8F0;-fx-border-radius:8;-fx-background-radius:8;-fx-padding:10;-fx-font-size:11px;-fx-text-fill:#475569;");

        VBox locBox = new VBox(8,
                new Label("Location Name (or click map):"), locSearchRow,
                new HBox(8, new VBox(4, new Label("Latitude:"), latF), new VBox(4, new Label("Longitude:"), lonF)),
                new HBox(8, new VBox(4, new Label("AOI Radius (km):"), radF), new VBox(4, new Label("Max Cloud (%):"), cloudF)),
                new Label("Sentinel-2 Scene ID (Optional):"), sceneF, runBtn);
        VBox uploadBox = new VBox(10,
                new Label("Upload 6-Channel Patch (.tif or .npy) [B4 Red, B3 Green, B2 Blue, B8 NIR, DEM, Slope]:") {{ setWrapText(true); }},
                pickSuscBtn, chosenSuscLbl, uploadSuscBtn);
        uploadBox.setVisible(false);
        uploadBox.setManaged(false);

        locTab.setOnAction(e -> {
            locTab.setSelected(true);
            locTab.setStyle(BTN_PRIMARY);
            uploadTab.setStyle(BTN_SECONDARY);
            locBox.setVisible(true); locBox.setManaged(true);
            uploadBox.setVisible(false); uploadBox.setManaged(false);
        });
        uploadTab.setOnAction(e -> {
            uploadTab.setSelected(true);
            uploadTab.setStyle(BTN_PRIMARY);
            locTab.setStyle(BTN_SECONDARY);
            locBox.setVisible(false); locBox.setManaged(false);
            uploadBox.setVisible(true); uploadBox.setManaged(true);
        });

        left.getChildren().addAll(lTitle, modeRow, locBox, uploadBox, specsBox, statusLbl);

        HBox legend = new HBox(12,
                new Label("● LOW (<0.15)") {{ setStyle("-fx-text-fill:#22C55E;-fx-font-weight:bold;"); }},
                new Label("● MODERATE (0.15–0.291)") {{ setStyle("-fx-text-fill:#EAB308;-fx-font-weight:bold;"); }},
                new Label("● HIGH (0.291–0.60)") {{ setStyle("-fx-text-fill:#F97316;-fx-font-weight:bold;"); }},
                new Label("● VERY HIGH (>=0.60)") {{ setStyle("-fx-text-fill:#EF4444;-fx-font-weight:bold;"); }});
        VBox right = new VBox(12,
                new Label("Susceptibility Map & Output") {{ setStyle("-fx-font-weight:bold;-fx-font-size:15px;-fx-text-fill:#0F172A;"); }},
                suscMapView, legend, kpiRow, tileTable, detailBox);
        right.setStyle(CARD_STYLE);
        HBox.setHgrow(right, Priority.ALWAYS);

        return new VBox(12, topNotice, new HBox(14, left, right));
    }

    // =========================================================
    // PHASE 3: DYNAMIC RISK ASSESSMENT (TWO-COLUMN LAYOUT)
    // =========================================================
    private Node buildDynamicRiskPage() {
        VBox left = new VBox(10);
        left.setPrefWidth(340);
        left.setMinWidth(320);
        left.setMaxWidth(360);
        left.setStyle(CARD_STYLE);
        Label lTitle = new Label("6-Factor Dynamic Risk Fusion");
        lTitle.setStyle("-fx-font-size: 14px; -fx-font-weight: bold; -fx-text-fill: #0D8A5E;");

        TextField latF = new TextField("25.2702");
        TextField lonF = new TextField("91.7323");
        TextField locF = new TextField("Cherrapunji, Meghalaya");
        TextField elevF = new TextField("1484");
        TextField slopeF = new TextField("28");

        Label statusLbl = new Label("Fuses Open-Meteo rainfall, soil moisture, terrain, susceptibility & satellite evidence.");
        statusLbl.setWrapText(true);
        statusLbl.setStyle("-fx-text-fill: #475569; -fx-font-size: 12px;");

        Label kpiCat = new Label("--");
        Label kpiScore = new Label("--");
        Label kpiComp = new Label("--");
        Label kpiSoil = new Label("--");
        HBox kpiRow = new HBox(10,
                makeKpiCard("Risk Category", kpiCat, "#EF4444", "Rule-derived index"),
                makeKpiCard("Risk Score", kpiScore, "#0D8A5E", "0–100 scale"),
                makeKpiCard("Completeness", kpiComp, "#22C55E", "Available factors"),
                makeKpiCard("Soil Moisture", kpiSoil, "#EAB308", "0–3cm m³/m³"));

        ObservableList<String[]> factorRows = FXCollections.observableArrayList();
        TableView<String[]> factorTable = new TableView<>(factorRows);
        factorTable.setColumnResizePolicy(TableView.CONSTRAINED_RESIZE_POLICY);
        factorTable.setPrefHeight(210);
        TableColumn<String[], String> fc1 = new TableColumn<>("Risk Factor"); fc1.setCellValueFactory(d -> new SimpleStringProperty(d.getValue()[0])); fc1.setPrefWidth(210);
        TableColumn<String[], String> fc2 = new TableColumn<>("Score (0–100)"); fc2.setCellValueFactory(d -> new SimpleStringProperty(d.getValue()[1])); fc2.setPrefWidth(120);
        TableColumn<String[], String> fc3 = new TableColumn<>("Target Wt"); fc3.setCellValueFactory(d -> new SimpleStringProperty(d.getValue()[2])); fc3.setPrefWidth(100);
        TableColumn<String[], String> fc4 = new TableColumn<>("Effective Wt"); fc4.setCellValueFactory(d -> new SimpleStringProperty(d.getValue()[3])); fc4.setPrefWidth(110);
        factorTable.getColumns().addAll(fc1, fc2, fc3, fc4);

        Label expLbl = new Label("Click 'Assess Dynamic Landslide Risk' to view factor scores, rainfall accumulations, and plain-language explanation.");
        expLbl.setWrapText(true);
        expLbl.setStyle("-fx-text-fill: #334155; -fx-font-size: 12.5px;");
        VBox expBox = new VBox(6, expLbl);
        expBox.setStyle("-fx-background-color:#F8FAFC;-fx-border-color:#E2E8F0;-fx-border-radius:8;-fx-background-radius:8;-fx-padding:12;");

        Button runBtn = new Button("Assess Dynamic Landslide Risk"); runBtn.setStyle(BTN_PRIMARY); runBtn.setMaxWidth(Double.MAX_VALUE);
        runBtn.setOnAction(e -> {
            runBtn.setDisable(true);
            Platform.runLater(() -> statusLbl.setText("Fetching live Open-Meteo weather & soil moisture..."));
            runAsync(() -> {
                try {
                    String resp = api.analyzeRisk(
                            Double.parseDouble(latF.getText().trim()), Double.parseDouble(lonF.getText().trim()),
                            locF.getText().trim(), Double.parseDouble(elevF.getText().trim()), Double.parseDouble(slopeF.getText().trim()));
                    String cat = ApiClient.extractJsonString(resp, "risk_category");
                    String sc = ApiClient.extractJsonNumber(resp, "risk_score");
                    String comp = ApiClient.extractJsonNumber(resp, "completeness_score");
                    String sm = ApiClient.extractJsonNumber(resp, "soil_moisture_m3_m3");
                    String explain = ApiClient.extractJsonString(resp, "explanation");

                    String[][] defs = {
                            {"baseline_susceptibility", "Baseline Susceptibility", "30%"},
                            {"observed_rainfall", "Observed Rainfall & AWI", "30%"},
                            {"forecast_rainfall", "Forecast Rainfall (24-72h)", "10%"},
                            {"terrain", "Terrain (Elevation/Slope)", "15%"},
                            {"soil_moisture", "Soil Moisture (0-3cm)", "5%"},
                            {"satellite_detection", "Satellite Detection (Prithvi)", "10%"}
                    };
                    List<String[]> parsed = new ArrayList<>();
                    for (String[] d : defs) {
                        String key = d[0];
                        var smM = java.util.regex.Pattern.compile("\"" + key + "\"\\s*:\\s*(null|-?\\d+(?:\\.\\d+)?)").matcher(resp);
                        String scoreVal = smM.find() ? smM.group(1) : "null";
                        var ewM = java.util.regex.Pattern.compile("\"factor_weights_effective\"[^}]*\"" + key + "\"\\s*:\\s*(\\d+(?:\\.\\d+)?)").matcher(resp);
                        String ewVal = ewM.find() ? String.format("%.1f%%", Double.parseDouble(ewM.group(1)) * 100.0) : "0.0% (Excluded)";
                        parsed.add(new String[]{d[1], "null".equals(scoreVal) ? "Missing" : scoreVal, d[2], ewVal});
                    }
                    Platform.runLater(() -> {
                        kpiCat.setText(cat);
                        kpiScore.setText(sc);
                        kpiComp.setText(String.format("%.0f%%", Double.parseDouble(comp) * 100.0));
                        kpiSoil.setText("0".equals(sm) ? "N/A" : sm);
                        factorRows.setAll(parsed);
                        expLbl.setText(explain);
                        statusLbl.setText("Dynamic risk assessment complete.");
                    });
                    refreshAllData();
                } finally {
                    Platform.runLater(() -> runBtn.setDisable(false));
                }
            });
        });

        left.getChildren().addAll(lTitle,
                new Label("Location Name:"), locF, new Label("Latitude:"), latF, new Label("Longitude:"), lonF,
                new Label("Elevation (m):"), elevF, new Label("Slope (deg):"), slopeF, runBtn, statusLbl);

        VBox right = new VBox(12,
                new Label("Dynamic Risk Score, 6-Factor Breakdown & Explanation") {{ setStyle("-fx-font-weight:bold;-fx-font-size:15px;-fx-text-fill:#0F172A;"); }},
                kpiRow, factorTable, expBox);
        right.setStyle(CARD_STYLE);
        HBox.setHgrow(right, Priority.ALWAYS);
        return new HBox(14, left, right);
    }

    // =========================================================
    // PHASE 5: EXPLAINABLE AI & TRENDS
    // =========================================================
    private Node buildXaiTrendsPage() {
        TextField locIdF = new TextField("loc_25.270_91.732");
        Button loadBtn = new Button("Load Location Trends"); loadBtn.setStyle(BTN_PRIMARY);
        Label msgLbl = new Label("Enter a Location ID to view timestamped risk scores, rainfall shifts, and history.");
        msgLbl.setStyle("-fx-text-fill:#475569;-fx-font-size:12px;");

        CategoryAxis rx = new CategoryAxis(); NumberAxis ry = new NumberAxis(0, 100, 25);
        LineChart<String, Number> scoreChart = new LineChart<>(rx, ry);
        scoreChart.setPrefHeight(220); scoreChart.setLegendVisible(false); scoreChart.setAnimated(false);

        ObservableList<String[]> tlRows = FXCollections.observableArrayList();
        TableView<String[]> tlTable = new TableView<>(tlRows);
        tlTable.setColumnResizePolicy(TableView.CONSTRAINED_RESIZE_POLICY);
        tlTable.setPrefHeight(230);
        TableColumn<String[], String> tc1 = new TableColumn<>("Timestamp (UTC)"); tc1.setCellValueFactory(d -> new SimpleStringProperty(d.getValue()[0])); tc1.setPrefWidth(170);
        TableColumn<String[], String> tc2 = new TableColumn<>("Category"); tc2.setCellValueFactory(d -> new SimpleStringProperty(d.getValue()[1])); tc2.setPrefWidth(100);
        TableColumn<String[], String> tc3 = new TableColumn<>("Risk Score"); tc3.setCellValueFactory(d -> new SimpleStringProperty(d.getValue()[2])); tc3.setPrefWidth(95);
        TableColumn<String[], String> tc4 = new TableColumn<>("24h Rain (mm)"); tc4.setCellValueFactory(d -> new SimpleStringProperty(d.getValue()[3])); tc4.setPrefWidth(115);
        TableColumn<String[], String> tc5 = new TableColumn<>("Fcst 24h (mm)"); tc5.setCellValueFactory(d -> new SimpleStringProperty(d.getValue()[4])); tc5.setPrefWidth(115);
        TableColumn<String[], String> tc6 = new TableColumn<>("Completeness"); tc6.setCellValueFactory(d -> new SimpleStringProperty(d.getValue()[5])); tc6.setPrefWidth(105);
        tlTable.getColumns().addAll(tc1, tc2, tc3, tc4, tc5, tc6);

        loadBtn.setOnAction(e -> runAsync(() -> {
            String resp = api.getRiskTrends(locIdF.getText().trim());
            String msg = ApiClient.extractJsonString(resp, "message");
            List<String> pts = ApiClient.splitJsonObjectsInArray(resp, "timeline");
            Platform.runLater(() -> {
                msgLbl.setText(msg);
                scoreChart.getData().clear();
                tlRows.clear();
                XYChart.Series<String, Number> s = new XYChart.Series<>();
                for (int i = 0; i < pts.size(); i++) {
                    String p = pts.get(i);
                    String ts = ApiClient.extractJsonString(p, "assessment_time");
                    String cat = ApiClient.extractJsonString(p, "risk_category");
                    String sc = ApiClient.extractJsonNumber(p, "risk_score");
                    String r24 = p.contains("\"rainfall_24h_mm\":null") ? "N/A" : ApiClient.extractJsonNumber(p, "rainfall_24h_mm");
                    String f24 = p.contains("\"forecast_24h_mm\":null") ? "N/A" : ApiClient.extractJsonNumber(p, "forecast_24h_mm");
                    String comp = String.format("%.0f%%", Double.parseDouble(ApiClient.extractJsonNumber(p, "completeness_score")) * 100.0);
                    String shortT = ts.length() >= 16 ? ts.substring(5, 10) + " " + ts.substring(11, 16) : "T" + (i + 1);
                    if (i >= Math.max(0, pts.size() - 12)) {
                        s.getData().add(new XYChart.Data<>(shortT, Double.parseDouble(sc)));
                    }
                    tlRows.add(new String[]{ts.length() >= 19 ? ts.substring(0, 19) + "Z" : ts, cat, sc, r24, f24, comp});
                }
                scoreChart.getData().add(s);
            });
        }));

        VBox card = new VBox(12,
                new Label("Explainable AI & Historical Risk Trends") {{ setStyle("-fx-font-size:15px;-fx-font-weight:bold;-fx-text-fill:#0D8A5E;"); }},
                new HBox(10, new Label("Location ID:"), locIdF, loadBtn) {{ setAlignment(Pos.CENTER_LEFT); }},
                msgLbl, scoreChart, tlTable);
        card.setStyle(CARD_STYLE);
        return card;
    }

    // =========================================================
    // PAGE 2: RISK MONITORING / GIS MAP
    // =========================================================
    private Node buildRiskMonitoringPage() {
        VBox card = new VBox(12);
        card.setStyle(CARD_STYLE);
        Label t = new Label("Risk, GIS, Satellite & Susceptibility Console (GeoSense)");
        t.setStyle("-fx-font-size: 15px; -fx-font-weight: bold;");

        TextField latF = new TextField("25.2702"); latF.setPrefWidth(95);
        TextField lonF = new TextField("91.7323"); lonF.setPrefWidth(95);
        TextField locF = new TextField("Cherrapunji, Meghalaya"); locF.setPrefWidth(180);
        TextField elevF = new TextField("1484"); elevF.setPrefWidth(75);
        TextField slopeF = new TextField("28"); slopeF.setPrefWidth(65);
        TextArea phaseOutput = new TextArea("Click an action below to query live Sentinel-2 scenes, Susceptibility status, or Open-Meteo Risk.");
        phaseOutput.setEditable(false); phaseOutput.setWrapText(true); phaseOutput.setPrefHeight(130);

        Button runRiskBtn = new Button("Analyze Risk"); runRiskBtn.setStyle(BTN_PRIMARY);
        runRiskBtn.setOnAction(e -> runAsync(() -> {
            String resp = api.analyzeRisk(
                    Double.parseDouble(latF.getText().trim()),
                    Double.parseDouble(lonF.getText().trim()),
                    locF.getText().trim(),
                    Double.parseDouble(elevF.getText().trim()),
                    Double.parseDouble(slopeF.getText().trim())
            );
            String cat = ApiClient.extractJsonString(resp, "risk_category");
            String sc = ApiClient.extractJsonNumber(resp, "risk_score");
            String exp = ApiClient.extractJsonString(resp, "explanation");
            Platform.runLater(() -> phaseOutput.setText("Result: " + cat + " (" + sc + "/100)\n" + exp));
            refreshAllData();
        }));

        Button satBtn = new Button("Search Sentinel-2 Scenes"); satBtn.setStyle(BTN_SECONDARY);
        satBtn.setOnAction(e -> runAsync(() -> {
            String resp = api.searchSatelliteScenes(
                    Double.parseDouble(latF.getText().trim()),
                    Double.parseDouble(lonF.getText().trim()),
                    2.0, 30.0
            );
            Platform.runLater(() -> phaseOutput.setText("Sentinel-2 L2A Search:\n" + resp.substring(0, Math.min(resp.length(), 900))));
        }));

        Button suscBtn = new Button("Model Info"); suscBtn.setStyle(BTN_SECONDARY);
        suscBtn.setOnAction(e -> runAsync(() -> {
            String resp = api.getSusceptibilityInfo();
            Platform.runLater(() -> phaseOutput.setText("Multimodal Susceptibility:\n" + resp.substring(0, Math.min(resp.length(), 900))));
        }));

        Button refreshMap = new Button("Refresh GIS Hotspots"); refreshMap.setStyle(BTN_SECONDARY);
        refreshMap.setOnAction(e -> runAsync(this::refreshAllData));

        HBox inputs = new HBox(8, new Label("Lat:"), latF, new Label("Lon:"), lonF, new Label("Location:"), locF, new Label("Elev(m):"), elevF, new Label("Slope(°):"), slopeF);
        inputs.setAlignment(Pos.CENTER_LEFT);
        HBox actions = new HBox(10, runRiskBtn, satBtn, suscBtn, refreshMap);
        Node monitorMapView = wrapInteractiveOsmMap(monitorMapCanvas, monitorMapState, 320, (pickedLat, pickedLon) -> {
            latF.setText(String.format(java.util.Locale.US, "%.4f", pickedLat));
            lonF.setText(String.format(java.util.Locale.US, "%.4f", pickedLon));
        });
        card.getChildren().addAll(t, inputs, actions, phaseOutput, monitorMapView);
        return card;
    }

    // =========================================================
    // PAGE 3: PREDICTION & ANALYSIS (XAI + AI AGENT)
    // =========================================================
    private Node buildPredictionPage() {
        VBox card = new VBox(12);
        card.setStyle(CARD_STYLE);
        Label t = new Label("Explainable AI & Decision-Support Agent");
        t.setStyle("-fx-font-size: 15px; -fx-font-weight: bold;");

        agentChatArea.setEditable(false);
        agentChatArea.setPrefHeight(360);
        agentChatArea.setText("GeoSense Decision-Support Agent ready.\nAsk about risk explanations, rainfall, hotspots, or verified resources.\n");

        TextField input = new TextField();
        input.setPromptText("Ask e.g. 'Why is Shillong at its current risk level?'");
        HBox.setHgrow(input, Priority.ALWAYS);
        Button send = new Button("Ask Agent");
        send.setStyle(BTN_PRIMARY);
        send.setOnAction(e -> {
            String q = input.getText().trim();
            if (q.isEmpty()) return;
            input.clear();
            agentChatArea.appendText("\nAuthority: " + q + "\n");
            runAsync(() -> {
                String resp = api.askAgent(q);
                String reply = ApiClient.extractJsonString(resp, "reply");
                Platform.runLater(() -> agentChatArea.appendText("GeoSense Agent: " + reply + "\n"));
            });
        });

        card.getChildren().addAll(t, agentChatArea, new HBox(10, input, send));
        return card;
    }

    // =========================================================
    // PAGE 4: INCIDENT MANAGEMENT
    // =========================================================
    private Node buildIncidentsPage() {
        TableView<IncidentRow> table = new TableView<>(incidentRows);
        table.setPrefHeight(420);
        TableColumn<IncidentRow, String> c1 = new TableColumn<>("ID"); c1.setCellValueFactory(d -> d.getValue().id);
        TableColumn<IncidentRow, String> c2 = new TableColumn<>("Category"); c2.setCellValueFactory(d -> d.getValue().category);
        TableColumn<IncidentRow, String> c3 = new TableColumn<>("State"); c3.setCellValueFactory(d -> d.getValue().state);
        TableColumn<IncidentRow, String> c4 = new TableColumn<>("Verification"); c4.setCellValueFactory(d -> d.getValue().status);
        TableColumn<IncidentRow, String> c5 = new TableColumn<>("Description"); c5.setCellValueFactory(d -> d.getValue().description); c5.setPrefWidth(420);
        table.getColumns().addAll(c1, c2, c3, c4, c5);

        Button verifyBtn = new Button("Verify incident"); verifyBtn.setStyle(BTN_PRIMARY);
        Button rejectBtn = new Button("Reject report"); rejectBtn.setStyle(BTN_DANGER);
        verifyBtn.setOnAction(e -> {
            IncidentRow sel = table.getSelectionModel().getSelectedItem();
            if (sel != null) runAsync(() -> { api.verifyIncident(sel.id.get(), "VERIFIED", "Verified in Authority Command Center"); refreshAllData(); });
        });
        rejectBtn.setOnAction(e -> {
            IncidentRow sel = table.getSelectionModel().getSelectedItem();
            if (sel != null) runAsync(() -> { api.verifyIncident(sel.id.get(), "REJECTED", "Rejected in Authority Command Center"); refreshAllData(); });
        });

        VBox card = new VBox(12, new HBox(10, verifyBtn, rejectBtn), table);
        card.setStyle(CARD_STYLE);
        return card;
    }

    // =========================================================
    // PAGE 5: FIELD OPERATIONS
    // =========================================================
    private Node buildFieldOpsPage() {
        TableView<InspectionRow> table = new TableView<>(inspectionRows);
        table.setPrefHeight(440);
        TableColumn<InspectionRow, String> c1 = new TableColumn<>("Inspection ID"); c1.setCellValueFactory(d -> d.getValue().id);
        TableColumn<InspectionRow, String> c2 = new TableColumn<>("Officer"); c2.setCellValueFactory(d -> d.getValue().officerId);
        TableColumn<InspectionRow, String> c3 = new TableColumn<>("State"); c3.setCellValueFactory(d -> d.getValue().state);
        TableColumn<InspectionRow, String> c4 = new TableColumn<>("Status"); c4.setCellValueFactory(d -> d.getValue().status);
        TableColumn<InspectionRow, String> c5 = new TableColumn<>("Observations"); c5.setCellValueFactory(d -> d.getValue().observations); c5.setPrefWidth(420);
        table.getColumns().addAll(c1, c2, c3, c4, c5);

        VBox card = new VBox(12, new Label("Field inspections & assignments") {{ setStyle("-fx-font-weight:bold; -fx-font-size:15px;"); }}, table);
        card.setStyle(CARD_STYLE);
        return card;
    }

    // =========================================================
    // PAGE 6: RESOURCES & SHELTER (COMPLETE ADMIN MANAGEMENT)
    // =========================================================
    private Node buildResourcesPage() {
        FilteredList<ResourceRow> filtered = new FilteredList<>(resourceRows, r -> true);

        TextField searchField = new TextField();
        searchField.setPromptText("Search by name, ID, state, or district...");
        HBox.setHgrow(searchField, Priority.ALWAYS);

        ComboBox<String> typeFilter = new ComboBox<>(FXCollections.observableArrayList(
                "ALL", "SHELTER", "HOSPITAL", "HEALTH_CENTRE", "AMBULANCE",
                "RESCUE_TEAM", "FIRE_STATION", "POLICE_STATION", "RELIEF_CENTRE", "HEAVY_EQUIPMENT"
        ));
        typeFilter.setValue("ALL");

        ComboBox<String> verFilter = new ComboBox<>(FXCollections.observableArrayList("ALL", "PENDING", "VERIFIED", "REJECTED"));
        verFilter.setValue("ALL");

        ComboBox<String> availFilter = new ComboBox<>(FXCollections.observableArrayList("ALL", "AVAILABLE", "LIMITED", "FULL", "UNAVAILABLE", "UNKNOWN"));
        availFilter.setValue("ALL");

        Runnable applyFilters = () -> {
            String q = searchField.getText() == null ? "" : searchField.getText().trim().toLowerCase();
            String tf = typeFilter.getValue();
            String vf = verFilter.getValue();
            String af = availFilter.getValue();
            filtered.setPredicate(r -> {
                if (!"ALL".equals(tf) && !tf.equalsIgnoreCase(r.type.get())) return false;
                if (!"ALL".equals(vf) && !vf.equalsIgnoreCase(r.verification.get())) return false;
                if (!"ALL".equals(af) && !af.equalsIgnoreCase(r.availability.get())) return false;
                if (!q.isEmpty()) {
                    String hay = (r.id.get() + " " + r.name.get() + " " + r.state.get() + " " + r.district.get()).toLowerCase();
                    return hay.contains(q);
                }
                return true;
            });
        };
        searchField.textProperty().addListener((o, ov, nv) -> applyFilters.run());
        typeFilter.setOnAction(e -> applyFilters.run());
        verFilter.setOnAction(e -> applyFilters.run());
        availFilter.setOnAction(e -> applyFilters.run());

        Button clearFiltersBtn = new Button("Clear Filters");
        clearFiltersBtn.setStyle(BTN_SECONDARY);
        clearFiltersBtn.setOnAction(e -> {
            searchField.clear();
            typeFilter.setValue("ALL");
            verFilter.setValue("ALL");
            availFilter.setValue("ALL");
            applyFilters.run();
        });

        TableView<ResourceRow> table = new TableView<>(filtered);
        table.setPrefHeight(320);
        TableColumn<ResourceRow, String> c1 = new TableColumn<>("ID"); c1.setCellValueFactory(d -> d.getValue().id); c1.setPrefWidth(105);
        TableColumn<ResourceRow, String> c2 = new TableColumn<>("Facility Name"); c2.setCellValueFactory(d -> d.getValue().name); c2.setPrefWidth(190);
        TableColumn<ResourceRow, String> c3 = new TableColumn<>("Type"); c3.setCellValueFactory(d -> d.getValue().type); c3.setPrefWidth(105);
        TableColumn<ResourceRow, String> c4 = new TableColumn<>("State / District"); c4.setCellValueFactory(d -> new SimpleStringProperty(d.getValue().state.get() + (d.getValue().district.get().isEmpty() ? "" : " · " + d.getValue().district.get()))); c4.setPrefWidth(140);
        TableColumn<ResourceRow, String> c5 = new TableColumn<>("Cap / Occ"); c5.setCellValueFactory(d -> new SimpleStringProperty((d.getValue().capacity.get().isEmpty() ? "—" : d.getValue().capacity.get()) + " / " + (d.getValue().occupancy.get().isEmpty() ? "—" : d.getValue().occupancy.get()))); c5.setPrefWidth(80);
        TableColumn<ResourceRow, String> c6 = new TableColumn<>("Verification"); c6.setCellValueFactory(d -> d.getValue().verification); c6.setPrefWidth(95);
        TableColumn<ResourceRow, String> c7 = new TableColumn<>("Operational"); c7.setCellValueFactory(d -> d.getValue().operational); c7.setPrefWidth(110);
        TableColumn<ResourceRow, String> c8 = new TableColumn<>("Availability"); c8.setCellValueFactory(d -> d.getValue().availability); c8.setPrefWidth(95);
        table.getColumns().addAll(c1, c2, c3, c4, c5, c6, c7, c8);

        TextArea detailsArea = new TextArea("Select a resource row to view full coordinates, contact info, source, and audit history.");
        detailsArea.setEditable(false);
        detailsArea.setWrapText(true);
        detailsArea.setPrefHeight(125);

        table.getSelectionModel().selectedItemProperty().addListener((o, ov, sel) -> {
            if (sel == null) return;
            detailsArea.setText(String.format(
                    "ID: %s | Name: %s (%s)\nLocation: %s, %s | Address: %s | Coords: %s, %s\n" +
                    "Contact: %s | Capacity: %s | Occupancy: %s\nStatus: Verification=%s, Operational=%s, Availability=%s\nSource: %s | Updated: %s",
                    sel.id.get(), sel.name.get(), sel.type.get(),
                    sel.state.get(), sel.district.get(), sel.address.get(), sel.latitude.get(), sel.longitude.get(),
                    sel.contact.get(), sel.capacity.get(), sel.occupancy.get(),
                    sel.verification.get(), sel.operational.get(), sel.availability.get(),
                    sel.source.get(), sel.updatedAt.get()
            ));
            runAsync(() -> {
                String hist = api.getResourceHistory(sel.id.get());
                Platform.runLater(() -> detailsArea.appendText("\n\nAudit History:\n" + hist.substring(0, Math.min(hist.length(), 450))));
            });
        });

        Button createBtn = new Button("+ Create Resource / Add Shelter");
        createBtn.setStyle(BTN_PRIMARY);
        createBtn.setOnAction(e -> showResourceModal(null));

        Button editBtn = new Button("Edit Details");
        editBtn.setStyle(BTN_SECONDARY);
        editBtn.setOnAction(e -> {
            ResourceRow sel = table.getSelectionModel().getSelectedItem();
            if (sel != null) showResourceModal(sel);
        });

        Button availBtn = new Button("Update Status / Capacity");
        availBtn.setStyle(BTN_SECONDARY);
        availBtn.setOnAction(e -> {
            ResourceRow sel = table.getSelectionModel().getSelectedItem();
            if (sel != null) showAvailabilityModal(sel);
        });

        Button verBtn = new Button("Verify");
        verBtn.setStyle(BTN_PRIMARY);
        verBtn.setOnAction(e -> {
            ResourceRow sel = table.getSelectionModel().getSelectedItem();
            if (sel != null) runAsync(() -> { api.verifyResource(sel.id.get(), "VERIFIED", "Verified by Authority"); refreshAllData(); });
        });

        Button rejBtn = new Button("Reject");
        rejBtn.setStyle(BTN_DANGER);
        rejBtn.setOnAction(e -> {
            ResourceRow sel = table.getSelectionModel().getSelectedItem();
            if (sel == null) return;
            TextInputDialog dlg = new TextInputDialog("Failed verification check");
            dlg.setTitle("Reject Resource");
            dlg.setHeaderText("Reject " + sel.name.get() + "?");
            dlg.setContentText("Reason:");
            dlg.showAndWait().ifPresent(reason -> runAsync(() -> {
                api.verifyResource(sel.id.get(), "REJECTED", reason);
                refreshAllData();
            }));
        });

        Button delBtn = new Button("Delete");
        delBtn.setStyle(BTN_DANGER);
        delBtn.setOnAction(e -> {
            ResourceRow sel = table.getSelectionModel().getSelectedItem();
            if (sel == null) return;
            Alert confirm = new Alert(Alert.AlertType.CONFIRMATION, "Permanently delete '" + sel.name.get() + "'?", ButtonType.OK, ButtonType.CANCEL);
            confirm.showAndWait().ifPresent(bt -> {
                if (bt == ButtonType.OK) runAsync(() -> { api.deleteResource(sel.id.get()); refreshAllData(); });
            });
        });

        Button osmBtn = new Button("Import OSM Candidates");
        osmBtn.setStyle(BTN_SECONDARY);
        osmBtn.setOnAction(e -> runAsync(() -> {
            String resp = api.importOsmResources(25.5788, 91.8933, 10.0);
            String imp = ApiClient.extractJsonNumber(resp, "imported_count");
            String skip = ApiClient.extractJsonNumber(resp, "skipped_count");
            String src = ApiClient.extractJsonString(resp, "source");
            String msg = ApiClient.extractJsonString(resp, "message");
            String summary = "OSM Import Result\n"
                    + "Source: " + (src.isEmpty() ? "OpenStreetMap Overpass" : src) + "\n"
                    + "Imported: " + imp + "  |  Skipped (duplicates): " + skip + "\n"
                    + (msg.isEmpty() ? "" : "Details: " + msg);
            Platform.runLater(() -> detailsArea.setText(summary));
            refreshAllData();
        }));

        Button prioBtn = new Button("Response Priority Check");
        prioBtn.setStyle(BTN_SECONDARY);
        prioBtn.setOnAction(e -> {
            ResourceRow sel = table.getSelectionModel().getSelectedItem();
            double la = (sel != null && !sel.latitude.get().isEmpty()) ? Double.parseDouble(sel.latitude.get()) : 25.2702;
            double lo = (sel != null && !sel.longitude.get().isEmpty()) ? Double.parseDouble(sel.longitude.get()) : 91.7323;
            runAsync(() -> {
                String resp = api.getResponsePriority(la, lo, 10.0);
                String lvl = ApiClient.extractJsonString(resp, "priority_level");
                String sc = ApiClient.extractJsonNumber(resp, "priority_score");
                String riskCat = ApiClient.extractJsonString(resp, "risk_category");
                String resSummary = "Response Prioritisation (" + String.format("%.4f, %.4f", la, lo) + ")\n"
                        + "Priority Level: " + (lvl.isEmpty() ? "--" : lvl)
                        + "  |  Priority Score: " + sc
                        + (riskCat.isEmpty() ? "" : "  |  Risk Category: " + riskCat);
                Platform.runLater(() -> detailsArea.setText(resSummary));
            });
        });

        HBox actionBar = new HBox(8, createBtn, editBtn, availBtn, verBtn, rejBtn, delBtn, osmBtn, prioBtn);
        HBox filterBar = new HBox(8, searchField, typeFilter, verFilter, availFilter, clearFiltersBtn);
        VBox card = new VBox(10,
                new Label("Emergency Resources & Shelters Administration") {{ setStyle("-fx-font-size:15px;-fx-font-weight:bold;"); }},
                actionBar, filterBar, table, detailsArea);
        card.setStyle(CARD_STYLE);
        return card;
    }

    private void showResourceModal(ResourceRow existing) {
        Dialog<ButtonType> dlg = new Dialog<>();
        dlg.setTitle(existing == null ? "Create Resource / Add Shelter" : "Edit Resource: " + existing.name.get());
        dlg.getDialogPane().getButtonTypes().addAll(ButtonType.OK, ButtonType.CANCEL);

        GridPane g = new GridPane();
        g.setHgap(10); g.setVgap(8); g.setPadding(new Insets(12));

        TextField nameF = new TextField(existing == null ? "" : existing.name.get());
        ComboBox<String> typeF = new ComboBox<>(FXCollections.observableArrayList(
                "SHELTER", "HOSPITAL", "HEALTH_CENTRE", "AMBULANCE",
                "RESCUE_TEAM", "FIRE_STATION", "POLICE_STATION", "RELIEF_CENTRE", "HEAVY_EQUIPMENT"
        ));
        typeF.setValue(existing == null ? "SHELTER" : existing.type.get());
        TextField descF = new TextField(existing == null ? "" : existing.description.get());
        TextField addrF = new TextField(existing == null ? "" : existing.address.get());
        TextField stateF = new TextField(existing == null ? "Meghalaya" : existing.state.get());
        TextField distF = new TextField(existing == null ? "East Khasi Hills" : existing.district.get());
        TextField latF = new TextField(existing == null ? "25.5788" : existing.latitude.get());
        TextField lonF = new TextField(existing == null ? "91.8933" : existing.longitude.get());
        TextField phoneF = new TextField(existing == null ? "" : existing.contact.get());
        CheckBox pubCb = new CheckBox("Public Contact"); pubCb.setSelected(true);
        TextField capF = new TextField(existing == null ? "" : existing.capacity.get());
        TextField occF = new TextField(existing == null ? "" : existing.occupancy.get());

        g.addRow(0, new Label("Facility Name *:"), nameF, new Label("Type *:"), typeF);
        g.addRow(1, new Label("State:"), stateF, new Label("District:"), distF);
        g.addRow(2, new Label("Address:"), addrF, new Label("Description:"), descF);
        g.addRow(3, new Label("Latitude *:"), latF, new Label("Longitude *:"), lonF);
        g.addRow(4, new Label("Contact Phone:"), phoneF, new Label("Visibility:"), pubCb);
        g.addRow(5, new Label("Capacity:"), capF, new Label("Current Occupancy:"), occF);
        dlg.getDialogPane().setContent(g);

        dlg.showAndWait().ifPresent(bt -> {
            if (bt != ButtonType.OK) return;
            try {
                String n = nameF.getText().trim();
                if (n.length() < 2) throw new IllegalArgumentException("Facility name must be at least 2 characters.");
                double la = Double.parseDouble(latF.getText().trim());
                double lo = Double.parseDouble(lonF.getText().trim());
                if (la < -90 || la > 90 || lo < -180 || lo > 180) throw new IllegalArgumentException("Latitude/Longitude out of bounds.");
                Integer cap = capF.getText().isBlank() ? null : Integer.parseInt(capF.getText().trim());
                Integer occ = occF.getText().isBlank() ? null : Integer.parseInt(occF.getText().trim());
                if (cap != null && occ != null && occ > cap) throw new IllegalArgumentException("Occupancy cannot exceed capacity.");

                runAsync(() -> {
                    if (existing == null) {
                        api.createResourceFull(n, typeF.getValue(), descF.getText().trim(), addrF.getText().trim(),
                                stateF.getText().trim(), distF.getText().trim(), la, lo, phoneF.getText().trim(),
                                pubCb.isSelected(), cap, occ);
                    } else {
                        api.updateResource(existing.id.get(), n, typeF.getValue(), descF.getText().trim(), addrF.getText().trim(),
                                stateF.getText().trim(), distF.getText().trim(), la, lo, phoneF.getText().trim(),
                                pubCb.isSelected(), cap, occ);
                    }
                    refreshAllData();
                });
            } catch (Exception ex) {
                new Alert(Alert.AlertType.ERROR, "Validation Error: " + ex.getMessage()).showAndWait();
            }
        });
    }

    private void showAvailabilityModal(ResourceRow sel) {
        Dialog<ButtonType> dlg = new Dialog<>();
        dlg.setTitle("Update Operational & Availability: " + sel.name.get());
        dlg.getDialogPane().getButtonTypes().addAll(ButtonType.OK, ButtonType.CANCEL);

        GridPane g = new GridPane();
        g.setHgap(10); g.setVgap(8); g.setPadding(new Insets(12));
        ComboBox<String> opF = new ComboBox<>(FXCollections.observableArrayList("OPERATIONAL", "TEMPORARILY_UNAVAILABLE", "CLOSED", "UNKNOWN"));
        opF.setValue(sel.operational.get().isEmpty() ? "OPERATIONAL" : sel.operational.get());
        ComboBox<String> avF = new ComboBox<>(FXCollections.observableArrayList("AVAILABLE", "LIMITED", "FULL", "UNAVAILABLE", "UNKNOWN"));
        avF.setValue(sel.availability.get().isEmpty() ? "AVAILABLE" : sel.availability.get());
        TextField capF = new TextField(sel.capacity.get());
        TextField occF = new TextField(sel.occupancy.get());
        TextField noteF = new TextField("Updated by Authority");
        g.addRow(0, new Label("Operational:"), opF, new Label("Availability:"), avF);
        g.addRow(1, new Label("Capacity:"), capF, new Label("Occupancy:"), occF);
        g.addRow(2, new Label("Notes:"), noteF);
        dlg.getDialogPane().setContent(g);

        dlg.showAndWait().ifPresent(bt -> {
            if (bt != ButtonType.OK) return;
            try {
                Integer cap = capF.getText().isBlank() ? null : Integer.parseInt(capF.getText().trim());
                Integer occ = occF.getText().isBlank() ? null : Integer.parseInt(occF.getText().trim());
                if (cap != null && occ != null && occ > cap) throw new IllegalArgumentException("Occupancy cannot exceed capacity.");
                runAsync(() -> {
                    api.updateResourceAvailability(sel.id.get(), opF.getValue(), avF.getValue(), cap, occ, noteF.getText().trim());
                    refreshAllData();
                });
            } catch (Exception ex) {
                new Alert(Alert.AlertType.ERROR, "Validation Error: " + ex.getMessage()).showAndWait();
            }
        });
    }

    // =========================================================
    // PAGE 7: ALERTS & COMMUNICATION (EMAIL + FCM ONLY — NO SMS)
    // =========================================================
    private Node buildAlertsPage() {
        TableView<AlertRow> table = new TableView<>(alertRows);
        table.setPrefHeight(280);
        TableColumn<AlertRow, String> c1 = new TableColumn<>("Alert ID"); c1.setCellValueFactory(d -> d.getValue().id);
        TableColumn<AlertRow, String> c2 = new TableColumn<>("Severity"); c2.setCellValueFactory(d -> d.getValue().severity);
        TableColumn<AlertRow, String> c3 = new TableColumn<>("Headline"); c3.setCellValueFactory(d -> d.getValue().title); c3.setPrefWidth(280);
        TableColumn<AlertRow, String> c4 = new TableColumn<>("State"); c4.setCellValueFactory(d -> d.getValue().state);
        TableColumn<AlertRow, String> c5 = new TableColumn<>("Approval"); c5.setCellValueFactory(d -> d.getValue().status);
        table.getColumns().addAll(c1, c2, c3, c4, c5);

        Button manualBtn = new Button("+ Send Location Notification"); manualBtn.setStyle(BTN_PRIMARY);
        Button appBtn = new Button("Approve"); appBtn.setStyle(BTN_SECONDARY);
        Button pubBtn = new Button("Publish (Email + FCM Push)"); pubBtn.setStyle(BTN_PRIMARY);
        Button rejBtn = new Button("Reject"); rejBtn.setStyle(BTN_DANGER);
        Button delBtn = new Button("Delivery tracking"); delBtn.setStyle(BTN_SECONDARY);

        manualBtn.setOnAction(e -> showManualAlertDialog());
        appBtn.setOnAction(e -> { AlertRow s = table.getSelectionModel().getSelectedItem(); if (s != null) runAsync(() -> { api.approveAlert(s.id.get(), "Approved"); refreshAllData(); }); });
        pubBtn.setOnAction(e -> { AlertRow s = table.getSelectionModel().getSelectedItem(); if (s != null) runAsync(() -> { api.publishAlert(s.id.get(), "Published via Authority Command"); refreshAllData(); }); });
        rejBtn.setOnAction(e -> { AlertRow s = table.getSelectionModel().getSelectedItem(); if (s != null) runAsync(() -> { api.rejectAlert(s.id.get(), "Rejected"); refreshAllData(); }); });
        delBtn.setOnAction(e -> {
            AlertRow s = table.getSelectionModel().getSelectedItem();
            if (s != null) runAsync(() -> {
                String d = api.getAlertDeliveries(s.id.get());
                List<String> items = ApiClient.splitJsonObjectsInArray(d, "deliveries");
                StringBuilder sb = new StringBuilder();
                sb.append("Delivery Tracking for Alert ").append(s.id.get()).append(" (").append(items.size()).append(" records)\n");
                if (items.isEmpty()) {
                    sb.append("No delivery attempts recorded yet for this alert.");
                } else {
                    for (String item : items) {
                        String ch = ApiClient.extractJsonString(item, "channel");
                        String st = ApiClient.extractJsonString(item, "delivery_status");
                        if (st.isEmpty()) st = ApiClient.extractJsonString(item, "status");
                        String rec = ApiClient.extractJsonString(item, "recipient_user_id");
                        if (rec.isEmpty()) rec = ApiClient.extractJsonString(item, "recipient");
                        String ts = ApiClient.extractJsonString(item, "sent_at");
                        if (ts.isEmpty()) ts = ApiClient.extractJsonString(item, "created_at");
                        String err = ApiClient.extractJsonString(item, "error_message");
                        sb.append("• [").append(ch.isEmpty() ? "--" : ch).append("] ")
                          .append(st.isEmpty() ? "--" : st)
                          .append(rec.isEmpty() ? "" : " -> " + rec)
                          .append(ts.isEmpty() ? "" : " (" + ts + ")")
                          .append(err.isEmpty() ? "" : " — " + err)
                          .append("\n");
                    }
                }
                Platform.runLater(() -> deliveryTrackArea.setText(sb.toString().trim()));
            });
        });

        deliveryTrackArea.setEditable(false);
        deliveryTrackArea.setPrefHeight(160);
        deliveryTrackArea.setText("Distribution Channels: Email (SMTP) & Firebase Push (FCM). Select an alert to inspect delivery logs.");

        VBox card = new VBox(12, channelStatusLabel, new HBox(10, manualBtn, appBtn, pubBtn, rejBtn, delBtn), table, deliveryTrackArea);
        card.setStyle(CARD_STYLE);
        return card;
    }

    private void showManualAlertDialog() {
        Dialog<ButtonType> dlg = new Dialog<>();
        dlg.setTitle("Send Manual Location Notification");
        dlg.setHeaderText("Compose an official location-targeted advisory (with Email & FCM Push)");

        ComboBox<String> presetBox = new ComboBox<>();
        presetBox.getItems().addAll(
                "Cherrapunji (Sohra) — Meghalaya",
                "Shillong — Meghalaya",
                "Mawsynram — Meghalaya",
                "Nongstoin — West Khasi Hills, Meghalaya",
                "Gangtok — Sikkim",
                "Aizawl — Mizoram",
                "Kohima — Nagaland",
                "Guwahati — Assam",
                "Custom Location"
        );
        presetBox.setValue("Cherrapunji (Sohra) — Meghalaya");

        TextField locF = new TextField("Cherrapunji (Sohra)");
        TextField stateF = new TextField("Meghalaya");
        TextField distF = new TextField("East Khasi Hills");
        TextField latF = new TextField("25.2702");
        TextField lonF = new TextField("91.7323");

        presetBox.setOnAction(ev -> {
            String p = presetBox.getValue();
            if (p == null) return;
            if (p.startsWith("Cherrapunji")) { locF.setText("Cherrapunji (Sohra)"); stateF.setText("Meghalaya"); distF.setText("East Khasi Hills"); latF.setText("25.2702"); lonF.setText("91.7323"); }
            else if (p.startsWith("Shillong")) { locF.setText("Shillong"); stateF.setText("Meghalaya"); distF.setText("East Khasi Hills"); latF.setText("25.5788"); lonF.setText("91.8933"); }
            else if (p.startsWith("Mawsynram")) { locF.setText("Mawsynram"); stateF.setText("Meghalaya"); distF.setText("East Khasi Hills"); latF.setText("25.2975"); lonF.setText("91.5826"); }
            else if (p.startsWith("Nongstoin")) { locF.setText("Nongstoin"); stateF.setText("Meghalaya"); distF.setText("West Khasi Hills"); latF.setText("25.5167"); lonF.setText("91.2667"); }
            else if (p.startsWith("Gangtok")) { locF.setText("Gangtok"); stateF.setText("Sikkim"); distF.setText("East Sikkim"); latF.setText("27.3314"); lonF.setText("88.6138"); }
            else if (p.startsWith("Aizawl")) { locF.setText("Aizawl"); stateF.setText("Mizoram"); distF.setText("Aizawl"); latF.setText("23.7271"); lonF.setText("92.7176"); }
            else if (p.startsWith("Kohima")) { locF.setText("Kohima"); stateF.setText("Nagaland"); distF.setText("Kohima"); latF.setText("25.6751"); lonF.setText("94.1086"); }
            else if (p.startsWith("Guwahati")) { locF.setText("Guwahati"); stateF.setText("Assam"); distF.setText("Kamrup Metropolitan"); latF.setText("26.1445"); lonF.setText("91.7362"); }
        });

        ComboBox<String> sevBox = new ComboBox<>();
        sevBox.getItems().addAll("INFORMATION", "ADVISORY", "WARNING", "CRITICAL");
        sevBox.setValue("WARNING");

        TextField titleF = new TextField();
        titleF.setPromptText("e.g. Heavy Rain Advisory — Sohra Highway");

        TextArea msgArea = new TextArea();
        msgArea.setPromptText("Enter clear safety instructions for citizens in this location...");
        msgArea.setPrefRowCount(4);
        msgArea.setWrapText(true);

        CheckBox publishNowCb = new CheckBox("Approve & Publish immediately (send Email + FCM Push)");
        publishNowCb.setSelected(true);

        GridPane g = new GridPane();
        g.setHgap(10); g.setVgap(8); g.setPadding(new Insets(10));
        g.add(new Label("Location Preset:"), 0, 0); g.add(presetBox, 1, 0);
        g.add(new Label("Location Name *:"), 0, 1); g.add(locF, 1, 1);
        g.add(new Label("State *:"), 0, 2); g.add(stateF, 1, 2);
        g.add(new Label("District:"), 0, 3); g.add(distF, 1, 3);
        g.add(new Label("Latitude / Lon:"), 0, 4); g.add(new HBox(8, latF, lonF), 1, 4);
        g.add(new Label("Severity *:"), 0, 5); g.add(sevBox, 1, 5);
        g.add(new Label("Headline *:"), 0, 6); g.add(titleF, 1, 6);
        g.add(new Label("Message *:"), 0, 7); g.add(msgArea, 1, 7);
        g.add(publishNowCb, 1, 8);

        dlg.getDialogPane().setContent(g);
        dlg.getDialogPane().getButtonTypes().addAll(ButtonType.OK, ButtonType.CANCEL);

        Button okBtn = (Button) dlg.getDialogPane().lookupButton(ButtonType.OK);
        okBtn.addEventFilter(javafx.event.ActionEvent.ACTION, ev -> {
            String title = titleF.getText().trim();
            String msg = msgArea.getText().trim();
            String loc = locF.getText().trim();
            String st = stateF.getText().trim();
            if (title.length() < 3 || msg.length() < 5 || loc.isEmpty() || st.isEmpty()) {
                ev.consume();
                new Alert(Alert.AlertType.WARNING, "Please enter Location, State, Headline (min 3 chars), and Message (min 5 chars).").showAndWait();
            }
        });

        dlg.showAndWait().ifPresent(bt -> {
            if (bt != ButtonType.OK) return;
            String title = titleF.getText().trim();
            String msg = msgArea.getText().trim();
            String loc = locF.getText().trim();
            String st = stateF.getText().trim();
            Double lat = null, lon = null;
            try {
                if (!latF.getText().isBlank() && !lonF.getText().isBlank()) {
                    lat = Double.parseDouble(latF.getText().trim());
                    lon = Double.parseDouble(lonF.getText().trim());
                }
            } catch (NumberFormatException ignored) {}
            final Double fLat = lat, fLon = lon;
            final boolean pubNow = publishNowCb.isSelected();
            runAsync(() -> {
                String resp = api.createManualAlert(
                        title, msg, sevBox.getValue(), loc, st, distF.getText().trim(), fLat, fLon, pubNow
                );
                Platform.runLater(() -> {
                    String alrId = ApiClient.extractJsonString(resp, "alert_id");
                    deliveryTrackArea.setText(
                            (pubNow ? "Manual Location Notification Published" : "Manual Alert Created (PENDING_REVIEW)")
                            + (alrId.isEmpty() ? "" : " · ID: " + alrId)
                            + "\nTarget: " + loc + ", " + st + " (" + sevBox.getValue() + ")"
                    );
                });
                refreshAllData();
            });
        });
    }

    // =========================================================
    // PAGE 8: REPORTS & ANALYTICS (COMPLETE OVERHAUL)
    // =========================================================
    private Node buildReportsPage() {
        // A. Header & Filter Toolbar
        ComboBox<String> regionFilter = new ComboBox<>(FXCollections.observableArrayList(
                "All Regions", "Meghalaya", "Sikkim", "Assam", "Arunachal Pradesh", "Manipur", "Mizoram", "Nagaland", "Tripura"
        ));
        regionFilter.setValue("All Regions");

        ComboBox<String> catFilter = new ComboBox<>(FXCollections.observableArrayList("ALL", "LOW", "MODERATE", "HIGH", "CRITICAL"));
        catFilter.setValue("ALL");

        TextField searchBox = new TextField();
        searchBox.setPromptText("Filter locations...");
        searchBox.setPrefWidth(200);

        Button refreshBtn = new Button("Refresh Analytics");
        refreshBtn.setStyle(BTN_SECONDARY);
        refreshBtn.setOnAction(e -> runAsync(this::refreshAllData));

        Button exportRepBtn = new Button("Export Report JSON");
        exportRepBtn.setStyle(BTN_SECONDARY);
        exportRepBtn.setDisable(true);

        HBox toolbar = new HBox(10,
                new Label("Region:") {{ setStyle("-fx-text-fill:#475569;"); }}, regionFilter,
                new Label("Risk Category:") {{ setStyle("-fx-text-fill:#475569;"); }}, catFilter,
                searchBox, refreshBtn, exportRepBtn);
        toolbar.setAlignment(Pos.CENTER_LEFT);
        VBox headerCard = new VBox(8,
                new Label("Reports & Analytics") {{ setStyle("-fx-font-size:18px;-fx-font-weight:bold;-fx-text-fill:#0F172A;"); }},
                new Label("Monitor landslide exposure, evaluate response readiness, and generate evidence-based situation reports.") {{ setStyle("-fx-font-size:12px;-fx-text-fill:#475569;"); }},
                toolbar);
        headerCard.setStyle(CARD_STYLE);

        // B. 5 KPI Cards
        HBox kpiRow = new HBox(12,
                makeKpiCard("Locations Assessed", repKpiAssessed, "#0D8A5E", "Distinct assessed points"),
                makeKpiCard("High / Critical Risk", repKpiHighCrit, "#EF4444", "Elevated exposure points"),
                makeKpiCard("Active Incidents", repKpiIncidents, "#F97316", "Citizen + Officer reports"),
                makeKpiCard("Verified Shelters", repKpiShelters, "#22C55E", "Operational & available"),
                makeKpiCard("Pending Actions", repKpiPending, "#EAB308", "Pending incidents + alerts + res")
        );

        // C. Risk Distribution Chart (LOW / MODERATE / HIGH / CRITICAL)
        CategoryAxis xDist = new CategoryAxis();
        NumberAxis yDist = new NumberAxis();
        stateBarChart = new BarChart<>(xDist, yDist);
        stateBarChart.setPrefHeight(230);
        stateBarChart.setLegendVisible(false);
        stateBarChart.setAnimated(false);
        VBox distCard = new VBox(8,
                new Label("Risk Distribution (LOW / MODERATE / HIGH / CRITICAL)") {{ setStyle("-fx-font-size:14px;-fx-font-weight:bold;-fx-text-fill:#0F172A;"); }},
                stateBarChart);
        distCard.setStyle(CARD_STYLE);
        HBox.setHgrow(distCard, Priority.ALWAYS);

        // D. Regional Risk Overview Table
        TableView<RegionalRow> regTable = new TableView<>(regionalRows);
        regTable.setColumnResizePolicy(TableView.CONSTRAINED_RESIZE_POLICY);
        regTable.setPrefHeight(230);
        TableColumn<RegionalRow, String> rc1 = new TableColumn<>("Region / State"); rc1.setCellValueFactory(d -> d.getValue().region); rc1.setPrefWidth(135);
        TableColumn<RegionalRow, String> rc2 = new TableColumn<>("Assessed"); rc2.setCellValueFactory(d -> d.getValue().total); rc2.setPrefWidth(75);
        TableColumn<RegionalRow, String> rc3 = new TableColumn<>("High/Crit"); rc3.setCellValueFactory(d -> d.getValue().highCrit); rc3.setPrefWidth(75);
        TableColumn<RegionalRow, String> rc4 = new TableColumn<>("Highest"); rc4.setCellValueFactory(d -> d.getValue().highest); rc4.setPrefWidth(90);
        TableColumn<RegionalRow, String> rc5 = new TableColumn<>("Latest UTC"); rc5.setCellValueFactory(d -> d.getValue().latestTime); rc5.setPrefWidth(125);
        regTable.getColumns().addAll(rc1, rc2, rc3, rc4, rc5);
        regTable.getSelectionModel().selectedItemProperty().addListener((o, ov, sel) -> {
            if (sel != null && regionFilter.getItems().contains(sel.region.get())) {
                regionFilter.setValue(sel.region.get());
            }
        });
        VBox regCard = new VBox(8,
                new Label("Regional Risk Overview (click row to filter)") {{ setStyle("-fx-font-size:14px;-fx-font-weight:bold;-fx-text-fill:#0F172A;"); }},
                regTable);
        regCard.setStyle(CARD_STYLE);
        HBox.setHgrow(regCard, Priority.ALWAYS);
        HBox row1 = new HBox(14, distCard, regCard);

        // E & F. Historical Trends + Incident & Response Summary
        CategoryAxis tx = new CategoryAxis();
        NumberAxis ty = new NumberAxis(0, 100, 25);
        analyticsTrendChart = new LineChart<>(tx, ty);
        analyticsTrendChart.setPrefHeight(200);
        analyticsTrendChart.setLegendVisible(false);
        analyticsTrendChart.setAnimated(false);
        VBox trendCard = new VBox(8,
                new Label("Historical Risk Trends (Timestamped Assessments)") {{ setStyle("-fx-font-size:14px;-fx-font-weight:bold;-fx-text-fill:#0F172A;"); }},
                analyticsTrendChart);
        trendCard.setStyle(CARD_STYLE);
        HBox.setHgrow(trendCard, Priority.ALWAYS);

        incidentResponseLabel.setWrapText(true);
        incidentResponseLabel.setStyle("-fx-text-fill: #334155;-fx-font-size:12.5px;");
        VBox incSummaryCard = new VBox(10,
                new Label("Incident & Response Readiness Summary") {{ setStyle("-fx-font-size:14px;-fx-font-weight:bold;-fx-text-fill:#0F172A;"); }},
                incidentResponseLabel,
                new Label("Note: Response-closure duration requires resolved timestamps on all incidents; missing timestamps are not estimated.") {{ setWrapText(true); setStyle("-fx-text-fill:#475569;-fx-font-size:11px;"); }});
        incSummaryCard.setStyle(CARD_STYLE);
        incSummaryCard.setPrefWidth(420);
        HBox row2 = new HBox(14, trendCard, incSummaryCard);

        // H. Detailed Assessed Locations Table (Filtered)
        FilteredList<AnalyticsRow> filteredLocs = new FilteredList<>(analyticsRows, r -> true);
        TableView<AnalyticsRow> locTable = new TableView<>(filteredLocs);
        locTable.setColumnResizePolicy(TableView.CONSTRAINED_RESIZE_POLICY);
        locTable.setPrefHeight(220);
        TableColumn<AnalyticsRow, String> lc1 = new TableColumn<>("Location"); lc1.setCellValueFactory(d -> d.getValue().locationName); lc1.setPrefWidth(190);
        TableColumn<AnalyticsRow, String> lc2 = new TableColumn<>("Region"); lc2.setCellValueFactory(d -> d.getValue().region); lc2.setPrefWidth(130);
        TableColumn<AnalyticsRow, String> lc3 = new TableColumn<>("Risk Category"); lc3.setCellValueFactory(d -> d.getValue().category); lc3.setPrefWidth(115);
        TableColumn<AnalyticsRow, String> lc4 = new TableColumn<>("Score"); lc4.setCellValueFactory(d -> d.getValue().score); lc4.setPrefWidth(80);
        TableColumn<AnalyticsRow, String> lc5 = new TableColumn<>("Completeness"); lc5.setCellValueFactory(d -> d.getValue().completeness); lc5.setPrefWidth(105);
        TableColumn<AnalyticsRow, String> lc6 = new TableColumn<>("Timestamp (UTC)"); lc6.setCellValueFactory(d -> d.getValue().timestamp); lc6.setPrefWidth(170);
        locTable.getColumns().addAll(lc1, lc2, lc3, lc4, lc5, lc6);

        refreshAnalyticsFilters = () -> {
            String reg = regionFilter.getValue();
            String cat = catFilter.getValue();
            String q = searchBox.getText() == null ? "" : searchBox.getText().trim().toLowerCase();
            filteredLocs.setPredicate(r -> {
                if (!"All Regions".equals(reg) && !reg.equalsIgnoreCase(r.region.get())) return false;
                if (!"ALL".equals(cat) && !cat.equalsIgnoreCase(r.category.get())) return false;
                if (!q.isEmpty()) {
                    return (r.locationName.get() + " " + r.region.get() + " " + r.locationId.get()).toLowerCase().contains(q);
                }
                return true;
            });

            int cLow = 0, cMod = 0, cHigh = 0, cCrit = 0;
            for (AnalyticsRow r : filteredLocs) {
                switch (r.category.get().toUpperCase()) {
                    case "LOW": cLow++; break;
                    case "MODERATE": cMod++; break;
                    case "HIGH": cHigh++; break;
                    case "CRITICAL": cCrit++; break;
                }
            }
            repKpiAssessed.setText(String.valueOf(filteredLocs.size()));
            repKpiHighCrit.setText(String.valueOf(cHigh + cCrit));
            stateBarChart.getData().clear();
            XYChart.Series<String, Number> s = new XYChart.Series<>();
            s.getData().add(new XYChart.Data<>("LOW", cLow));
            s.getData().add(new XYChart.Data<>("MODERATE", cMod));
            s.getData().add(new XYChart.Data<>("HIGH", cHigh));
            s.getData().add(new XYChart.Data<>("CRITICAL", cCrit));
            stateBarChart.getData().add(s);
        };
        regionFilter.setOnAction(e -> refreshAnalyticsFilters.run());
        catFilter.setOnAction(e -> refreshAnalyticsFilters.run());
        searchBox.textProperty().addListener((o, ov, nv) -> refreshAnalyticsFilters.run());

        VBox tableCard = new VBox(8,
                new Label("Assessed Locations (Live GIS Risk Records)") {{ setStyle("-fx-font-size:14px;-fx-font-weight:bold;-fx-text-fill:#0F172A;"); }},
                locTable);
        tableCard.setStyle(CARD_STYLE);

        // G. Generate Situation Report Panel (with clean Empty State)
        ComboBox<String> stBox = new ComboBox<>(FXCollections.observableArrayList(
                "", "meghalaya", "sikkim", "assam", "arunachal_pradesh", "manipur", "mizoram", "nagaland", "tripura"
        ));
        stBox.setValue("");
        Button genBtn = new Button("Generate Situation Report");
        genBtn.setStyle(BTN_PRIMARY);
        Label genStatus = new Label("No report generated in this session yet. Select a region and click Generate Situation Report.");
        genStatus.setStyle("-fx-text-fill:#475569;-fx-font-size:12px;");

        reportPreviewArea.setEditable(false);
        reportPreviewArea.setWrapText(true);
        reportPreviewArea.setVisible(false);
        reportPreviewArea.setManaged(false);

        VBox reportVisualBox = new VBox(12);
        reportVisualBox.setVisible(false);
        reportVisualBox.setManaged(false);

        exportRepBtn.setOnAction(e -> {
            javafx.stage.FileChooser fc = new javafx.stage.FileChooser();
            fc.setInitialFileName("geosense_situation_report.json");
            java.io.File out = fc.showSaveDialog(primaryStage);
            if (out != null) {
                try {
                    java.nio.file.Files.writeString(out.toPath(), reportPreviewArea.getText());
                    genStatus.setText("Exported report to " + out.getName());
                } catch (Exception ex) {
                    genStatus.setText("Export failed: " + ex.getMessage());
                }
            }
        });

        genBtn.setOnAction(e -> {
            genBtn.setDisable(true);
            genStatus.setText("Generating verified situation report...");
            runAsync(() -> {
                try {
                    String rep = api.generateSituationReport(stBox.getValue());
                    Platform.runLater(() -> {
                        reportPreviewArea.setText(rep);
                        exportRepBtn.setDisable(false);
                        renderSituationReportVisual(reportVisualBox, rep, () -> exportRepBtn.fire());
                        reportVisualBox.setVisible(true);
                        reportVisualBox.setManaged(true);
                        genStatus.setText("Situation report generated & persisted (" + LocalDateTime.now().format(DateTimeFormatter.ofPattern("HH:mm:ss")) + ").");
                    });
                    refreshAllData();
                } catch (Exception ex) {
                    Platform.runLater(() -> genStatus.setText("Report generation failed: " + ex.getMessage()));
                } finally {
                    Platform.runLater(() -> genBtn.setDisable(false));
                }
            });
        });

        VBox reportCard = new VBox(12,
                new Label("Generate Authority Situation Report") {{ setStyle("-fx-font-size:14px;-fx-font-weight:bold;-fx-text-fill:#0F172A;"); }},
                new HBox(10, new Label("Scope:") {{ setStyle("-fx-text-fill:#475569;"); }}, stBox, genBtn) {{ setAlignment(Pos.CENTER_LEFT); }},
                genStatus,
                reportVisualBox);
        reportCard.setStyle(CARD_STYLE);

        return new VBox(14, headerCard, kpiRow, row1, row2, tableCard, reportCard);
    }

    private void renderSituationReportVisual(VBox container, String rep, Runnable onExport) {
        container.getChildren().clear();

        String region = ApiClient.extractJsonString(rep, "region");
        if (region.isEmpty()) region = "All Supported Regions";
        String genAt = ApiClient.extractJsonString(rep, "report_generated_at");
        String genShort = genAt.length() >= 19 ? genAt.substring(0, 19).replace("T", " ") + " UTC" : genAt;
        boolean authorized = rep.contains("\"authorized\":true") || rep.contains("\"authorized\": true");
        boolean hasWeather = !(rep.contains("\"weather_snapshot\":null") || rep.contains("\"weather_snapshot\": null"));

        String totalAssess = ApiClient.extractJsonNumber(rep, "total_risk_assessments");
        String highLocs = ApiClient.extractJsonNumber(rep, "high_risk_locations");
        String critLocs = ApiClient.extractJsonNumber(rep, "critical_risk_locations");
        String detAvail = ApiClient.extractJsonNumber(rep, "available_detection_features");
        String suscAvail = ApiClient.extractJsonNumber(rep, "available_susceptibility_analyses");
        String incCount = ApiClient.extractJsonNumber(rep, "reported_incidents");
        String resCount = ApiClient.extractJsonNumber(rep, "emergency_resources");

        // 1. Banner Header
        Label bannerTitle = new Label("Situation Report — " + region);
        bannerTitle.setStyle("-fx-font-size:15px;-fx-font-weight:bold;-fx-text-fill:#0F172A;");
        Label bannerSub = new Label("Generated: " + (genShort.isEmpty() ? "N/A" : genShort)
                + "   |   Weather Snapshot: " + (hasWeather ? "Attached" : "Unavailable"));
        bannerSub.setStyle("-fx-font-size:12px;-fx-text-fill:#475569;");
        VBox bannerLeft = new VBox(3, bannerTitle, bannerSub);

        Label authBadge = new Label(authorized ? "AUTHORIZED" : "UNVERIFIED");
        authBadge.setStyle(authorized
                ? "-fx-background-color:#DCFCE7;-fx-text-fill:#166534;-fx-font-weight:bold;-fx-font-size:11px;-fx-padding:4 10;-fx-background-radius:999;"
                : "-fx-background-color:#FEF3C7;-fx-text-fill:#92400E;-fx-font-weight:bold;-fx-font-size:11px;-fx-padding:4 10;-fx-background-radius:999;");
        Button inlineExportBtn = new Button("Export JSON");
        inlineExportBtn.setStyle(BTN_SECONDARY);
        inlineExportBtn.setOnAction(ev -> onExport.run());
        Region spacer = new Region();
        HBox.setHgrow(spacer, Priority.ALWAYS);
        HBox banner = new HBox(10, bannerLeft, spacer, authBadge, inlineExportBtn);
        banner.setAlignment(Pos.CENTER_LEFT);
        banner.setStyle("-fx-background-color:#F0FDF4;-fx-border-color:#BBF7D0;-fx-border-radius:8;-fx-background-radius:8;-fx-padding:12 14;");

        // 2. GIS Summary KPI Row
        Label k1 = new Label(totalAssess);
        Label k2 = new Label(critLocs + " Crit / " + highLocs + " High");
        Label k3 = new Label(incCount);
        Label k4 = new Label(resCount);
        HBox summaryKpis = new HBox(12,
                makeKpiCard("Total Assessments", k1, "#0D8A5E", "Evaluated risk records"),
                makeKpiCard("Elevated Hotspots", k2, "#DC2626", "Critical & High locations"),
                makeKpiCard("Reported Incidents", k3, "#D97706", "Field & citizen reports"),
                makeKpiCard("Emergency Resources", k4, "#0284C7", "Shelters, hospitals, teams"));
        for (Node n : summaryKpis.getChildren()) HBox.setHgrow(n, Priority.ALWAYS);

        Label coverageMeta = new Label("GIS Coverage: " + detAvail + " satellite detection features  •  "
                + suscAvail + " susceptibility analyses");
        coverageMeta.setStyle("-fx-font-size:12px;-fx-text-fill:#475569;-fx-padding:0 2;");

        // 3. Elevated Hotspots Table
        List<String> hotspotObjs = ApiClient.splitJsonObjectsInArray(rep, "elevated_hotspots");
        Label hotspotTitle = new Label("Elevated Risk Hotspots (" + hotspotObjs.size() + ")");
        hotspotTitle.setStyle("-fx-font-size:13px;-fx-font-weight:bold;-fx-text-fill:#0F172A;");

        VBox hotspotsSection = new VBox(6, hotspotTitle);
        if (hotspotObjs.isEmpty()) {
            Label none = new Label("No HIGH or CRITICAL hotspots recorded for this scope.");
            none.setStyle("-fx-text-fill:#64748B;-fx-font-size:12px;-fx-padding:8 10;-fx-background-color:#F8FAFC;-fx-background-radius:6;");
            hotspotsSection.getChildren().add(none);
        } else {
            TableView<String[]> hsTable = new TableView<>();
            hsTable.setColumnResizePolicy(TableView.CONSTRAINED_RESIZE_POLICY);
            hsTable.setPrefHeight(Math.min(200, 38 + hotspotObjs.size() * 34));

            TableColumn<String[], String> cRank = new TableColumn<>("#");
            cRank.setMaxWidth(55);
            cRank.setCellValueFactory(d -> new SimpleStringProperty(d.getValue()[0]));

            TableColumn<String[], String> cLoc = new TableColumn<>("Location");
            cLoc.setCellValueFactory(d -> new SimpleStringProperty(d.getValue()[1]));

            TableColumn<String[], String> cState = new TableColumn<>("State");
            cState.setMaxWidth(130);
            cState.setCellValueFactory(d -> new SimpleStringProperty(d.getValue()[2]));

            TableColumn<String[], String> cScore = new TableColumn<>("Risk Score");
            cScore.setMaxWidth(100);
            cScore.setCellValueFactory(d -> new SimpleStringProperty(d.getValue()[3]));

            TableColumn<String[], String> cCat = new TableColumn<>("Category");
            cCat.setMaxWidth(110);
            cCat.setCellValueFactory(d -> new SimpleStringProperty(d.getValue()[4]));
            cCat.setCellFactory(col -> new TableCell<>() {
                @Override protected void updateItem(String item, boolean empty) {
                    super.updateItem(item, empty);
                    if (empty || item == null) { setText(null); setStyle(""); return; }
                    setText(item);
                    String color = switch (item.toUpperCase()) {
                        case "CRITICAL" -> "#DC2626";
                        case "HIGH" -> "#EA580C";
                        case "MODERATE" -> "#CA8A04";
                        default -> "#0D8A5E";
                    };
                    setStyle("-fx-text-fill:" + color + ";-fx-font-weight:bold;");
                }
            });

            TableColumn<String[], String> cReason = new TableColumn<>("Assessment Reason");
            cReason.setCellValueFactory(d -> new SimpleStringProperty(d.getValue()[5]));

            hsTable.getColumns().addAll(cRank, cLoc, cState, cScore, cCat, cReason);
            for (String obj : hotspotObjs) {
                hsTable.getItems().add(new String[] {
                        "#" + ApiClient.extractJsonNumber(obj, "priority_rank"),
                        ApiClient.extractJsonString(obj, "location_name"),
                        ApiClient.extractJsonString(obj, "state"),
                        ApiClient.extractJsonNumber(obj, "risk_score") + "/100",
                        ApiClient.extractJsonString(obj, "risk_category"),
                        ApiClient.extractJsonString(obj, "reason")
                });
            }
            hotspotsSection.getChildren().add(hsTable);
        }

        // 4. Satellite Detection Evidence Table
        List<String> detObjs = ApiClient.splitJsonObjectsInArray(rep, "detections");
        Label detTitle = new Label("Satellite Detection Evidence (" + detObjs.size() + " recent records)");
        detTitle.setStyle("-fx-font-size:13px;-fx-font-weight:bold;-fx-text-fill:#0F172A;");

        VBox detSection = new VBox(6, detTitle);
        if (detObjs.isEmpty()) {
            Label none = new Label("No satellite detection records attached to this report.");
            none.setStyle("-fx-text-fill:#64748B;-fx-font-size:12px;-fx-padding:8 10;-fx-background-color:#F8FAFC;-fx-background-radius:6;");
            detSection.getChildren().add(none);
        } else {
            TableView<String[]> detTable = new TableView<>();
            detTable.setColumnResizePolicy(TableView.CONSTRAINED_RESIZE_POLICY);
            detTable.setPrefHeight(Math.min(220, 38 + detObjs.size() * 32));

            TableColumn<String[], String> cId = new TableColumn<>("Detection ID");
            cId.setCellValueFactory(d -> new SimpleStringProperty(d.getValue()[0]));
            TableColumn<String[], String> cReg = new TableColumn<>("Region");
            cReg.setCellValueFactory(d -> new SimpleStringProperty(d.getValue()[1]));
            TableColumn<String[], String> cMod = new TableColumn<>("Model");
            cMod.setCellValueFactory(d -> new SimpleStringProperty(d.getValue()[2]));
            TableColumn<String[], String> cHit = new TableColumn<>("Landslide");
            cHit.setMaxWidth(95);
            cHit.setCellValueFactory(d -> new SimpleStringProperty(d.getValue()[3]));
            cHit.setCellFactory(col -> new TableCell<>() {
                @Override protected void updateItem(String item, boolean empty) {
                    super.updateItem(item, empty);
                    if (empty || item == null) { setText(null); setStyle(""); return; }
                    setText(item);
                    setStyle("DETECTED".equals(item)
                            ? "-fx-text-fill:#DC2626;-fx-font-weight:bold;"
                            : "-fx-text-fill:#0D8A5E;-fx-font-weight:bold;");
                }
            });
            TableColumn<String[], String> cPct = new TableColumn<>("Area %");
            cPct.setMaxWidth(80);
            cPct.setCellValueFactory(d -> new SimpleStringProperty(d.getValue()[4]));
            TableColumn<String[], String> cCrs = new TableColumn<>("CRS");
            cCrs.setMaxWidth(100);
            cCrs.setCellValueFactory(d -> new SimpleStringProperty(d.getValue()[5]));
            TableColumn<String[], String> cPoly = new TableColumn<>("Polygons");
            cPoly.setMaxWidth(80);
            cPoly.setCellValueFactory(d -> new SimpleStringProperty(d.getValue()[6]));
            TableColumn<String[], String> cTime = new TableColumn<>("Timestamp");
            cTime.setCellValueFactory(d -> new SimpleStringProperty(d.getValue()[7]));

            detTable.getColumns().addAll(cId, cReg, cMod, cHit, cPct, cCrs, cPoly, cTime);
            for (String obj : detObjs) {
                String reg = ApiClient.extractJsonString(obj, "region");
                if (reg.isEmpty()) reg = "N/A";
                boolean detected = obj.contains("\"landslide_detected\":true") || obj.contains("\"landslide_detected\": true");
                String ts = ApiClient.extractJsonString(obj, "timestamp");
                if (ts.length() >= 16) ts = ts.substring(0, 16).replace("T", " ");
                detTable.getItems().add(new String[] {
                        ApiClient.extractJsonString(obj, "detection_id"),
                        reg,
                        ApiClient.extractJsonString(obj, "model"),
                        detected ? "DETECTED" : "None",
                        ApiClient.extractJsonNumber(obj, "landslide_pixel_percentage") + "%",
                        ApiClient.extractJsonString(obj, "source_crs"),
                        ApiClient.extractJsonNumber(obj, "mask_polygons_count"),
                        ts
                });
            }
            detSection.getChildren().add(detTable);
        }

        container.getChildren().addAll(banner, summaryKpis, coverageMeta, hotspotsSection, detSection);
    }

    // =========================================================
    // PAGE 9: SYSTEM ADMINISTRATION (STRUCTURED AUDIT TABLE)
    // =========================================================
    private Node buildAdminPage() {
        ObservableList<String[]> officerRows = FXCollections.observableArrayList();
        TableView<String[]> offTable = new TableView<>(officerRows);
        offTable.setColumnResizePolicy(TableView.CONSTRAINED_RESIZE_POLICY);
        offTable.setPrefHeight(260);

        TableColumn<String[], String> oc1 = new TableColumn<>("Officer Code"); oc1.setCellValueFactory(d -> new SimpleStringProperty(d.getValue()[1])); oc1.setMaxWidth(115);
        TableColumn<String[], String> oc2 = new TableColumn<>("Full Name"); oc2.setCellValueFactory(d -> new SimpleStringProperty(d.getValue()[2]));
        TableColumn<String[], String> oc3 = new TableColumn<>("Email"); oc3.setCellValueFactory(d -> new SimpleStringProperty(d.getValue()[3]));
        TableColumn<String[], String> oc4 = new TableColumn<>("State"); oc4.setCellValueFactory(d -> new SimpleStringProperty(d.getValue()[4])); oc4.setMaxWidth(130);
        TableColumn<String[], String> oc5 = new TableColumn<>("District"); oc5.setCellValueFactory(d -> new SimpleStringProperty(d.getValue()[5]));
        TableColumn<String[], String> oc6 = new TableColumn<>("Phone"); oc6.setCellValueFactory(d -> new SimpleStringProperty(d.getValue()[6])); oc6.setMaxWidth(120);
        TableColumn<String[], String> oc7 = new TableColumn<>("Status"); oc7.setCellValueFactory(d -> new SimpleStringProperty(d.getValue()[7])); oc7.setMaxWidth(95);
        offTable.getColumns().addAll(oc1, oc2, oc3, oc4, oc5, oc6, oc7);

        Label offStatus = new Label("Manage Field Officer accounts (creates/updates users in online Supabase DB).");
        offStatus.setStyle("-fx-text-fill:#475569;-fx-font-size:12px;");

        Runnable reloadOfficers = () -> runAsync(() -> {
            try {
                String json = api.getFieldOfficers();
                List<String> objs = ApiClient.splitJsonObjectsInArray(json, "officers");
                List<String[]> parsed = new ArrayList<>();
                for (String o : objs) {
                    String activeNum = ApiClient.extractJsonNumber(o, "is_active");
                    boolean isAct = !"0".equals(activeNum);
                    parsed.add(new String[] {
                            ApiClient.extractJsonString(o, "user_id"),
                            ApiClient.extractJsonString(o, "officer_code"),
                            ApiClient.extractJsonString(o, "full_name"),
                            ApiClient.extractJsonString(o, "email"),
                            ApiClient.extractJsonString(o, "assigned_state"),
                            ApiClient.extractJsonString(o, "assigned_district"),
                            ApiClient.extractJsonString(o, "phone"),
                            isAct ? "ACTIVE" : "DISABLED"
                    });
                }
                Platform.runLater(() -> {
                    officerRows.setAll(parsed);
                    offStatus.setText("Loaded " + parsed.size() + " field officer accounts.");
                });
            } catch (Exception ex) {
                Platform.runLater(() -> offStatus.setText("Failed to load officers: " + ex.getMessage()));
            }
        });

        Button addOffBtn = new Button("+ Add Field Officer");
        addOffBtn.setStyle(BTN_PRIMARY);
        addOffBtn.setOnAction(e -> {
            Dialog<ButtonType> dlg = new Dialog<>();
            dlg.setTitle("Add Field Officer User");
            TextField nameF = new TextField(); nameF.setPromptText("Full Name");
            TextField emailF = new TextField(); emailF.setPromptText("officer@geosense.in");
            PasswordField passF = new PasswordField(); passF.setPromptText("Min 6 chars");
            TextField codeF = new TextField(); codeF.setPromptText("e.g. FO-3012");
            ComboBox<String> stateCb = new ComboBox<>(FXCollections.observableArrayList(
                    "Meghalaya", "Sikkim", "Assam", "Arunachal Pradesh", "Manipur", "Mizoram", "Nagaland", "Tripura"
            ));
            stateCb.setValue("Meghalaya");
            TextField distF = new TextField(); distF.setPromptText("East Khasi Hills");
            TextField phoneF = new TextField(); phoneF.setPromptText("+91...");

            GridPane g = new GridPane(); g.setHgap(10); g.setVgap(10); g.setPadding(new Insets(12));
            g.add(new Label("Full Name:"), 0, 0); g.add(nameF, 1, 0);
            g.add(new Label("Email:"), 0, 1); g.add(emailF, 1, 1);
            g.add(new Label("Password:"), 0, 2); g.add(passF, 1, 2);
            g.add(new Label("Officer Code:"), 0, 3); g.add(codeF, 1, 3);
            g.add(new Label("Assigned State:"), 0, 4); g.add(stateCb, 1, 4);
            g.add(new Label("District:"), 0, 5); g.add(distF, 1, 5);
            g.add(new Label("Phone:"), 0, 6); g.add(phoneF, 1, 6);
            dlg.getDialogPane().setContent(g);
            dlg.getDialogPane().getButtonTypes().addAll(ButtonType.OK, ButtonType.CANCEL);

            dlg.showAndWait().ifPresent(bt -> {
                if (bt == ButtonType.OK) {
                    runAsync(() -> {
                        try {
                            api.createFieldOfficer(
                                    nameF.getText().trim(), emailF.getText().trim(), passF.getText(),
                                    codeF.getText().trim(), stateCb.getValue(), distF.getText().trim(), phoneF.getText().trim()
                            );
                            reloadOfficers.run();
                            Platform.runLater(() -> offStatus.setText("Created field officer " + codeF.getText().trim().toUpperCase()));
                        } catch (Exception ex) {
                            Platform.runLater(() -> offStatus.setText("Create failed: " + ex.getMessage()));
                        }
                    });
                }
            });
        });

        Button editOffBtn = new Button("Edit / Reset Password");
        editOffBtn.setStyle(BTN_SECONDARY);
        editOffBtn.setOnAction(e -> {
            String[] sel = offTable.getSelectionModel().getSelectedItem();
            if (sel == null) { offStatus.setText("Select a field officer row first."); return; }
            Dialog<ButtonType> dlg = new Dialog<>();
            dlg.setTitle("Edit Field Officer: " + sel[1]);
            TextField nameF = new TextField(sel[2]);
            TextField codeF = new TextField(sel[1]);
            TextField stateF = new TextField(sel[4]);
            TextField distF = new TextField(sel[5]);
            TextField phoneF = new TextField(sel[6]);
            PasswordField passF = new PasswordField(); passF.setPromptText("Leave blank to keep password");

            GridPane g = new GridPane(); g.setHgap(10); g.setVgap(10); g.setPadding(new Insets(12));
            g.add(new Label("Full Name:"), 0, 0); g.add(nameF, 1, 0);
            g.add(new Label("Officer Code:"), 0, 1); g.add(codeF, 1, 1);
            g.add(new Label("State:"), 0, 2); g.add(stateF, 1, 2);
            g.add(new Label("District:"), 0, 3); g.add(distF, 1, 3);
            g.add(new Label("Phone:"), 0, 4); g.add(phoneF, 1, 4);
            g.add(new Label("New Password:"), 0, 5); g.add(passF, 1, 5);
            dlg.getDialogPane().setContent(g);
            dlg.getDialogPane().getButtonTypes().addAll(ButtonType.OK, ButtonType.CANCEL);

            dlg.showAndWait().ifPresent(bt -> {
                if (bt == ButtonType.OK) {
                    runAsync(() -> {
                        try {
                            api.updateFieldOfficer(
                                    sel[0], nameF.getText().trim(), codeF.getText().trim(),
                                    stateF.getText().trim(), distF.getText().trim(), phoneF.getText().trim(),
                                    null, passF.getText()
                            );
                            reloadOfficers.run();
                            Platform.runLater(() -> offStatus.setText("Updated officer " + codeF.getText().trim()));
                        } catch (Exception ex) {
                            Platform.runLater(() -> offStatus.setText("Update failed: " + ex.getMessage()));
                        }
                    });
                }
            });
        });

        Button toggleOffBtn = new Button("Toggle Active");
        toggleOffBtn.setStyle(BTN_SECONDARY);
        toggleOffBtn.setOnAction(e -> {
            String[] sel = offTable.getSelectionModel().getSelectedItem();
            if (sel == null) { offStatus.setText("Select a field officer row first."); return; }
            int nextActive = "ACTIVE".equals(sel[7]) ? 0 : 1;
            runAsync(() -> {
                try {
                    api.updateFieldOfficer(sel[0], null, null, null, null, null, nextActive, null);
                    reloadOfficers.run();
                } catch (Exception ex) {
                    Platform.runLater(() -> offStatus.setText("Status update failed: " + ex.getMessage()));
                }
            });
        });

        Button delOffBtn = new Button("Delete Officer");
        delOffBtn.setStyle(BTN_DANGER);
        delOffBtn.setOnAction(e -> {
            String[] sel = offTable.getSelectionModel().getSelectedItem();
            if (sel == null) { offStatus.setText("Select a field officer row first."); return; }
            Alert confirm = new Alert(Alert.AlertType.CONFIRMATION, "Delete field officer " + sel[1] + " (" + sel[2] + ")?", ButtonType.YES, ButtonType.NO);
            confirm.showAndWait().ifPresent(bt -> {
                if (bt == ButtonType.YES) {
                    runAsync(() -> {
                        try {
                            api.deleteFieldOfficer(sel[0]);
                            reloadOfficers.run();
                        } catch (Exception ex) {
                            Platform.runLater(() -> offStatus.setText("Delete failed: " + ex.getMessage()));
                        }
                    });
                }
            });
        });

        Button refOffBtn = new Button("Refresh Officers");
        refOffBtn.setStyle(BTN_SECONDARY);
        refOffBtn.setOnAction(e -> reloadOfficers.run());

        VBox officerCard = new VBox(10,
                new Label("Field Officer User Management") {{ setStyle("-fx-font-weight:bold;-fx-font-size:15px;-fx-text-fill:#0F172A;"); }},
                new HBox(10, addOffBtn, editOffBtn, toggleOffBtn, delOffBtn, refOffBtn) {{ setAlignment(Pos.CENTER_LEFT); }},
                offStatus,
                offTable);
        officerCard.setStyle(CARD_STYLE);

        TableView<AuditRow> audTable = new TableView<>(auditRows);
        audTable.setColumnResizePolicy(TableView.CONSTRAINED_RESIZE_POLICY);
        audTable.setPrefHeight(300);
        TableColumn<AuditRow, String> ac1 = new TableColumn<>("Timestamp (UTC)"); ac1.setCellValueFactory(d -> d.getValue().timestamp); ac1.setPrefWidth(170);
        TableColumn<AuditRow, String> ac2 = new TableColumn<>("Actor Role"); ac2.setCellValueFactory(d -> d.getValue().actorRole); ac2.setPrefWidth(110);
        TableColumn<AuditRow, String> ac3 = new TableColumn<>("Action"); ac3.setCellValueFactory(d -> d.getValue().action); ac3.setPrefWidth(210);
        TableColumn<AuditRow, String> ac4 = new TableColumn<>("Target Type"); ac4.setCellValueFactory(d -> d.getValue().targetType); ac4.setPrefWidth(130);
        TableColumn<AuditRow, String> ac5 = new TableColumn<>("Target ID"); ac5.setCellValueFactory(d -> d.getValue().targetId); ac5.setPrefWidth(150);
        audTable.getColumns().addAll(ac1, ac2, ac3, ac4, ac5);

        Label sysInfo = new Label("Backend API: " + api.getBaseUrl() + "  |  Online DB: Supabase PostgreSQL  |  Offline Fallback: SQLite");
        sysInfo.setStyle("-fx-text-fill:#475569;-fx-font-size:12px;");

        VBox card = new VBox(12,
                new Label("System Settings & Administrative Audit Log") {{ setStyle("-fx-font-weight:bold;-fx-font-size:15px;-fx-text-fill:#0F172A;"); }},
                sysInfo, audTable);
        card.setStyle(CARD_STYLE);

        reloadOfficers.run();
        return new VBox(14, officerCard, card);
    }

    // =========================================================
    // AUTH DIALOG & LIVE REFRESH
    // =========================================================
    private void showAuthDialog() {
        Dialog<ButtonType> dlg = new Dialog<>();
        dlg.setTitle("GeoSense Authority Authentication");
        TextField urlF = new TextField(api.getBaseUrl());
        TextField emailF = new TextField("authority@geosense.in");
        PasswordField passF = new PasswordField(); passF.setText("Authority@123");
        CheckBox provCb = new CheckBox("Provision new Authority account if first run");
        provCb.setSelected(true);

        GridPane g = new GridPane(); g.setHgap(10); g.setVgap(10); g.setPadding(new Insets(12));
        g.add(new Label("Backend URL:"), 0, 0); g.add(urlF, 1, 0);
        g.add(new Label("Email:"), 0, 1); g.add(emailF, 1, 1);
        g.add(new Label("Password:"), 0, 2); g.add(passF, 1, 2);
        g.add(provCb, 1, 3);
        dlg.getDialogPane().setContent(g);
        dlg.getDialogPane().getButtonTypes().addAll(ButtonType.OK, ButtonType.CANCEL);

        dlg.showAndWait().ifPresent(bt -> {
            if (bt == ButtonType.OK) {
                runAsync(() -> {
                    api.setBaseUrl(urlF.getText().trim());
                    try {
                        api.login(emailF.getText().trim(), passF.getText());
                    } catch (Exception loginEx) {
                        if (provCb.isSelected()) {
                            api.registerAuthority(emailF.getText().trim(), passF.getText(), "A. Kharkongor", "geosense-admin-provision");
                        } else {
                            throw loginEx;
                        }
                    }
                    Platform.runLater(() -> {
                        userNameLabel.setText(emailF.getText().trim());
                        userRoleLabel.setText("Administrator");
                    });
                    refreshAllData();
                });
            }
        });
    }

    private void refreshAllData() throws Exception {
        String dash = api.getAuthorityDashboard();
        String analytics = api.getAuthorityAnalytics();
        String incsJson = api.getAuthorityIncidents();
        String resJson = api.getResources();
        String alertsJson = api.getAlerts();
        String inspJson = api.getInspections();
        String audJson = api.getAuditLogs();
        String hsJson = api.getGisHotspots();
        String riskFeatsJson = "";
        try {
            riskFeatsJson = api.getGisRiskFeatures();
        } catch (Exception ignored) {}

        String trendsJson = "";
        try {
            trendsJson = api.getRiskTrends("loc_25.270_91.732");
        } catch (Exception ignored) {}

        String latestHotspotRisk = "";
        try {
            latestHotspotRisk = api.request("GET", "/risk/loc_25.285_91.721", null);
        } catch (Exception ignored) {}

        List<String> incObjs = ApiClient.splitJsonObjectsInArray(incsJson, "incidents");
        List<String> resObjs = ApiClient.splitJsonObjectsInArray(resJson, "resources");
        List<String> alertObjs = ApiClient.splitJsonObjectsInArray(alertsJson, "alerts");
        List<String> inspObjs = ApiClient.splitJsonObjectsInArray(inspJson, "inspections");
        List<String> hsObjs = ApiClient.splitJsonObjectsInArray(hsJson, "hotspots");
        List<String> riskFeatObjs = riskFeatsJson.isEmpty() ? List.of() : ApiClient.splitJsonObjectsInArray(riskFeatsJson, "features");
        List<String> trendPts = trendsJson.isEmpty() ? List.of() : ApiClient.splitJsonObjectsInArray(trendsJson, "timeline");

        // Sum state distribution counts from /authority/analytics
        int modCount = 0;
        int lowCount = 0;
        var modMatcher = java.util.regex.Pattern.compile("\"MODERATE\"\\s*:\\s*(\\d+)").matcher(analytics);
        while (modMatcher.find()) modCount += Integer.parseInt(modMatcher.group(1));
        var lowMatcher = java.util.regex.Pattern.compile("\"LOW\"\\s*:\\s*(\\d+)").matcher(analytics);
        while (lowMatcher.find()) lowCount += Integer.parseInt(lowMatcher.group(1));
        final int finalModCount = modCount;
        final int finalLowCount = lowCount;
        final String finalLatestRisk = latestHotspotRisk;

        Platform.runLater(() -> {
            int high = Integer.parseInt(ApiClient.extractJsonNumber(dash, "high_risk_locations"));
            int crit = Integer.parseInt(ApiClient.extractJsonNumber(dash, "critical_risk_locations"));
            int totalRisk = Integer.parseInt(ApiClient.extractJsonNumber(dash, "total_risk_assessments"));
            int pendingInc = Integer.parseInt(ApiClient.extractJsonNumber(dash, "pending"));
            kpiHighRisk.setText(String.valueOf(high + crit));
            kpiModRisk.setText(String.valueOf(finalModCount));
            kpiLowRisk.setText(String.valueOf(finalLowCount));
            kpiActiveInc.setText(ApiClient.extractJsonNumber(dash, "total"));
            kpiShelters.setText(ApiClient.extractJsonNumber(dash, "verified_resources"));
            incidentBadge.setText(String.valueOf(pendingInc));
            syncLabel.setText("Last sync: " + LocalDateTime.now().format(DateTimeFormatter.ofPattern("HH:mm:ss")));
            livePill.setText("● LIVE");
            livePill.setStyle("-fx-background-color: #10B981; -fx-text-fill: #053324; -fx-font-size: 10px; -fx-font-weight: bold; -fx-padding: 4 10; -fx-background-radius: 12;");

            if (!finalLatestRisk.isEmpty()) {
                double score = Double.parseDouble(ApiClient.extractJsonNumber(finalLatestRisk, "risk_score"));
                String locName = ApiClient.extractJsonString(finalLatestRisk, "location_name");
                String explain = ApiClient.extractJsonString(finalLatestRisk, "explanation");
                String r24 = ApiClient.extractJsonNumber(finalLatestRisk, "rainfall_24h_mm");
                String slope = ApiClient.extractJsonNumber(finalLatestRisk, "slope_deg");
                gaugeScoreLabel.setText(String.format("%.0f", score));
                gaugeArc.setLength(-(score / 100.0) * 360.0);
                rain24Label.setText(("0".equals(r24) ? "--" : r24) + " mm");
                slopeLabel.setText(("0".equals(slope) ? "--" : slope + "°") + (locName.isEmpty() ? "" : " (" + locName + ")"));
                if (!explain.isEmpty()) xaiWhyLabel.setText(explain);
            }

            riskTrendChart.getData().clear();
            if (!trendPts.isEmpty()) {
                XYChart.Series<String, Number> ts = new XYChart.Series<>();
                int startIdx = Math.max(0, trendPts.size() - 6);
                for (int i = startIdx; i < trendPts.size(); i++) {
                    double sc = Double.parseDouble(ApiClient.extractJsonNumber(trendPts.get(i), "risk_score"));
                    String tStr = ApiClient.extractJsonString(trendPts.get(i), "assessment_time");
                    String lbl = tStr.length() >= 16 ? tStr.substring(5, 10) + " " + tStr.substring(11, 16) : "T" + (i + 1);
                    ts.getData().add(new XYChart.Data<>(lbl, sc));
                }
                riskTrendChart.getData().add(ts);
            }

            incidentRows.clear();
            recentIncidentsBox.getChildren().clear();
            for (int i = 0; i < incObjs.size(); i++) {
                String o = incObjs.get(i);
                IncidentRow row = new IncidentRow(
                        ApiClient.extractJsonString(o, "id"),
                        ApiClient.extractJsonString(o, "incident_category"),
                        ApiClient.extractJsonString(o, "state"),
                        ApiClient.extractJsonString(o, "status"),
                        ApiClient.extractJsonString(o, "description")
                );
                incidentRows.add(row);
                if (i < 3) {
                    Label l = new Label("• " + row.category.get() + " (" + row.status.get() + ") — " + row.state.get());
                    l.setStyle("-fx-font-size: 12px; -fx-text-fill: #334155;");
                    recentIncidentsBox.getChildren().add(l);
                }
            }

            resourceRows.clear();
            for (String o : resObjs) {
                resourceRows.add(new ResourceRow(
                        ApiClient.extractJsonString(o, "resource_id"),
                        ApiClient.extractJsonString(o, "resource_name"),
                        ApiClient.extractJsonString(o, "resource_type"),
                        ApiClient.extractJsonString(o, "verification_status"),
                        ApiClient.extractJsonString(o, "operational_status"),
                        ApiClient.extractJsonString(o, "availability_status"),
                        ApiClient.extractJsonString(o, "state"),
                        ApiClient.extractJsonString(o, "district"),
                        ApiClient.extractJsonString(o, "address"),
                        ApiClient.extractJsonNumber(o, "latitude"),
                        ApiClient.extractJsonNumber(o, "longitude"),
                        ApiClient.extractJsonString(o, "contact_number"),
                        o.contains("\"capacity\":null") ? "" : ApiClient.extractJsonNumber(o, "capacity"),
                        o.contains("\"current_occupancy\":null") ? "" : ApiClient.extractJsonNumber(o, "current_occupancy"),
                        ApiClient.extractJsonString(o, "description"),
                        ApiClient.extractJsonString(o, "updated_at"),
                        ApiClient.extractJsonString(o, "source")
                ));
            }

            alertRows.clear();
            for (String o : alertObjs) {
                alertRows.add(new AlertRow(
                        ApiClient.extractJsonString(o, "alert_id"),
                        ApiClient.extractJsonString(o, "severity"),
                        ApiClient.extractJsonString(o, "title"),
                        ApiClient.extractJsonString(o, "state"),
                        ApiClient.extractJsonString(o, "approval_status")
                ));
            }

            inspectionRows.clear();
            for (String o : inspObjs) {
                inspectionRows.add(new InspectionRow(
                        ApiClient.extractJsonString(o, "inspection_id"),
                        ApiClient.extractJsonString(o, "officer_id"),
                        ApiClient.extractJsonString(o, "state"),
                        ApiClient.extractJsonString(o, "status"),
                        ApiClient.extractJsonString(o, "observations")
                ));
            }

            lastHotspots = hsObjs;
            drawMapCanvas(dashMapCanvas, hsObjs);
            drawMapCanvas(monitorMapCanvas, hsObjs);
            auditRows.clear();
            for (String ao : ApiClient.splitJsonObjectsInArray(audJson, "logs")) {
                String ts = ApiClient.extractJsonString(ao, "timestamp");
                auditRows.add(new AuditRow(
                        ts.length() >= 19 ? ts.substring(0, 19) + "Z" : ts,
                        ApiClient.extractJsonString(ao, "actor_role"),
                        ApiClient.extractJsonString(ao, "action"),
                        ApiClient.extractJsonString(ao, "target_type"),
                        ApiClient.extractJsonString(ao, "target_id")
                ));
            }

            // Populate Reports & Analytics KPIs, tables, and charts
            int pendingAlertsCnt = 0;
            for (AlertRow a : alertRows) {
                if ("PENDING_REVIEW".equalsIgnoreCase(a.status.get())) pendingAlertsCnt++;
            }
            int pendingResCnt = 0;
            int availVerShelters = 0;
            for (ResourceRow r : resourceRows) {
                if ("PENDING".equalsIgnoreCase(r.verification.get())) pendingResCnt++;
                if ("VERIFIED".equalsIgnoreCase(r.verification.get()) && "OPERATIONAL".equalsIgnoreCase(r.operational.get())
                        && ("AVAILABLE".equalsIgnoreCase(r.availability.get()) || "LIMITED".equalsIgnoreCase(r.availability.get()))) {
                    availVerShelters++;
                }
            }
            int verifiedIncCnt = 0;
            for (IncidentRow inc : incidentRows) {
                if ("VERIFIED".equalsIgnoreCase(inc.status.get())) verifiedIncCnt++;
            }
            repKpiIncidents.setText(String.valueOf(incidentRows.size()));
            repKpiShelters.setText(String.valueOf(availVerShelters));
            repKpiPending.setText(String.valueOf(pendingInc + pendingAlertsCnt + pendingResCnt));
            incidentResponseLabel.setText(String.format(
                    "Total Incidents: %d (%d verified, %d pending/other)\n" +
                    "Alerts Pending Review: %d (of %d total)\n" +
                    "Resources: %d total (%d verified & operational/available, %d pending verification)\n" +
                    "Field Inspections Logged: %d",
                    incidentRows.size(), verifiedIncCnt, Math.max(0, incidentRows.size() - verifiedIncCnt),
                    pendingAlertsCnt, alertRows.size(),
                    resourceRows.size(), availVerShelters, pendingResCnt,
                    inspectionRows.size()
            ));

            analyticsRows.clear();
            Map<String, int[]> regCounts = new LinkedHashMap<>();
            Map<String, String> regLatest = new HashMap<>();
            Map<String, String> regHighest = new HashMap<>();
            for (String f : riskFeatObjs) {
                String lid = ApiClient.extractJsonString(f, "location_id");
                String lname = ApiClient.extractJsonString(f, "location_name");
                String reg = ApiClient.extractJsonString(f, "region");
                if (reg.isEmpty()) reg = "Unassigned";
                String rcat = ApiClient.extractJsonString(f, "risk_category");
                String rscore = ApiClient.extractJsonNumber(f, "risk_score");
                String comp = ApiClient.extractJsonNumber(f, "completeness_score");
                String tsStr = ApiClient.extractJsonString(f, "timestamp");
                analyticsRows.add(new AnalyticsRow(
                        lid, lname.isEmpty() ? lid : lname, reg, rcat, rscore,
                        String.format("%.0f%%", Double.parseDouble(comp) * 100.0),
                        tsStr.length() >= 19 ? tsStr.substring(0, 19) + "Z" : tsStr
                ));
                int[] arr = regCounts.computeIfAbsent(reg, k -> new int[2]);
                arr[0]++;
                if ("HIGH".equalsIgnoreCase(rcat) || "CRITICAL".equalsIgnoreCase(rcat)) arr[1]++;
                if (!regLatest.containsKey(reg) || tsStr.compareTo(regLatest.get(reg)) > 0) {
                    regLatest.put(reg, tsStr.length() >= 16 ? tsStr.substring(0, 16) + "Z" : tsStr);
                }
                String curH = regHighest.getOrDefault(reg, "LOW");
                if ("CRITICAL".equalsIgnoreCase(rcat) || ("HIGH".equalsIgnoreCase(rcat) && !"CRITICAL".equalsIgnoreCase(curH))
                        || ("MODERATE".equalsIgnoreCase(rcat) && "LOW".equalsIgnoreCase(curH))) {
                    regHighest.put(reg, rcat);
                }
            }
            regionalRows.clear();
            for (Map.Entry<String, int[]> en : regCounts.entrySet()) {
                regionalRows.add(new RegionalRow(
                        en.getKey(),
                        String.valueOf(en.getValue()[0]),
                        String.valueOf(en.getValue()[1]),
                        regHighest.getOrDefault(en.getKey(), "LOW"),
                        regLatest.getOrDefault(en.getKey(), "N/A")
                ));
            }
            if (analyticsTrendChart != null) {
                analyticsTrendChart.getData().clear();
                if (!trendPts.isEmpty()) {
                    XYChart.Series<String, Number> ts2 = new XYChart.Series<>();
                    for (int i = Math.max(0, trendPts.size() - 8); i < trendPts.size(); i++) {
                        double sc = Double.parseDouble(ApiClient.extractJsonNumber(trendPts.get(i), "risk_score"));
                        String tStr = ApiClient.extractJsonString(trendPts.get(i), "assessment_time");
                        String lbl = tStr.length() >= 16 ? tStr.substring(5, 10) + " " + tStr.substring(11, 16) : "T" + (i + 1);
                        ts2.getData().add(new XYChart.Data<>(lbl, sc));
                    }
                    analyticsTrendChart.getData().add(ts2);
                }
            }
            refreshAnalyticsFilters.run();
        });
    }

    private static class MapState {
        int zoom = 9;
        double centerLat = 25.43;
        double centerLon = 91.75;
        double dragStartX, dragStartY;
        double dragStartTileX, dragStartTileY;
        boolean dragged;
        double selectedLat = Double.NaN;
        double selectedLon = Double.NaN;
        String selectedInfo = "Drag to pan • Scroll or +/- to zoom • Click to inspect";
        Label statusPill;
    }

    private static double lonToTileX(double lon, int zoom) {
        return (lon + 180.0) / 360.0 * (1 << zoom);
    }

    private static double latToTileY(double lat, int zoom) {
        double rad = Math.toRadians(lat);
        return (1.0 - Math.log(Math.tan(rad) + 1.0 / Math.cos(rad)) / Math.PI) / 2.0 * (1 << zoom);
    }

    private static double tileXToLon(double x, int zoom) {
        return x / (1 << zoom) * 360.0 - 180.0;
    }

    private static double tileYToLat(double y, int zoom) {
        double n = Math.PI - 2.0 * Math.PI * y / (1 << zoom);
        return Math.toDegrees(Math.atan(Math.sinh(n)));
    }

    private Node wrapInteractiveOsmMap(Canvas canvas, MapState state, double heightPx,
                                       java.util.function.BiConsumer<Double, Double> onPickCoord) {
        StackPane container = new StackPane();
        container.setMinSize(0, heightPx);
        container.setPrefHeight(heightPx);
        container.setMaxWidth(Double.MAX_VALUE);
        container.setStyle("-fx-background-color: #E2EAE5; -fx-background-radius: 10; -fx-border-color: #CBD5E1; -fx-border-radius: 10;");

        Pane canvasHost = new Pane(canvas);
        canvasHost.setMinSize(0, heightPx);
        canvasHost.setPrefSize(100, heightPx);
        canvasHost.setMaxSize(Double.MAX_VALUE, heightPx);
        canvas.setManaged(false);
        canvas.setHeight(heightPx);
        canvasHost.widthProperty().addListener((o, ov, nv) -> {
            double newW = Math.max(200.0, nv.doubleValue());
            if (Math.abs(newW - canvas.getWidth()) > 1.0) {
                canvas.setWidth(newW);
                canvas.setHeight(heightPx);
                drawMapCanvas(canvas, state, lastHotspots);
            }
        });

        Label statusPill = new Label(state.selectedInfo);
        statusPill.setStyle("-fx-background-color: rgba(255,255,255,0.92); -fx-text-fill: #0F172A; -fx-font-size: 11px; -fx-font-weight: bold; -fx-padding: 4 10; -fx-background-radius: 6; -fx-border-color: #CBD5E1; -fx-border-radius: 6;");
        state.statusPill = statusPill;

        String zBtnStyle = "-fx-background-color: rgba(255,255,255,0.94); -fx-text-fill: #0F172A; -fx-font-weight: bold; -fx-font-size: 12px; -fx-border-color: #CBD5E1; -fx-border-radius: 6; -fx-background-radius: 6; -fx-min-width: 28; -fx-min-height: 26; -fx-cursor: hand;";
        Button zoomInBtn = new Button("+");
        zoomInBtn.setStyle(zBtnStyle);
        zoomInBtn.setOnAction(e -> {
            if (state.zoom < 16) {
                state.zoom++;
                drawMapCanvas(canvas, state, lastHotspots);
            }
        });
        Button zoomOutBtn = new Button("−");
        zoomOutBtn.setStyle(zBtnStyle);
        zoomOutBtn.setOnAction(e -> {
            if (state.zoom > 5) {
                state.zoom--;
                drawMapCanvas(canvas, state, lastHotspots);
            }
        });
        Button resetBtn = new Button("Reset");
        resetBtn.setStyle(zBtnStyle + " -fx-font-size: 11px; -fx-padding: 3 8;");
        resetBtn.setOnAction(e -> {
            state.zoom = 9;
            state.centerLat = 25.43;
            state.centerLon = 91.75;
            state.selectedLat = Double.NaN;
            state.selectedLon = Double.NaN;
            state.selectedInfo = "Zoom 9 • Centered on Meghalaya / North Eastern India";
            drawMapCanvas(canvas, state, lastHotspots);
        });
        HBox zoomBar = new HBox(4, zoomInBtn, zoomOutBtn, resetBtn);
        zoomBar.setMaxSize(Region.USE_PREF_SIZE, Region.USE_PREF_SIZE);

        canvas.setCursor(javafx.scene.Cursor.OPEN_HAND);
        canvas.setOnMousePressed(e -> {
            state.dragStartX = e.getX();
            state.dragStartY = e.getY();
            state.dragStartTileX = lonToTileX(state.centerLon, state.zoom);
            state.dragStartTileY = latToTileY(state.centerLat, state.zoom);
            state.dragged = false;
            canvas.setCursor(javafx.scene.Cursor.CLOSED_HAND);
        });
        canvas.setOnMouseDragged(e -> {
            double dx = e.getX() - state.dragStartX;
            double dy = e.getY() - state.dragStartY;
            if (Math.hypot(dx, dy) > 3) state.dragged = true;
            double newTx = state.dragStartTileX - dx / 256.0;
            double newTy = state.dragStartTileY - dy / 256.0;
            state.centerLon = Math.max(-179.9, Math.min(179.9, tileXToLon(newTx, state.zoom)));
            state.centerLat = Math.max(-80.0, Math.min(80.0, tileYToLat(newTy, state.zoom)));
            drawMapCanvas(canvas, state, lastHotspots);
        });
        canvas.setOnMouseReleased(e -> canvas.setCursor(javafx.scene.Cursor.OPEN_HAND));
        canvas.setOnScroll(e -> {
            if (e.getDeltaY() > 0 && state.zoom < 16) state.zoom++;
            else if (e.getDeltaY() < 0 && state.zoom > 5) state.zoom--;
            drawMapCanvas(canvas, state, lastHotspots);
            e.consume();
        });
        canvas.setOnMouseClicked(e -> {
            if (state.dragged) return;
            double w = canvas.getWidth(), h = canvas.getHeight();
            double cX = lonToTileX(state.centerLon, state.zoom);
            double cY = latToTileY(state.centerLat, state.zoom);
            // Check hotspot hit first
            for (String hObj : lastHotspots) {
                var coordM = java.util.regex.Pattern.compile("\"coordinates\"\\s*:\\s*\\[\\s*(-?\\d+(?:\\.\\d+)?)\\s*,\\s*(-?\\d+(?:\\.\\d+)?)\\s*\\]").matcher(hObj);
                if (!coordM.find()) continue;
                double hLon = Double.parseDouble(coordM.group(1));
                double hLat = Double.parseDouble(coordM.group(2));
                double px = w / 2.0 + (lonToTileX(hLon, state.zoom) - cX) * 256.0;
                double py = h / 2.0 + (latToTileY(hLat, state.zoom) - cY) * 256.0;
                if (Math.hypot(e.getX() - px, e.getY() - py) <= 13) {
                    String name = ApiClient.extractJsonString(hObj, "location_name");
                    String cat = ApiClient.extractJsonString(hObj, "risk_category");
                    String sc = ApiClient.extractJsonNumber(hObj, "risk_score");
                    state.selectedLat = hLat;
                    state.selectedLon = hLon;
                    state.selectedInfo = String.format("%s • %s (%s/100) • %.4f, %.4f", name, cat, sc, hLat, hLon);
                    if (onPickCoord != null) onPickCoord.accept(hLat, hLon);
                    drawMapCanvas(canvas, state, lastHotspots);
                    return;
                }
            }
            double clickTx = cX + (e.getX() - w / 2.0) / 256.0;
            double clickTy = cY + (e.getY() - h / 2.0) / 256.0;
            double cLat = tileYToLat(clickTy, state.zoom);
            double cLon = tileXToLon(clickTx, state.zoom);
            state.selectedLat = cLat;
            state.selectedLon = cLon;
            state.selectedInfo = String.format("Selected: %.4f°N, %.4f°E (Zoom %d)", cLat, cLon, state.zoom);
            if (onPickCoord != null) onPickCoord.accept(cLat, cLon);
            drawMapCanvas(canvas, state, lastHotspots);
        });

        StackPane.setAlignment(zoomBar, Pos.TOP_LEFT);
        StackPane.setMargin(zoomBar, new Insets(8, 0, 0, 8));
        StackPane.setAlignment(statusPill, Pos.BOTTOM_LEFT);
        StackPane.setMargin(statusPill, new Insets(0, 0, 8, 8));
        container.getChildren().addAll(canvasHost, zoomBar, statusPill);
        drawMapCanvas(canvas, state, lastHotspots);
        return container;
    }

    private void fetchOsmTileAsync(int z, int x, int y) {
        String key = z + "/" + x + "/" + y;
        if (osmTileCache.containsKey(key) || !osmLoadingTiles.add(key)) return;
        String url = "https://tile.openstreetmap.org/" + z + "/" + x + "/" + y + ".png";
        new Thread(() -> {
            try {
                var req = java.net.http.HttpRequest.newBuilder()
                        .uri(java.net.URI.create(url))
                        .header("User-Agent", "GeoSense-Authority-Desktop/1.0")
                        .timeout(java.time.Duration.ofSeconds(10))
                        .GET()
                        .build();
                var resp = tileHttp.send(req, java.net.http.HttpResponse.BodyHandlers.ofInputStream());
                if (resp.statusCode() == 200) {
                    Image tile = new Image(resp.body());
                    if (!tile.isError()) {
                        osmTileCache.put(key, tile);
                        Platform.runLater(() -> {
                            drawMapCanvas(dashMapCanvas, lastHotspots);
                            drawMapCanvas(monitorMapCanvas, lastHotspots);
                        });
                    }
                }
            } catch (Exception ignored) {
            } finally {
                osmLoadingTiles.remove(key);
            }
        }).start();
    }

    private void drawMapCanvas(Canvas canvas, List<String> hotspots) {
        MapState st = (canvas == dashMapCanvas) ? dashMapState : monitorMapState;
        drawMapCanvas(canvas, st, hotspots);
    }

    private void drawMapCanvas(Canvas canvas, MapState state, List<String> hotspots) {
        GraphicsContext gc = canvas.getGraphicsContext2D();
        double w = canvas.getWidth(), h = canvas.getHeight();
        if (w <= 0 || h <= 0) return;
        gc.setFill(Color.web("#E2EAE5"));
        gc.fillRoundRect(0, 0, w, h, 10, 10);

        int zoom = state.zoom;
        double centerLat = state.centerLat;
        double centerLon = state.centerLon;
        double centerX = lonToTileX(centerLon, zoom);
        double centerY = latToTileY(centerLat, zoom);
        if (state.statusPill != null) {
            state.statusPill.setText(state.selectedInfo + "  |  Z" + zoom);
        }

        double topLeftTileX = centerX - (w / 2.0) / 256.0;
        double topLeftTileY = centerY - (h / 2.0) / 256.0;
        int minTx = (int) Math.floor(topLeftTileX);
        int maxTx = (int) Math.floor(centerX + (w / 2.0) / 256.0);
        int minTy = (int) Math.floor(topLeftTileY);
        int maxTy = (int) Math.floor(centerY + (h / 2.0) / 256.0);
        int maxIdx = (1 << zoom) - 1;

        boolean anyTile = false;
        for (int tx = minTx; tx <= maxTx; tx++) {
            for (int ty = minTy; ty <= maxTy; ty++) {
                if (tx < 0 || tx > maxIdx || ty < 0 || ty > maxIdx) continue;
                String key = zoom + "/" + tx + "/" + ty;
                Image tile = osmTileCache.get(key);
                double drawX = w / 2.0 + (tx - centerX) * 256.0;
                double drawY = h / 2.0 + (ty - centerY) * 256.0;
                if (tile != null) {
                    gc.drawImage(tile, drawX, drawY, 256, 256);
                    anyTile = true;
                } else {
                    fetchOsmTileAsync(zoom, tx, ty);
                }
            }
        }

        if (!anyTile) {
            gc.setStroke(Color.web("#CBD5E1"));
            gc.setLineWidth(1);
            for (int x = 40; x < w; x += 60) gc.strokeLine(x, 0, x, h);
            for (int y = 40; y < h; y += 60) gc.strokeLine(0, y, w, y);
        }

        // Plot unique hotspots at exact OpenStreetMap Web Mercator coordinates
        List<double[]> placedLabels = new ArrayList<>();
        Set<String> seenNames = new HashSet<>();

        for (int i = 0; i < hotspots.size(); i++) {
            String hObj = hotspots.get(i);
            String name = ApiClient.extractJsonString(hObj, "location_name");
            if (name.isEmpty() || !seenNames.add(name)) continue;
            String cat = ApiClient.extractJsonString(hObj, "risk_category");
            var coordM = java.util.regex.Pattern.compile("\"coordinates\"\\s*:\\s*\\[\\s*(-?\\d+(?:\\.\\d+)?)\\s*,\\s*(-?\\d+(?:\\.\\d+)?)\\s*\\]").matcher(hObj);
            if (!coordM.find()) continue;

            double lon = Double.parseDouble(coordM.group(1));
            double lat = Double.parseDouble(coordM.group(2));
            double px = w / 2.0 + (lonToTileX(lon, zoom) - centerX) * 256.0;
            double py = h / 2.0 + (latToTileY(lat, zoom) - centerY) * 256.0;
            if (px < 10 || px > w - 10 || py < 10 || py > h - 10) continue;

            gc.setFill(Color.web("#FFFFFF"));
            gc.fillOval(px - 7, py - 7, 14, 14);
            Color dotCol = Color.web("#10B981");
            if ("CRITICAL".equalsIgnoreCase(cat)) dotCol = Color.web("#DC2626");
            else if ("HIGH".equalsIgnoreCase(cat)) dotCol = Color.web("#F97316");
            else if ("MODERATE".equalsIgnoreCase(cat)) dotCol = Color.web("#EAB308");
            gc.setFill(dotCol);
            gc.fillOval(px - 5, py - 5, 10, 10);

            double lx = px + 9;
            double ly = py + 4;
            for (int attempt = 0; attempt < 8; attempt++) {
                boolean collides = false;
                for (double[] box : placedLabels) {
                    if (Math.abs(lx - box[0]) < 120 && Math.abs(ly - box[1]) < 18) {
                        collides = true;
                        break;
                    }
                }
                if (!collides) break;
                ly = (attempt % 2 == 0) ? py + 18 + (attempt / 2) * 18 : py - 14 - (attempt / 2) * 18;
            }
            lx = Math.max(8, Math.min(w - 148, lx));
            ly = Math.max(16, Math.min(h - 10, ly));
            placedLabels.add(new double[]{lx, ly});

            gc.setFill(Color.web("#FFFFFF", 0.90));
            gc.fillRoundRect(lx - 3, ly - 11, Math.min(145, name.length() * 6.5 + 8), 15, 4, 4);
            gc.setFill(Color.web("#0F172A"));
            gc.fillText(name, lx, ly);
        }

        if (!Double.isNaN(state.selectedLat) && !Double.isNaN(state.selectedLon)) {
            double sx = w / 2.0 + (lonToTileX(state.selectedLon, zoom) - centerX) * 256.0;
            double sy = h / 2.0 + (latToTileY(state.selectedLat, zoom) - centerY) * 256.0;
            if (sx >= 6 && sx <= w - 6 && sy >= 6 && sy <= h - 6) {
                gc.setStroke(Color.web("#053324"));
                gc.setLineWidth(2.2);
                gc.strokeOval(sx - 9, sy - 9, 18, 18);
                gc.setFill(Color.web("#0D8A5E"));
                gc.fillOval(sx - 4, sy - 4, 8, 8);
            }
        }

        // OSM Attribution badge
        gc.setFill(Color.web("#FFFFFF", 0.85));
        gc.fillRoundRect(w - 132, h - 18, 128, 15, 4, 4);
        gc.setFill(Color.web("#475569"));
        gc.fillText("© OpenStreetMap", w - 126, h - 7);
    }

    private VBox makeKpiCard(String title, Label valLbl, String accentHex, String sub) {
        Label t = new Label(title);
        t.setStyle("-fx-text-fill: #475569; -fx-font-size: 12px;");
        valLbl.setStyle("-fx-text-fill: #0F172A; -fx-font-size: 26px; -fx-font-weight: bold;");
        Label s = new Label(sub);
        s.setStyle("-fx-text-fill: " + accentHex + "; -fx-font-size: 11px;");
        VBox card = new VBox(4, t, valLbl, s);
        card.setStyle(CARD_STYLE);
        HBox.setHgrow(card, Priority.ALWAYS);
        return card;
    }

    private void runAsync(ThrowingRunnable r) {
        new Thread(() -> {
            try {
                r.run();
            } catch (Exception ex) {
                Platform.runLater(() -> {
                    String raw = ex.getMessage() == null ? "Request failed" : ex.getMessage();
                    String detail = ApiClient.extractJsonString(raw, "detail");
                    String cleanMsg = (detail != null && !detail.isEmpty()) ? detail : raw;
                    boolean isClientValidation = raw.contains("HTTP 400") || raw.contains("HTTP 403")
                            || raw.contains("HTTP 404") || raw.contains("HTTP 409") || raw.contains("HTTP 422");
                    if (isClientValidation) {
                        syncLabel.setText("Action blocked (see dialog)");
                        Alert alert = new Alert(Alert.AlertType.WARNING, cleanMsg, ButtonType.OK);
                        alert.setTitle("GeoSense Action Notice");
                        alert.setHeaderText("Action could not be completed");
                        alert.show();
                    } else {
                        syncLabel.setText("Err: " + cleanMsg);
                        livePill.setText("● OFFLINE");
                        livePill.setStyle("-fx-background-color: #EF4444; -fx-text-fill: #FFFFFF; -fx-font-size: 10px; -fx-font-weight: bold; -fx-padding: 4 10; -fx-background-radius: 12;");
                    }
                });
            }
        }).start();
    }

    @FunctionalInterface
    interface ThrowingRunnable {
        void run() throws Exception;
    }

    public static class IncidentRow {
        final SimpleStringProperty id, category, state, status, description;
        IncidentRow(String id, String category, String state, String status, String description) {
            this.id = new SimpleStringProperty(id); this.category = new SimpleStringProperty(category);
            this.state = new SimpleStringProperty(state); this.status = new SimpleStringProperty(status);
            this.description = new SimpleStringProperty(description);
        }
    }

    public static class ResourceRow {
        final SimpleStringProperty id, name, type, verification, operational, availability;
        final SimpleStringProperty state, district, address, latitude, longitude, contact, capacity, occupancy, description, updatedAt, source;
        ResourceRow(String id, String name, String type, String verification, String operational, String availability,
                    String state, String district, String address, String latitude, String longitude, String contact,
                    String capacity, String occupancy, String description, String updatedAt, String source) {
            this.id = new SimpleStringProperty(id); this.name = new SimpleStringProperty(name);
            this.type = new SimpleStringProperty(type); this.verification = new SimpleStringProperty(verification);
            this.operational = new SimpleStringProperty(operational); this.availability = new SimpleStringProperty(availability);
            this.state = new SimpleStringProperty(state); this.district = new SimpleStringProperty(district);
            this.address = new SimpleStringProperty(address); this.latitude = new SimpleStringProperty(latitude);
            this.longitude = new SimpleStringProperty(longitude); this.contact = new SimpleStringProperty(contact);
            this.capacity = new SimpleStringProperty(capacity); this.occupancy = new SimpleStringProperty(occupancy);
            this.description = new SimpleStringProperty(description); this.updatedAt = new SimpleStringProperty(updatedAt);
            this.source = new SimpleStringProperty(source);
        }
    }

    public static class AlertRow {
        final SimpleStringProperty id, severity, title, state, status;
        AlertRow(String id, String severity, String title, String state, String status) {
            this.id = new SimpleStringProperty(id); this.severity = new SimpleStringProperty(severity);
            this.title = new SimpleStringProperty(title); this.state = new SimpleStringProperty(state);
            this.status = new SimpleStringProperty(status);
        }
    }

    public static class InspectionRow {
        final SimpleStringProperty id, officerId, state, status, observations;
        InspectionRow(String id, String officerId, String state, String status, String observations) {
            this.id = new SimpleStringProperty(id); this.officerId = new SimpleStringProperty(officerId);
            this.state = new SimpleStringProperty(state); this.status = new SimpleStringProperty(status);
            this.observations = new SimpleStringProperty(observations);
        }
    }

    public static class AnalyticsRow {
        final SimpleStringProperty locationId, locationName, region, category, score, completeness, timestamp;
        AnalyticsRow(String locationId, String locationName, String region, String category, String score, String completeness, String timestamp) {
            this.locationId = new SimpleStringProperty(locationId); this.locationName = new SimpleStringProperty(locationName);
            this.region = new SimpleStringProperty(region); this.category = new SimpleStringProperty(category);
            this.score = new SimpleStringProperty(score); this.completeness = new SimpleStringProperty(completeness);
            this.timestamp = new SimpleStringProperty(timestamp);
        }
    }

    public static class RegionalRow {
        final SimpleStringProperty region, total, highCrit, highest, latestTime;
        RegionalRow(String region, String total, String highCrit, String highest, String latestTime) {
            this.region = new SimpleStringProperty(region); this.total = new SimpleStringProperty(total);
            this.highCrit = new SimpleStringProperty(highCrit); this.highest = new SimpleStringProperty(highest);
            this.latestTime = new SimpleStringProperty(latestTime);
        }
    }

    public static class AuditRow {
        final SimpleStringProperty timestamp, actorRole, action, targetType, targetId;
        AuditRow(String timestamp, String actorRole, String action, String targetType, String targetId) {
            this.timestamp = new SimpleStringProperty(timestamp); this.actorRole = new SimpleStringProperty(actorRole);
            this.action = new SimpleStringProperty(action); this.targetType = new SimpleStringProperty(targetType);
            this.targetId = new SimpleStringProperty(targetId);
        }
    }

    public static void main(String[] args) {
        launch(args);
    }
}
