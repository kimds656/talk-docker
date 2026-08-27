// 경로: lib/utils/mock_data.dart
// 기능: 화면 호환을 위한 placeholder 데이터 소스
//   Phase 1 이전: 모든 데이터가 mock
//   Phase 1 이후: 실제 데이터는 RoomsNotifier / MessagesNotifier / UsersNotifier 가 보유
//                 이 파일은 화면(chat_room/chat_drawer/group_avatar 등)이 직접 참조하는
//                 currentUser 와 userById 의 placeholder 만 제공
//
// 참고:
//   - currentUser 는 placeholder. 실제 데이터는 ref.watch(authProvider).user
//   - userById(id) 는 placeholder 사용자 (이름은 id 그대로). 실제는
//     ref.watch(roomMembersProvider(roomId)) / ref.watch(usersProvider) 를 써야 정확

import '../models/chat_room.dart';
import '../models/message.dart';
import '../models/note.dart';
import '../models/user.dart';

class MockData {
  /// placeholder — 실제 본인은 authProvider.user 사용
  static User get currentUser => const User(
    id: 'me',
    username: '나',
    email: '',
    memberType: MemberType.tenant,
    online: true,
  );

  /// placeholder — 실제 멤버는 roomMembersProvider 사용
  /// id 가 'me' 면 currentUser, 아니면 id 자체를 username 으로 사용
  static User userById(String id) {
    if (id == 'me') return currentUser;
    return User(
      id: id,
      username: id,
      email: '',
      memberType: MemberType.tenant,
      online: false,
    );
  }

  /// placeholder — 실제 사용자는 usersProvider
  /// 비어있는 리스트 반환 (UserPickerScreen 등은 usersProvider 사용)
  static List<User> get users => const [];

  /// placeholder — 채팅 목록은 roomsProvider
  static List<ChatRoom> get rooms => const [];

  /// placeholder — 메시지는 messagesProvider(roomId)
  static List<Message> messagesFor(String roomId) => const [];

  /// placeholder — 쪽지 인박스는 추후 notesProvider (Phase 2)
  static List<Note> get inbox => const [];
}
