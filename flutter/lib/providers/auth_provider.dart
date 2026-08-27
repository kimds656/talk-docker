// 경로: lib/providers/auth_provider.dart
// 기능: 인증 상태 (Riverpod StateNotifier)
//   - 로그인: AuthApi.login → 토큰 저장 → currentUser 설정 → WsClient.connect()
//   - 자동 로그인: 앱 시작 시 토큰이 있으면 currentUser 복원 + WS 연결
//   - 로그아웃: 토큰 삭제 + WS 종료
//   - 프로필 편집: UsersApi.updateProfile / clearAvatar / uploadAvatarFile


import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../core/network/dio_client.dart';
import '../core/network/ws_client.dart';
import '../core/storage/secure_storage_service.dart';
import '../core/utils/app_logger.dart';
import '../features/auth/data/auth_api.dart';
import '../features/users/data/users_api.dart';
import '../models/user.dart';

class AuthState {
  final User? user;
  final String? token;
  final bool initialized;

  const AuthState({this.user, this.token, this.initialized = false});

  bool get isAuthenticated => token != null && user != null;

  AuthState copyWith({User? user, String? token, bool? initialized, bool clear = false}) =>
      clear ? const AuthState(initialized: true) : AuthState(
        user: user ?? this.user,
        token: token ?? this.token,
        initialized: initialized ?? this.initialized,
      );
}

class AuthNotifier extends StateNotifier<AuthState> {
  AuthNotifier(this._ref) : super(const AuthState());

  final Ref _ref;

  AuthApi get _authApi => _ref.read(authApiProvider);
  UsersApi get _usersApi => _ref.read(usersApiProvider);
  WsClient get _ws => _ref.read(wsClientProvider);
  SecureStorageService get _storage => _ref.read(secureStorageProvider);

  Future<void> tryAutoLogin() async {
    try {
      final token = await _storage.getAccessToken();
      if (token == null || token.isEmpty) {
        state = state.copyWith(initialized: true);
        return;
      }
      final id = await _storage.getUserId();
      final name = await _storage.getUserName();
      final tenantName = await _storage.getTenantName();
      final memberType = await _storage.getMemberType();

      if (id != null && id.isNotEmpty) {
        final user = User(
          id: id,
          username: name ?? '',
          email: '',
          tenantName: tenantName,
          memberType: switch (memberType) {
            0 => MemberType.tenant,
            2 => MemberType.partner,
            _ => MemberType.erp,
          },
          online: true,
        );
        state = AuthState(user: user, token: token, initialized: true);
        AppLogger.i('자동 로그인 성공: ${user.username}');
        await _ws.connect();
        return;
      }
      final restored = await _authApi.tryRestoreFromCookie();
      if (restored != null) {
        await _persistLogin(restored.token, restored.user);
        return;
      }
      await _storage.clearAll();
      state = const AuthState(initialized: true);
    } catch (e, st) {
      AppLogger.e('자동 로그인 실패', e, st);
      state = const AuthState(initialized: true);
    }
  }

  Future<void> login(String username, String password, {String? otp}) async {
    final result = await _authApi.login(
      username: username,
      password: password,
      otp: otp,
    );
    await _persistLogin(result.token, result.user);
  }

  Future<void> _persistLogin(String token, Map<String, dynamic> userMap) async {
    await _storage.setAccessToken(token);

    final user = User.fromJson(userMap);
    await _storage.setUserId(user.id);
    await _storage.setUserName(user.username);
    if (user.tenantName != null) await _storage.setTenantName(user.tenantName!);
    await _storage.setMemberType(
      switch (user.memberType) {
        MemberType.tenant => 0,
        MemberType.partner => 2,
        MemberType.erp => 1,
      },
    );

    state = AuthState(user: user, token: token, initialized: true);
    AppLogger.i('로그인 성공: ${user.username}');
    await _ws.connect();
  }

  Future<void> logout() async {
    try {
      await _authApi.logout();
    } catch (_) {}
    await _ws.disconnect();
    await _storage.clearAll();
    state = const AuthState(initialized: true);
  }

  Future<void> forceLogout() async {
    await _ws.disconnect();
    await _storage.clearAll();
    state = const AuthState(initialized: true);
  }

  Future<void> updateProfile({
    String? username,
    String? statusEmoji,
    String? statusMessage,
  }) async {
    if (state.user == null) return;
    await _usersApi.updateProfile(
      username: username,
      statusEmoji: statusEmoji,
      statusMessage: statusMessage,
    );
    state = state.copyWith(
      user: state.user!.copyWith(
        username: username,
        statusEmoji: statusEmoji,
        statusMessage: statusMessage,
      ),
    );
    if (username != null) await _storage.setUserName(username);
  }

  // ────────────────────────────────────────────────────────
  //  아바타 — 클라이언트 mock 변경 / 실제 파일 업로드 / 삭제
  // ────────────────────────────────────────────────────────

  /// 클라이언트 측 base64 만 변경 (mock 모드 — image_picker 결과 base64 직접 받음)
  /// 실제 서버 업로드는 [uploadAvatarFile] 사용
  void updateAvatar(String base64) {
    if (state.user == null) return;
    state = state.copyWith(
      user: state.user!.copyWith(avatarBase64: base64),
    );
  }

  /// 실제 파일 업로드 — image_picker 결과 file path
  Future<void> uploadAvatarFile({
    required String filePath,
    required String fileName,
  }) async {
    await _usersApi.uploadAvatar(filePath: filePath, fileName: fileName);
    AppLogger.i('아바타 업로드 완료 — WS user_profile_updated 로 동기화 예정');
  }

  /// 클라이언트 + 서버 모두 아바타 삭제 (기본 이미지로 복원)
  Future<void> clearAvatar() async {
    if (state.user == null) return;
    state = state.copyWith(
      user: state.user!.copyWith(clearAvatar: true),
    );
    try {
      await _usersApi.deleteAvatar();
    } catch (e) {
      AppLogger.w('아바타 삭제 API 실패 (클라이언트 측만 변경): $e');
    }
  }

  /// 호환 alias
  Future<void> deleteAvatar() => clearAvatar();

  Future<void> updatePassword({
    required String currentPassword,
    required String newPassword,
  }) async {
    await _usersApi.updatePassword(
      currentPassword: currentPassword,
      newPassword: newPassword,
    );
  }
}

final authProvider = StateNotifierProvider<AuthNotifier, AuthState>(
  (ref) => AuthNotifier(ref),
);

final authBootstrapProvider = Provider<void>((ref) {
  final dio = ref.read(dioClientProvider);
  dio.onUnauthorized = () async {
    AppLogger.w('401 → forceLogout 호출');
    await ref.read(authProvider.notifier).forceLogout();
  };
});
