package com.inkpad.notes;

import android.content.res.AssetManager;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.Inet4Address;
import java.net.InetAddress;
import java.net.NetworkInterface;
import java.net.ServerSocket;
import java.net.Socket;
import java.net.URLDecoder;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.SecureRandom;
import java.util.ArrayList;
import java.util.Collections;
import java.util.Enumeration;
import java.util.HashMap;
import java.util.Iterator;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicInteger;
import javax.crypto.SecretKeyFactory;
import javax.crypto.spec.PBEKeySpec;
import org.json.JSONArray;
import org.json.JSONObject;

@CapacitorPlugin(name = "LocalNetwork")
public class LocalNetworkPlugin extends Plugin {

    private static final int DEFAULT_PORT = 8765;
    private static final int MAX_BODY_BYTES = 10 * 1024 * 1024;
    private static final long TOKEN_TTL_MS = 12L * 60L * 60L * 1000L;
    private static final long RATE_WINDOW_MS = 60L * 1000L;
    private static final int MAX_LOGIN_ATTEMPTS = 5;
    private static final int PBKDF2_ITERATIONS = 65536;

    private final SecureRandom secureRandom = new SecureRandom();
    private final Object stateLock = new Object();
    private final ConcurrentHashMap<String, SessionInfo> sessions = new ConcurrentHashMap<>();
    private final ConcurrentHashMap<String, RateEntry> rateLimits = new ConcurrentHashMap<>();
    private final AtomicInteger workspaceVersion = new AtomicInteger(1);

    private volatile ServerSocket serverSocket;
    private volatile boolean running = false;
    private volatile int activePort = DEFAULT_PORT;
    private volatile byte[] passwordSalt;
    private volatile byte[] passwordHash;
    private volatile String workspaceJson =
        "{\"notes\":[],\"notebooks\":[],\"tags\":[],\"history\":[],\"nextId\":1}";

    private ExecutorService clientPool;

    private static class SessionInfo {
        final String ip;
        final String userAgent;
        final long createdAt;
        final long expiresAt;

        SessionInfo(String ip, String userAgent, long createdAt, long expiresAt) {
            this.ip = ip;
            this.userAgent = userAgent;
            this.createdAt = createdAt;
            this.expiresAt = expiresAt;
        }
    }

    private static class RateEntry {
        int count;
        long resetAt;

        RateEntry(int count, long resetAt) {
            this.count = count;
            this.resetAt = resetAt;
        }
    }

    @PluginMethod
    public void getStatus(PluginCall call) {
        pruneExpiredSessions();
        call.resolve(buildStatusObject());
    }

    @PluginMethod
    public void startServer(PluginCall call) {
        int port = call.getInt("port", DEFAULT_PORT);
        String password = call.getString("password", "");
        String initialWorkspace = call.getString("workspaceJson", null);

        if (port < 1024 || port > 65535 || port == 3000) {
            call.reject("Port must be between 1024 and 65535.");
            return;
        }
        String trimmedPassword = password != null ? password.trim() : "";
        if (trimmedPassword.length() < 4 || trimmedPassword.length() > 128) {
            call.reject("Password must be between 4 and 128 characters.");
            return;
        }

        try {
            byte[] salt = new byte[16];
            secureRandom.nextBytes(salt);
            byte[] hash = pbkdf2(trimmedPassword, salt);

            synchronized (stateLock) {
                stopInternal();
                this.passwordSalt = salt;
                this.passwordHash = hash;
                if (initialWorkspace != null && !initialWorkspace.isEmpty()) {
                    this.workspaceJson = initialWorkspace;
                    this.workspaceVersion.incrementAndGet();
                }

                ServerSocket ss = new ServerSocket(port, 50, InetAddress.getByName("0.0.0.0"));
                this.serverSocket = ss;
                this.activePort = port;
                this.running = true;
                this.clientPool = Executors.newCachedThreadPool();

                Thread acceptThread = new Thread(() -> acceptLoop(ss), "InkPadLanAccept");
                acceptThread.setDaemon(true);
                acceptThread.start();
            }

            call.resolve(buildStatusObject());
        } catch (Exception e) {
            stopInternal();
            call.reject("Failed to start local server: " + e.getMessage(), e);
        }
    }

    @PluginMethod
    public void stopServer(PluginCall call) {
        synchronized (stateLock) {
            stopInternal();
            passwordSalt = null;
            passwordHash = null;
        }
        call.resolve(buildStatusObject());
    }

