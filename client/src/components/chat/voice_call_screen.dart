// 경로: lib/features/chat/voice_call_screen.dart
// [FIX 2026-05-27] LiveKit 오디오 연동 추가
//   - call_accept 수신 시 LiveKit Room에 마이크 트랙 발행
//   - 마이크/스피커 토글 실제 동작
//   - 상대방 오디오 자동 수신

import 'dart:async';
import 'dart:io';
import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:livekit_client/livekit_client.dart' as lk;
import 'package:permission_handler/permission_handler.dart';

import '../../theme/app_colors.dart';
import '../../core/network/dio_client.dart';
import '../../core/network/ws_dispatcher.dart';
import '../../core/network/ws_client.dart';
import '../../core/utils/app_logger.dart';
import '../../providers/auth_provider.dart';
import '../../providers/call_provider.dart';
import '../../providers/chat_provider.dart';
import '../../providers/video_participants_provider.dart';
import '../../utils/avatar_gradient.dart';
import '../../utils/date_format.dart';
import '../../utils/livekit.dart';
import 'data/rooms_api.dart';
import 'widgets/call_voice_grid.dart';
// [RESTORE 2026-06-04] 진행 통화 포그라운드 서비스 / CallKit / 로컬 알림
import '../../models/chat_room.dart';
import '../../services/call_foreground_service.dart';
import '../../services/callkit_service.dart';
import '../../services/local_notification_service.dart';

class VoiceCallScreen extends ConsumerStatefulWidget {
  final String roomId;
  // [NEW 2026-06-19] 수신자 입장(그룹 통화초대 방식) — true 면 발신(invite) 대신 수락(call_accept)+합류
  final bool incoming;
  // [NEW 2026-07-03] 통화/강의 통합 — 진입 모드 ('call'=통화 | 'lecture'=강의).
  //   /call/voice → 'call', /call/video → 'lecture'. 이후 헤더 토글/mode_switch 로 in-place 전환.
  final String initialMode;
  const VoiceCallScreen({super.key, required this.roomId, this.incoming = false, this.initialMode = 'call'});
  @override
  ConsumerState<VoiceCallScreen> createState() => _VoiceCallScreenState();
}

