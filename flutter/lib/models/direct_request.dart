// 경로: lib/models/direct_request.dart
// 기능: 외부 테넌트 1:1 채팅 요청 모델
//   웹: useStore.pendingDirectRequests 배열의 각 항목

class PendingDirectRequest {
  final String requesterId;
  final String requesterName;
  final String? requesterTenant;
  final int memberType; // 2=파트너, 9=1회성

  const PendingDirectRequest({
    required this.requesterId,
    required this.requesterName,
    this.requesterTenant,
    this.memberType = 2,
  });

  bool get isOnetime => memberType == 9;
  bool get isPartner  => memberType == 2;

  factory PendingDirectRequest.fromMap(Map<String, dynamic> m) {
    return PendingDirectRequest(
      requesterId:    (m['requesterId'] ?? m['requester_id'] ?? '').toString(),
      requesterName:  (m['requesterName'] ?? m['requester_name'] ?? '알 수 없음').toString(),
      requesterTenant:(m['requesterTenant'] ?? m['requester_tenant'])?.toString(),
      memberType: m['memberType'] is int
          ? m['memberType'] as int
          : int.tryParse('${m['memberType'] ?? 2}') ?? 2,
    );
  }
}