    @PluginMethod
    public void updatePassword(PluginCall call) {
        String password = call.getString("password", "");
        String trimmed = password != null ? password.trim() : "";
        if (trimmed.length() < 4 || trimmed.length() > 128) {
            call.reject("Password must be between 4 and 128 characters.");
            return;
        }
        try {
            byte[] salt = new byte[16];
            secureRandom.nextBytes(salt);
            byte[] hash = pbkdf2(trimmed, salt);
            synchronized (stateLock) {
                this.passwordSalt = salt;
                this.passwordHash = hash;
                this.sessions.clear();
            }
            call.resolve(buildStatusObject());
        } catch (Exception e) {
            call.reject("Failed to update password: " + e.getMessage(), e);
        }
    }

    @PluginMethod
    public void revokeAllSessions(PluginCall call) {
        sessions.clear();
        call.resolve(buildStatusObject());
    }

    @PluginMethod
    public void updateWorkspace(PluginCall call) {
        String json = call.getString("workspaceJson", null);
        if (json == null || json.isEmpty()) {
            call.reject("Missing workspaceJson");
            return;
        }
        this.workspaceJson = json;
        int v = this.workspaceVersion.incrementAndGet();
        JSObject ret = new JSObject();
        ret.put("ok", true);
        ret.put("version", v);
        call.resolve(ret);
    }

    @Override
    protected void handleOnDestroy() {
        stopInternal();
        super.handleOnDestroy();
    }

    private void stopInternal() {
        running = false;
        sessions.clear();
        rateLimits.clear();
        ServerSocket ss = serverSocket;
        serverSocket = null;
        if (ss != null) {
            try {
                ss.close();
            } catch (IOException ignored) {
            }
        }
        ExecutorService pool = clientPool;
        clientPool = null;
        if (pool != null) {
            pool.shutdownNow();
        }
    }

    private void acceptLoop(ServerSocket ss) {
        while (running && !ss.isClosed()) {
            try {
                Socket client = ss.accept();
                ExecutorService pool = clientPool;
                if (pool != null && !pool.isShutdown()) {
                    pool.submit(() -> handleClient(client));
                } else {
                    client.close();
                }
            } catch (IOException ignored) {
                if (!running) break;
            }
        }
    }

