// lib/core/network/dio_client.dart
// HTTP 클라이언트 — dio + 인터셉터.
// JWT 자동 첨부 / 401 → onUnauthorized 콜백 (App.dart 에서 등록 → forceLogout 연결)

import 'package:dio/dio.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../config/env.dart';
import '../storage/secure_storage_service.dart';
import '../utils/app_logger.dart';

class DioClient {
  DioClient(this._storage) {
    _dio = Dio(
      BaseOptions(
        baseUrl: Env.apiBase,
        connectTimeout: Env.apiTimeout,
        receiveTimeout: Env.apiTimeout,
        headers: {'Content-Type': 'application/json'},
      ),
    );

    _dio.interceptors.add(_authInterceptor());
    _dio.interceptors.add(_loggingInterceptor());
  }

  late final Dio _dio;
  final SecureStorageService _storage;

  /// 401 발생 시 외부에서 등록하는 콜백.
  /// app.dart 에서 ref 를 갖고 있을 때 등록 → AuthNotifier.forceLogout() 호출.
  Future<void> Function()? onUnauthorized;

  Dio get dio => _dio;

  // ── JWT 자동 첨부 + 401 처리 ──────────────
  Interceptor _authInterceptor() {
    return InterceptorsWrapper(
      onRequest: (options, handler) async {
        final token = await _storage.getAccessToken();
        if (token != null && token.isNotEmpty) {
          options.headers['Authorization'] = 'Bearer $token';
        }
        handler.next(options);
      },
      onError: (error, handler) async {
        if (error.response?.statusCode == 401) {
          AppLogger.w('401 Unauthorized — 강제 로그아웃');
          // 등록된 콜백 호출 (AuthNotifier.forceLogout) → 라우터 자동 전환
          if (onUnauthorized != null) {
            try {
              await onUnauthorized!();
            } catch (e) {
              AppLogger.e('onUnauthorized 콜백 실패', e);
            }
          } else {
            // 콜백 미등록 (안전망) — 토큰만이라도 비움
            await _storage.clearAll();
          }
        }
        handler.next(error);
      },
    );
  }

  // ── 디버그 로깅 (개발 모드만) ──────────────
  Interceptor _loggingInterceptor() {
    return InterceptorsWrapper(
      onRequest: (options, handler) {
        if (Env.isDevelopment) {
          AppLogger.d('→ ${options.method} ${options.uri}');
        }
        handler.next(options);
      },
      onResponse: (response, handler) {
        if (Env.isDevelopment) {
          AppLogger.d('← ${response.statusCode} ${response.requestOptions.uri}');
          AppLogger.d('  body: ${response.data}'); 
        }
        handler.next(response);
      },
      onError: (error, handler) {
        AppLogger.e(
          'API 오류: ${error.requestOptions.uri}',
          error,
          error.stackTrace,
        );
        handler.next(error);
      },
    );
  }
}

// ────────────────────────────────────────────
// Riverpod Provider
// ────────────────────────────────────────────
final dioClientProvider = Provider<DioClient>((ref) {
  final storage = ref.watch(secureStorageProvider);
  return DioClient(storage);
});

final dioProvider = Provider<Dio>((ref) {
  return ref.watch(dioClientProvider).dio;
});
