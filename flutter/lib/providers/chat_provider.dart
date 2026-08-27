// 경로: lib/providers/chat_provider.dart
// 기능: 채팅방 / 메시지 / 멤버 상태 관리 (실제 API + WebSocket 동기화)
//
// 데이터 흐름:
//   1. RoomsNotifier — 앱 시작 시 fetchRooms() 한 번 호출, 이후 WS 이벤트로 동기화
//        · 이벤트: room_created/closed/renamed/invitation/accepted/status_changed/type_changed/host_changed
//   2. MessagesNotifier(roomId) — 방 진입 시 fetchMessages() 호출, WS 'message' 로 신규 메시지 추가
//        · 이벤트: message, msg_deleted, message_blocked, message_reaction_added/removed
//   3. RoomMembersNotifier(roomId) — 멤버 시트 열릴 때 fetchMembers()
//        · 이벤트: member_joined/left/removed/host_changed/kicked

import 'dart:async';

import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../core/network/ws_client.dart';
import '../core/network/ws_dispatcher.dart';
import '../core/utils/app_logger.dart';
import '../features/chat/data/messages_api.dart';
import '../features/chat/data/rooms_api.dart';
import '../features/chat/data/room_model.dart';
import '../features/contacts/data/contacts_api.dart';
import '../models/chat_room.dart';
import '../models/message.dart';
import '../models/user.dart';
import 'auth_provider.dart';

// ────────────────────────────────────────────────────────
//  방 목록 — RoomsNotifier
// ────────────────────────────────────────────────────────
class RoomsNotifier extends StateNotifier<List<ChatRoom>> {
  RoomsNotifier(this._ref) : super(const []) {
    _subscribeWs();
  }

  final Ref _ref;
  StreamSubscription<Map<String, dynamic>>? _roomSub;
  StreamSubscription<Map<String, dynamic>>? _chatSub;
  bool _loaded = false;

  RoomsApi get _api => _ref.read(roomsApiProvider);

  void _subscribeWs() {
    final dispatcher = _ref.read(wsDispatcherProvider);
    _roomSub = dispatcher.roomStream.listen(_onRoomEvent);
    _chatSub = dispatcher.chatStream.listen(_onChatEvent);
  }

  /// 앱 시작/로그인 직후 1회 — 방 목록 로드
  Future<void> loadRooms({bool force = false}) async {
    if (_loaded && !force) return;
    try {
      final apiRooms = await _api.fetchRooms();
      final myUserId = _ref.read(authProvider).user?.id;
      state = apiRooms
          .map((r) => ChatRoom.fromApi(r._toMap(myUserId)))
          .toList(growable: false);
      _loaded = true;
      // unread counts 별도 호출 (선택)
      try {
        final unread = await _api.fetchUnreadCounts();
        state = state.map(
          (r) => r.copyWith(unreadCount: unread[r.id] ?? r.unreadCount),
        ).toList();
      } catch (_) {}
    } catch (e, st) {
      AppLogger.e('방 목록 로드 실패', e, st);
    }
  }