    private void handleClient(Socket socket) {
        try (Socket s = socket) {
            s.setSoTimeout(15000);
            InputStream in = s.getInputStream();
            OutputStream out = s.getOutputStream();

            String remoteIp =
                s.getInetAddress() != null ? s.getInetAddress().getHostAddress() : "unknown";

            ByteArrayOutputStream headerBuf = new ByteArrayOutputStream();
            byte[] one = new byte[1];
            int matchState = 0;
            while (headerBuf.size() < 32768) {
                int r = in.read(one);
                if (r == -1) return;
                headerBuf.write(one[0]);
                byte b = one[0];
                if (matchState == 0 && b == '\r') matchState = 1;
                else if (matchState == 1 && b == '\n') matchState = 2;
                else if (matchState == 2 && b == '\r') matchState = 3;
                else if (matchState == 3 && b == '\n') break;
                else matchState = (b == '\r') ? 1 : 0;
            }

            String headerText = new String(headerBuf.toByteArray(), StandardCharsets.ISO_8859_1);
            String[] lines = headerText.split("\r\n");
            if (lines.length == 0) return;

            String[] reqLine = lines[0].split(" ");
            if (reqLine.length < 2) return;
            String method = reqLine[0].toUpperCase(Locale.ROOT);
            String rawTarget = reqLine[1];
            int qIdx = rawTarget.indexOf('?');
            String reqPath = qIdx >= 0 ? rawTarget.substring(0, qIdx) : rawTarget;

            Map<String, String> headers = new HashMap<>();
            for (int i = 1; i < lines.length; i++) {
                int colon = lines[i].indexOf(':');
                if (colon > 0) {
                    headers.put(
                        lines[i].substring(0, colon).trim().toLowerCase(Locale.ROOT),
                        lines[i].substring(colon + 1).trim()
                    );
                }
            }

            int contentLength = 0;
            String clStr = headers.get("content-length");
            if (clStr != null) {
                try {
                    contentLength = Integer.parseInt(clStr);
                } catch (NumberFormatException ignored) {
                    sendJson(out, 400, "{\"error\":\"Invalid Content-Length\"}");
                    return;
                }
            }
            if (contentLength < 0 || contentLength > MAX_BODY_BYTES) {
                sendJson(out, 413, "{\"error\":\"Payload too large\"}");
                return;
            }

            byte[] bodyBytes = new byte[contentLength];
            int totalRead = 0;
            while (totalRead < contentLength) {
                int read = in.read(bodyBytes, totalRead, contentLength - totalRead);
                if (read == -1) break;
                totalRead += read;
            }
            String body = new String(bodyBytes, 0, totalRead, StandardCharsets.UTF_8);

            if (reqPath.equals("/api/lan/mode") && method.equals("GET")) {
                JSONObject obj = new JSONObject();
                obj.put("isLanClient", true);
                obj.put("serverRunning", true);
                obj.put("port", activePort);
                obj.put("hasPassword", true);
                obj.put("envLocked", false);
                obj.put("activeClients", sessions.size());
                obj.put("workspaceVersion", workspaceVersion.get());
                sendJson(out, 200, obj.toString());
                return;
            }

            if (reqPath.equals("/api/lan/login") && method.equals("POST")) {
                long now = System.currentTimeMillis();
                RateEntry rate = rateLimits.get(remoteIp);
                if (rate != null && now <= rate.resetAt && rate.count >= MAX_LOGIN_ATTEMPTS) {
                    long retry = Math.max(1L, (rate.resetAt - now + 999L) / 1000L);
                    sendJson(
                        out,
                        429,
                        "{\"error\":\"Too many failed password attempts. Try again in " + retry + "s.\"}"
                    );
                    return;
                }

                JSONObject jsonBody = new JSONObject(body.isEmpty() ? "{}" : body);
                String password = jsonBody.optString("password", "");
                if (!verifyPassword(password)) {
                    recordFailedAttempt(remoteIp);
                    sendJson(out, 401, "{\"error\":\"Incorrect local network password\"}");
                    return;
                }

                rateLimits.remove(remoteIp);
                String token = createToken();
                String ua = headers.getOrDefault("user-agent", "LAN Browser");
                if (ua.length() > 120) ua = ua.substring(0, 120);
                sessions.put(token, new SessionInfo(remoteIp, ua, now, now + TOKEN_TTL_MS));

                JSONObject res = new JSONObject();
                res.put("token", token);
                res.put("role", "CLIENT");
                res.put("workspace", new JSONObject(workspaceJson));
                res.put("version", workspaceVersion.get());
                sendJson(out, 200, res.toString());
                return;
            }

            if (reqPath.equals("/api/lan/logout") && method.equals("POST")) {
                String token = extractBearerToken(headers);
                if (token != null) sessions.remove(token);
                sendJson(out, 200, "{\"ok\":true}");
                return;
            }

            if (reqPath.equals("/api/lan/workspace")) {
                String token = authenticateRequest(headers);
                if (token == null) {
                    sendJson(out, 401, "{\"error\":\"Authentication required\"}");
                    return;
                }
                if (method.equals("GET")) {
                    JSONObject res = new JSONObject();
                    res.put("workspace", new JSONObject(workspaceJson));
                    res.put("version", workspaceVersion.get());
                    sendJson(out, 200, res.toString());
                    return;
                }
                if (method.equals("PUT")) {
                    JSONObject reqObj = new JSONObject(body.isEmpty() ? "{}" : body);
                    JSONObject wsObj = reqObj.has("workspace")
                        ? reqObj.getJSONObject("workspace")
                        : reqObj;
                    if (!wsObj.has("notes") || !wsObj.has("notebooks") || !wsObj.has("tags")) {
                        sendJson(out, 400, "{\"error\":\"Invalid workspace payload\"}");
                        return;
                    }
                    String updated = wsObj.toString();
                    this.workspaceJson = updated;
                    int nextV = this.workspaceVersion.incrementAndGet();

                    JSObject event = new JSObject();
                    event.put("workspaceJson", updated);
                    event.put("version", nextV);
                    notifyListeners("workspaceUpdated", event);

                    JSONObject res = new JSONObject();
                    res.put("ok", true);
                    res.put("version", nextV);
                    sendJson(out, 200, res.toString());
                    return;
                }
            }

            if (reqPath.startsWith("/api/")) {
                sendJson(out, 404, "{\"error\":\"Not found\"}");
                return;
            }

            if (!method.equals("GET") && !method.equals("HEAD")) {
                sendJson(out, 405, "{\"error\":\"Method not allowed\"}");
                return;
            }

            serveAsset(out, reqPath, method.equals("HEAD"));
        } catch (Exception ignored) {
        }
    }

