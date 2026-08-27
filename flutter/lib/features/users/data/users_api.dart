// 경로: lib/features/users/data/users_api.dart
// 기능: 사용자(본인) API
//   GET    /api/users/:userId/avatar         — 아바타 조회 (binary)
//   POST   /api/users/me/avatar              — 아바타 업로드 (multipart)
//   DELETE /api/users/me/avatar              — 아바타 삭제
//   PUT    /api/users/me/profile             — 프로필 수정 (statusEmoji/Message 등)
//   PUT    /api/users/me/password            — 비밀번호 변경
//   POST   /api/users/me/withdrawal          — 회원탈퇴
//   PUT    /api/users/me/status              — 온/오프라인 상태 변경

import 'package:dio/dio.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../core/config/env.dart';
import '../../../core/network/dio_client.dart';

class UsersApi {
  UsersApi(this._dio);
  final Dio _dio;

  /// 본인 프로필 수정 (이름, 상태 이모지, 상태 메시지)
  Future<void> updateProfile({
    String? username,
    String? statusEmoji,
    String? statusMessage,
  }) async {
    await _dio.put<void>(
      '/users/me/profile',
      data: {
        if (username != null) 'username': username,
        if (statusEmoji != null) 'statusEmoji': statusEmoji,
        if (statusMessage != null) 'statusMessage': statusMessage,
      },
    );
  }

  /// 아바타 업로드 (이미지 파일)
  /// fieldName 은 'avatar' (server.js avatarMemUpload.single('avatar'))
  Future<void> uploadAvatar({
    required String filePath,
    required String fileName,
    void Function(int sent, int total)? onProgress,
  }) async {
    final formData = FormData.fromMap({
      'avatar': await MultipartFile.fromFile(filePath, filename: fileName),
    });
    await _dio.post<void>(
      '/users/me/avatar',
      data: formData,
      onSendProgress: onProgress,
      options: Options(
        sendTimeout: const Duration(minutes: 2),
        receiveTimeout: const Duration(minutes: 2),
      ),
    );
  }

  /// 아바타 삭제 (기본 이미지로 복원)
  Future<void> deleteAvatar() async {
    await _dio.delete<void>('/users/me/avatar');
  }

  /// 다른 사용자의 아바타 URL — `<apiBase>/users/:userId/avatar`
  /// (Image.network 등에 직접 사용)
  String avatarUrl(String userId) {
    return '${Env.apiBase}/users/$userId/avatar';
  }

  /// 비밀번호 변경
  Future<void> updatePassword({
    required String currentPassword,
    required String newPassword,
  }) async {
    await _dio.put<void>(
      '/users/me/password',
      data: {
        'currentPassword': currentPassword,
        'newPassword': newPassword,
      },
    );
  }

  /// 회원탈퇴 신청 (관리자 승인 필요)
  Future<void> requestWithdrawal({String? reason}) async {
    await _dio.post<void>(
      '/users/me/withdrawal',
      data: {
        if (reason != null) 'reason': reason,
      },
    );
  }

  /// 온/오프라인 상태 변경
  /// status: 'online' | 'away' | 'busy' | 'offline'
  Future<void> updateStatus({required String status}) async {
    await _dio.put<void>('/users/me/status', data: {'status': status});
  }

  /// 사용자 검색 — server.js: GET /api/users
  /// purpose: 'direct' (1:1 가능 사용자) | 'invite' (그룹 초대) 등
  Future<List<Map<String, dynamic>>> searchUsers({
    String? purpose,
    String? query,
  }) async {
    final res = await _dio.get<List<dynamic>>(
      '/users',
      queryParameters: {
        if (purpose != null) 'purpose': purpose,
        if (query != null && query.isNotEmpty) 'q': query,
      },
    );
    return (res.data ?? const [])
        .map((e) => (e as Map).cast<String, dynamic>())
        .toList(growable: false);
  }
}

final usersApiProvider = Provider<UsersApi>((ref) {
  return UsersApi(ref.watch(dioProvider));
});