  /// WS 'room_*' / 'permissions_updated' 이벤트 처리
  void _onRoomEvent(Map<String, dynamic> evt) {
    final type = evt['type']?.toString();
    final room = (evt['room'] as Map?)?.cast<String, dynamic>();
    final roomId = (evt['roomId'] ?? room?['id'])?.toString();

    switch (type) {
      case 'room_created':
        if (room != null) {
          final myUserId = _ref.read(authProvider).user?.id;
          final newRoom = ChatRoom.fromApi({...room, 'myId': myUserId});
          if (!state.any((r) => r.id == newRoom.id)) {
            state = [newRoom, ...state];
          }
        }
        break;
      case 'room_renamed':
        if (roomId != null) {
          final newName = (evt['name'] ?? room?['name'])?.toString();
          if (newName != null) {
            state = state.map(
              (r) => r.id == roomId ? r.copyWith(name: newName) : r,
            ).toList();
          }
        }
        break;
      case 'room_closed':
        if (roomId != null) {
          state = state.where((r) => r.id != roomId).toList();
        }
        break;
      case 'room_status_changed':
        if (roomId != null) {
          final status = evt['status']?.toString();
          state = state.map(
            (r) => r.id == roomId ? r.copyWith(status: status) : r,
          ).toList();
        }
        break;
      case 'room_invitation':
        // 새 방 초대 — 방 자체 정보가 함께 오면 추가
        if (room != null) {
          final myUserId = _ref.read(authProvider).user?.id;
          final invited = ChatRoom.fromApi({...room, 'myId': myUserId, 'status': 'pending'});
          if (!state.any((r) => r.id == invited.id)) {
            state = [invited, ...state];
          }
        }
        break;
      case 'room_accepted':
        if (roomId != null) {
          state = state.map(
            (r) => r.id == roomId ? r.copyWith(status: null) : r,
          ).toList();
        }
        break;
    }
  }

  /// 'message' 이벤트로 lastMessage / lastMessageAt 갱신 + unread count 증가
  void _onChatEvent(Map<String, dynamic> evt) {
    if (evt['type'] != 'message') return;
    final msg = (evt['message'] as Map?)?.cast<String, dynamic>();
    if (msg == null) return;
    final roomId = (msg['roomId'] ?? msg['room_id'])?.toString();
    if (roomId == null) return;

    final myUserId = _ref.read(authProvider).user?.id;
    final isMine = (msg['senderId'] ?? msg['sender_id']).toString() == myUserId;

    state = state.map((r) {
      if (r.id != roomId) return r;
      return r.copyWith(
        lastMessage: msg['content']?.toString() ?? '[파일]',
        lastMessageAt: DateTime.tryParse(
          (msg['createdAt'] ?? msg['created_at'] ?? '').toString(),
        )?.toLocal() ?? DateTime.now(),
        unreadCount: isMine ? r.unreadCount : r.unreadCount + 1,
      );
    }).toList();
  }

  // ── 사용자 액션 ─────────────────────────────────────
  void toggleFavorite(String roomId) {
    state = state.map(
      (r) => r.id == roomId ? r.copyWith(favorite: !r.favorite) : r,
    ).toList();
  }

  void toggleMute(String roomId) {
    state = state.map(
      (r) => r.id == roomId ? r.copyWith(muted: !r.muted) : r,
    ).toList();
  }

  Future<void> leaveRoom(String roomId) async {
    try {
      await _api.leaveRoom(roomId);
    } catch (e) {
      AppLogger.e('방 나가기 실패', e);
    }
    state = state.where((r) => r.id != roomId).toList();
  }

  Future<void> markRead(String roomId) async {
    state = state.map(
      (r) => r.id == roomId ? r.copyWith(unreadCount: 0) : r,
    ).toList();
    try {
      await _api.markRead(roomId);
    } catch (e) {
      AppLogger.w('읽음 처리 실패: $e');
    }
  }

  Future<void> renameRoom(String roomId, String newName) async {
    try {
      await _api.renameRoom(roomId: roomId, newName: newName);
      state = state.map(
        (r) => r.id == roomId ? r.copyWith(name: newName) : r,
      ).toList();
    } catch (e, st) {
      AppLogger.e('방 이름 변경 실패', e, st);
      rethrow;
    }
  }

  Future<void> addMembers(String roomId, List<String> userIds) async {
    try {
      await _api.addMembers(roomId: roomId, userIds: userIds);
      // WS 'member_joined' 이벤트로 자동 갱신될 것이지만 즉시 반영도
      state = state.map((r) {
        if (r.id != roomId) return r;
        final existing = r.memberIds.toSet();
        final newIds = [
          ...r.memberIds,
          ...userIds.where((id) => !existing.contains(id)),
        ];
        return r.copyWith(memberIds: newIds);
      }).toList();
    } catch (e, st) {
      AppLogger.e('멤버 추가 실패', e, st);
      rethrow;
    }
  }