    private void serveAsset(OutputStream out, String reqPath, boolean headOnly) throws IOException {
        String decoded;
        try {
            decoded = URLDecoder.decode(reqPath, StandardCharsets.UTF_8.name());
        } catch (Exception e) {
            sendText(out, 400, "Bad Request");
            return;
        }

        if (decoded.contains("..") || decoded.contains("\\") || decoded.indexOf('\0') >= 0) {
            sendText(out, 403, "Forbidden");
            return;
        }

        String rel = decoded.startsWith("/") ? decoded.substring(1) : decoded;
        if (rel.isEmpty()) rel = "index.html";

        AssetManager assets = getContext().getAssets();
        byte[] data = readAssetBytes(assets, "public/" + rel);
        String resolvedRel = rel;
        if (data == null) {
            data = readAssetBytes(assets, "public/index.html");
            resolvedRel = "index.html";
        }
        if (data == null) {
            sendText(out, 404, "Not Found");
            return;
        }

        String mime = guessMimeType(resolvedRel);
        String header =
            "HTTP/1.1 200 OK\r\n"
                + "Content-Type: " + mime + "\r\n"
                + "Content-Length: " + data.length + "\r\n"
                + "Cache-Control: no-store\r\n"
                + "Connection: close\r\n\r\n";
        out.write(header.getBytes(StandardCharsets.ISO_8859_1));
        if (!headOnly) {
            out.write(data);
        }
        out.flush();
    }

    private byte[] readAssetBytes(AssetManager assets, String path) {
        try (InputStream is = assets.open(path);
             ByteArrayOutputStream buffer = new ByteArrayOutputStream()) {
            byte[] chunk = new byte[8192];
            int n;
            while ((n = is.read(chunk)) != -1) {
                buffer.write(chunk, 0, n);
            }
            return buffer.toByteArray();
        } catch (IOException e) {
            return null;
        }
    }

    private String guessMimeType(String path) {
        String lower = path.toLowerCase(Locale.ROOT);
        if (lower.endsWith(".html")) return "text/html; charset=utf-8";
        if (lower.endsWith(".js") || lower.endsWith(".mjs")) return "application/javascript; charset=utf-8";
        if (lower.endsWith(".css")) return "text/css; charset=utf-8";
        if (lower.endsWith(".json")) return "application/json; charset=utf-8";
        if (lower.endsWith(".png")) return "image/png";
        if (lower.endsWith(".jpg") || lower.endsWith(".jpeg")) return "image/jpeg";
        if (lower.endsWith(".svg")) return "image/svg+xml";
        if (lower.endsWith(".webp")) return "image/webp";
        if (lower.endsWith(".woff2")) return "font/woff2";
        if (lower.endsWith(".ico")) return "image/x-icon";
        return "application/octet-stream";
    }

    private void sendJson(OutputStream out, int code, String json) throws IOException {
        byte[] bytes = json.getBytes(StandardCharsets.UTF_8);
        String reason = code == 200 ? "OK" : (code == 401 ? "Unauthorized" : (code == 429 ? "Too Many Requests" : "Error"));
        String header =
            "HTTP/1.1 " + code + " " + reason + "\r\n"
                + "Content-Type: application/json; charset=utf-8\r\n"
                + "Content-Length: " + bytes.length + "\r\n"
                + "Cache-Control: no-store\r\n"
                + "Connection: close\r\n\r\n";
        out.write(header.getBytes(StandardCharsets.ISO_8859_1));
        out.write(bytes);
        out.flush();
    }

    private void sendText(OutputStream out, int code, String text) throws IOException {
        byte[] bytes = text.getBytes(StandardCharsets.UTF_8);
        String header =
            "HTTP/1.1 " + code + " Error\r\n"
                + "Content-Type: text/plain; charset=utf-8\r\n"
                + "Content-Length: " + bytes.length + "\r\n"
                + "Connection: close\r\n\r\n";
        out.write(header.getBytes(StandardCharsets.ISO_8859_1));
        out.write(bytes);
        out.flush();
    }

