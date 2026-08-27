// 경로: lib/features/chat/data/rooms_api.dart
// 기능: 채팅방 API
//   GET    /api/rooms                          — 사용자의 모든 방
//   GET    /api/rooms/:roomId                  — 방 상세
//   GET    /api/rooms/:roomId/members          — 방 멤버 목록
//   POST   /api/rooms/:roomId/members          — 방에 멤버 추가
//   DELETE /api/rooms/:roomId/members/me       — 방 나가기
//   DELETE /api/rooms/:roomId/members/:userId  — 멤버 강퇴
//   POST   /api/rooms/:roomId/invite           — 멤버 초대 (invitation)
//   GET    /api/rooms/:roomId/invitations      — 대기 중인 초대 목록
//   GET    /api/rooms/:roomId/files            — 방의 파일 목록
//   PATCH  /api/rooms/:roomId/name             — 방 이름 변경
//   GET    /api/rooms/:roomId/can-record       — 녹화 가능 여부
//   POST   /api/rooms/:roomId/livekit-token    — LiveKit 토큰 발급
//   POST   /api/rooms/group                    — 새 그룹방 생성
//   POST   /api/rooms/direct                   — 1:1 방 생성/조회
//   PUT    /api/rooms/:roomId/accept           — 그룹 초대 수락
//   POST   /api/rooms/:roomId/reject           — 그룹 초대 거절
//   PUT    /api/rooms/:roomId/read             — 읽음 처리
//   GET    /api/rooms/unread-counts            — 모든 방의 unread count

import 'package:dio/dio.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../core/network/dio_client.dart';
import 'room_model.dart';

class RoomMember {
  const RoomMember({
    required this.userId,
    required this.username,
    required this.online,
    this.tenantName,
    this.department,
    this.memberType = 1,
    this.role,
    this.statusEmoji,
    this.statusMessage,
  });

  final String userId;
  final String username;
  final bool online;
  final String? tenantName;
  final String? department;
  final int memberType;
  final String? role; // 'host' | 'member' | 'invited' | null
  final String? statusEmoji;
  final String? statusMessage;

  bool get isHost => role == 'host';
  bool get isInvited => role == 'invited';

  factory RoomMember.fromMap(Map<String, dynamic> m) => RoomMember(
    userId: (m['userId'] ?? m['user_id'] ?? m['id'] ?? '').toString(),
    username: (m['username'] ?? m['name'] ?? '').toString(),
    online: m['online'] == true,
    tenantName: (m['tenantName'] ?? m['tenant_name'])?.toString(),
    department: m['department']?.toString(),
    memberType: m['memberType'] is int
        ? m['memberType'] as int
        : (m['member_type'] is int ? m['member_type'] as int : 1),
    role: m['role']?.toString(),
    statusEmoji: (m['statusEmoji'] ?? m['status_emoji'])?.toString(),
    statusMessage: (m['statusMessage'] ?? m['status_message'])?.toString(),
  );
}

class RoomFile {
  const RoomFile({
    required this.id,
    required this.fileName,
    required this.fileSize,
    required this.url,
    required this.uploadedAt,
    required this.uploadedBy,
  });

  final String id;
  final String fileName;
  final int fileSize;
  final String url;
  final DateTime uploadedAt;
  final String uploadedBy;

  factory RoomFile.fromMap(Map<String, dynamic> m) => RoomFile(
    id: (m['id'] ?? '').toString(),
    fileName: (m['fileName'] ?? m['file_name'] ?? '').toString(),
    fileSize: m['fileSize'] is int
        ? m['fileSize'] as int
        : (m['file_size'] is int ? m['file_size'] as int : 0),
    url: (m['url'] ?? '').toString(),
    uploadedAt: DateTime.tryParse(
          (m['uploadedAt'] ?? m['uploaded_at'] ?? m['created_at'] ?? '')
              .toString(),
        )?.toLocal() ??
        DateTime.now(),
    uploadedBy: (m['uploadedBy'] ?? m['uploaded_by'] ?? '').toString(),
  );
}

class LiveKitToken {
  const LiveKitToken({
    required this.token,
    required this.url,
    required this.roomName,
  });
  final String token;
  final String url;
  final String roomName;
}

class RoomsApi {
  RoomsApi(this._dio);
  final Dio _dio;

  // ── 방 목록 ────────────────────────────────────
  Future<List<Room>> fetchRooms() async {
    final res = await _dio.get<List<dynamic>>('/rooms');
    return (res.data ?? const [])
        .map((e) => Room.fromMap(e as Map<String, dynamic>))
        .toList(growable: false);
  }

