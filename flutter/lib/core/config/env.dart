// 환경 변수 — API / WebSocket / LiveKit URL.
// 빌드 시 --dart-define 으로 override 가능 (CI 에서 환경별 분기).

class Env {
  Env._();

  // ── API 베이스 ───────────────────────────────────
  static const String apiBase = String.fromEnvironment(
    'API_BASE',
    defaultValue: 'https://talk.k-fs.co.kr:50443/talk/api',
  );

  // ── WebSocket ────────────────────────────────────
  static const String wsUrl = String.fromEnvironment(
    'WS_URL',
    defaultValue: 'wss://talk.k-fs.co.kr:50443/talk/ws',
  );

  // ── LiveKit ─────────────────────────────────────
  static const String livekitUrl = String.fromEnvironment(
    'LIVEKIT_URL',
    defaultValue: 'wss://talk.k-fs.co.kr:50443/livekit',
  );

  // ── Sentry / 로깅 ───────────────────────────────
  static const String sentryDsn = String.fromEnvironment(
    'SENTRY_DSN',
    defaultValue: '',
  );

  // ── 환경 구분 ────────────────────────────────────
  static const String environment = String.fromEnvironment(
    'APP_ENV',
    defaultValue: 'development',
  );

  static bool get isProduction => environment == 'production';
  static bool get isDevelopment => environment == 'development';

  // ── 타임아웃 ─────────────────────────────────────
  static const Duration apiTimeout = Duration(seconds: 30);
  static const Duration wsReconnectDelay = Duration(seconds: 3);
  static const Duration wsHeartbeatInterval = Duration(seconds: 30);
}