    private byte[] pbkdf2(String password, byte[] salt) throws Exception {
        PBEKeySpec spec = new PBEKeySpec(password.toCharArray(), salt, PBKDF2_ITERATIONS, 256);
        SecretKeyFactory skf;
        try {
            skf = SecretKeyFactory.getInstance("PBKDF2WithHmacSHA256");
        } catch (java.security.NoSuchAlgorithmException e) {
            skf = SecretKeyFactory.getInstance("PBKDF2WithHmacSHA1");
        }
        return skf.generateSecret(spec).getEncoded();
    }

    private boolean verifyPassword(String password) {
        byte[] salt = this.passwordSalt;
        byte[] expected = this.passwordHash;
        if (salt == null || expected == null || password == null || password.isEmpty()) {
            return false;
        }
        try {
            byte[] derived = pbkdf2(password, salt);
            return MessageDigest.isEqual(derived, expected);
        } catch (Exception e) {
            return false;
        }
    }

    private void recordFailedAttempt(String ip) {
        long now = System.currentTimeMillis();
        RateEntry entry = rateLimits.get(ip);
        if (entry == null || now > entry.resetAt) {
            rateLimits.put(ip, new RateEntry(1, now + RATE_WINDOW_MS));
        } else {
            entry.count += 1;
        }
    }

    private String createToken() {
        byte[] bytes = new byte[32];
        secureRandom.nextBytes(bytes);
        StringBuilder sb = new StringBuilder(bytes.length * 2);
        for (byte b : bytes) {
            sb.append(String.format("%02x", b));
        }
        return sb.toString();
    }

    private String extractBearerToken(Map<String, String> headers) {
        String auth = headers.get("authorization");
        if (auth == null || !auth.startsWith("Bearer ")) return null;
        return auth.substring(7).trim();
    }

    private String authenticateRequest(Map<String, String> headers) {
        pruneExpiredSessions();
        String presented = extractBearerToken(headers);
        if (presented == null || presented.isEmpty()) return null;
        byte[] presentedBytes = presented.getBytes(StandardCharsets.UTF_8);
        for (String key : sessions.keySet()) {
            if (MessageDigest.isEqual(presentedBytes, key.getBytes(StandardCharsets.UTF_8))) {
                return key;
            }
        }
        return null;
    }

    private void pruneExpiredSessions() {
        long now = System.currentTimeMillis();
        Iterator<Map.Entry<String, SessionInfo>> it = sessions.entrySet().iterator();
        while (it.hasNext()) {
            if (now > it.next().getValue().expiresAt) {
                it.remove();
            }
        }
    }

    private List<String> getLocalLanUrls(int port) {
        List<String> urls = new ArrayList<>();
        try {
            Enumeration<NetworkInterface> ifaces = NetworkInterface.getNetworkInterfaces();
            while (ifaces != null && ifaces.hasMoreElements()) {
                NetworkInterface iface = ifaces.nextElement();
                if (!iface.isUp() || iface.isLoopback()) continue;
                for (InetAddress addr : Collections.list(iface.getInetAddresses())) {
                    if (addr instanceof Inet4Address && !addr.isLoopbackAddress() && addr.isSiteLocalAddress()) {
                        urls.add("http://" + addr.getHostAddress() + ":" + port);
                    }
                }
            }
        } catch (Exception ignored) {
        }
        return urls;
    }

    private JSObject buildStatusObject() {
        JSObject ret = new JSObject();
        ret.put("isLanClient", false);
        ret.put("serverRunning", running);
        ret.put("port", activePort);
        ret.put("hasPassword", passwordHash != null);
        ret.put("envLocked", false);
        ret.put("hostAuthenticated", true);
        ret.put("activeClients", sessions.size());
        ret.put("workspaceVersion", workspaceVersion.get());

        JSArray urlArr = new JSArray();
        if (running) {
            for (String u : getLocalLanUrls(activePort)) {
                urlArr.put(u);
            }
        }
        ret.put("urls", urlArr);

        JSArray clientsArr = new JSArray();
        for (SessionInfo info : sessions.values()) {
            JSObject c = new JSObject();
            c.put("ip", info.ip);
            c.put("userAgent", info.userAgent);
            c.put("connectedAt", info.createdAt);
            clientsArr.put(c);
        }
        ret.put("clients", clientsArr);
        return ret;
    }
}