  Future<Room> fetchRoom(String roomId) async {
    final res = await _dio.get<Map<String, dynamic>>('/rooms/$roomId');
    return Room.fromMap(res.data ?? const {});
  }

  // ── 방 생성 ────────────────────────────────────
  Future<Room> createGroupRoom({
    required String name,
    required List<String> memberIds,
    String scope = 'tenant',
  }) async {
    final res = await _dio.post<Map<String, dynamic>>(
      '/rooms/group',
      data: {'name': name, 'memberIds': memberIds, 'scope': scope},
    );
    return Room.fromMap(res.data ?? const {});
  }

  /// 1:1 방 생성/조회 — server.js: POST /api/rooms/direct
  /// 응답: { roomId, exists?, status?, peer? }
  Future<Map<String, dynamic>> createOrFindDirectRoom({
    required String targetId,
  }) async {
    final res = await _dio.post<Map<String, dynamic>>(
      '/rooms/direct',
      data: {'targetUserId': targetId},  // ← server.js 가 targetUserId 키로 받음
    );
    return res.data ?? const {};
  }

  // ── 방 이름 ────────────────────────────────────
  Future<void> renameRoom({
    required String roomId,
    required String newName,
  }) async {
    await _dio.patch<void>(
      '/rooms/$roomId/name',
      data: {'name': newName},
    );
  }

  // ── 멤버 ───────────────────────────────────────
  Future<List<RoomMember>> fetchMembers(String roomId) async {
    final res = await _dio.get<List<dynamic>>('/rooms/$roomId/members');
    return (res.data ?? const [])
        .map((e) => RoomMember.fromMap(e as Map<String, dynamic>))
        .toList(growable: false);
  }

  Future<void> addMembers({
    required String roomId,
    required List<String> userIds,
  }) async {
    await _dio.post<void>(
      '/rooms/$roomId/members',
      data: {'userIds': userIds},
    );
  }

  /// 멤버 초대 (invitation) — 수락 절차 거치는 방식
  Future<void> inviteMembers({
    required String roomId,
    required List<String> userIds,
  }) async {
    await _dio.post<void>(
      '/rooms/$roomId/invite',
      data: {'userIds': userIds},
    );
  }

  Future<void> leaveRoom(String roomId) async {
    await _dio.delete<void>('/rooms/$roomId/members/me');
  }

  Future<void> kickMember({
    required String roomId,
    required String userId,
  }) async {
    await _dio.delete<void>('/rooms/$roomId/members/$userId');
  }

  // ── 초대 응답 (그룹) ──────────────────────────
  Future<void> acceptRoom(String roomId) async {
    await _dio.put<void>('/rooms/$roomId/accept');
  }

  Future<void> rejectRoom(String roomId) async {
    await _dio.post<void>('/rooms/$roomId/reject');
  }

  // ── 읽음 / Unread ──────────────────────────────
  Future<void> markRead(String roomId) async {
    await _dio.put<void>('/rooms/$roomId/read');
  }

  /// 응답: { roomId: count, ... }
  Future<Map<String, int>> fetchUnreadCounts() async {
    final res = await _dio.get<Map<String, dynamic>>('/rooms/unread-counts');
    final data = res.data ?? const {};
    return data.map(
      (k, v) => MapEntry(k, v is int ? v : int.tryParse(v.toString()) ?? 0),
    );
  }

  // ── 파일 ───────────────────────────────────────
  Future<List<RoomFile>> fetchFiles(String roomId) async {
    final res = await _dio.get<List<dynamic>>('/rooms/$roomId/files');
    return (res.data ?? const [])
        .map((e) => RoomFile.fromMap(e as Map<String, dynamic>))
        .toList(growable: false);
  }

  // ── 통화 (LiveKit) ─────────────────────────────
  /// 녹화 가능 여부
  Future<bool> canRecord(String roomId) async {
    final res = await _dio.get<Map<String, dynamic>>(
      '/rooms/$roomId/can-record',
    );
    return (res.data ?? const {})['canRecord'] == true;
  }

  /// LiveKit 토큰 발급 — kind: 'voice' | 'video'
  Future<LiveKitToken> fetchLiveKitToken({
    required String roomId,
    required String kind,
  }) async {
    final res = await _dio.post<Map<String, dynamic>>(
      '/rooms/$roomId/livekit-token',
      data: {'kind': kind},
    );
    final data = res.data ?? const {};
    return LiveKitToken(
      token: (data['token'] ?? '').toString(),
      url: (data['url'] ?? '').toString(),
      roomName: (data['roomName'] ?? roomId).toString(),
    );
  }
}

final roomsApiProvider = Provider<RoomsApi>((ref) {
  return RoomsApi(ref.watch(dioProvider));
});