  ChatRoom? byId(String id) {
    try {
      return state.firstWhere((r) => r.id == id);
    } catch (_) {
      return null;
    }
  }

  ChatRoom? findDirectWith(String userId) {
    try {
      return state.firstWhere(
        (r) => r.type == RoomType.direct && r.memberIds.contains(userId),
      );
    } catch (_) {
      return null;
    }
  }

  void addRoom(ChatRoom room) {
    if (state.any((r) => r.id == room.id)) return;
    state = [room, ...state];
  }

  /// 동기 wrapper — 캐시에 있으면 즉시 반환, 없으면 임시 mock 방을 만들어 반환하면서
  /// 백그라운드로 실제 API 호출 → 진짜 ID 받으면 임시 방을 교체.
  ///
  /// 화면이 await 없이 바로 push 가능하도록 하기 위한 호환 메소드.
  /// 새 1:1 방을 만들 때는 가능하면 [startDirect] (비동기) 사용을 권장.
  ChatRoom getOrCreateDirect(User user) {
    final existing = findDirectWith(user.id);
    if (existing != null) return existing;

    // 임시 방 — 진짜 서버 ID 가 도착할 때까지 사용
    final tempRoom = ChatRoom(
      id: 'temp-${DateTime.now().microsecondsSinceEpoch}',
      type: RoomType.direct,
      name: user.username,
      memberIds: ['me', user.id],
      peer: user,
      roomTag: user.memberType,
    );
    addRoom(tempRoom);

    // 백그라운드 비동기 — 서버에 진짜 방 생성/조회 후 임시 방을 교체
    _resolveTempDirect(tempRoom.id, user);

    return tempRoom;
  }

  /// 임시 1:1 방을 서버 응답으로 받은 진짜 방으로 교체
  Future<void> _resolveTempDirect(String tempId, User user) async {
    try {
      final result = await _api.createOrFindDirectRoom(targetId: user.id);
      final realId = result['roomId']?.toString();
      if (realId == null || realId.isEmpty) return;

      Map<String, dynamic> roomMap;
      if (result['room'] is Map) {
        roomMap = (result['room'] as Map).cast<String, dynamic>();
      } else {
        try {
          final room = await _api.fetchRoom(realId);
          roomMap = {
            'id': room.id, 'type': room.type, 'name': room.name,
            'members': room.members, 'tenantName': room.tenantName,
            'status': room.status,
          };
        } catch (_) {
          roomMap = {
            'id': realId, 'type': 'direct', 'name': user.username,
            'members': ['me', user.id],
          };
        }
      }
      final realRoom = ChatRoom.fromApi(roomMap);
      // 같은 ID 의 진짜 방이 이미 있으면 임시 방만 제거
      final hasReal = state.any((r) => r.id == realId);
      if (hasReal) {
        state = state.where((r) => r.id != tempId).toList();
      } else {
        state = state.map((r) => r.id == tempId ? realRoom : r).toList();
      }
    } catch (e, st) {
      AppLogger.e('임시 1:1 방 교체 실패', e, st);
    }
  }

  /// 1:1 방 시작 — server.js: POST /api/rooms/direct (또는 /api/direct/request)
  Future<ChatRoom?> startDirect(User user) async {
    final existing = findDirectWith(user.id);
    if (existing != null) return existing;
    try {
      final result = await _api.createOrFindDirectRoom(targetId: user.id);
      final roomId = result['roomId']?.toString();
      if (roomId == null || roomId.isEmpty) return null;
      // 서버 응답에 방 객체가 있으면 그대로, 아니면 다시 fetch
      Map<String, dynamic> roomMap;
      if (result['room'] is Map) {
        roomMap = (result['room'] as Map).cast<String, dynamic>();
      } else {
        final room = await _api.fetchRoom(roomId);
        roomMap = room._toMap(_ref.read(authProvider).user?.id);
      }
      final newRoom = ChatRoom.fromApi(roomMap);
      addRoom(newRoom);
      return newRoom;
    } catch (e, st) {
      AppLogger.e('1:1 방 시작 실패', e, st);
      return null;
    }
  }

