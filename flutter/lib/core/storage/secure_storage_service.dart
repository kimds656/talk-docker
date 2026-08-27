// 보안 저장소 — JWT / refresh 토큰 / 사용자 ID.
// flutter_secure_storage 사용 (iOS Keychain, Android EncryptedSharedPreferences).

import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';

class SecureStorageService {
  SecureStorageService(this._storage);

  final FlutterSecureStorage _storage;

  // ── 키 상수 ──────────────────────────────
  static const _kAccessToken = 'access_token';
  static const _kRefreshToken = 'refresh_token';
  static const _kUserId = 'user_id';
  static const _kUserName = 'user_name';
  static const _kTenantId = 'tenant_id';
  static const _kTenantName = 'tenant_name';
  static const _kIsErpMember = 'is_erp_member';
  static const _kMemberType = 'member_type';

  // ── Access Token ──────────────────────────
  Future<String?> getAccessToken() => _storage.read(key: _kAccessToken);

  Future<void> setAccessToken(String token) =>
      _storage.write(key: _kAccessToken, value: token);

  // ── Refresh Token ─────────────────────────
  Future<String?> getRefreshToken() => _storage.read(key: _kRefreshToken);

  Future<void> setRefreshToken(String token) =>
      _storage.write(key: _kRefreshToken, value: token);

  // ── User ─────────────────────────────────
  Future<String?> getUserId() => _storage.read(key: _kUserId);
  Future<void> setUserId(String id) => _storage.write(key: _kUserId, value: id);

  Future<String?> getUserName() => _storage.read(key: _kUserName);
  Future<void> setUserName(String name) =>
      _storage.write(key: _kUserName, value: name);

  Future<String?> getTenantId() => _storage.read(key: _kTenantId);
  Future<void> setTenantId(String id) =>
      _storage.write(key: _kTenantId, value: id);

  Future<String?> getTenantName() => _storage.read(key: _kTenantName);
  Future<void> setTenantName(String name) =>
      _storage.write(key: _kTenantName, value: name);

  Future<bool> getIsErpMember() async {
    final v = await _storage.read(key: _kIsErpMember);
    return v == 'true';
  }

  Future<void> setIsErpMember(bool value) =>
      _storage.write(key: _kIsErpMember, value: value ? 'true' : 'false');

  Future<int> getMemberType() async {
    final v = await _storage.read(key: _kMemberType);
    return int.tryParse(v ?? '') ?? 1;
  }

  Future<void> setMemberType(int t) =>
      _storage.write(key: _kMemberType, value: t.toString());

  // ── 전체 삭제 (로그아웃) ───────────────────
  Future<void> clearAll() => _storage.deleteAll();

  // ── 인증 상태 확인 ────────────────────────
  Future<bool> hasValidSession() async {
    final token = await getAccessToken();
    return token != null && token.isNotEmpty;
  }
}

// ────────────────────────────────────────────
// Riverpod Provider
// ────────────────────────────────────────────
final secureStorageProvider = Provider<SecureStorageService>((ref) {
  const storage = FlutterSecureStorage(
    aOptions: AndroidOptions(encryptedSharedPreferences: true),
    iOptions: IOSOptions(
      accessibility: KeychainAccessibility.first_unlock_this_device,
    ),
  );
  return SecureStorageService(storage);
});
