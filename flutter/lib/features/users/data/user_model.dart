// 경로: lib/features/users/data/user_model.dart
// 기능: 사용자 도메인 모델 — server.js GET /api/users 등의 응답 매핑
//   member_type: 0=사내, 1=ERP협업, 2=외부 파트너

enum MemberType {
  tenant,   // 사내 (member_type = 0)
  erp,      // ERP 협업 (member_type = 1)
  partner,  // 외부 파트너 (member_type = 2)
}

extension MemberTypeX on MemberType {
  String get label => switch (this) {
    MemberType.tenant  => '사내',
    MemberType.erp     => '협업',
    MemberType.partner => '파트너',
  };

  int get serverValue => switch (this) {
    MemberType.tenant  => 0,
    MemberType.erp     => 1,
    MemberType.partner => 2,
  };
}

class AppUser {
  const AppUser({
    required this.id,
    required this.username,
    this.email,
    this.department,
    this.tenantId,
    this.tenantName,
    this.memberType = MemberType.tenant,
    this.online = false,
    this.statusEmoji,
    this.statusMessage,
    this.avatarUrl,
    this.avatarUpdatedAt,
    this.isBot = false,
  });

  final String id;
  final String username;
  final String? email;
  final String? department;
  final String? tenantId;
  final String? tenantName;
  final MemberType memberType;
  final bool online;
  final String? statusEmoji;
  final String? statusMessage;
  /// `${apiBase}/users/$id/avatar` 또는 서버가 내려준 절대 URL
  final String? avatarUrl;
  /// avatar 캐시 무효화용 — Image.network(url + ?v=$avatarUpdatedAt)
  final int? avatarUpdatedAt;
  final bool isBot;

  AppUser copyWith({
    String? username,
    String? statusEmoji,
    String? statusMessage,
    bool? online,
    String? avatarUrl,
    int? avatarUpdatedAt,
    String? department,
  }) => AppUser(
    id: id,
    username: username ?? this.username,
    email: email,
    department: department ?? this.department,
    tenantId: tenantId,
    tenantName: tenantName,
    memberType: memberType,
    online: online ?? this.online,
    statusEmoji: statusEmoji ?? this.statusEmoji,
    statusMessage: statusMessage ?? this.statusMessage,
    avatarUrl: avatarUrl ?? this.avatarUrl,
    avatarUpdatedAt: avatarUpdatedAt ?? this.avatarUpdatedAt,
    isBot: isBot,
  );

  factory AppUser.fromMap(Map<String, dynamic> m) {
    final mt = m['memberType'] ?? m['member_type'];
    final memberType = switch (mt is int ? mt : int.tryParse('$mt')) {
      0 => MemberType.tenant,
      2 => MemberType.partner,
      _ => MemberType.erp,
    };

    final updatedAt = m['avatar_updated_at'] ?? m['avatarUpdatedAt'];
    int? updatedTs;
    if (updatedAt is int) {
      updatedTs = updatedAt;
    } else if (updatedAt != null) {
      updatedTs = DateTime.tryParse('$updatedAt')?.millisecondsSinceEpoch;
    }

    return AppUser(
      id: '${m['id'] ?? m['user_id'] ?? ''}',
      username: '${m['username'] ?? m['displayName'] ?? m['name'] ?? ''}',
      email: m['email']?.toString(),
      department: m['department']?.toString(),
      tenantId: m['tenantId']?.toString() ?? m['tenant_id']?.toString(),
      tenantName: m['tenantName']?.toString() ?? m['tenant_name']?.toString(),
      memberType: memberType,
      online: m['online'] == true || m['is_online'] == true,
      statusEmoji: m['statusEmoji']?.toString() ?? m['status_emoji']?.toString(),
      statusMessage:
          m['statusMessage']?.toString() ?? m['status_message']?.toString(),
      avatarUrl: m['avatarUrl']?.toString() ?? m['avatar_url']?.toString(),
      avatarUpdatedAt: updatedTs,
      isBot: m['isBot'] == true || m['is_bot'] == true,
    );
  }
}