  // ── 1:1 요청 수락 / 거절 / 취소 (웹 roomAPI.acceptDirect / rejectDirect / leave) ──

  /// 1:1 요청 수락 (B측) — POST /rooms/{roomId}/accept
  /// 수락 후: 방 status null 로 초기화 (정상 대화 가능)
  Future<void> acceptDirect(String roomId) async {
    await _api.acceptRoom(roomId);
    state = state.map((r) {
      if (r.id != roomId) return r;
      return r.copyWith(status: null, requesterName: null);
    }).toList();
  }

  /// 1:1 요청 거절 (B측) — POST /rooms/{roomId}/reject
  /// 거절 후: 방 목록에서 제거
  Future<void> rejectDirect(String roomId) async {
    await _api.rejectRoom(roomId);
    state = state.where((r) => r.id != roomId).toList();
  }

  /// 1:1 요청 취소 (A측) — DELETE /rooms/{roomId}/members/me
  /// 취소 후: 방 목록에서 제거
  Future<void> cancelDirectRequest(String roomId) async {
    await _api.leaveRoom(roomId);
    state = state.where((r) => r.id != roomId).toList();
  }

  /// 방 status 업데이트 (클라이언트 상태만 변경)
  /// PreRequestBar → pending_sent 전환 등에 사용
  void updateRoomStatus(String roomId, String? newStatus) {
    state = state.map((r) {
      if (r.id != roomId) return r;
      return r.copyWith(status: newStatus);
    }).toList();
  }

  /// 새 그룹방 생성
  Future<ChatRoom?> createGroup({
    required String name,
    required List<String> memberIds,
  }) async {
    try {
      final room = await _api.createGroupRoom(name: name, memberIds: memberIds);
      final newRoom = ChatRoom.fromApi(
        room._toMap(_ref.read(authProvider).user?.id),
      );
      addRoom(newRoom);
      return newRoom;
    } catch (e, st) {
      AppLogger.e('그룹방 생성 실패', e, st);
      return null;
    }
  }

  /// 로그아웃 시 상태 비우기
  void clear() {
    state = const [];
    _loaded = false;
  }

  @override
  void dispose() {
    _roomSub?.cancel();
    _chatSub?.cancel();
    super.dispose();
  }
}

final roomsProvider = StateNotifierProvider<RoomsNotifier, List<ChatRoom>>(
  (ref) => RoomsNotifier(ref),
);

final roomByIdProvider = Provider.family<ChatRoom?, String>(
  (ref, id) => ref.watch(roomsProvider.notifier).byId(id),
);

// ────────────────────────────────────────────────────────
//  방의 메시지 — MessagesNotifier (방마다 1개)
// ────────────────────────────────────────────────────────
class MessagesNotifier extends StateNotifier<List<Message>> {
  MessagesNotifier(this._ref, this._roomId) : super(const []) {
    _subscribeWs();
    _load();
  }

  final Ref _ref;
  final String _roomId;
  StreamSubscription<Map<String, dynamic>>? _chatSub;

  MessagesApi get _api => _ref.read(messagesApiProvider);
  WsClient get _ws => _ref.read(wsClientProvider);

  void _subscribeWs() {
    _chatSub = _ref.read(wsDispatcherProvider).chatStream.listen(_onEvent);
  }

