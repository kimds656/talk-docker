// 경로: lib/features/auth/data/auth_api.dart
// 기능: 인증 API
//   POST /api/login              — 로그인 (server.js 가 body.email 을 받음)
//   POST /api/logout             — 로그아웃
//   POST /api/register           — 회원가입
//   POST /api/find-id            — 아이디(이메일) 찾기
//   POST /api/find-pw            — 비밀번호 찾기
//   POST /api/sso/login          — SSO 로그인
//   GET  /api/auth/cookie        — 쿠키 → JWT 교환
//
// 주의:
//   메소드 시그니처는 이전과 동일하게 [username] 인자를 유지하되,
//   서버 요구사항에 맞춰 body 키는 'email' 로 전송합니다.
//   (server.js: const { email, password } = req.body)

import 'package:dio/dio.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../core/network/dio_client.dart';

class LoginResult {
  const LoginResult({required this.token, required this.user});
  final String token;
  final Map<String, dynamic> user;
}

class AuthApi {
  AuthApi(this._dio);
  final Dio _dio;

  /// 로그인 — server.js: POST /api/login
  /// 서버 요구 body: { email, password }
  /// 응답: { token, user: {...} }
  Future<LoginResult> login({
    required String username,   // ← 이름은 username 이지만 실제로는 이메일 입력값
    required String password,
    String? otp,
  }) async {
    final res = await _dio.post<Map<String, dynamic>>(
      '/login',
      data: {
        'email': username,        // ← 서버가 email 키로 받음
        'password': password,
        if (otp != null && otp.isNotEmpty) 'otp': otp,
      },
    );
    final data = res.data ?? const {};
    return LoginResult(
      token: (data['token'] ?? '').toString(),
      user: (data['user'] as Map?)?.cast<String, dynamic>() ?? {},
    );
  }

  /// 로그아웃
  Future<void> logout() async {
    try {
      await _dio.post<void>('/logout');
    } catch (_) {}
  }

  /// 회원가입 — server.js: POST /api/register
  Future<void> register({
    required String email,
    required String password,
    required String username,
    String? tenantCode,
    String? phone,
  }) async {
    await _dio.post<void>(
      '/register',
      data: {
        'email': email,
        'password': password,
        'username': username,
        if (tenantCode != null) 'tenantCode': tenantCode,
        if (phone != null) 'phone': phone,
      },
    );
  }

  /// 아이디(이메일) 찾기
  Future<List<String>> findId({required String email}) async {
    final res = await _dio.post<Map<String, dynamic>>(
      '/find-id',
      data: {'email': email},
    );
    final data = res.data ?? const {};
    return ((data['usernames'] as List?) ?? const [])
        .map((e) => e.toString())
        .toList(growable: false);
  }

  /// 비밀번호 재설정 메일 발송
  Future<void> findPassword({
    required String email,
    String? username,
  }) async {
    await _dio.post<void>(
      '/find-pw',
      data: {
        'email': email,
        if (username != null) 'username': username,
      },
    );
  }

  /// SSO 로그인
  Future<LoginResult> ssoLogin({required String externalToken}) async {
    final res = await _dio.post<Map<String, dynamic>>(
      '/sso/login',
      data: {'externalToken': externalToken},
    );
    final data = res.data ?? const {};
    return LoginResult(
      token: (data['token'] ?? '').toString(),
      user: (data['user'] as Map?)?.cast<String, dynamic>() ?? {},
    );
  }

  /// 쿠키 기반 자동로그인
  Future<LoginResult?> tryRestoreFromCookie() async {
    try {
      final res = await _dio.get<Map<String, dynamic>>('/auth/cookie');
      final data = res.data ?? const {};
      final token = (data['token'] ?? '').toString();
      if (token.isEmpty) return null;
      return LoginResult(
        token: token,
        user: (data['user'] as Map?)?.cast<String, dynamic>() ?? {},
      );
    } catch (_) {
      return null;
    }
  }
}

final authApiProvider = Provider<AuthApi>((ref) {
  return AuthApi(ref.watch(dioProvider));
});
