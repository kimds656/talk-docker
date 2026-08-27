// 주소록 / 직원 검색 API.
// GET  /api/users?purpose=direct  — 1:1 대화 가능한 직원 목록
// POST /api/direct/request        — 1:1 대화 요청 / 수락 / 거절

import 'package:dio/dio.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../core/network/dio_client.dart';
import 'contact_user_model.dart';

class ContactsApi {
  ContactsApi(this._dio);

  final Dio _dio;

  /// 1:1 대화 가능한 직원 목록 조회
  Future<List<ContactUser>> fetchUsers({String purpose = 'direct'}) async {
    final response = await _dio.get<List<dynamic>>(
      '/users',
      queryParameters: {'purpose': purpose},
    );
    final list = response.data ?? const [];
    return list
        .map((e) => ContactUser.fromMap(e as Map<String, dynamic>))
        .toList(growable: false);
  }

  /// 1:1 대화 요청 — { roomId } 응답
  /// action='request' 가 기본. 'accept' / 'reject' 도 가능.
  Future<DirectRequestResult> requestDirect({
    required String targetId,
    String action = 'request',
  }) async {
    final response = await _dio.post<Map<String, dynamic>>(
      '/direct/request',
      data: {'targetId': targetId, 'action': action},
    );
    final data = response.data ?? const {};
    return DirectRequestResult(
      roomId: (data['roomId'] ?? '').toString(),
      status: (data['status'] ?? '').toString(),
      message: (data['message'] ?? data['error'] ?? '')?.toString(),
    );
  }
}

class DirectRequestResult {
  const DirectRequestResult({
    required this.roomId,
    required this.status,
    this.message,
  });
  final String roomId;
  final String status; // 'created' | 'pending_sent' | 'reopened' | 'already_exists' 등
  final String? message;
}

final contactsApiProvider = Provider<ContactsApi>((ref) {
  return ContactsApi(ref.watch(dioProvider));
});