  /// 앱이 만든 fromApi 변환은 messages_api 의 Message 와 다른 형식 → 직접 매핑
  Future<void> _load() async {
    try {
      final myId = _ref.read(authProvider).user?.id;
      final apiRes = await _api.fetchMessages(_roomId);
      // messages_api.dart 의 Message 는 신버전 모델 → toMap 으로 변환 후 우리 모델 fromApi
      state = apiRes
          .map((m) => Message.fromApi(_apiMessageToMap(m), myUserId: myId))
          .toList();
    } catch (e, st) {
      AppLogger.e('메시지 로드 실패 (room=$_roomId)', e, st);
    }
  }

  Map<String, dynamic> _apiMessageToMap(dynamic apiMsg) {
    // messages_api.dart 의 Message 객체를 Map 으로 직렬화
    return {
      'id': apiMsg.id,
      'roomId': apiMsg.roomId,
      'senderId': apiMsg.senderId,
      'senderName': apiMsg.senderName,
      'type': apiMsg.type,
      'content': apiMsg.content,
      'fileName': apiMsg.fileName,
      'fileSize': apiMsg.fileSize,
      'fileUrl': apiMsg.fileUrl,
      'createdAt': apiMsg.createdAt.toIso8601String(),
      'reactions': apiMsg.reactions
          .map((r) => {'emoji': r.emoji, 'userIds': r.userIds})
          .toList(),
    };
  }

  void _onEvent(Map<String, dynamic> evt) {
    final type = evt['type'];
    switch (type) {
      case 'message':
        final m = (evt['message'] as Map?)?.cast<String, dynamic>();
        if (m == null || m['roomId']?.toString() != _roomId) return;
        final myId = _ref.read(authProvider).user?.id;
        final msg = Message.fromApi(m, myUserId: myId);
        // 중복 방지
        if (state.any((s) => s.id == msg.id)) return;
        state = [...state, msg];
        break;
      case 'msg_deleted':
        final mId = evt['messageId']?.toString();
        if (mId != null) {
          state = state.where((m) => m.id != mId).toList();
        }
        break;
      case 'message_reaction_added':
      case 'message_reaction_removed':
        final mId = evt['messageId']?.toString();
        final emoji = evt['emoji']?.toString();
        final userId = evt['userId']?.toString();
        if (mId == null || emoji == null || userId == null) return;
        state = state.map((m) {
          if (m.id != mId) return m;
          final list = m.reactions.toList();
          final idx = list.indexWhere((r) => r.emoji == emoji);
          if (type == 'message_reaction_added') {
            if (idx >= 0) {
              final r = list[idx];
              if (!r.userIds.contains(userId)) {
                list[idx] = MessageReaction(emoji, [...r.userIds, userId]);
              }
            } else {
              list.add(MessageReaction(emoji, [userId]));
            }
          } else {
            if (idx >= 0) {
              final users = list[idx].userIds.where((u) => u != userId).toList();
              if (users.isEmpty) {
                list.removeAt(idx);
              } else {
                list[idx] = MessageReaction(emoji, users);
              }
            }
          }
          return Message(
            id: m.id, roomId: m.roomId, senderId: m.senderId, senderName: m.senderName,
            type: m.type, text: m.text, file: m.file, imageUrl: m.imageUrl,
            callKind: m.callKind, callDurationSec: m.callDurationSec,
            createdAt: m.createdAt, read: m.read, reactions: list,
            replyTo: m.replyTo, pinned: m.pinned,
          );
        }).toList();
        break;
    }
  }

  /// 텍스트 메시지 전송 (WebSocket)
  void send(String text, {Message? replyTo}) {
    _ws.sendChatMessage(roomId: _roomId, content: text);
    // 서버 broadcast 로 echo 가 돌아오면 _onEvent 에서 추가됨
  }

  /// 파일 업로드 후 메시지 전송 — fileUrl 은 upload_api 응답에서 받아온 것
  void sendFile({
    required String fileName,
    required int fileSize,
    required String fileUrl,
    String msgType = 'file',
  }) {
    _ws.sendChatMessage(
      roomId: _roomId, content: fileName,
      msgType: msgType, fileName: fileName, fileSize: fileSize, fileUrl: fileUrl,
    );
  }

