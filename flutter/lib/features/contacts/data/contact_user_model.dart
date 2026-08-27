// 사용자(직원) 모델 — server.js GET /api/users 응답 매핑.

class ContactUser {
  const ContactUser({
    required this.id,
    required this.username,
    required this.displayName,
    required this.tenantId,
    required this.tenantName,
    this.email,
    this.avatarUrl,
    this.memberType = 1,
    this.accountType,
    this.isErpMember = false,
    this.aliasSeq = 0,
  });

  final String id;
  final String username;
  final String displayName;
  final String tenantId;
  final String tenantName;
  final String? email;
  final String? avatarUrl;

  /// 1=직원 / 2=파트너 / 9=1회성 게스트 등
  final int memberType;

  /// 'employee' | 'partner' | 'guest' (서버 매핑 결과)
  final String? accountType;

  final bool isErpMember;
  final int aliasSeq;

  /// 검색 매칭에 쓸 종합 텍스트
  String get searchHaystack =>
      '$displayName $username ${email ?? ''} $tenantName'.toLowerCase();

  factory ContactUser.fromMap(Map<String, dynamic> m) {
    return ContactUser(
      id: (m['id'] ?? '').toString(),
      username: (m['username'] ?? '').toString(),
      displayName: (m['displayName'] ?? m['username'] ?? '').toString(),
      tenantId: (m['tenantId'] ?? m['tenant_id'] ?? '').toString(),
      tenantName: (m['tenantName'] ?? m['tenant_name'] ?? '').toString(),
      email: m['email']?.toString(),
      avatarUrl: m['avatarUrl']?.toString(),
      memberType: m['memberType'] is int
          ? m['memberType'] as int
          : int.tryParse(m['memberType']?.toString() ?? '') ?? 1,
      accountType: m['accountType']?.toString(),
      isErpMember: m['isErpMember'] == true,
      aliasSeq: m['aliasSeq'] is int
          ? m['aliasSeq'] as int
          : int.tryParse(m['aliasSeq']?.toString() ?? '') ?? 0,
    );
  }
}