class _VoiceCallScreenState extends ConsumerState<VoiceCallScreen>
    with SingleTickerProviderStateMixin {
  Timer? _timer;
  int _seconds = 0;
  bool _muted = false;
  // [NEW 2026-07-03] 통화/강의 통합 — 현재 모드. 헤더 토글/mode_switch 로 창·세션 유지한 채 in-place 전환.
  late String _callMode;              // 'call' | 'lecture'
  bool get _isLecture => _callMode == 'lecture';
  // [NEW 2026-06-19] 서버 녹취(Egress) — 참가자 전원 개별 녹음 토글
  bool _recording = false;
  bool _recBusy = false;
  int _recStartSec = 0;                        // [NEW 2026-06-25] 녹취 시작 시점(_seconds 기준)
  int get _recElapsed => (_seconds - _recStartSec) < 0 ? 0 : (_seconds - _recStartSec);
  bool _isGroup = false; // [NEW 2026-06-12] 그룹 통화 여부 — 초대하기 노출/자동발신 분기
  String? _hostId;       // [NEW 2026-06-22] 확정 방장 id (위임/수신 반영). null이면 규칙으로 산정.
  bool _speakerOn = false;
  bool _signalSent = false;
  StreamSubscription<CallEndEvent>? _endedSub;
  StreamSubscription<Map<String, dynamic>>? _callSub;
  String? _endType;
  String? _endPeerName;
  int? _endCountdown;
  Timer? _endCountdownTimer;

  // [FIX] LiveKit 오디오 Room
  lk.Room? _room;
  bool _lkConnecting = false;
  // [FIX 2026-06-10] 상대방이 실제 입장했는지 — 발신자 화면 '연결 중→통화 중' 전환 + 통화시간 기준
  bool _peerJoined = false;

  // [NEW 2026-06-03] 1:1 음성통화 중 영상 전환 상태
  bool _videoOn = false;                       // 내 카메라 ON 여부
  bool _inviting = false;                      // [NEW 2026-06-23] '초대중' 표시
  DateTime? _lastInviteAt;                      // [NEW 2026-06-27][A] 초대 연타 방지(5초)
  // [NEW 2026-06-23] 강의 모드 발언권 잠금 (통화 모드에서는 미사용)
  bool _muteLocked  = false;  // 방장이 전체음소거(잠금) 발동 여부
  bool _speakAllowed = false; // 내가 발언권 부여받았는지
  final Set<String> _speakerList = {};       // 방장이 발언권 부여한 uid Set
  // [NEW 2026-07-03] 손들기(질문) — 시청자는 _handRaised 토글, 방장은 _raisedHands(id→name) 로 신청자 관리.
  bool _handRaised = false;
  final Map<String, String> _raisedHands = {};
  // [NEW 2026-06-27] 멤버 기반 타일 — peer 종료상태 (uid → 'rejected'|'left'|'no_answer').
  //   joined 는 LiveKit 연결로 파생, pending 은 기본값. (미입장 흑백 + 하단 상태문구)
  final Map<String, String> _memberEnd = {};
  Timer? _inviteResetTimer;                    // 초대중 자동 해제 타이머
  bool _frontCamera = true;                    // 전면(true)/후면(false)
  lk.LocalVideoTrack? _localVideoTrack;        // 내 카메라 미리보기 트랙
  // [NEW] 그룹 영상 — 빌드 시 _room 참가자에서 트랙을 직접 읽고, Room 리스너로 갱신.
  //   1:1 영상 탭 상호작용
  bool _swapMainPip = false;                   // 메인↔PIP 스왑(1:1)
  bool _controlsHidden = false;                // 화면 탭 시 컨트롤 숨김(몰입)
  static const int kMaxVideoParticipants = 6;  // 그룹 영상 최대 인원(6분할)

  // 펄스 애니메이션
  late AnimationController _pulseCtrl;
  late Animation<double> _pulseAnim;

  // [FIX 2026-06-03] 화면 진입 시각 — 직전 통화 사이클의 잔여 종료이벤트(stale leave)가
  //   새로 연 통화창을 즉시 닫는 것을 방지하기 위한 가드
  final DateTime _openedAt = DateTime.now();

  @override
  void initState() {
    super.initState();
    // [NEW 2026-07-03] 진입 모드 확정. 강의는 시청자 진입 → 기본 음소거(Zoom 패턴).
    _callMode = widget.initialMode == 'lecture' ? 'lecture' : 'call';
    if (_isLecture) _muted = true;
    _timer = Timer.periodic(const Duration(seconds: 1), (_) {
      if (mounted) setState(() => _seconds++);
    });
    _pulseCtrl = AnimationController(
      vsync: this, duration: const Duration(seconds: 2),
    )..repeat(reverse: true);
    _pulseAnim = Tween<double>(begin: 1.0, end: 1.08).animate(
      CurvedAnimation(parent: _pulseCtrl, curve: Curves.easeInOut),
    );
    WidgetsBinding.instance.addPostFrameCallback((_) async {
      if (!mounted) return;
      // [NEW 2026-06-26] '이미 통화중' 가드 — 다른 방 통화가 연결돼 있으면 두 번째 통화방
      //   생성을 막고 즉시 복귀(iOS 통화 중 다른 초대 클릭 시 통화방 중복 생성 방지).
      final notifier = ref.read(callControllerProvider.notifier);
      final callState = ref.read(callControllerProvider);
      if (callState.isBusyExcept(widget.roomId)) {
        // [FIX 2026-06-26] 차단 직전 DB로 '그 방이 진짜 통화 중'인지 확인 — 비정상 종료로
        //   liveCallRoomId 가 안 풀린 좀비면 해제하고 입장 허용(영구 차단 방지).
        final blockingRoom = callState.liveCallRoomId;
        bool reallyBusy = true;
        try {
          final dio = ref.read(dioClientProvider).dio;
          final resp = await dio.get('/call/active/$blockingRoom');
          final data = resp.data;
          reallyBusy = (data is Map && data['active'] == true);
        } catch (_) {
          reallyBusy = true; // 확인 실패 → 안전하게 차단 유지(서버 정리 후 자동 해소)
        }
        if (!mounted) return;
        if (reallyBusy) {
          ScaffoldMessenger.of(context).showSnackBar(const SnackBar(
            content: Text('통화 중입니다. 현재 통화를 종료한 뒤 입장하세요.'),
            behavior: SnackBarBehavior.floating,
            duration: Duration(seconds: 3),
          ));
          try { context.pop(); } catch (_) {}
          return;
        }
        // 좀비 → 해제하고 진행
        if (blockingRoom != null) notifier.clearLiveCall(blockingRoom);
      }
      if (!mounted) return;
      ref.read(callControllerProvider.notifier).setLiveCall(widget.roomId);
      _maybeSendInvite();
      _subscribePeerEnded();
      _subscribeCallAccept();
    });
  }

  // [FIX] call_accept 수신 시 LiveKit 연결 시작
  void _subscribeCallAccept() {
    final dispatcher = ref.read(wsDispatcherProvider);
    _callSub = dispatcher.callStream.listen((evt) {
      if (!mounted) return;
      // [NEW 2026-06-25] 계정당 1세션(빼기) — 다른 기기 접속 시 이 통화 화면 종료
      if ((evt['type'] ?? '').toString() == 'call_taken_over') {
        ScaffoldMessenger.of(context).showSnackBar(const SnackBar(
          content: Text('다른 기기에서 접속하여 이 기기의 통화가 종료되었습니다.'),
          behavior: SnackBarBehavior.floating,
          duration: Duration(seconds: 5),
        ));
        try { context.pop(); } catch (_) {}
        return;
      }
      final event = (evt['event'] ?? '').toString();
      final roomId = (evt['roomId'] ?? evt['room_id'] ?? '').toString();
      if (roomId != widget.roomId) return;
      if (event == 'call_accept') {
        AppLogger.i('[voice_call] call_accept 수신 → LiveKit 연결 시작');
        // [NEW 2026-06-27] 멤버 타일 — 수락 → 종료상태 해제(연결되면 컬러 복귀)
        final aid = (evt['from'] ?? evt['targetId'] ?? '').toString();
        if (aid.isNotEmpty && _memberEnd.containsKey(aid) && mounted) setState(() => _memberEnd.remove(aid));
        _connectLiveKit();
        return;
      }
      // [NEW 2026-06-27] 멤버 기반 타일 — peer 종료상태 기록(거절/부재중/퇴장). return 안 함(부수효과만).
      if (event == 'call_reject' || event == 'no_answer' || event == 'peer_offline' || event == 'leave') {
        final pid = (evt['from'] ?? evt['targetId'] ?? '').toString();
        if (pid.isNotEmpty && mounted) {
          final st = event == 'call_reject' ? 'rejected' : event == 'leave' ? 'left' : 'no_answer';
          setState(() => _memberEnd[pid] = st);
        }
      }
      // [NEW 2026-06-22] 방장 권한 명령 수신
      final myId = _room?.localParticipant?.identity;
      // [FIX 2026-06-28] browser가 보내는 targetId 가 LiveKit identity 와 포맷이 다를 수 있어
      //   identity 와 auth userId 둘 다로 '나' 판정 (speak_grant 미적용 → 마이크 막힘 버그 수정).
      final myAuthId = ref.read(authProvider).user?.id?.toString();
      bool _isTargetMe(String t) =>
          t.isNotEmpty && ((myId != null && t == myId) || (myAuthId != null && t == myAuthId));
      if (event == 'force_mute') {
        final target = (evt['to'] ?? evt['targetId'] ?? '').toString();
        if (_isTargetMe(target)) _forceMute('방장이 마이크를 음소거했습니다.');
        return;
      }
      if (event == 'mute_all') {
        final from = (evt['from'] ?? evt['from_id'] ?? '').toString();
        if (myId != null && from != myId) _forceMute('방장이 전체 음소거했습니다.');
        return;
      }
      // [NEW 2026-06-23] 강의 모드 발언권 잠금 신호 — 통화모드는 mute_all만 사용
      if (event == 'mute_lock') {
        final lock = (evt['locked'] ?? true) != false;
        if (!mounted) return;
        setState(() {
          _muteLocked = lock;
          if (!lock) { _speakAllowed = false; _speakerList.clear(); }
        });
        if (lock && myId != null && (evt['from'] ?? '').toString() != myId) {
          // 발표자·방장은 면제 (통화 모드엔 presenter 없으므로 _isHost만 체크)
          if (!_isHost) {
            _forceMute('방장이 전체 음소거(잠금)했습니다.');
            setState(() => _speakAllowed = false);
          }
        }
        if (!lock && mounted) {
          ScaffoldMessenger.of(context).showSnackBar(const SnackBar(
            behavior: SnackBarBehavior.floating,
            content: Text('방장이 음소거 잠금을 해제했습니다.')));
        }
        return;
      }
      if (event == 'speak_grant') {
        final target = (evt['targetId'] ?? '').toString();
        if (_isTargetMe(target) && mounted) {
          setState(() { _speakAllowed = true; _handRaised = false; });  // 발언권 받으면 손들기 자동 해제
          ScaffoldMessenger.of(context).showSnackBar(SnackBar(
            behavior: SnackBarBehavior.floating,
            content: Text(_isLecture
                ? '발언권이 부여되었습니다. 마이크를 켤 수 있습니다.'
                : '마이크 사용이 허용되었습니다. 마이크를 켤 수 있습니다.')));
        }
        if (mounted) setState(() { _speakerList.add(target); _raisedHands.remove(target); });
        return;
      }
      if (event == 'speak_revoke') {
        final target = (evt['targetId'] ?? '').toString();
        if (_isTargetMe(target) && mounted) {
          setState(() => _speakAllowed = false);
          _forceMute(_isLecture ? '발언권이 회수되었습니다.' : '마이크 사용이 회수되었습니다.');
        }
        if (mounted) setState(() => _speakerList.remove(target));
        return;
      }
      // [NEW 2026-07-03] 손들기(질문) 수신 — 시청자가 발언 신청. raised:false=내림.
      //   방장은 _raisedHands 로 신청자 확인 후 발언권(speak_grant) 부여.
      if (event == 'hand_raise') {
        final from = (evt['from'] ?? evt['from_id'] ?? '').toString();
        if (from.isEmpty || (myId != null && from == myId)) return;
        final fromName = (evt['fromName'] ?? evt['from_name'] ?? '참가자').toString();
        final up = (evt['raised'] ?? true) != false;
        if (mounted) {
          setState(() { if (up) { _raisedHands[from] = fromName; } else { _raisedHands.remove(from); } });
          if (up && _isHost) {
            ScaffoldMessenger.of(context).showSnackBar(SnackBar(
              behavior: SnackBarBehavior.floating,
              content: Text('✋ $fromName 님이 발언을 신청했습니다.')));
          }
        }
        return;
      }
      if (event == 'host_changed') {
        final newHost = (evt['newHostId'] ?? evt['new_host_id'] ?? '').toString();
        if (newHost.isNotEmpty) {
          setState(() => _hostId = newHost);
          if (mounted) {
            ScaffoldMessenger.of(context).showSnackBar(SnackBar(
              behavior: SnackBarBehavior.floating,
              content: Text(newHost == myId ? '내가 방장이 되었습니다.' : '방장이 변경되었습니다.'),
            ));
          }
        }
        return;
      }
      // [NEW 2026-07-03] 통화↔강의 in-place 전환 — 방장(또는 1:1 상대)이 모드를 바꾸면
      //   창·LiveKit 세션을 유지한 채 _callMode 만 변경한다. (browser VideoCallModal.mode_switch 대응)
      if (event == 'mode_switch') {
        final m = (evt['callMode'] ?? '').toString();
        if (m == 'lecture' || m == 'video' || m == 'audio') {
          final next = m == 'lecture' ? 'lecture' : 'call';
          if (next != _callMode && mounted) {
            setState(() {
              _callMode = next;
              if (next == 'lecture') _muted = true;   // 강의 전환 시 시청자 음소거
              if (next != 'lecture') { _handRaised = false; _raisedHands.clear(); }  // 통화 전환 → 손들기 초기화
            });
            if (next == 'lecture') setMicEnabled(_room, false).catchError((_) {});
            ScaffoldMessenger.of(context).showSnackBar(SnackBar(
              behavior: SnackBarBehavior.floating,
              content: Text(next == 'lecture' ? '강의 모드로 전환되었습니다.' : '통화 모드로 전환되었습니다.'),
            ));
          }
        }
        return;
      }
      // [NEW 2026-07-03] 강의 모드 — 발표자가 데스크탑에서 파일(PDF/이미지) 공유 시 알림.
      //   (구 video_call_screen 동작 복원: 모바일은 파일 렌더 없이 공유 알림만 표시)
      if (event == 'file_shared' && _isLecture) {
        final fileName = (evt['fileName'] ?? evt['file_name'] ?? '파일').toString();
        final fileUrl  = (evt['fileUrl'] ?? evt['file_url'] ?? '').toString();
        if (fileUrl.isNotEmpty && mounted) {
          ScaffoldMessenger.of(context).showSnackBar(SnackBar(
            behavior: SnackBarBehavior.floating,
            duration: const Duration(seconds: 5),
            content: Text('📄 $fileName 공유됨'),
          ));
        }
        return;
      }
    });
  }

  // [NEW 2026-07-03] 헤더 토글에서 호출 — 내가 모드를 전환. 서버에 mode_switch 송신 후 즉시 in-place 반영.
  //   권한: 1:1(다이렉트)=누구나 / 그룹=방장만 (서버가 동일 규칙으로 재검증·차단).
  void _switchMode(String target) {
    final next = target == 'lecture' ? 'lecture' : 'call';
    if (next == _callMode) return;
    _signalEvent('mode_switch', extra: {'callMode': target});
    setState(() {
      _callMode = next;
      if (next == 'lecture') _muted = true;
      if (next != 'lecture') { _handRaised = false; _raisedHands.clear(); }
    });
    if (next == 'lecture') setMicEnabled(_room, false).catchError((_) {});
  }

  // [FIX] LiveKit Room 연결 — 오디오 전용
  Future<void> _connectLiveKit() async {
    if (_lkConnecting || _room != null) return;

    // [FIX 2026-06-03] 통화 연결 전에 마이크 권한을 먼저 요청.
    //   기존: 권한 없이 setMicrophoneEnabled → getUserMedia NotAllowedError →
    //         네이티브 오디오 라우팅 불안정으로 앱이 죽는 현상.
    //   해결: 권한을 명시적으로 요청하고, 거부 시 audio:false(수신 전용)로 안전하게 연결.
    bool micGranted = false;
    try {
      final status = await Permission.microphone.request();
      micGranted = status.isGranted;
    } catch (_) {
      micGranted = false;
    }
    if (!mounted) return;
    if (!micGranted) {
      ScaffoldMessenger.of(context).showSnackBar(const SnackBar(
        behavior: SnackBarBehavior.floating,
        content: Text('마이크 권한이 없어 듣기 전용으로 연결합니다. 설정에서 마이크를 허용해 주세요.'),
      ));
    }

    setState(() => _lkConnecting = true);
    try {
      final api = ref.read(roomsApiProvider);
      final token = await api.fetchLiveKitToken(
        roomId: widget.roomId,
        kind: 'voice',
      );
      if (token.token.isEmpty || token.url.isEmpty) {
        throw Exception('LiveKit 토큰 발급 실패');
      }
      final room = await joinLiveKitRoom(JoinLiveKitOptions(
        wsUrl: token.url,
        token: token.token,
        audio: micGranted,   // 권한 있을 때만 마이크 발행 시도
        video: false,
        onDisconnected: () {
          AppLogger.i('[voice_call] LiveKit disconnected');
        },
        // [FIX 2026-06-10] 상대방 입장 → 발신자 화면도 '통화 중' 으로 전환, 통화시간 0부터 카운트
        onParticipantConnected: (participant) {
          if (!mounted) return;
          setState(() {
            if (!_peerJoined) { _peerJoined = true; _seconds = 0; }
          });
        },
        // [NEW] 원격 카메라 트랙 수신/해제 → 그리드 재빌드(트랙은 빌드 시 참가자에서 읽음)
        onTrackSubscribed: (track, participant, publication) {
          if (track is lk.RemoteVideoTrack && mounted) setState(() {});
        },
        onTrackUnsubscribed: (publication, participant) {
          // [CHANGE 2026-07-03] 화면공유 종료 시에도 갱신 — 강의 무대 잔상(마지막 프레임) 제거
          if ((publication.source == lk.TrackSource.camera
                || publication.source == lk.TrackSource.screenShareVideo) && mounted) {
            setState(() {});
          }
        },
        // [FIX 2026-06-26] 카메라 끔(영상→음성 전환)은 unpublish 가 아니라 mute → onTrackUnsubscribed 미발생.
        //   그리드는 muted publication 을 거르지만 rebuild 가 없으면 마지막 프레임이 그대로 남는다(잔상).
        //   mute/unmute 시 setState 로 그리드를 갱신해 프로필↔영상 전환을 즉시 반영.
        onParticipantMuteChanged: (participant, pub, muted) {
          if (pub.source == lk.TrackSource.camera && mounted) setState(() {});
        },
      ));
      if (!mounted) {
        await leaveLiveKitRoom(room);
        return;
      }
      setState(() {
        _room = room;
        _lkConnecting = false;
        // [NEW 2026-06-27] 마이크 권한 거부로 '듣기 전용'(audio:false) 연결된 경우,
        //   마이크 버튼을 '음소거' 상태로 표시해 실제와 일치시킨다. 이후 버튼을 누르면
        //   _toggleMic 가 권한을 재요청하고 트랙을 발행한다. (기존: _muted=false 인데 실제
        //   마이크 미발행 → "마이크 켜져 있는데 소리가 안 나감" 불일치 + 복구 불가)
        if (!micGranted) _muted = true;
      });
      // [NEW] 참가자 입장/퇴장·트랙 변화 시 그리드 갱신 (Room 은 ChangeNotifier)
      room.addListener(_onRoomChanged);

      // [NEW 2026-06-28] 1:1 방장 = '먼저 입장한 사람' — 서버/발신상태 무관, 입장 순간 스냅샷으로 결정.
      //   입장 시 원격 참가자가 있으면 → 내가 나중 입장 → 그 사람이 방장 / 없으면 → 내가 첫 입장 → 내가 방장.
      //   양쪽이 동일 기준이라 경쟁 없이 같은 결론. _hostId 가 이미 정해졌으면(위임/host_changed) 유지.
      //   (callControllerProvider.current 가 null 인 입장-링크 경로에서도 방장이 확정되어 초대버튼이 뜸)
      {
        final _rt = ref.read(roomByIdProvider(widget.roomId))?.type;
        if (_rt != RoomType.group && _hostId == null) {
          final _existing = room.remoteParticipants.values.toList();
          final _ownerByJoin = _existing.isNotEmpty
              ? _existing.first.identity
              : room.localParticipant?.identity;
          if (_ownerByJoin != null && mounted) {
            setState(() => _hostId = _ownerByJoin);
          }
        }
      }
      // [FIX 2026-06-03] 연결 직후 오디오 출력을 명시적으로 설정 — 기본 라우팅이
      //   불명확해 소리가 작게 나오는 문제 방지 (기본: 이어피스, 토글로 스피커)
      try {
        await lk.Hardware.instance.setSpeakerphoneOn(_speakerOn);
      } catch (_) {}
      // [FIX 2026-06-09] 오디오 세션이 늦게 활성화되며 라우팅이 스피커로 되돌아가는 단말 대비 —
      //   잠시 후 이어피스(_speakerOn=false) 라우팅을 한 번 더 확정.
      Future.delayed(const Duration(milliseconds: 800), () async {
        if (!mounted) return;
        try { await lk.Hardware.instance.setSpeakerphoneOn(_speakerOn); } catch (_) {}
        // [SYNC] 초기 라우팅 확정 후 실제 OS 상태와 _speakerOn 동기화
        _syncSpeakerState();
      });

      // [NEW] 이어폰·블루투스 연결/해제 시 OS 오디오 라우팅 변경 → _speakerOn 동기화
      _subscribeAudioDeviceChange();
      AppLogger.i('[voice_call] LiveKit 연결 완료');

      // [RESTORE 2026-06-04] 진행 통화 포그라운드 서비스 시작
      //   (백그라운드에서 마이크 유지 + "통화 중" 알림). 디자인 수정 중 누락됐던 연결 복원.
      try {
        CallKitService.instance.endActiveCall();
        LocalNotificationService.instance.cancelCallInvite();
      } catch (_) {}
      final fgRoom = ref.read(roomByIdProvider(widget.roomId));
      final fgName = fgRoom?.peer?.username
          ?? fgRoom?.name
          ?? CallKitService.instance.recentCallerName(widget.roomId)
          ?? '통화';
      final fgIsGroup = fgRoom?.type == RoomType.group;
      CallForegroundService.onAction = (action) {
        switch (action) {
          case 'mute':
            _toggleMic();
            break;
          case 'speaker':
            _toggleSpeaker();
            break;
          case 'end':
            _onEnd();
            break;
        }
      };
      await CallForegroundService.start(name: fgName, isGroup: fgIsGroup, roomId: widget.roomId, callType: 'voice');
      CallForegroundService.updateState(muted: _muted, speaker: _speakerOn);
    } catch (e) {
      AppLogger.e('[voice_call] LiveKit 연결 실패: $e');
      if (mounted) setState(() => _lkConnecting = false);
    }
  }

  // [NEW 2026-06-03] 영상 토글 — 음성통화 안에서 내 카메라 ON/OFF (양방향)
  Future<void> _toggleVideo() async {
    if (_room == null) return;
    final next = !_videoOn;
    // [CHANGE 2026-06-25] 영상 정원 = '카메라 ON' 인원 최대 kMaxVideoParticipants(6)명.
    //   기존: 전체 참가자 수로 판단(음성 참여자도 포함) → 스펙과 불일치.
    //   변경: 실제 카메라를 켠 원격 참가자만 카운트. 6명이면 7번째는 영상전환 차단(음성 유지) + 안내.
    if (next) {
      int camOn = 0;
      for (final p in _room!.remoteParticipants.values) {
        for (final pub in p.videoTrackPublications) {
          if (!pub.muted && pub.source == lk.TrackSource.camera) { camOn++; break; }
        }
      }
      if (camOn >= kMaxVideoParticipants) {
        if (mounted) {
          ScaffoldMessenger.of(context).showSnackBar(const SnackBar(
            behavior: SnackBarBehavior.floating,
            content: Text('영상은 최대 6명까지만 켤 수 있습니다. 음성으로 계속 참여하세요.'),
          ));
        }
        return;
      }
    }
    try {
      // 카메라 권한 (영상 켤 때만)
      if (next) {
        final st = await Permission.camera.request();
        if (!st.isGranted) {
          if (mounted) {
            ScaffoldMessenger.of(context).showSnackBar(const SnackBar(
              behavior: SnackBarBehavior.floating,
              content: Text('카메라 권한이 없어 영상을 켤 수 없습니다.'),
            ));
          }
          return;
        }
      }
      await setCameraEnabledLK(_room, next);
      // 내 카메라 미리보기 트랙 확보 — [FIX 2026-06-22] setCameraEnabled 직후 publication 의
      //   track 이 비동기로 붙어, 즉시 1회 스캔하면 못 찾는 레이스가 있다(영상 켜도 레이아웃이
      //   음성 그리드 그대로 남는 직접 원인 → _localVideoTrack=null → anyVideo=false).
      //   LocalVideoTrack 이 붙을 때까지 짧게 재시도(최대 ~720ms)한다.
      lk.LocalVideoTrack? localTrack;
      if (next) {
        for (int attempt = 0; attempt < 12 && localTrack == null; attempt++) {
          for (final pub in _room!.localParticipant?.videoTrackPublications ?? const []) {
            final t = pub.track;
            if (t is lk.LocalVideoTrack) { localTrack = t; break; }
          }
          if (localTrack == null) {
            await Future.delayed(const Duration(milliseconds: 60));
          }
        }
        if (localTrack == null) {
          AppLogger.w('[voice_call] 카메라 트랙 캡처 실패 — publication 미생성(영상레이어 미표시)');
        }
      }
      if (mounted) {
        setState(() {
          _videoOn = next;
          _localVideoTrack = next ? localTrack : null;
        });
      }
    } catch (e) {
      AppLogger.w('[voice_call] 영상 토글 실패: $e');
    }
  }

  // [NEW] 카메라 전/후면 전환 — 발행 중인 내 카메라 트랙의 position 토글
  Future<void> _switchCamera() async {
    final track = _localVideoTrack;
    if (track == null) return;
    final next = _frontCamera ? lk.CameraPosition.back : lk.CameraPosition.front;
    try {
      await track.setCameraPosition(next);
      if (mounted) setState(() => _frontCamera = !_frontCamera);
    } catch (e) {
      AppLogger.w('[voice_call] 카메라 전환 실패: $e');
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(const SnackBar(
          behavior: SnackBarBehavior.floating,
          content: Text('카메라 전환에 실패했습니다.'),
        ));
      }
    }
  }

  void _subscribePeerEnded() {
    if (!mounted) return;
    final notifier = ref.read(callControllerProvider.notifier);
    _endedSub = notifier.peerEndedStream.listen((endEvt) {
      if (!mounted) return;
      if (endEvt.roomId != widget.roomId) return;
      // [FIX 2026-06-19] self_ended = 본인이 CallKit 화면(X)에서 직접 종료한 명시적 신호 →
      //   800ms 잔여신호 가드를 우회해 항상 즉시 닫는다.
      if (endEvt.type == 'self_ended') {
        _showEndOverlay('self_ended');
        return;
      }
      // [FIX 2026-06-03] 진입 직후 800ms 내 도착한 종료 이벤트는 직전 통화의 잔여신호 →
      //   새로 연 통화창을 닫지 않도록 무시
      if (DateTime.now().difference(_openedAt).inMilliseconds < 800) {
        AppLogger.i('[voice_call] stale 종료이벤트 무시: ${endEvt.type}');
        return;
      }
      // [FIX 2026-06-03] peer_left(그룹 한 명 퇴장) — LiveKit 에 아직 다른 참가자가
      //   남아 있으면 통화 유지 (퇴장자 타일은 LiveKit 이벤트로 자동 제거). 마지막 1명이
      //   나간 경우(남은 참가자 0)에만 통화 종료.
      // [FIX 2026-06-10] 그룹통화 1명 퇴장 시 전원 종료되던 문제 — 순간적인 LiveKit
      //   remoteParticipants race 를 보완. 서버 권위 참가자수(video_participants_update)와
      //   LiveKit 카운트 중 큰 값을 사용하고, 그룹방은 '나' 외 1명 이상이면 통화 유지.
      if (endEvt.type == 'peer_left') {
        final lkRemaining = _room?.remoteParticipants.length ?? 0;
        // 서버 권위 카운트(본인 포함 총원) → 본인 제외한 잔여 인원
        final srvCount = ref.read(videoParticipantsProvider).counts[widget.roomId] ?? 0;
        final srvRemaining = srvCount > 0 ? srvCount - 1 : 0;
        final remaining = lkRemaining > srvRemaining ? lkRemaining : srvRemaining;
        final room = ref.read(roomByIdProvider(widget.roomId));
        final isGroup = room?.type == RoomType.group;
        // [FIX 2026-06-17] 1:1 통화: 상대 leave = 무조건 즉시 종료.
        //   기존: LiveKit/서버 참가자수 반영 지연으로 remaining>0 오판 → 한쪽이
        //   '통화중' 으로 잔존하는 문제. 1:1 은 상대가 1명뿐이라 퇴장=종료가 항상 옳다.
        if (!isGroup) {
          _showEndOverlay('remote_ended', peerName: endEvt.peerName);
          return;
        }
        // 그룹방: 잔여 인원이 1명 이상이면 통화 유지 (퇴장자 타일만 LiveKit 이벤트로 제거).
        if (remaining > 0 || srvCount > 1) {
          AppLogger.i('[voice_call] 참가자 퇴장, 통화 유지 (LiveKit $lkRemaining · 서버잔여 $srvRemaining)');
          if (mounted) setState(() {});   // 참가자 목록 갱신
          return;
        }
        _showEndOverlay('remote_ended', peerName: endEvt.peerName);
        return;
      }
      _showEndOverlay(endEvt.type, peerName: endEvt.peerName);
    });
  }

  void _showEndOverlay(String type, {String? peerName}) {
    if (_endType != null) return;
    // [FIX 2026-06-19] 본인이 CallKit OS 통화화면(X)/수신 UI 에서 직접 종료 → 오버레이/카운트다운 없이 즉시 닫기.
    //   (상대가 끊은 게 아니므로 '상대방 통화 종료' 오버레이를 띄우지 않는다)
    if (type == 'self_ended') {
      _doClose();
      return;
    }
    final room = ref.read(roomByIdProvider(widget.roomId));
    final fallback = room?.peer?.username ?? room?.name ?? '상대방';
    setState(() {
      _endType = type;
      _endPeerName = (peerName != null && peerName.isNotEmpty) ? peerName : fallback;
      _endCountdown = 3;
    });
    _endCountdownTimer?.cancel();
    _endCountdownTimer = Timer.periodic(const Duration(seconds: 1), (t) {
      if (!mounted) { t.cancel(); return; }
      setState(() {
        if (_endCountdown != null && _endCountdown! > 1) {
          _endCountdown = _endCountdown! - 1;
        } else {
          t.cancel();
          _endCountdown = null;
          _doClose();
        }
      });
    });
  }

  void _doClose() {
    _endCountdownTimer?.cancel();
    _endedSub?.cancel();
    _callSub?.cancel();
    if (!mounted) return;
    // [FIX 2026-06-15] context.pop() 안 먹는 문제 해결.
    //   CallKit 수락/SplashScreen 활성통화 직진 경로로 진입한 경우 라우터 스택에 통화창만
    //   존재(pop 할 이전 화면 없음) → context.pop() 무시됨 → "지금 닫기" 무반응.
    //   canPop=true 면 정상 pop, false 면 /chats 로 폴백 이동.
    if (context.canPop()) {
      context.pop();
    } else {
      context.go('/chats');
    }
  }

  void _maybeSendInvite() {
    if (_signalSent) return;
    final notifier = ref.read(callControllerProvider.notifier);
    // [FIX 2026-06-03] 수락으로 진입한 통화 — 발신(invite) 보내면 안 됨 (수락자가 다시 요청하는 버그)
    if (notifier.wasAccepted(widget.roomId)) {
      // [FIX 2026-07-01] 진입 시엔 재발신 플래그만 해제, 30초 중복배너 가드는 유지(재도달 배너 방지).
      notifier.clearAccepted(widget.roomId, keepRecentGuard: true);
      _signalSent = true;
      // [FIX 2026-06-03] 수락자도 LiveKit 에 즉시 연결해야 함.
      //   기존: 수락자는 _connectLiveKit 호출 경로가 없어 LiveKit 룸에 안 들어가
      //   → 발신자에게 소리 안 들림 / 양쪽 무음. (call_accept 는 자기가 보낸 거라 self-echo 로 무시됨)
      _connectLiveKit();
      return;
    }
    final callState = ref.read(callControllerProvider);
    if (callState.current?.outgoing == true) { _signalSent = true; return; }
    final room = ref.read(roomByIdProvider(widget.roomId));
    if (room == null) return;
    // [NEW 2026-06-19] 1:1 수신자 입장(그룹 통화초대 방식) — 발신 대신 수락(call_accept)+합류.
    //   incoming 플래그(알림/입장 버튼 경로) 또는 진행중 통화(callActiveRoomIds)면 수신자로 간주.
    //   콜드스타트에서도 incoming 플래그가 라우트로 전달돼 안정적(배경 수락 레이스 없음).
    final _isIncomingJoin = widget.incoming
        || callState.callActiveRoomIds.contains(widget.roomId);
    if (room.type == RoomType.direct && _isIncomingJoin) {
      AppLogger.i('[voice_call] 1:1 수신자 입장 → call_accept + 합류 (room=${widget.roomId})');
      notifier.acceptActiveCall(roomId: widget.roomId, callType: 'voice');
      _signalSent = true;
      _connectLiveKit();
      return;
    }
    // [CHANGE 2026-06-22] 1:1·그룹 통화 구분 없이 동일 흐름으로 통일.
    //   통화 아이콘 클릭 = 통화창 오픈(LiveKit 합류)만 수행. 자동 발신(call_invite)·발신 대기음 없음.
    //   상대 호출은 화면의 '초대하기' 버튼으로만(그룹 통화 방식과 100% 동일).
    //   기존: 1:1 은 startOutgoing() 으로 call_invite 자동 전송 + RingbackService.start()(통화대기음) 동작.
    _signalSent = true;
    if (mounted) setState(() => _isGroup = true);
    _connectLiveKit();
  }

  // [2026-06-12] 그룹 통화 — '초대하기': 채팅 말풍선("그룹통화 초대" + 입장 링크)로 발송.
  //   별도 알림배너/링잉 없음 — 멤버는 말풍선의 '입장' 링크로 합류.
  //   call_provider 메서드 의존 없이 WS 직접 전송(서버 group_call_invite 핸들러가 call_record 말풍선 생성).
  // [NEW 2026-06-23] 일반 video_signal 전송 헬퍼 (발언권 잠금 등)
  void _signalEvent(String event, {Map<String, dynamic>? extra}) {
    final payload = <String, dynamic>{'type': 'video_signal', 'roomId': widget.roomId, 'event': event};
    if (extra != null) payload.addAll(extra);
    ref.read(wsClientProvider).send(payload);
  }

  // [NEW 2026-07-03] 시청자: 손들기(질문) 토글 — 방장에게 발언 신청 전송.
  void _toggleHandRaise() {
    final next = !_handRaised;
    setState(() => _handRaised = next);
    _signalEvent('hand_raise', extra: {'raised': next});
    if (mounted) {
      ScaffoldMessenger.of(context).showSnackBar(SnackBar(
        behavior: SnackBarBehavior.floating,
        content: Text(next
            ? '✋ 발언을 신청했습니다. 방장이 발언권을 부여하면 마이크를 켤 수 있습니다.'
            : '손들기를 취소했습니다.')));
    }
  }

  void _onInvite() {
    ref.read(wsClientProvider).send({
      'type': 'video_signal',
      'roomId': widget.roomId,
      'event': 'group_call_invite',
      // [FIX 2026-06-29] callType 명시 — 누락 시 수신측에서 타입이 모호해 음성 통화
      //   초대 배너가 안 뜨던 문제. 영상/강의(callType:'lecture')와 대칭으로 'voice' 전송.
      'callType': 'voice',
    });
    // [NEW 2026-06-27] 초대 발송 시점의 현재 멤버만 '초대중(invited)' 표시.
    //   (이후 추가된 멤버는 표시 없음. 접속하면 참가자 목록에 합류.)
    final me0 = _myId ?? 'me';
    final ids = (ref.read(roomByIdProvider(widget.roomId))?.memberIds ?? const <String>[])
        .where((id) => id != me0).toList();
    if (ids.isNotEmpty && mounted) {
      setState(() { for (final id in ids) { _memberEnd[id] = 'invited'; } });
    }
    if (!mounted) return;
    ScaffoldMessenger.of(context).showSnackBar(const SnackBar(
      behavior: SnackBarBehavior.floating,
      content: Text('채팅방에 그룹통화 초대를 보냈습니다.'),
    ));
  }

  // [CHANGE 2026-06-28] 초대하기 탭 — 1회만 허용(자동 해제 없음), 방장만 가능.
  void _onInviteTap() {
    // 1회 제한 — 이미 초대했으면 무시(세션 동안 영구 잠금).
    if (_inviting) return;
    // 방장만 초대 — 1:1은 먼저 입장(발신)한 사람이 방장.
    if (!_isHost) return;
    _onInvite();
    if (!mounted) return;
    setState(() => _inviting = true);
    // [REMOVED 2026-06-28] 30초 자동 해제 타이머 제거 — 재초대 불가.
  }

  // [NEW 2026-06-22] ── 방장 권한 ──────────────────────────────
  String? get _myId => _room?.localParticipant?.identity;

  // 방장 산정: 위임 확정값 우선 → 그룹은 생성자 → 1:1은 발신자(최초 입장자)
  String? _resolveHostId() {
    if (_hostId != null) return _hostId;
    final room = ref.read(roomByIdProvider(widget.roomId));
    if (room?.type == RoomType.group) return room?.creatorId;
    final cur = ref.read(callControllerProvider).current;
    // [FIX 2026-06-28] cur 가 null 이어도 '수신자(incoming)가 아니면' = 발신자 → 내가 방장 self-claim.
    //   기존엔 null 반환 → 통화 발신 시 방장 미정 → 초대 버튼이 안 뜨던 버그(browser 와 동일 패턴) 수정.
    if (cur == null) return widget.incoming ? null : _myId;
    return cur.outgoing ? _myId : cur.peerUserId;
  }

  bool get _isHost {
    final h = _resolveHostId();
    return h != null && h == _myId;
  }

  // [NEW 2026-06-28] 초대 진행 카운트 — 입장수/멤버수 (버튼 라벨용)
  int get _inviteJoinedCount {
    final local = _room?.localParticipant;
    final remotes = _room?.remoteParticipants.length ?? 0;
    return (local != null ? 1 : 0) + remotes;
  }
  int get _inviteTotalCount {
    final memberIds = ref.read(roomByIdProvider(widget.roomId))?.memberIds ?? const <String>[];
    return memberIds.isNotEmpty ? memberIds.length : _inviteJoinedCount;
  }
  bool get _inviteComplete => _inviteJoinedCount >= _inviteTotalCount;
  // 라벨 — 미초대:초대하기 / 초대후:초대중(n/N) / 완료:초대완료(N/N)
  String get _inviteLabel {
    if (!_inviting) return '초대하기';
    final j = _inviteJoinedCount, t = _inviteTotalCount;
    return _inviteComplete ? '초대완료 ($j/$t)' : '초대중 ($j/$t)';
  }

  void _hostForceMute(String targetId, String name) {
    ref.read(wsClientProvider).send({
      'type': 'video_signal', 'roomId': widget.roomId,
      'event': 'force_mute', 'to': targetId,
    });
    if (mounted) {
      ScaffoldMessenger.of(context).showSnackBar(SnackBar(
          behavior: SnackBarBehavior.floating, content: Text('$name 님을 음소거했습니다.')));
    }
  }

  // [NEW 2026-06-28] 특정 사용자 마이크 사용 허용 — 전체음소거(잠금) 중 개별 허용.
  void _hostGrantMic(String targetId, String name) {
    ref.read(wsClientProvider).send({
      'type': 'video_signal', 'roomId': widget.roomId,
      'event': 'speak_grant', 'targetId': targetId,
    });
    if (mounted) {
      setState(() { _speakerList.add(targetId); _raisedHands.remove(targetId); });
      ScaffoldMessenger.of(context).showSnackBar(SnackBar(
          behavior: SnackBarBehavior.floating,
          content: Text(_isLecture
              ? '$name 님에게 발언권을 부여했습니다.'
              : '$name 님에게 마이크 사용을 허용했습니다.')));
    }
  }

  // [NEW 2026-06-28] 특정 사용자 마이크 사용 회수.
  void _hostRevokeMic(String targetId, String name) {
    ref.read(wsClientProvider).send({
      'type': 'video_signal', 'roomId': widget.roomId,
      'event': 'speak_revoke', 'targetId': targetId,
    });
    if (mounted) {
      setState(() => _speakerList.remove(targetId));
      ScaffoldMessenger.of(context).showSnackBar(SnackBar(
          behavior: SnackBarBehavior.floating,
          content: Text(_isLecture
              ? '$name 님의 발언권을 회수했습니다.'
              : '$name 님의 마이크 사용을 회수했습니다.')));
    }
  }

  void _hostMuteAll() {
    // [CHANGE 2026-06-28] 전체음소거 ↔ 음소거해제 토글 (잠금 방식, browser 와 동일)
    final next = !_muteLocked;
    setState(() => _muteLocked = next);
    ref.read(wsClientProvider).send({
      'type': 'video_signal', 'roomId': widget.roomId, 'event': 'mute_lock', 'locked': next,
    });
    if (mounted) {
      ScaffoldMessenger.of(context).showSnackBar(SnackBar(
          behavior: SnackBarBehavior.floating,
          content: Text(next ? '전체 음소거했습니다.' : '음소거를 해제했습니다.')));
    }
  }

  // [REMOVED 2026-06-28] _hostTransfer(방장 위임) 제거 — 방장은 입장순/자동승계로만 결정

  void _showHostActions(String id, String name) {
    if (!_isHost || id == _myId) return;
    final hasMic = _speakerList.contains(id);  // 마이크 사용 허용/발언권 상태
    // [NEW 2026-07-03] 강의 모드는 발언권 관리가 상시 필요 → mute_lock 여부와 무관하게 노출.
    //   통화 모드는 기존대로 전체음소거(잠금) 중일 때만 개별 허용/회수.
    final showSpeakControl = _isLecture || _muteLocked;
    final grantLabel  = _isLecture ? '발언권 부여' : '마이크 사용 허용';
    final revokeLabel = _isLecture ? '발언권 회수' : '마이크 사용 회수';
    showModalBottomSheet(
      context: context,
      backgroundColor: const Color(0xFF14264F),
      builder: (ctx) => SafeArea(
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            Padding(
              padding: const EdgeInsets.fromLTRB(16, 14, 16, 6),
              child: Text(name, style: const TextStyle(color: Colors.white, fontSize: 15, fontWeight: FontWeight.w600)),
            ),
            ListTile(
              leading: const Icon(Icons.mic_off_rounded, color: Color(0xFFFCA5A5)),
              title: const Text('마이크 음소거', style: TextStyle(color: Colors.white)),
              onTap: () { Navigator.pop(ctx); _hostForceMute(id, name); },
            ),
            // [CHANGE 2026-07-03] 발언권/마이크 사용 허용·회수 (강의=상시 / 통화=잠금 중)
            if (showSpeakControl)
              hasMic
                  ? ListTile(
                      leading: const Icon(Icons.mic_off_outlined, color: Color(0xFFFCA5A5)),
                      title: Text(revokeLabel, style: const TextStyle(color: Colors.white)),
                      onTap: () { Navigator.pop(ctx); _hostRevokeMic(id, name); },
                    )
                  : ListTile(
                      leading: const Icon(Icons.mic_rounded, color: Color(0xFF86EFAC)),
                      title: Text(grantLabel, style: const TextStyle(color: Colors.white)),
                      onTap: () { Navigator.pop(ctx); _hostGrantMic(id, name); },
                    ),
            // [REMOVED 2026-06-28] 방장 위임 삭제 — 방장은 입장순/자동승계로만 결정
            const SizedBox(height: 6),
          ],
        ),
      ),
    );
  }

  // [NEW 2026-06-19] 서버 녹취 토글 — 참가자 전원을 개별 파일로 서버(LiveKit Egress)에서 녹음.
  void _toggleRecording() async {
    if (_recBusy) return;
    setState(() => _recBusy = true);
    final api = ref.read(roomsApiProvider);
    // [CHANGE 2026-06-25] 헤더 녹취 = 사용자(본인) 녹취. 시스템 자동녹취와 독립.
    //   targetIdentity 를 내 identity 로 지정 → 서버 ParticipantEgress(본인 소유 통합본).
    //   종료 시 서버가 rec_record_ready 를 본인에게 push → 채팅에 녹화 말풍선.
    final myId = _myId;
    final myName = (_room?.localParticipant != null) ? _resolveName(_room!.localParticipant!) : '나';
    if (myId == null) { setState(() => _recBusy = false); return; }
    try {
      if (!_recording) {
        await api.startRecording(widget.roomId, targetIdentity: myId, targetName: myName);
        if (!mounted) return;
        setState(() { _recording = true; _recBusy = false; _recStartSec = _seconds; });
        ScaffoldMessenger.of(context).showSnackBar(const SnackBar(
          behavior: SnackBarBehavior.floating,
          content: Text('내 녹취가 시작되었습니다.'),
        ));
      } else {
        await api.stopRecording(widget.roomId, targetIdentity: myId);
        if (!mounted) return;
        setState(() { _recording = false; _recBusy = false; });
        ScaffoldMessenger.of(context).showSnackBar(const SnackBar(
          behavior: SnackBarBehavior.floating,
          content: Text('내 녹취를 종료했습니다. 잠시 후 채팅에 녹화본이 도착합니다.'),
        ));
      }
    } catch (e) {
      if (!mounted) return;
      setState(() => _recBusy = false);
      final msg = e.toString().contains('403')
          ? '녹취 권한이 없습니다.'
          : '녹취 처리 실패: $e';
      ScaffoldMessenger.of(context).showSnackBar(SnackBar(
        behavior: SnackBarBehavior.floating,
        content: Text(msg),
      ));
    }
  }

  // [FIX] 마이크 토글 — LiveKit 실제 제어
  // [NEW 2026-06-22] 방장의 강제 음소거 명령 수신 → 내 마이크 OFF
  void _forceMute(String reason) async {
    if (!_muted) {
      setState(() => _muted = true);
      CallForegroundService.updateState(muted: true);
      try { await setMicEnabled(_room, false); } catch (e) {
        AppLogger.w('[voice_call] 강제 음소거 실패: $e');
      }
    }
    if (mounted) {
      ScaffoldMessenger.of(context).showSnackBar(SnackBar(
          behavior: SnackBarBehavior.floating, content: Text(reason)));
    }
  }

  void _toggleMic() async {
    // [NEW 2026-06-23] 강의모드 잠금 시 방장 외 마이크 토글 차단
    if (_muteLocked && !_isHost && !_speakAllowed) {
      if (mounted) ScaffoldMessenger.of(context).showSnackBar(const SnackBar(
        behavior: SnackBarBehavior.floating,
        content: Text('마이크 사용 권한이 없습니다. 방장에게 요청하세요.')));
      return;
    }
    final next = !_muted;
    // [NEW 2026-06-27] 마이크를 켜는 방향(unmute)인데 권한이 없으면 재요청.
    //   듣기전용으로 연결됐거나 최초 거부한 경우에도, 버튼 한 번으로 마이크를 복구한다.
    //   (기존: 권한 없으면 setMicEnabled(true) 가 NotAllowedError 로 조용히 실패 → 음성 영영 안 됨)
    if (!next) {
      bool ok = await Permission.microphone.isGranted;
      if (!ok) {
        try {
          final st = await Permission.microphone.request();
          ok = st.isGranted;
        } catch (_) { ok = false; }
      }
      if (!ok) {
        if (mounted) ScaffoldMessenger.of(context).showSnackBar(SnackBar(
          behavior: SnackBarBehavior.floating,
          content: const Text('마이크 권한이 필요합니다. 설정에서 허용해 주세요.'),
          action: SnackBarAction(label: '설정', onPressed: () { openAppSettings(); }),
        ));
        return; // 권한 없으면 상태 변경 없이 종료
      }
    }
    setState(() => _muted = next);
    CallForegroundService.updateState(muted: next);
    try {
      await setMicEnabled(_room, !next);
    } catch (e) {
      AppLogger.w('[voice_call] mic toggle 실패: $e');
      // [NEW 2026-06-27] 발행 실패 시 UI 상태 롤백(불일치 방지)
      if (mounted) setState(() => _muted = !next);
    }
  }

  // [FIX 2026-06-03] 스피커 토글 — 모바일은 selectAudioOutput 만으로 전환이 안 되므로
  //   LiveKit Hardware.setSpeakerphoneOn 사용 (실패 시 selectAudioOutput 폴백).
  void _toggleSpeaker() async {
    final next = !_speakerOn;
    setState(() => _speakerOn = next);
    CallForegroundService.updateState(speaker: next);
    try {
      // 1순위: 모바일 스피커폰 직접 제어 (이어피스 ↔ 라우드스피커)
      await lk.Hardware.instance.setSpeakerphoneOn(next);
    } catch (e) {
      AppLogger.w('[voice_call] setSpeakerphoneOn 실패, selectAudioOutput 폴백: $e');
      // 폴백: 출력 디바이스 선택 (주로 웹/데스크톱)
      try {
        final devices = await lk.Hardware.instance.audioOutputs();
        if (devices.isNotEmpty) {
          final target = devices.firstWhere(
            (d) => next
                ? d.label.toLowerCase().contains('speaker')
                : !d.label.toLowerCase().contains('speaker'),
            orElse: () => devices.first,
          );
          await lk.Hardware.instance.selectAudioOutput(target);
        }
      } catch (e2) {
        AppLogger.w('[voice_call] speaker 폴백도 실패: $e2');
      }
    }
  }

  // [NEW 2026-07-03] 하단 뒤로가기 → '통화 종료' 확인 팝업 경유 (강의창 나가기 팝업과 동일 패턴).
  //   기존엔 back 이 _onEnd(fromBack:true) 를 바로 불러 통화가 종료됐다. 이제 사용자가 '종료'를
  //   눌러야만 끝난다. 진입 직후(라우팅 중) 끼어드는 back 은 무시.
  void _confirmBack() async {
    if (DateTime.now().difference(_openedAt).inMilliseconds < 1500) {
      AppLogger.i('[voice_call] 진입 직후 back 무시 (오종료 방지)');
      return;
    }
    final ok = await showDialog<bool>(
      context: context,
      builder: (_) => AlertDialog(
        backgroundColor: const Color(0xFF16233F),
        title: const Text(
          '통화 종료',
          style: TextStyle(color: Colors.white, fontSize: 16),
        ),
        content: const Text(
          '통화를 종료하시겠습니까?',
          style: TextStyle(color: Colors.white70, fontSize: 13, height: 1.5),
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(context, false),
            child: const Text('취소', style: TextStyle(color: Colors.white70)),
          ),
          TextButton(
            onPressed: () => Navigator.pop(context, true),
            style: TextButton.styleFrom(foregroundColor: AppColors.danger),
            child: const Text('종료'),
          ),
        ],
      ),
    );
    if (ok == true && mounted) _onEnd();
  }

  void _onEnd({bool fromBack = false}) {
    // [NEW 2026-06-23] 방장 종료 시 잠금 해제 신호
    if (_muteLocked && _isHost) _signalEvent('mute_lock', extra: {'locked': false});
    // [FIX 2026-06-03] 화면 진입 직후 뒤로가기 이벤트로 인한 오종료 방지.
    //   수락 → 라우팅 과정에서 안드로이드 back 이벤트가 끼어들어 leave 가 즉시
    //   발송되던 문제 (수락 직후 통화창이 사라지는 원인)
    // [FIX 2026-06-19] 콜드스타트/배너수락 라우팅이 1초 넘게 걸려 가드를 벗어난 back 이
    //   leave 를 쏘던 문제 → 가드를 2.5초로 확대.
    if (fromBack &&
        DateTime.now().difference(_openedAt).inMilliseconds < 2500) {
      AppLogger.i('[voice_call] 진입 직후 back 무시 (오종료 방지)');
      return;
    }
    // [NEW 2026-06-25] 창 나가기 = 녹취 종료: 녹취 중이면 동일하게 egress 정지·파일 저장.
    //   서버가 즉시 응답 후 백그라운드 보관 → 종료 직후 채팅에 녹화 말풍선 도착.
    //   추가 안전망: 서버 leave/WS-close 핸들러도 본인 egress 를 보관.
    if (_recording) {
      final recMyId = _myId;
      if (recMyId != null) {
        // 결과를 기다리지 않고 즉시 닫기 (서버가 백그라운드 보관).
        // ignore: unawaited_futures
        ref.read(roomsApiProvider)
            .stopRecording(widget.roomId, targetIdentity: recMyId)
            .catchError((_) {});
      }
      _recording = false;
    }
    final callState = ref.read(callControllerProvider);
    final notifier = ref.read(callControllerProvider.notifier);
    // [FIX 2026-06-03] 발신 중이면서 '아직 미연결'일 때만 취소(invite_cancelled).
    //   이미 연결됨(connected)이면 발신자라도 leave(종료)로 처리해 ended 기록 + 상태 정리.
    if (callState.current?.outgoing == true && callState.current?.connected != true) {
      notifier.cancelOutgoing();
      if (!mounted) return;
      // [FIX 2026-06-15] canPop 체크 — 라우터 스택에 이전 화면 없을 때 /chats 폴백
      if (context.canPop()) {
        context.pop();
      } else {
        context.go('/chats');
      }
      return;
    }
    notifier.sendLeave(roomId: widget.roomId);
    // [fix 2026-06-17] 사용자가 종료 버튼을 누르면 즉시 닫는다(오버레이 3초 카운트다운 없이).
    //   기존: _showEndOverlay('ended') 가 3초 뒤에야 _doClose 했고, _endType!=null 이면
    //   무시(351 return)돼 "종료 버튼이 안 먹힌다"는 문제가 있었다. 본인 종료는 항상 즉시 닫는다.
    _doClose();
  }

  @override
  void dispose() {
    _timer?.cancel();
    _endedSub?.cancel();
    _callSub?.cancel();
    _endCountdownTimer?.cancel();
    _pulseCtrl.dispose();
    // [NEW 2026-06-26] 통화 화면 이탈 → liveCallRoomId 해제(이 방일 때만) → 다음 통화 입장 허용
    try { ref.read(callControllerProvider.notifier).clearLiveCall(widget.roomId); } catch (_) {}
    // [NEW 2026-06-29] '나가면 초기화' — 수락 기록(_acceptedRoomIds)도 해제.
    //   재입장/재초대 시 그 방을 '입장한 적 있음'으로 보지 않아 수신 배너가 정상 표시된다.
    try { ref.read(callControllerProvider.notifier).clearAccepted(widget.roomId); } catch (_) {}
    // [RESTORE 2026-06-04] 통화 종료/화면 이탈 시 포그라운드 서비스 + CallKit 해제
    CallForegroundService.onAction = null;
    CallForegroundService.stop();
    try {
      CallKitService.instance.endActiveCall();
    } catch (_) {}
    final room = _room;
    if (room != null) {
      _room = null;
      room.removeListener(_onRoomChanged); // [NEW] 그리드 갱신 리스너 해제
      leaveLiveKitRoom(room);
    }
    // [FIX 2026-06-18] 화면 이탈 시 이 방의 잔여 통화상태(current) 정리.
    //   종료 이벤트 유실/가드 미스로 current 가 남아 채팅방 헤더 전화아이콘이
    //   계속 깜박이는 문제 방지. (dispose = 통화 실제 종료이므로 일관적)
    try {
      ref.read(callControllerProvider.notifier).clearCurrentForRoom(widget.roomId);
    } catch (_) {}
    _inviteResetTimer?.cancel();
    super.dispose();
  }

  // [NEW] Room 변화(참가자 입퇴장·트랙) → 그리드 재빌드
  void _onRoomChanged() {
    if (!mounted) return;
    // [fix 2026-06-17] onParticipantConnected 이벤트 누락/레이스 대비 — 통화중 전환 보강.
    //   발신측 즉시 join 후 상대 합류 이벤트가 누락되면 '연결 중'에 머물다,
    //   이후 종료가 invite_cancelled 로 나가 수락한 수신측까지 끊기는 문제가 있었다.
    //   Room 변경 시 원격 참가자가 있으면 통화중으로 확정한다. (웹 VoiceCallOverlay 와 동일)
    setState(() {
      if (!_peerJoined && (_room?.remoteParticipants.isNotEmpty ?? false)) {
        _peerJoined = true;
        _seconds = 0;
      }
      // [NEW 2026-06-28] 방장 자동 승계 — 방장이 방에서 사라지면 남은 참가자 중
      //   '가장 먼저 입장한 사람'(없으면 나)이 방장 승계. browser 와 동일 기준.
      final room = _room;
      if (room != null && _hostId != null) {
        final myId = room.localParticipant?.identity;
        final remoteIds = room.remoteParticipants.values.map((p) => p.identity).toList();
        final hostPresent = _hostId == myId || remoteIds.contains(_hostId);
        if (!hostPresent) {
          final next = remoteIds.isNotEmpty ? remoteIds.first : myId;
          if (next != null && next != _hostId) {
            _hostId = next;
            if (next == myId && mounted) {
              WidgetsBinding.instance.addPostFrameCallback((_) {
                if (mounted) {
                  ScaffoldMessenger.of(context).showSnackBar(const SnackBar(
                      behavior: SnackBarBehavior.floating,
                      content: Text('방장이 나가 내가 방장이 되었습니다.')));
                }
              });
            }
          }
        }
      }
    });
  }

  void _subscribeAudioDeviceChange() {
    try {
      // onDeviceChange 는 StreamController — .stream 으로 접근
      lk.Hardware.instance.onDeviceChange.stream.listen((_) {
        if (!mounted) return;
        _syncSpeakerState();
      });
    } catch (e) {
      AppLogger.w('[voice_call] onDeviceChange 구독 실패: $e');
    }
  }

  Future<void> _syncSpeakerState() async {
    try {
      // selectedAudioOutput 은 getter (함수 아님)
      final activeDevice = lk.Hardware.instance.selectedAudioOutput;
      if (!mounted) return;
      final label = (activeDevice?.label ?? '').toLowerCase();
      final bool isSpeaker = label.contains('speaker') ||
          (!label.contains('ear') &&
           !label.contains('head') &&
           !label.contains('bluetooth') &&
           !label.contains('wireless') &&
           label.isEmpty);
      if (isSpeaker != _speakerOn) {
        setState(() => _speakerOn = isSpeaker);
        CallForegroundService.updateState(speaker: isSpeaker);
        AppLogger.i('[voice_call] 오디오 라우팅 동기화: speakerOn=$isSpeaker (device: $label)');
      }
    } catch (e) {
      AppLogger.w('[voice_call] _syncSpeakerState 실패: $e');
    }
  }

  // [NEW 2026-07-03] 헤더 좌측 [통화][강의] 모드 토글 — browser VideoCallModal 헤더 알약 대응.
  //   권한: 1:1(다이렉트)=누구나 / 그룹=방장만. 비권한 시 회색·비활성.
  Widget _buildModeToggle() {
    final room = ref.read(roomByIdProvider(widget.roomId));
    final isDirect = room?.type != RoomType.group;   // 그룹 외(다이렉트 등)는 누구나 전환
    final canSwitch = isDirect || _isHost;

    Widget pill(String label, IconData icon, bool active, String target) {
      final clickable = canSwitch && !active;
      return GestureDetector(
        onTap: clickable ? () => _switchMode(target) : null,
        behavior: HitTestBehavior.opaque,
        child: AnimatedContainer(
          duration: const Duration(milliseconds: 150),
          padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 4),
          decoration: BoxDecoration(
            color: active ? AppColors.primary.withOpacity(0.95) : Colors.white.withOpacity(0.07),
            borderRadius: BorderRadius.circular(14),
            border: Border.all(
              color: active ? Colors.transparent : Colors.white.withOpacity(0.16), width: 0.6),
          ),
          child: Row(
            mainAxisSize: MainAxisSize.min,
            children: [
              // 활성=흰 원 체크 / 비활성=빈 원
              Container(
                width: 12, height: 12,
                decoration: BoxDecoration(
                  shape: BoxShape.circle,
                  color: active ? Colors.white : Colors.transparent,
                  border: active ? null : Border.all(color: Colors.white38, width: 1.3),
                ),
                child: active
                    ? const Icon(Icons.check_rounded, size: 9, color: AppColors.primary)
                    : null,
              ),
              const SizedBox(width: 3),
              Icon(icon, size: 11, color: active ? Colors.white : Colors.white38),
              const SizedBox(width: 3),
              Text(label, style: TextStyle(
                color: active ? Colors.white : Colors.white38,
                fontSize: 10.5, fontWeight: FontWeight.w700)),
            ],
          ),
        ),
      );
    }

    return Padding(
      padding: const EdgeInsets.only(right: 6),
      child: Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          pill('통화', Icons.call_rounded, !_isLecture, 'video'),
          const SizedBox(width: 4),
          pill('강의', Icons.co_present_rounded, _isLecture, 'lecture'),
        ],
      ),
    );
  }

  Widget _buildCallHeader(String title, int memberCount, int totalCount, bool connecting) {
    return Container(
      padding: const EdgeInsets.fromLTRB(4, 6, 12, 12),
      decoration: BoxDecoration(
        gradient: LinearGradient(
          begin: Alignment.topCenter, end: Alignment.bottomCenter,
          colors: [Colors.black.withOpacity(0.55), Colors.transparent],
        ),
      ),
      child: Row(
        children: [
          // [REMOVE 2026-06-27] 상단 헤더 뒤로가기 버튼 제거 — 통화 종료는 하단 '종료' 버튼으로만.
          const SizedBox(width: 12),
          // [CHANGE 2026-06-25] 2행 3열 그리드 — (통화모드|방제목|녹취) / (시간|멤버수|녹취시간)
          Expanded(
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                // ── 1행: [통화|강의] 모드 토글 · 방제목(중앙) · 녹취 ──
                // [CHANGE 2026-07-03] 정적 '통화모드' 배지 → 통화/강의 in-place 전환 토글로 교체
                Row(
                  children: [
                    _buildModeToggle(),
                    Expanded(
                      child: Text(title,
                        textAlign: TextAlign.center,
                        overflow: TextOverflow.ellipsis,
                        style: const TextStyle(
                          color: Colors.white, fontSize: 15, fontWeight: FontWeight.w700, letterSpacing: -0.2,
                        ),
                      ),
                    ),
                    SizedBox(
                      width: 80,
                      child: Align(alignment: Alignment.centerRight, child: _headerRecButton()),
                    ),
                  ],
                ),
                const SizedBox(height: 5),
                // ── 2행: 통화시간 · 멤버수(중앙) · 녹취시간 ──
                Row(
                  children: [
                    SizedBox(
                      width: 80,
                      child: Align(
                        alignment: Alignment.centerLeft,
                        // [CHANGE 2026-06-25] 접속 전: 통화대기시간(딤), 상대 1명↑ 접속 시 0부터 통화시간으로 재시작
                        child: Text(AppDate.callDuration(_seconds),
                          style: TextStyle(color: connecting ? Colors.white38 : Colors.white70, fontSize: 11, fontWeight: FontWeight.w500)),
                      ),
                    ),
                    Expanded(
                      child: Center(
                        child: GestureDetector(
                          onTap: _showParticipants,
                          behavior: HitTestBehavior.opaque,
                          child: Container(
                            padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 4),
                            decoration: BoxDecoration(
                              color: Colors.white.withOpacity(0.18),
                              borderRadius: BorderRadius.circular(20),
                              border: Border.all(color: Colors.white.withOpacity(0.35), width: 0.8),
                            ),
                            child: Row(
                              mainAxisSize: MainAxisSize.min,
                              children: [
                                const Icon(Icons.people_alt_rounded, color: Colors.white, size: 14),
                                const SizedBox(width: 5),
                                Text('$memberCount/$totalCount명',
                                  style: const TextStyle(color: Colors.white, fontSize: 12.5, fontWeight: FontWeight.w600)),
                                const SizedBox(width: 2),
                                const Icon(Icons.expand_more_rounded, color: Colors.white70, size: 15),
                              ],
                            ),
                          ),
                        ),
                      ),
                    ),
                    SizedBox(
                      width: 80,
                      child: Align(
                        alignment: Alignment.centerRight,
                        // 녹취시간 — 녹취 중일 때만 표시
                        child: _recording
                            ? Row(
                                mainAxisSize: MainAxisSize.min,
                                children: [
                                  Container(width: 6, height: 6, decoration: const BoxDecoration(color: AppColors.danger, shape: BoxShape.circle)),
                                  const SizedBox(width: 4),
                                  Text(AppDate.callDuration(_recElapsed),
                                    style: const TextStyle(color: Color(0xFFFCA5A5), fontSize: 11, fontWeight: FontWeight.w700)),
                                ],
                              )
                            : const SizedBox.shrink(),
                      ),
                    ),
                  ],
                ),
              ],
            ),
          ),
        ],
      ),
    );
  }

  // [NEW 2026-06-25] 헤더 녹취 토글 버튼 — 통화방 전체 음성 서버 녹취(_toggleRecording).
  Widget _headerRecButton() {
    final on = _recording;
    return GestureDetector(
      onTap: _recBusy ? null : _toggleRecording,
      behavior: HitTestBehavior.opaque,
      child: Container(
        padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 5),
        decoration: BoxDecoration(
          color: on ? AppColors.danger.withOpacity(0.20) : Colors.white.withOpacity(0.10),
          borderRadius: BorderRadius.circular(20),
          border: Border.all(color: on ? AppColors.danger : Colors.white.withOpacity(0.30), width: 0.8),
        ),
        child: Row(
          mainAxisSize: MainAxisSize.min,
          children: [
            Icon(on ? Icons.stop_circle_outlined : Icons.fiber_manual_record,
              size: 13, color: on ? AppColors.danger : Colors.white70),
            const SizedBox(width: 4),
            Text(on ? '중지' : '녹취',
              style: TextStyle(fontSize: 11, fontWeight: FontWeight.w600,
                color: on ? AppColors.danger : Colors.white70)),
          ],
        ),
      ),
    );
  }

  void _showParticipants() async {
    if (!mounted || _room == null) return;
    final room = _room!;

    showModalBottomSheet(
      context: context,
      backgroundColor: const Color(0xFF14264F),
      shape: const RoundedRectangleBorder(
        borderRadius: BorderRadius.vertical(top: Radius.circular(16)),
      ),
      // [CHANGE 2026-06-28] 시트를 _room(ChangeNotifier) 변화에 반응시켜 실시간 갱신.
      //   기존: showModalBottomSheet 가 열 때 한 번만 그려져 입·퇴장이 반영 안 됨(browser 패널과 desync).
      //   AnimatedBuilder 로 감싸 참가자 입장/퇴장/트랙변화마다 시트 내용 재계산.
      builder: (ctx) => AnimatedBuilder(
        animation: room,
        builder: (ctx, _) {
          final local = room.localParticipant;
          final remotes = room.remoteParticipants.values.toList();
          final myId = local?.identity ?? 'me';
          final myName = local != null ? _resolveName(local) : '나';
          final joined = <String>{myId, ...remotes.map((p) => p.identity)};
          final memberIds = ref.read(roomByIdProvider(widget.roomId))?.memberIds ?? const <String>[];
          // [FIX 2026-06-28] 중복 '나' 제거 — LiveKit identity(myId)와 서버 auth userId 가
          //   다를 수 있어 내 userId 가 notJoined 에 또 들어가 '나'가 2개로 보이던 버그.
          final _meAuthId = ref.read(authProvider).user?.id;
          final notJoined = memberIds.where((id) => id != myId && id != _meAuthId && !joined.contains(id)).toList();
          final totalCount = memberIds.isNotEmpty ? memberIds.length : joined.length;
          final joinedCount = 1 + remotes.length;
          return SafeArea(
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                Padding(
                  padding: const EdgeInsets.fromLTRB(20, 16, 20, 10),
                  child: Row(
                    children: [
                      const Icon(Icons.people_outline_rounded, color: Colors.white70, size: 18),
                      const SizedBox(width: 8),
                      Text('멤버 $totalCount명 · 접속 $joinedCount',
                        style: const TextStyle(color: Colors.white, fontSize: 15, fontWeight: FontWeight.w600)),
                    ],
                  ),
                ),
                const Divider(height: 1, color: Colors.white12),
                Flexible(
                  child: ListView(
                    shrinkWrap: true,
                    padding: EdgeInsets.zero,
                    children: [
                      // 나
                      _memberTile(id: myId, name: '$myName (나)', joined: true,
                        isHost: _isHost, micOn: !_muted, camOn: _isCamOn(local),
                        speaker: _isLecture && _speakAllowed),
                      // 입장한 원격 참가자
                      ...remotes.map((p) => _memberTile(
                        id: p.identity, name: _resolveName(p), joined: true,
                        isHost: _hostId != null && _hostId == p.identity,
                        micOn: _isMicOn(p), camOn: _isCamOn(p),
                        speaker: _isLecture && _speakerList.contains(p.identity),
                        raisedHand: _isLecture && _raisedHands.containsKey(p.identity),
                        onTap: _isHost ? () { Navigator.pop(ctx); _showHostActions(p.identity, _resolveName(p)); } : null,
                      )),
                      // 미입장 멤버 (흑백)
                      ...notJoined.map((id) => _memberTile(
                        id: id, name: _resolveMemberName(id), joined: false,
                        stateText: _memberStateText(_memberEnd[id] ?? ''))),
                    ],
                  ),
                ),
                const SizedBox(height: 8),
              ],
            ),
          );
        },
      ),
    );
  }

  // [NEW 2026-06-27] 멤버 한 줄 — 통화/강의 공통 시안(아바타·이름·역할·마이크·영상, 미입장=흑백).
  Widget _memberTile({
    required String id,
    required String name,
    required bool joined,
    bool isHost = false,
    // [REMOVED 2026-06-28] isPresenter 파라미터 제거 — 통화 모드엔 발표자 없음
    bool micOn = false,
    bool camOn = false,
    bool speaker = false,   // [NEW 2026-07-03] 강의 모드 발언권 보유 표시
    bool raisedHand = false, // [NEW 2026-07-03] 강의 모드 손들기(질문) 표시
    String? stateText,
    VoidCallback? onTap,
  }) {
    final avatar = Container(
      width: 30, height: 30,
      decoration: BoxDecoration(gradient: avatarGradientFor(id), shape: BoxShape.circle),
      alignment: Alignment.center,
      child: Text(initialOf(name),
        style: const TextStyle(color: Colors.white, fontSize: 12, fontWeight: FontWeight.w500)),
    );
    return ListTile(
      dense: true,
      onTap: onTap,
      leading: joined
          ? avatar
          : ColorFiltered(colorFilter: const ColorFilter.matrix(_kGrayscale), child: avatar),
      title: Row(
        children: [
          Flexible(
            child: Text(name, overflow: TextOverflow.ellipsis,
              style: TextStyle(
                color: joined ? Colors.white : Colors.white.withOpacity(0.55),
                fontSize: 14)),
          ),
          if (isHost) ...[
            const SizedBox(width: 6),
            _roleBadge('방장', const Color(0xFF7C5CCB), Colors.white),
          ],
          // [NEW 2026-07-03] 강의 모드 발언권 배지
          if (speaker) ...[
            const SizedBox(width: 6),
            _roleBadge('발언권', const Color(0xFF1D9E75), Colors.white),
          ],
          // [NEW 2026-07-03] 강의 모드 손들기(질문) 배지
          if (raisedHand) ...[
            const SizedBox(width: 6),
            _roleBadge('✋ 신청', const Color(0xFFCA8A04), Colors.white),
          ],
          // [REMOVED 2026-06-28] 발표자 배지 제거 — 통화 모드엔 발표자 개념 없음
        ],
      ),
      trailing: joined
          ? Row(mainAxisSize: MainAxisSize.min, children: [
              Icon(micOn ? Icons.mic_rounded : Icons.mic_off_rounded, size: 18,
                color: micOn ? const Color(0xFF5DCAA5) : const Color(0xFF7C8AA5)),
              const SizedBox(width: 10),
              Icon(camOn ? Icons.videocam_rounded : Icons.videocam_off_rounded, size: 18,
                color: camOn ? const Color(0xFF5DCAA5) : const Color(0xFF7C8AA5)),
            ])
          : Text((stateText == null || stateText.isEmpty) ? '미입장' : stateText,
              style: const TextStyle(color: Color(0xFF9AA8C4), fontSize: 11, fontWeight: FontWeight.w600)),
    );
  }

  Widget _roleBadge(String label, Color bg, Color fg) => Container(
    padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 2),
    decoration: BoxDecoration(color: bg, borderRadius: BorderRadius.circular(6)),
    child: Text(label, style: TextStyle(color: fg, fontSize: 10, fontWeight: FontWeight.w600)),
  );

  @override
  Widget build(BuildContext context) {
    final room = ref.watch(roomByIdProvider(widget.roomId));
    final callState = ref.watch(callControllerProvider);
    final peer = room?.peer;
    final id = peer?.id ?? widget.roomId;
    final name = peer?.username
        ?? room?.name
        ?? CallKitService.instance.recentCallerName(widget.roomId)
        ?? '통화';
    final isRinging = callState.current?.outgoing == true;
    // [FIX 2026-06-10] 발신자(outgoing)도 상대가 실제 입장하면 '통화 중' 으로 전환.
    //   기존: outgoing 이면 연결 완료 후에도 계속 '연결 중...' 으로 표시되던 문제.
    final hasRemote = _peerJoined
        || (_room?.remoteParticipants.isNotEmpty ?? false)
        || callState.current?.connected == true;
    final statusLabel = (!hasRemote && (_lkConnecting || isRinging))
        ? '연결 중...'
        : '통화 중 · ${AppDate.callDuration(_seconds)}';

    // [NEW] 영상 레이아웃 판단 — 참가자 트랙은 빌드 시 _room 에서 직접 읽음
    final List<lk.RemoteParticipant> remotes =
        _room?.remoteParticipants.values.toList() ?? const [];
    final localCam = (_videoOn && _localVideoTrack != null) ? _localVideoTrack : null;
    final bool anyRemoteVideo = remotes.any((p) => _cameraTrackOf(p) != null);
    final bool anyVideo = (localCam != null) || anyRemoteVideo;   // 누군가 카메라 ON
    final bool isGroup = remotes.length >= 2;                     // 나 외 2명↑ → 그룹

    return PopScope(
      canPop: false,
      onPopInvokedWithResult: (didPop, _) { if (!didPop) _confirmBack(); },
      child: Scaffold(
        backgroundColor: const Color(0xFF0D1B3E),
        body: SafeArea(
          child: Stack(
            children: [
              // [CHANGE 2026-06-22] 음성/영상 통합 — 영상 전용 레이어(풀스크린/PIP) 제거.
              //   항상 CallVoiceGrid 단일 그리드 사용, 화면전환한 참가자 타일만 영상 표시.
              // [FIX 2026-06-12] Positioned.fill 로 전체폭 차지 → crossAxisAlignment.center 가
              //   화면 기준 중앙정렬. (기존: Stack 내 Column 폭이 콘텐츠폭으로 줄어 좌측 쏠림)
              Positioned.fill(
                child: Column(
                children: [
                  // [NEW 2026-06-23] 상단 헤더바 — 강의창(_buildHeader)과 일관: 방제목 · 타이머 · N명 · '통화' 배지
                  _buildCallHeader(room?.name ?? name, 1 + remotes.length, (room?.memberIds?.length ?? (1 + remotes.length)), !hasRemote && (_lkConnecting || isRinging)),
                  // [CHANGE 2026-07-03] 통화/강의 통합 — 강의 모드는 발표 무대(화면공유 stage),
                  //   통화 모드는 기존 CallVoiceGrid. 창·세션 유지한 채 _callMode 로만 분기.
                  Expanded(
                    child: _isLecture
                      ? _buildLectureStage()
                      : CallVoiceGrid(
                        room: _room,
                        nameOf: _resolveName,
                        myMuted: _muted,
                        pageSize: 6,
                        onTileLongPress: _isHost ? _showHostActions : null,
                        // [NEW 2026-06-23] 1:1 = 상대 메인 + 내 PIP(항상) / 그룹 = 그리드
                        isGroup: (room?.type == RoomType.group) || isGroup,
                        soloPeerName: name,
                        soloPeerId: id,
                        // [NEW 2026-06-28] 통화 거는 중(발신 ringing 또는 초대중)에만 흑백+초대중 표시.
                        soloWaiting: isRinging || _inviting,
                      ),
                    ),
                  // [DISABLED 2026-06-19] 1:1 단일 아바타 블록 → 그룹 통화창으로 대체(위 CallVoiceGrid).
                  if (false) ...[
                  const SizedBox(height: 24),
                  // [NEW 2026-06-04] 상단 브랜드 문구
                  Text('엣셋톡',
                    style: TextStyle(
                      color: Colors.white.withOpacity(0.8),
                      fontSize: 15, fontWeight: FontWeight.w600,
                      letterSpacing: 0.5,
                    ),
                  ),
                  const SizedBox(height: 4),
                  Text('음성통화',
                    style: TextStyle(
                      color: Colors.white.withOpacity(0.5),
                      fontSize: 12, letterSpacing: 1.5,
                    ),
                  ),
                  const SizedBox(height: 40),

                  // ── 아바타 (펄스) ──
                  AnimatedBuilder(
                    animation: _pulseAnim,
                    builder: (_, child) => Transform.scale(
                      scale: isRinging ? _pulseAnim.value : 1.0,
                      child: child,
                    ),
                    child: Stack(
                      alignment: Alignment.center,
                      children: [
                        Container(
                          width: 150, height: 150,
                          decoration: BoxDecoration(
                            shape: BoxShape.circle,
                            color: Colors.white.withOpacity(0.05),
                          ),
                        ),
                        Container(
                          width: 130, height: 130,
                          decoration: BoxDecoration(
                            shape: BoxShape.circle,
                            color: Colors.white.withOpacity(0.08),
                          ),
                        ),
                        Container(
                          width: 110, height: 110,
                          decoration: BoxDecoration(
                            gradient: avatarGradientFor(id),
                            shape: BoxShape.circle,
                          ),
                          alignment: Alignment.center,
                          child: Text(
                            initialOf(name),
                            style: const TextStyle(
                              color: Colors.white, fontSize: 38,
                              fontWeight: FontWeight.w500,
                            ),
                          ),
                        ),
                      ],
                    ),
                  ),

                  const SizedBox(height: 28),

                  Text(name,
                    style: const TextStyle(
                      color: Colors.white, fontSize: 22,
                      fontWeight: FontWeight.w600, letterSpacing: -0.3,
                    ),
                  ),
                  if (peer?.tenantName != null) ...[
                    const SizedBox(height: 6),
                    Text(peer!.tenantName!,
                      style: TextStyle(
                        color: Colors.white.withOpacity(0.5), fontSize: 13,
                      ),
                    ),
                  ],

                  const SizedBox(height: 16),

                  // ── 상태 배지 ──
                  Container(
                    padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 6),
                    decoration: BoxDecoration(
                      color: Colors.white.withOpacity(0.1),
                      borderRadius: BorderRadius.circular(20),
                    ),
                    child: Row(
                      mainAxisSize: MainAxisSize.min,
                      children: [
                        if (_lkConnecting) ...[
                          SizedBox(
                            width: 12, height: 12,
                            child: CircularProgressIndicator(
                              strokeWidth: 1.5,
                              color: Colors.white.withOpacity(0.6),
                            ),
                          ),
                          const SizedBox(width: 8),
                        ] else if (_room != null) ...[
                          Container(
                            width: 6, height: 6,
                            decoration: const BoxDecoration(
                              color: Color(0xFF4ADE80),
                              shape: BoxShape.circle,
                            ),
                          ),
                          const SizedBox(width: 6),
                        ],
                        Text(statusLabel,
                          style: TextStyle(
                            color: Colors.white.withOpacity(0.8),
                            fontSize: 13, fontWeight: FontWeight.w500,
                          ),
                        ),
                      ],
                    ),
                  ),
                  ] else
                    // [NEW] 영상 모드 — 상단에 이름·상태만 작게 오버레이
                    const SizedBox.shrink(), // [CHANGE 2026-06-23] 중앙 이름·연결중 제거(상단 헤더와 중복)

                  // [CHANGE 2026-06-23] Spacer 제거 — 통화 그리드가 전체 높이 차지

                  // [FIX 2026-06-11] 음성모드(카메라 OFF)에서는 작은 영상창(PiP)을 띄우지 않음.
                  //   기존엔 1:1 음성모드에서도 88x120 박스에 "나" 아바타를 항상 그려, 영상이 켜진 것처럼 보였음.
                  //   영상 켰을 때의 내 미리보기는 _buildVideoLayer 의 1:1 경로(상대 풀스크린 + 내 PiP)가 담당.

                  // ── 컨트롤 버튼 ── (영상 몰입 탭 시 숨김; 음성 모드는 항상 표시)
                  if (!anyVideo || !_controlsHidden)
                  Padding(
                    padding: const EdgeInsets.fromLTRB(16, 0, 16, 40),
                    // [FIX 2026-06-12] 버튼이 많아도(그룹 영상: 6개) 오른쪽이 잘리지 않게 —
                    //   FittedBox(scaleDown)로 폭에 맞춰 축소 + 중앙정렬.
                    child: FittedBox(
                      fit: BoxFit.scaleDown,
                      child: Row(
                        mainAxisSize: MainAxisSize.min,
                        children: [
                          _CallBtn(
                            icon: _muted ? Icons.mic_off_rounded : Icons.mic_rounded,
                            label: _muted ? '음소거' : '마이크',
                            onTap: _toggleMic,
                            active: _muted,
                            activeColor: const Color(0xFFDC2626),
                          ),
                          const SizedBox(width: 18),
                          _CallBtn(
                            icon: _speakerOn ? Icons.volume_up_rounded : Icons.volume_down_rounded,
                            label: _speakerOn ? '스피커' : '이어폰',
                            onTap: _toggleSpeaker,
                            active: _speakerOn,
                          ),
                          // [NEW 2026-06-23] 카메라켜기 — 음성통화 중 내 카메라 ON/OFF
                          // [CHANGE 2026-07-03] 강의 모드는 시청자 전용(발표는 데스크탑) → 카메라 버튼 숨김
                          if (!_isLecture) ...[
                            const SizedBox(width: 18),
                            _CallBtn(
                              icon: _videoOn ? Icons.videocam_rounded : Icons.videocam_off_rounded,
                              label: _videoOn ? '카메라끄기' : '카메라켜기',
                              onTap: _toggleVideo,
                              active: _videoOn,
                            ),
                          ],
                          // [NEW 2026-07-03] 손들기(질문) — 강의 모드 시청자(방장 외)만 노출
                          if (_isLecture && !_isHost) ...[
                            const SizedBox(width: 18),
                            _CallBtn(
                              icon: Icons.front_hand_rounded,
                              label: _handRaised ? '손내리기' : '손들기',
                              onTap: _toggleHandRaise,
                              active: _handRaised,
                              activeColor: const Color(0xFFEAB308),
                            ),
                          ],
                          // [REMOVED 2026-06-21] 인-콜 서버녹취 토글 제거.
                          //   시스템 녹취는 참여자 2명↑ 자동(백그라운드)·전원 퇴장 시 저장.
                          //   개인 녹취는 통화 종료 후 말풍선의 '녹취' 버튼으로 wav 다운로드(참여자만).
                          // [CHANGE 2026-06-28] 초대하기 — 방장만 노출 / 1회 제한 / 입장수(n/N) 표시
                          // [CHANGE 2026-07-03] 강의 모드에선 통화(voice) 초대 버튼 숨김(강의 초대는 별도 플로우)
                          if (_isHost && !_isLecture) ...[
                            const SizedBox(width: 18),
                            _CallBtn(
                              icon: Icons.send,
                              label: _inviteLabel,
                              onTap: _onInviteTap,
                              active: _inviting,
                            ),
                          ],
                          // [CHANGE 2026-06-28] 전체음소거 ↔ 음소거해제 토글 = 방장 권한
                          // [CHANGE 2026-06-29] 1:1(다이렉트)에서는 전체음소거 비표시 — 그룹 통화만
                          if (_isHost && room?.type == RoomType.group) ...[
                            const SizedBox(width: 18),
                            _CallBtn(
                              icon: _muteLocked ? Icons.mic_none_rounded : Icons.mic_off_outlined,
                              label: _muteLocked ? '음소거해제' : '전체음소거',
                              active: _muteLocked,
                              onTap: _hostMuteAll,
                            ),
                          ],
                          // [REMOVE 2026-06-23] 하단 참가자 버튼 제거 — 상단 헤더 참가자 수 탭으로 대체
                          const SizedBox(width: 18),
                          _CallBtn(
                            icon: Icons.call_end,
                            label: '종료',
                            onTap: _onEnd,
                            isEnd: true,
                          ),
                        ],
                      ),
                    ),
                  ),
                ],
              ),
              ),

              if (_endType != null) _buildEndOverlay(),
            ],
          ),
        ),
      ),
    );
  }

  // ─────────────────────── 강의 무대(stage) 헬퍼 ───────────────────────
  // [NEW 2026-07-03] 통화/강의 통합 — 강의 모드 시청자 화면.
  //   발표자가 데스크탑에서 공유하는 screenShareVideo 트랙을 무대로 렌더링.
  //   모바일은 시청자 전용(발표는 데스크탑에서만). 트랙 없으면 '발표 대기 중'.

  /// 현재 화면공유 중인 발표자 이름 (없으면 null)
  String? _activeSharerName() {
    final room = _room;
    if (room == null) return null;
    for (final p in room.remoteParticipants.values) {
      for (final pub in p.videoTrackPublications) {
        if (pub.source == lk.TrackSource.screenShareVideo &&
            pub.track != null && !pub.muted) {
          return _resolveName(p);
        }
      }
    }
    return null;
  }

  Widget _buildLectureStage() {
    // 1순위: 화면 공유 → 2순위: 발표자 카메라 → 3순위: 발표 대기
    final screen = getActiveScreenShareTrack(_room);   // livekit.dart 헬퍼 재사용
    if (screen != null) {
      return _stageVideo(screen, _activeSharerName(), '발표 중');
    }
    // [NEW 2026-07-03] 화면공유가 없으면 발표자 카메라를 무대로 폴백 (browser 강의 무대와 동일 우선순위)
    final camP = _presenterCameraParticipant();
    if (camP != null) {
      final cam = _cameraTrackOf(camP);
      if (cam != null) return _stageVideo(cam, _resolveName(camP), '발표 중');
    }
    // 발표 대기 — 발표자가 아직 화면 공유/카메라 전
    return Container(
      color: const Color(0xFF0B1533),
      alignment: Alignment.center,
      child: Column(
        mainAxisSize: MainAxisSize.min,
        children: [
          Icon(Icons.co_present_rounded, size: 54, color: Colors.white.withOpacity(0.22)),
          const SizedBox(height: 14),
          const Text('발표 대기 중',
            style: TextStyle(color: Colors.white70, fontSize: 16, fontWeight: FontWeight.w700)),
          const SizedBox(height: 6),
          Text('발표자가 데스크탑에서 화면을 공유하거나\n카메라를 켜면 여기에 표시됩니다',
            textAlign: TextAlign.center,
            style: TextStyle(color: Colors.white.withOpacity(0.4), fontSize: 12.5, height: 1.4)),
        ],
      ),
    );
  }

  // [NEW 2026-07-03] 무대 영상(화면공유/카메라 공용) — 트랙 + 발표자 배지
  Widget _stageVideo(lk.VideoTrack track, String? presenterName, String suffix) {
    return Container(
      color: Colors.black,
      child: Stack(
        children: [
          Positioned.fill(child: lk.VideoTrackRenderer(track)),
          if (presenterName != null)
            Positioned(
              left: 12, top: 12,
              child: Container(
                padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 5),
                decoration: BoxDecoration(
                  color: Colors.black.withOpacity(0.55),
                  borderRadius: BorderRadius.circular(20),
                ),
                child: Row(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    const Icon(Icons.co_present_rounded, size: 13, color: Color(0xFF6EE7B7)),
                    const SizedBox(width: 5),
                    Text('$presenterName $suffix',
                      style: const TextStyle(color: Colors.white, fontSize: 11.5, fontWeight: FontWeight.w600)),
                  ],
                ),
              ),
            ),
        ],
      ),
    );
  }

  // [NEW 2026-07-03] 카메라를 켠 발표자(원격 참가자) — 방장 우선, 없으면 첫 카메라 ON 참가자.
  lk.RemoteParticipant? _presenterCameraParticipant() {
    final room = _room;
    if (room == null) return null;
    lk.RemoteParticipant? first;
    for (final p in room.remoteParticipants.values) {
      if (!_isCamOn(p)) continue;
      // 방장(발표자)이 카메라를 켰다면 우선 선택
      if (_hostId != null && _hostId == p.identity) return p;
      first ??= p;
    }
    return first;
  }

  // ───────────────────────── 영상 레이아웃 헬퍼 ─────────────────────────

  /// 참가자 표시 이름 — usersProvider 캐시 → participant.name → identity
  String _resolveName(lk.Participant p) {
    final id = p.identity;
    final users = ref.read(usersProvider);
    for (final u in users) {
      if (u.id == id && u.username.isNotEmpty) return u.username;
    }
    if (p.name.isNotEmpty) return p.name;
    return id;
  }

  /// 참가자의 카메라 비디오 트랙(있으면) — camera source 우선
  // [NEW 2026-06-27] 참가자 마이크/영상 ON 여부 (멤버목록 상태 아이콘)
  bool _isMicOn(lk.Participant? p) {
    if (p == null) return false;
    if (identical(p, _room?.localParticipant)) return !_muted;
    for (final pub in p.trackPublications.values) {
      if (pub.source == lk.TrackSource.microphone) return !pub.muted;
    }
    return false;
  }

  bool _isCamOn(lk.Participant? p) {
    if (p == null) return false;
    for (final pub in p.trackPublications.values) {
      if (pub.source == lk.TrackSource.camera) return !pub.muted && pub.track != null;
    }
    return false;
  }

  lk.VideoTrack? _cameraTrackOf(lk.Participant p) {
    for (final pub in p.videoTrackPublications) {
      final t = pub.track;
      if (t is lk.VideoTrack && pub.source == lk.TrackSource.camera) return t;
    }
    for (final pub in p.videoTrackPublications) {
      final t = pub.track;
      if (t is lk.VideoTrack) return t;
    }
    return null;
  }

  Widget _nameChip(String label) => Container(
        padding: const EdgeInsets.symmetric(horizontal: 7, vertical: 2),
        decoration: BoxDecoration(
          color: Colors.black.withOpacity(0.4),
          borderRadius: BorderRadius.circular(8),
        ),
        child: Text(label,
            maxLines: 1,
            overflow: TextOverflow.ellipsis,
            style: const TextStyle(color: Colors.white, fontSize: 11)),
      );

  /// 영상 타일 — 카메라 화면 + 좌하단 이름
  Widget _videoTile(lk.VideoTrack track, String label) => Stack(
        fit: StackFit.expand,
        children: [
          lk.VideoTrackRenderer(track),
          Positioned(left: 6, bottom: 6, child: _nameChip(label)),
        ],
      );

  /// 아바타 타일 — 카메라 끈 참가자
  Widget _avatarTile(String id, String name) => Container(
        color: const Color(0xFF14264F),
        child: Stack(
          fit: StackFit.expand,
          children: [
            Center(
              child: Container(
                width: 56, height: 56,
                decoration: BoxDecoration(
                  gradient: avatarGradientFor(id),
                  shape: BoxShape.circle,
                ),
                alignment: Alignment.center,
                child: Text(initialOf(name),
                    style: const TextStyle(
                        color: Colors.white,
                        fontSize: 22,
                        fontWeight: FontWeight.w500)),
              ),
            ),
            Positioned(left: 6, bottom: 6, child: _nameChip(name)),
          ],
        ),
      );

  // [NEW 2026-06-27] 멤버 기반 통화 타일 — 미입장/거절/퇴장/부재중(흑백 + 상태문구)
  static const List<double> _kGrayscale = <double>[
    0.2126, 0.7152, 0.0722, 0, 0,
    0.2126, 0.7152, 0.0722, 0, 0,
    0.2126, 0.7152, 0.0722, 0, 0,
    0, 0, 0, 1, 0,
  ];
  String _memberStateText(String s) => s == 'rejected'
      ? '거절했습니다'
      : s == 'left' ? '퇴장하였습니다' : s == 'no_answer' ? '부재중입니다' : s == 'invited' ? '초대중' : '';
  String _memberStateShort(String s) => s == 'rejected'
      ? '거절' : s == 'left' ? '퇴장' : s == 'no_answer' ? '부재중' : '초대중';
  Color _memberStateColor(String s) => s == 'rejected'
      ? const Color(0xFFE24B4A)
      : s == 'left' ? const Color(0xFF9AA4B8) : s == 'no_answer' ? const Color(0xFFBA7517) : const Color(0xFFF0997B);
  String _resolveMemberName(String id) {
    final me = ref.read(authProvider).user;
    if (me != null && id == me.id) return '나';
    final users = ref.read(usersProvider);
    for (final u in users) { if (u.id == id) return u.username; }
    return id.length > 6 ? id.substring(0, 6) : id;
  }

  Widget _ghostTile(String id, String name, String state) {
    final dim = state == 'rejected' || state == 'left' || state == 'no_answer';
    return Container(
      color: const Color(0xFF0C1322),
      child: Stack(
        fit: StackFit.expand,
        children: [
          Center(
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                Opacity(
                  opacity: dim ? 0.6 : 1,
                  child: ColorFiltered(
                    colorFilter: const ColorFilter.matrix(_kGrayscale),
                    child: Container(
                      width: 56, height: 56,
                      decoration: BoxDecoration(gradient: avatarGradientFor(id), shape: BoxShape.circle),
                      alignment: Alignment.center,
                      child: Text(initialOf(name),
                        style: const TextStyle(color: Colors.white, fontSize: 22, fontWeight: FontWeight.w500)),
                    ),
                  ),
                ),
                const SizedBox(height: 8),
                Text(_memberStateText(state), style: TextStyle(color: _memberStateColor(state), fontSize: 11)),
              ],
            ),
          ),
          Positioned(left: 6, bottom: 6, child: _nameChip(name)),
        ],
      ),
    );
  }

  Widget _ghostChip(String id, String name, String state) => Container(
    padding: const EdgeInsets.fromLTRB(3, 3, 8, 3),
    decoration: BoxDecoration(color: Colors.white.withOpacity(0.06), borderRadius: BorderRadius.circular(20)),
    child: Row(
      mainAxisSize: MainAxisSize.min,
      children: [
        ColorFiltered(
          colorFilter: const ColorFilter.matrix(_kGrayscale),
          child: Container(
            width: 22, height: 22,
            decoration: BoxDecoration(gradient: avatarGradientFor(id), shape: BoxShape.circle),
            alignment: Alignment.center,
            child: Text(initialOf(name),
              style: const TextStyle(color: Colors.white, fontSize: 9, fontWeight: FontWeight.w500)),
          ),
        ),
        const SizedBox(width: 5),
        Text(_memberStateShort(state),
          style: TextStyle(fontSize: 10, color: _memberStateColor(state)),
          maxLines: 1, overflow: TextOverflow.ellipsis),
      ],
    ),
  );

  Widget _buildVideoLayer(List<lk.RemoteParticipant> remotes, bool isGroup,
      lk.LocalVideoTrack? localCam) {
    void toggleControls() {
      if (mounted) setState(() => _controlsHidden = !_controlsHidden);
    }

    if (isGroup) {
      return GestureDetector(
        behavior: HitTestBehavior.opaque,
        onTap: toggleControls,
        child: _buildGroupGrid(remotes, localCam),
      );
    }

    // 1:1 (또는 상대 미입장)
    final remote = remotes.isNotEmpty ? remotes.first : null;
    final remoteTrack = remote != null ? _cameraTrackOf(remote) : null;
    Widget? mainView;
    Widget? pipView;
    if (remoteTrack != null && localCam != null) {
      final remoteW = _videoTile(remoteTrack, _resolveName(remote!));
      final localW = _videoTile(localCam, '나');
      mainView = _swapMainPip ? localW : remoteW;
      pipView = _swapMainPip ? remoteW : localW;
    } else if (remoteTrack != null) {
      mainView = _videoTile(remoteTrack, _resolveName(remote!));
    } else if (localCam != null) {
      mainView = _videoTile(localCam, '나');
    }

    return GestureDetector(
      behavior: HitTestBehavior.opaque,
      onTap: toggleControls,
      child: Container(
        color: const Color(0xFF0D1B3E),
        child: Stack(
          children: [
            if (mainView != null) Positioned.fill(child: mainView),
            if (pipView != null)
              Positioned(
                right: 16, top: 56,
                width: 100, height: 140,
                child: GestureDetector(
                  // PIP 탭 → 메인↔PIP 스왑
                  onTap: () {
                    if (mounted) setState(() => _swapMainPip = !_swapMainPip);
                  },
                  child: ClipRRect(
                    borderRadius: BorderRadius.circular(12),
                    child: Container(
                      decoration: BoxDecoration(
                        borderRadius: BorderRadius.circular(12),
                        border: Border.all(
                            color: Colors.white.withOpacity(0.5), width: 1.5),
                      ),
                      clipBehavior: Clip.antiAlias,
                      child: pipView,
                    ),
                  ),
                ),
              ),
          ],
        ),
      ),
    );
  }

  /// 그룹 6분할 — [나] + 원격 참가자, 2열 그리드(최대 6타일) + 초과 인원 프로필 리스트
  Widget _buildGroupGrid(
      List<lk.RemoteParticipant> remotes, lk.LocalVideoTrack? localCam) {
    final myId = _room?.localParticipant?.identity ?? 'me';

    // 전체 참가자 (나 + 원격)
    // [CHANGE 2026-06-27] 그룹 본체 그리드 = '카메라 ON(영상전환)' + 방장만.
    //   · 음성(카메라 OFF) 참여자·미입장 멤버는 본체에 표시 안 함 → 참가자 패널에서 상태 확인.
    //   · 방장은 항상 좌측 첫칸(카메라 off 여도 아바타로 표시). 오디오는 LiveKit 이 자동 재생.
    final hostId = _resolveHostId();
    bool _camOnOrHost(String id, lk.VideoTrack? track) => track != null || (hostId != null && id == hostId);

    final allParticipants = <({String id, String name, lk.VideoTrack? track})>[];
    if (_camOnOrHost(myId, localCam)) {
      allParticipants.add((id: myId, name: '나', track: localCam));
    }
    for (final p in remotes) {
      final tr = _cameraTrackOf(p);
      if (_camOnOrHost(p.identity, tr)) {
        allParticipants.add((id: p.identity, name: _resolveName(p), track: tr));
      }
    }

    // [CHANGE 2026-06-25] 방장(host)을 항상 좌측 상단(2열 그리드의 1행 왼쪽 = index 0)에 고정.
    if (hostId != null && allParticipants.length >= 2) {
      final hi = allParticipants.indexWhere((p) => p.id == hostId);
      if (hi > 0) {
        final hostEntry = allParticipants.removeAt(hi);
        allParticipants.insert(0, hostEntry);
      }
    }

    // 그리드 타일 (최대 6) / 초과 목록(영상 인원이 6명 초과인 드문 경우)
    final gridItems = allParticipants.take(kMaxVideoParticipants).toList();
    final extraItems = allParticipants.length > kMaxVideoParticipants
        ? allParticipants.skip(kMaxVideoParticipants).toList()
        : <({String id, String name, lk.VideoTrack? track})>[];

    final tiles = gridItems.map((p) {
      final t = p.track;
      final base = t != null ? _videoTile(t, p.name) : _avatarTile(p.id, p.name);
      if (hostId != null && p.id == hostId) {
        // 방장 뱃지 오버레이
        return Stack(children: [
          Positioned.fill(child: base),
          Positioned(
            top: 6, left: 6,
            child: Container(
              padding: const EdgeInsets.symmetric(horizontal: 7, vertical: 2),
              decoration: BoxDecoration(
                color: const Color(0xFFEAB308),
                borderRadius: BorderRadius.circular(6),
              ),
              child: const Text('방장',
                style: TextStyle(color: Color(0xFF3A2B06), fontSize: 9.5, fontWeight: FontWeight.w700)),
            ),
          ),
        ]);
      }
      return base;
    }).toList();

    // [NEW 2026-06-27] 그룹 영상영역 6칸 고정(3행×2열) — 빈 칸 placeholder 패딩
    while (tiles.length < kMaxVideoParticipants) {
      tiles.add(Container(
        decoration: BoxDecoration(
          color: const Color(0xFF11203B),
          borderRadius: BorderRadius.circular(8),
          border: Border.all(color: Colors.white.withOpacity(0.04), width: 0.5),
        ),
      ));
    }

    final rows = <Widget>[];
    for (int i = 0; i < tiles.length; i += 2) {
      rows.add(Expanded(
        child: Row(
          children: [
            Expanded(
              child: Padding(
                padding: const EdgeInsets.all(2),
                child: ClipRRect(
                    borderRadius: BorderRadius.circular(8), child: tiles[i]),
              ),
            ),
            if (i + 1 < tiles.length)
              Expanded(
                child: Padding(
                  padding: const EdgeInsets.all(2),
                  child: ClipRRect(
                      borderRadius: BorderRadius.circular(8),
                      child: tiles[i + 1]),
                ),
              )
            else
              const Expanded(child: SizedBox()),
          ],
        ),
      ));
    }

    return Container(
      color: const Color(0xFF0D1B3E),
      child: Column(
        children: [
          // 그리드 — 상단 56, 하단 96 (컨트롤 영역) 확보
          Expanded(
            child: Padding(
              padding: const EdgeInsets.fromLTRB(4, 56, 4, 4),
              child: Column(children: rows),
            ),
          ),
          // 초과 인원 프로필 칩 리스트
          if (extraItems.isNotEmpty)
            Container(
              padding: const EdgeInsets.fromLTRB(10, 6, 10, 6),
              decoration: BoxDecoration(
                color: Colors.black.withOpacity(0.45),
                border: Border(top: BorderSide(color: Colors.white.withOpacity(0.08), width: 0.5)),
              ),
              child: Row(
                children: [
                  Expanded(
                    child: Wrap(
                      spacing: 6, runSpacing: 4,
                      children: extraItems.map((p) => _extraChip(p.id, p.name)).toList(),
                    ),
                  ),
                  Text('외 ${extraItems.length}명',
                    style: TextStyle(fontSize: 10, color: Colors.white.withOpacity(0.3)),
                  ),
                ],
              ),
            ),
          // 컨트롤 하단 여백
          const SizedBox(height: 96),
        ],
      ),
    );
  }

  /// 초과 인원 프로필 칩
  Widget _extraChip(String id, String name) => Container(
    padding: const EdgeInsets.fromLTRB(3, 3, 8, 3),
    decoration: BoxDecoration(
      color: Colors.white.withOpacity(0.06),
      borderRadius: BorderRadius.circular(20),
    ),
    child: Row(
      mainAxisSize: MainAxisSize.min,
      children: [
        Container(
          width: 22, height: 22,
          decoration: BoxDecoration(
            gradient: avatarGradientFor(id),
            shape: BoxShape.circle,
          ),
          alignment: Alignment.center,
          child: Text(initialOf(name),
            style: const TextStyle(color: Colors.white, fontSize: 9, fontWeight: FontWeight.w500)),
        ),
        const SizedBox(width: 5),
        Text(name,
          style: TextStyle(fontSize: 10, color: Colors.white.withOpacity(0.75)),
          maxLines: 1, overflow: TextOverflow.ellipsis,
        ),
      ],
    ),
  );

  /// 영상 모드 상단 정보 — 이름 + 통화 상태
  Widget _buildVideoTopInfo(String name, String statusLabel) => Padding(
        padding: const EdgeInsets.fromLTRB(16, 14, 16, 0),
        child: Row(
          mainAxisAlignment: MainAxisAlignment.center,
          children: [
            Flexible(
              child: Text(name,
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: const TextStyle(
                    color: Colors.white,
                    fontSize: 15,
                    fontWeight: FontWeight.w600,
                    shadows: [Shadow(color: Colors.black54, blurRadius: 4)],
                  )),
            ),
            const SizedBox(width: 8),
            Container(
              padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 3),
              decoration: BoxDecoration(
                color: Colors.black.withOpacity(0.35),
                borderRadius: BorderRadius.circular(12),
              ),
              child: Row(
                mainAxisSize: MainAxisSize.min,
                children: [
                  Container(
                    width: 5, height: 5,
                    decoration: const BoxDecoration(
                        color: Color(0xFF4ADE80), shape: BoxShape.circle),
                  ),
                  const SizedBox(width: 5),
                  Text(statusLabel,
                      style: const TextStyle(color: Colors.white, fontSize: 11)),
                ],
              ),
            ),
          ],
        ),
      );

  Widget _buildEndOverlay() {
    final isRejected = _endType == 'rejected';
    final peer = _endPeerName ?? '상대방';
    final mainLabel = switch (_endType) {
      'rejected'     => '통화 거절됨',
      'no_answer'    => '응답 없음',
      'peer_offline' => '상대 오프라인',
      'cancelled'    => '통화 취소됨',
      _              => '통화 종료',
    };
    final subLabel = switch (_endType) {
      'rejected'     => '$peer 님이 거절했습니다',
      'remote_ended' => '$peer 님이 통화를 종료했습니다',
      'no_answer'    => '응답이 없어 통화가 종료되었습니다',
      'peer_offline' => '$peer 님이 오프라인입니다',
      'cancelled'    => '통화가 취소되었습니다',
      _              => '통화 시간 ${AppDate.callDuration(_seconds)}',
    };
    return Container(
      color: const Color(0xF00D1B3E),
      alignment: Alignment.center,
      child: Column(
        mainAxisAlignment: MainAxisAlignment.center,
        children: [
          Container(
            width: 70, height: 70,
            decoration: BoxDecoration(
              shape: BoxShape.circle,
              color: isRejected ? const Color(0x26EF4444) : const Color(0x15FFFFFF),
              border: Border.all(
                color: isRejected ? const Color(0x66EF4444) : const Color(0x26FFFFFF),
                width: 1.5,
              ),
            ),
            child: Icon(Icons.call_end, size: 30,
              color: isRejected ? const Color(0xFFF87171) : Colors.white70),
          ),
          const SizedBox(height: 16),
          Text(mainLabel, style: TextStyle(
            fontSize: 18, fontWeight: FontWeight.w700,
            color: isRejected ? const Color(0xFFFCA5A5) : Colors.white.withOpacity(0.9),
          )),
          const SizedBox(height: 8),
          Text(subLabel, style: TextStyle(
            fontSize: 13, color: Colors.white.withOpacity(0.5),
          ), textAlign: TextAlign.center),
          const SizedBox(height: 16),
          if (_endCountdown != null)
            Text('$_endCountdown초 후 자동으로 닫힙니다',
              style: TextStyle(fontSize: 11, color: Colors.white.withOpacity(0.3))),
          const SizedBox(height: 12),
          GestureDetector(
            onTap: _doClose,
            child: Container(
              padding: const EdgeInsets.symmetric(horizontal: 28, vertical: 10),
              decoration: BoxDecoration(
                color: Colors.white.withOpacity(0.12),
                borderRadius: BorderRadius.circular(24),
              ),
              child: Text('지금 닫기', style: TextStyle(
                fontSize: 13, fontWeight: FontWeight.w600,
                color: Colors.white.withOpacity(0.7),
              )),
            ),
          ),
        ],
      ),
    );
  }
}

class _CallBtn extends StatelessWidget {
  final IconData icon;
  final String label;
  final VoidCallback onTap;
  final bool isEnd;
  final bool active;
  final Color? activeColor;
  const _CallBtn({
    required this.icon, required this.label, required this.onTap,
    this.isEnd = false, this.active = false, this.activeColor,
  });

  @override
  Widget build(BuildContext context) {
    final bg = isEnd
        ? AppColors.danger
        : active
            ? (activeColor ?? Colors.white.withOpacity(0.3))
            : Colors.white.withOpacity(0.12);
    return GestureDetector(
      onTap: onTap,
      child: Column(
        mainAxisSize: MainAxisSize.min,
        children: [
          Container(
            width: 60, height: 60,
            decoration: BoxDecoration(color: bg, shape: BoxShape.circle),
            child: Icon(icon, color: Colors.white, size: 24),
          ),
          const SizedBox(height: 8),
          Text(label, style: TextStyle(
            color: Colors.white.withOpacity(0.6),
            fontSize: 10, fontWeight: FontWeight.w500,
          )),
        ],
      ),
    );
  }
}