  /// 1:1 대화 요청 메시지 전송 (웹 PreRequestBar.sendRequest)
  /// pre_request 상태에서 WS 로 system_request msgType 전송
  /// 서버가 B에게 대화 요청 알림 처리
  void sendRequestMessage() {
    _ws.sendChatMessage(
      roomId: _roomId,
      content: '1:1 대화를 요청합니다.',
      msgType: 'system_request',
    );
  }

  void sendSystem(String text) {
    // 시스템 메시지는 클라이언트가 직접 보내지 않음 — 서버가 INSERT + broadcast.
    // 호환을 위해 clientside 로 즉시 표시 (다른 클라는 서버 broadcast 로 동기화)
    final msg = Message(
      id: 'sys-${DateTime.now().microsecondsSinceEpoch}',
      roomId: _roomId, senderId: 'system',
      type: MessageType.system, text: text,
      createdAt: DateTime.now(),
    );
    state = [...state, msg];
  }

  /// 메시지 삭제 — 본인 메시지만
  Future<void> delete(String messageId) async {
    try {
      await _api.deleteMessage(messageId);
      // WS msg_deleted 로 갱신됨, 즉시 반영
      state = state.where((m) => m.id != messageId).toList();
    } catch (e) {
      AppLogger.e('메시지 삭제 실패', e);
    }
  }

  Future<void> addReaction(String messageId, String emoji, String userId) async {
    try {
      await _api.addReaction(messageId, emoji);
    } catch (e) {
      AppLogger.e('리액션 추가 실패', e);
    }
  }

  Future<void> removeReaction(String messageId, String emoji, String userId) async {
    try {
      await _api.removeReaction(messageId, emoji);
    } catch (e) {
      AppLogger.e('리액션 제거 실패', e);
    }
  }

  /// 호환용 — 기존 화면이 호출하지만 서버 측 핀 기능 없으므로 클라 로컬만
  void togglePin(String messageId) {
    state = state.map(
      (m) => m.id == messageId ? Message(
        id: m.id, roomId: m.roomId, senderId: m.senderId, senderName: m.senderName,
        type: m.type, text: m.text, file: m.file, imageUrl: m.imageUrl,
        callKind: m.callKind, callDurationSec: m.callDurationSec,
        createdAt: m.createdAt, read: m.read, reactions: m.reactions,
        replyTo: m.replyTo, pinned: !m.pinned,
      ) : m,
    ).toList();
  }

  bool forward(Message original) {
    if (original.type == MessageType.callRecord ||
        original.type == MessageType.system) {
      return false;
    }
    // 텍스트 / 이미지 / 파일 — 새 방으로 송신
    if (original.type == MessageType.text) {
      send(original.text ?? '');
    } else if (original.file != null) {
      sendFile(
        fileName: original.file!.name,
        fileSize: original.file!.sizeBytes,
        fileUrl: original.file!.url,
      );
    }
    return true;
  }

  @override
  void dispose() {
    _chatSub?.cancel();
    super.dispose();
  }
}

final messagesProvider =
    StateNotifierProvider.family<MessagesNotifier, List<Message>, String>(
  (ref, roomId) => MessagesNotifier(ref, roomId),
);

// ────────────────────────────────────────────────────────
//  방 멤버 — RoomMembersNotifier
// ────────────────────────────────────────────────────────
class RoomMembersNotifier extends StateNotifier<List<RoomMember>> {
  RoomMembersNotifier(this._ref, this._roomId) : super(const []) {
    _subscribeWs();
    _load();
  }

  final Ref _ref;
  final String _roomId;
  StreamSubscription<Map<String, dynamic>>? _memberSub;

  RoomsApi get _api => _ref.read(roomsApiProvider);

  void _subscribeWs() {
    _memberSub = _ref.read(wsDispatcherProvider).memberStream.listen(_onEvent);
  }

