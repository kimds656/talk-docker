// 경로: lib/models/user.dart
// 기능: 사용자 모델 + 멤버 타입 (사내 / ERP 협업 / 파트너)

enum MemberType {
  tenant,   // 사내 (member_type = 0)
  erp,      // ERP 협업
  partner,  // 외부 파트너 (member_type = 2)
}

extension MemberTypeX on MemberType {
  String get label => switch (this) {
    MemberType.tenant  => '사내',
    MemberType.erp     => '협업',
    MemberType.partner => '파트너',
  };
}

class User {
  final String id;
  final String username;
  final String email;
  final String? department;
  final String? tenantName;
  final MemberType memberType;
  final bool online;
  final String? statusEmoji;
  final String? statusMessage;
  final String? avatarBase64; // 프로필 이미지 (data:image/png;base64,...)

  const User({
    required this.id,
    required this.username,
    required this.email,
    this.department,
    this.tenantName,
    this.memberType = MemberType.tenant,
    this.online = false,
    this.statusEmoji,
    this.statusMessage,
    this.avatarBase64,
  });

  User copyWith({
    String? username,
    String? statusEmoji,
    String? statusMessage,
    bool? online,
    String? avatarBase64,
    bool clearAvatar = false,
  }) => User(
    id: id,
    username: username ?? this.username,
    email: email,
    department: department,
    tenantName: tenantName,
    memberType: memberType,
    online: online ?? this.online,
    statusEmoji: statusEmoji ?? this.statusEmoji,
    statusMessage: statusMessage ?? this.statusMessage,
    avatarBase64: clearAvatar ? null : (avatarBase64 ?? this.avatarBase64),
  );

  factory User.fromJson(Map<String, dynamic> json) => User(
    id: json['id'].toString(),
    username: json['username'] ?? '',
    email: json['email'] ?? '',
    department: json['department'],
    tenantName: json['tenantName'] ?? json['tenant_name'],
    memberType: switch (json['memberType'] ?? json['member_type']) {
      0 => MemberType.tenant,
      2 => MemberType.partner,
      _ => MemberType.erp,
    },
    online: json['online'] ?? false,
    statusEmoji: json['statusEmoji'] ?? json['status_emoji'],
    statusMessage: json['statusMessage'] ?? json['status_message'],
    avatarBase64: json['avatarBase64'] ?? json['avatar_base64'],
  );
}