  Future<void> _load() async {
    try {
      state = await _api.fetchMembers(_roomId);
    } catch (e, st) {
      AppLogger.e('멤버 목록 로드 실패', e, st);
    }
  }

  Future<void> reload() => _load();

  void _onEvent(Map<String, dynamic> evt) {
    final roomId = evt['roomId']?.toString();
    if (roomId != _roomId) return;

    switch (evt['type']) {
      case 'member_joined':
      case 'room_member_joined':
        final user = (evt['user'] as Map?)?.cast<String, dynamic>();
        if (user != null) {
          final newMember = RoomMember.fromMap(user);
          if (!state.any((m) => m.userId == newMember.userId)) {
            state = [...state, newMember];
          }
        }
        break;
      case 'member_left':
      case 'member_removed':
      case 'kicked':
        final userId = evt['userId']?.toString();
        if (userId != null) {
          state = state.where((m) => m.userId != userId).toList();
        }
        break;
      case 'host_changed':
        final newHostId = evt['hostId']?.toString();
        if (newHostId != null) {
          state = state.map(
            (m) => RoomMember(
              userId: m.userId, username: m.username, online: m.online,
              tenantName: m.tenantName, department: m.department,
              memberType: m.memberType,
              role: m.userId == newHostId ? 'host' : 'member',
              statusEmoji: m.statusEmoji, statusMessage: m.statusMessage,
            ),
          ).toList();
        }
        break;
    }
  }

  @override
  void dispose() {
    _memberSub?.cancel();
    super.dispose();
  }
}

final roomMembersProvider =
    StateNotifierProvider.family<RoomMembersNotifier, List<RoomMember>, String>(
  (ref, roomId) => RoomMembersNotifier(ref, roomId),
);

// ────────────────────────────────────────────────────────
//  헬퍼
// ────────────────────────────────────────────────────────

/// 신버전 features/chat/data/room_model.dart 의 Room 을 Map 으로 직렬화하는 확장
/// (ChatRoom.fromApi 에 넘기기 위함)
extension _RoomToMap on Room {
  Map<String, dynamic> _toMap(String? myId) {
    return {
      'id':            id,
      'type':          type,
      'name':          name,
      'members':       members,
      'tenantName':    tenantName,
      'status':        status,
      'requesterName': requesterName,
      'isBotRoom':     isBotRoom,
      'scope':         scope,
      'favorite':      favorite,
      'muted':         muted,
      'created_at':    createdAt?.toIso8601String(),
      if (myId != null) 'myId': myId,
    };
  }
}

// ────────────────────────────────────────────────────────
//  사용자(직원) 캐시 — UsersNotifier
//   ContactsApi.fetchUsers(purpose='direct') 응답을 우리 User 모델로 변환
//   동기 Provider<List<User>> 인터페이스를 유지 (기존 화면 호환)
// ────────────────────────────────────────────────────────
class UsersNotifier extends StateNotifier<List<User>> {
  UsersNotifier(this._ref) : super(const []) {
    load();
  }

  final Ref _ref;
  bool _loaded = false;

  Future<void> load({bool force = false}) async {
    if (_loaded && !force) return;
    try {
      final api = _ref.read(contactsApiProvider);
      final list = await api.fetchUsers(purpose: 'direct');
      state = list.map(
        (c) => User(
          id: c.id,
          username: c.displayName.isNotEmpty ? c.displayName : c.username,
          email: c.email ?? '',
          tenantName: c.tenantName,
          memberType: switch (c.memberType) {
            1 => MemberType.tenant,
            2 => MemberType.partner,
            _ => MemberType.erp,
          },
          online: false,
        ),
      ).toList();
      _loaded = true;
    } catch (e, st) {
      AppLogger.e('사용자 목록 로드 실패', e, st);
    }
  }
}

final usersProvider = StateNotifierProvider<UsersNotifier, List<User>>(
  (ref) => UsersNotifier(ref),
);
