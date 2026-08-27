// 경로: lib/features/chat/video_call_screen.dart
// 기능: 영상강의 (그룹) — 모바일 시청자 모드
//   - 발표자가 데스크탑(브라우저)에서 화면 공유 / 카메라 ON
//   - 모바일에서는 참석만 가능: 마이크 토글, 손들기(질문), 채팅, 참가자 보기
//   - 카메라 ON / 화면공유 버튼 누르면 "데스크탑에서 가능합니다" 안내
//   - 우측 사이드바(참가자/대화/녹취)는 BottomSheet 3탭으로 변환

import 'dart:async';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../theme/app_colors.dart';

import '../../models/user.dart';
import '../../providers/chat_provider.dart';
import '../../utils/avatar_gradient.dart';
import '../../utils/date_format.dart';
import '../../utils/mock_data.dart';
import '../../widgets/avatar.dart';

class VideoCallScreen extends ConsumerStatefulWidget {
  final String roomId;
  const VideoCallScreen({super.key, required this.roomId});

  @override
  ConsumerState<VideoCallScreen> createState() => _VideoCallScreenState();
}

class _VideoCallScreenState extends ConsumerState<VideoCallScreen> {
  Timer? _timer;
  int _seconds = 0;
  bool _muted = true;       // 시청자 진입 시 기본 음소거 (Zoom 패턴)
  bool _handRaised = false;
  final bool _recording = true;

  // mock — 실제는 LiveKit Room 의 publishedTracks 로 판단
  // false 면 placeholder, true 면 화면 공유 영상 보임
  final bool _hasScreenShare = false;
  late final User? _presenter;

  @override
  void initState() {
    super.initState();
    final room = ref.read(roomByIdProvider(widget.roomId));
    // mock: 그룹방의 첫 멤버(자기 자신 제외)를 발표자로 가정
    _presenter = room == null
      ? null
      : MockData.userById(
          room.memberIds.firstWhere(
            (id) => id != 'me',
            orElse: () => room.memberIds.first,
          ),
        );
    _timer = Timer.periodic(const Duration(seconds: 1), (_) {
      if (mounted) setState(() => _seconds++);
    });
  }

  @override
  void dispose() {
    _timer?.cancel();
    super.dispose();
  }

  void _toast(String msg) {
    ScaffoldMessenger.of(context).showSnackBar(
      SnackBar(
        content: Text(msg, style: const TextStyle(fontSize: 13)),
        behavior: SnackBarBehavior.floating,
        margin: const EdgeInsets.fromLTRB(16, 0, 16, 90),
        duration: const Duration(seconds: 2),
        backgroundColor: const Color(0xFF1F2A44),
      ),
    );
  }

  void _showSidePanel({int initialTab = 0}) {
    showModalBottomSheet(
      context: context,
      backgroundColor: Colors.transparent,
      isScrollControlled: true,
      builder: (_) => DraggableScrollableSheet(
        initialChildSize: 0.7, maxChildSize: 0.92, minChildSize: 0.4,
        builder: (_, scroll) => _LectureSidePanel(
          roomId: widget.roomId,
          presenterId: _presenter?.id,
          initialTab: initialTab,
          scroll: scroll,
        ),
      ),
    );
  }

  Future<void> _confirmEnd() async {
    final ok = await showDialog<bool>(
      context: context,
      builder: (_) => AlertDialog(
        backgroundColor: const Color(0xFF1F2A44),
        title: const Text(
          '강의에서 나가기',
          style: TextStyle(color: Colors.white, fontSize: 16),
        ),
        content: const Text(
          '영상강의에서 나가시겠습니까?',
          style: TextStyle(color: Colors.white70, fontSize: 13),
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(context, false),
            child: const Text('취소', style: TextStyle(color: Colors.white70)),
          ),
          TextButton(
            onPressed: () => Navigator.pop(context, true),
            style: TextButton.styleFrom(foregroundColor: AppColors.danger),
            child: const Text('나가기'),
          ),
        ],
      ),
    );
    if (ok == true && mounted) {
      // TODO: room.disconnect()
      context.pop();
    }
  }

  @override
  Widget build(BuildContext context) {
    final room = ref.watch(roomByIdProvider(widget.roomId));
    final memberCount = room?.memberIds.length ?? 1;

    return PopScope(
      canPop: false,
      onPopInvokedWithResult: (didPop, _) {
        if (!didPop) _confirmEnd();
      },
      child: Scaffold(
        backgroundColor: const Color(0xFF0A1530),
        body: Stack(
          children: [
            // 1) 메인 무대 (화면 공유 or placeholder)
            Positioned.fill(child: _buildMainStage()),

            // 2) 헤더
            Positioned(
              top: 0, left: 0, right: 0,
              child: SafeArea(child: _buildHeader(room?.name ?? '영상강의', memberCount)),
            ),

            // 3) 발표자 라벨 (메인 영역 좌하단)
            if (_presenter != null)
              Positioned(
                left: 12, bottom: 110,
                child: _buildPresenterLabel(_presenter),
              ),

            // 4) 발표자 카메라 PIP (우상단, 헤더 아래)
            Positioned(
              top: MediaQuery.of(context).padding.top + 56,
              right: 12,
              child: _buildPresenterPip(),
            ),

            // 5) 손들기 토스트 표시
            if (_handRaised)
              Positioned(
                top: MediaQuery.of(context).padding.top + 56,
                left: 0, right: 0,
                child: Center(child: _handRaisedBadge()),
              ),

            // 6) 컨트롤 바
            Positioned(
              left: 0, right: 0, bottom: 0,
              child: SafeArea(child: _buildControlBar()),
            ),
          ],
        ),
      ),
    );
  }

  // ── 메인 무대 ──
  Widget _buildMainStage() {
    if (_hasScreenShare) {
      // TODO: 실제 구현 시 VideoTrackRenderer( presenter.screenShareTrack )
      return Container(
        color: Colors.black,
        alignment: Alignment.center,
        child: const Text('[화면 공유 영상]',
          style: TextStyle(color: Colors.white24, fontSize: 12),
        ),
      );
    }
    // 발표자 화면 공유 없음 → placeholder
    return Center(
      child: Column(
        mainAxisAlignment: MainAxisAlignment.center,
        mainAxisSize: MainAxisSize.min,
        children: [
          Container(
            width: 70, height: 70,
            decoration: BoxDecoration(
              color: Colors.white.withValues(alpha: 0.08),
              shape: BoxShape.circle,
            ),
            child: const Icon(
              Icons.desktop_windows_outlined,
              color: Colors.white54,
              size: 30,
            ),
          ),
          const SizedBox(height: 14),
          const Text('발표 화면이 공유되지 않았습니다',
            style: TextStyle(color: Colors.white70, fontSize: 14, fontWeight: FontWeight.w500),
          ),
          const SizedBox(height: 4),
          const Text('화면 공유는 데스크탑에서 가능합니다',
            style: TextStyle(color: Colors.white38, fontSize: 11),
          ),
        ],
      ),
    );
  }

  // ── 헤더 ──
  Widget _buildHeader(String roomName, int memberCount) {
    return Container(
      padding: const EdgeInsets.fromLTRB(4, 6, 8, 10),
      decoration: BoxDecoration(
        gradient: LinearGradient(
          begin: Alignment.topCenter, end: Alignment.bottomCenter,
          colors: [
            Colors.black.withValues(alpha: 0.55),
            Colors.transparent,
          ],
        ),
      ),
      child: Row(
        children: [
          IconButton(
            icon: const Icon(
              Icons.arrow_back_ios_new,
              size: 18,
              color: Colors.white,
            ),
            onPressed: _confirmEnd,
          ),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(roomName,
                  style: const TextStyle(
                    color: Colors.white, fontSize: 14, fontWeight: FontWeight.w500,
                  ),
                  overflow: TextOverflow.ellipsis,
                ),
                const SizedBox(height: 1),
                Row(
                  children: [
                    if (_recording) ...[
                      Container(
                        width: 6, height: 6,
                        decoration: const BoxDecoration(
                          color: AppColors.danger, shape: BoxShape.circle,
                        ),
                      ),
                      const SizedBox(width: 4),
                      const Text('녹화 중',
                        style: TextStyle(color: Colors.white70, fontSize: 10),
                      ),
                      const SizedBox(width: 8),
                    ],
                    Text(AppDate.callDuration(_seconds),
                      style: const TextStyle(color: Colors.white70, fontSize: 10),
                    ),
                    const SizedBox(width: 6),
                    const Text('·', style: TextStyle(color: Colors.white38, fontSize: 10)),
                    const SizedBox(width: 6),
                    Text('$memberCount명',
                      style: const TextStyle(color: Colors.white70, fontSize: 10),
                    ),
                  ],
                ),
              ],
            ),
          ),
          // 강의 모드 표시
          Container(
            padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 3),
            decoration: BoxDecoration(
              color: AppColors.primary.withValues(alpha: 0.85),
              borderRadius: BorderRadius.circular(10),
            ),
            child: const Row(
              mainAxisSize: MainAxisSize.min,
              children: [
                Icon(Icons.school_outlined, size: 11, color: Colors.white),
                SizedBox(width: 3),
                Text('강의모드',
                  style: TextStyle(color: Colors.white, fontSize: 10, fontWeight: FontWeight.w500),
                ),
              ],
            ),
          ),
        ],
      ),
    );
  }

  // ── 발표자 카메라 PIP ──
  Widget _buildPresenterPip() {
    if (_presenter == null) return const SizedBox.shrink();
    return Container(
      width: 90, height: 130,
      decoration: BoxDecoration(
        gradient: avatarGradientFor(_presenter.id),
        borderRadius: BorderRadius.circular(8),
        border: Border.all(color: Colors.white24, width: 2),
      ),
      child: Stack(
        children: [
          Center(
            child: Text(
              _presenter.username.characters.first,
              style: const TextStyle(
                color: Colors.white, fontSize: 28, fontWeight: FontWeight.w500,
              ),
            ),
          ),
          // 발표 중 인디케이터
          Positioned(
            left: 6, bottom: 6,
            child: Container(
              padding: const EdgeInsets.symmetric(horizontal: 5, vertical: 1),
              decoration: BoxDecoration(
                color: Colors.black.withValues(alpha: 0.55),
                borderRadius: BorderRadius.circular(4),
              ),
              child: const Text('발표중',
                style: TextStyle(color: Colors.white, fontSize: 8, fontWeight: FontWeight.w500),
              ),
            ),
          ),
        ],
      ),
    );
  }

  // ── 발표자 라벨 (메인 영역 좌하단) ──
  Widget _buildPresenterLabel(User presenter) => Container(
    padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 4),
    decoration: BoxDecoration(
      color: Colors.black.withValues(alpha: 0.5),
      borderRadius: BorderRadius.circular(12),
    ),
    child: Row(
      mainAxisSize: MainAxisSize.min,
      children: [
        Container(
          width: 4, height: 4,
          decoration: const BoxDecoration(
            color: AppColors.success, shape: BoxShape.circle,
          ),
        ),
        const SizedBox(width: 5),
        Text('${presenter.username} 발표 중',
          style: const TextStyle(color: Colors.white, fontSize: 10),
        ),
      ],
    ),
  );

  // ── 손들기 표시 ──
  Widget _handRaisedBadge() => Container(
    padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 6),
    decoration: BoxDecoration(
      color: AppColors.warning.withValues(alpha: 0.95),
      borderRadius: BorderRadius.circular(12),
    ),
    child: const Row(
      mainAxisSize: MainAxisSize.min,
      children: [
        Text('✋', style: TextStyle(fontSize: 13)),
        SizedBox(width: 6),
        Text('손을 들었습니다',
          style: TextStyle(color: Colors.white, fontSize: 11, fontWeight: FontWeight.w500),
        ),
      ],
    ),
  );

  // ── 컨트롤 바 ──
  Widget _buildControlBar() {
    return Container(
      padding: const EdgeInsets.fromLTRB(12, 12, 12, 12),
      decoration: BoxDecoration(
        gradient: LinearGradient(
          begin: Alignment.topCenter, end: Alignment.bottomCenter,
          colors: [
            Colors.transparent,
            Colors.black.withValues(alpha: 0.55),
          ],
        ),
      ),
      child: Row(
        mainAxisAlignment: MainAxisAlignment.spaceEvenly,
        children: [
          _CtrlBtn(
            icon: _muted ? Icons.mic_off : Icons.mic,
            label: _muted ? '음소거' : '발화',
            active: !_muted,
            onTap: () => setState(() => _muted = !_muted),
          ),
          // 카메라 — 데스크탑 전용
          _CtrlBtn(
            icon: Icons.videocam_off_outlined,
            label: '카메라',
            locked: true,
            onTap: () => _toast('카메라 ON 은 데스크탑에서 가능합니다'),
          ),
          // 화면 공유 — 데스크탑 전용
          _CtrlBtn(
            icon: Icons.screen_share_outlined,
            label: '화면공유',
            locked: true,
            onTap: () => _toast('화면 공유는 데스크탑에서 가능합니다'),
          ),
          // 손들기 (질문)
          _CtrlBtn(
            icon: _handRaised
              ? Icons.front_hand
              : Icons.front_hand_outlined,
            label: '손들기',
            active: _handRaised,
            onTap: () => setState(() => _handRaised = !_handRaised),
          ),
          // 참가자 / 대화 / 녹취 — 사이드 패널
          _CtrlBtn(
            icon: Icons.people_outline,
            label: '참가자',
            onTap: () => _showSidePanel(initialTab: 0),
          ),
          _CtrlBtn(
            icon: Icons.chat_bubble_outline,
            label: '대화',
            onTap: () => _showSidePanel(initialTab: 1),
          ),
          // 종료
          _CtrlBtn(
            icon: Icons.call_end,
            label: '나가기',
            isEnd: true,
            onTap: _confirmEnd,
          ),
        ],
      ),
    );
  }
}

// ── 컨트롤 버튼 ──
class _CtrlBtn extends StatelessWidget {
  final IconData icon;
  final String label;
  final VoidCallback onTap;
  final bool isEnd;
  final bool active;
  final bool locked;

  const _CtrlBtn({
    required this.icon, required this.label, required this.onTap,
    this.isEnd = false, this.active = false, this.locked = false,
  });

  @override
  Widget build(BuildContext context) {
    final Color bg = isEnd
      ? AppColors.danger
      : (active ? AppColors.primary : Colors.white.withValues(alpha: 0.12));
    final Color fg = isEnd || active ? Colors.white : Colors.white;

    return GestureDetector(
      onTap: onTap,
      behavior: HitTestBehavior.opaque,
      child: Column(
        mainAxisSize: MainAxisSize.min,
        children: [
          Stack(
            clipBehavior: Clip.none,
            children: [
              Container(
                width: 42, height: 42,
                decoration: BoxDecoration(color: bg, shape: BoxShape.circle),
                child: Icon(icon, color: fg, size: 18),
              ),
              if (locked)
                Positioned(
                  right: -2, bottom: -2,
                  child: Container(
                    width: 16, height: 16,
                    decoration: BoxDecoration(
                      color: AppColors.warning,
                      shape: BoxShape.circle,
                      border: Border.all(color: const Color(0xFF0A1530), width: 1.5),
                    ),
                    child: const Icon(Icons.lock, color: Colors.white, size: 9),
                  ),
                ),
            ],
          ),
          const SizedBox(height: 4),
          Text(label,
            style: TextStyle(
              color: locked ? Colors.white38 : Colors.white70, fontSize: 9,
            ),
          ),
        ],
      ),
    );
  }
}

// ── 사이드 패널 (BottomSheet) — 참가자 / 대화 / 녹취 3탭 ──
class _LectureSidePanel extends ConsumerStatefulWidget {
  final String roomId;
  final String? presenterId;
  final int initialTab;
  final ScrollController scroll;

  const _LectureSidePanel({
    required this.roomId,
    required this.presenterId,
    required this.initialTab,
    required this.scroll,
  });

  @override
  ConsumerState<_LectureSidePanel> createState() => _LectureSidePanelState();
}

class _LectureSidePanelState extends ConsumerState<_LectureSidePanel>
    with SingleTickerProviderStateMixin {
  late final TabController _tab;
  final _chatInput = TextEditingController();
  final List<({String sender, String text, DateTime t})> _chatLog = [];

  @override
  void initState() {
    super.initState();
    _tab = TabController(
      length: 3, vsync: this, initialIndex: widget.initialTab,
    );
  }

  @override
  void dispose() {
    _tab.dispose();
    _chatInput.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final room = ref.watch(roomByIdProvider(widget.roomId));
    final members = (room?.memberIds ?? const [])
      .map(MockData.userById).toList();

    return Container(
      decoration: const BoxDecoration(
        color: Colors.white,
        borderRadius: BorderRadius.vertical(top: Radius.circular(18)),
      ),
      child: Column(
        children: [
          const SizedBox(height: 8),
          Container(
            width: 36, height: 4,
            decoration: BoxDecoration(
              color: AppColors.border1,
              borderRadius: BorderRadius.circular(2),
            ),
          ),
          const SizedBox(height: 6),
          TabBar(
            controller: _tab,
            indicatorColor: AppColors.primary,
            labelColor: AppColors.primary,
            unselectedLabelColor: AppColors.text3,
            labelStyle: const TextStyle(fontSize: 13, fontWeight: FontWeight.w500),
            unselectedLabelStyle: const TextStyle(fontSize: 13),
            tabs: [
              Tab(text: '참가자  ${members.length}'),
              const Tab(text: '대화'),
              const Tab(text: '녹취'),
            ],
          ),
          Expanded(
            child: TabBarView(
              controller: _tab,
              children: [
                _buildParticipants(members),
                _buildChat(),
                _buildRecordings(),
              ],
            ),
          ),
        ],
      ),
    );
  }

  // ── 참가자 탭 ──
  Widget _buildParticipants(List<User> members) {
    return ListView(
      controller: widget.scroll,
      padding: const EdgeInsets.symmetric(vertical: 8),
      children: [
        Padding(
          padding: const EdgeInsets.fromLTRB(16, 8, 16, 12),
          child: Container(
            padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
            decoration: BoxDecoration(
              color: AppColors.bgTertiary,
              borderRadius: BorderRadius.circular(10),
            ),
            child: const Row(
              children: [
                Icon(Icons.info_outline, size: 14, color: AppColors.primary),
                SizedBox(width: 6),
                Expanded(
                  child: Text(
                    '발표자 위임은 데스크탑에서 가능합니다',
                    style: TextStyle(fontSize: 11, color: AppColors.primary),
                  ),
                ),
              ],
            ),
          ),
        ),
        for (final u in members) _participantTile(u),
      ],
    );
  }

  Widget _participantTile(User user) {
    final isPresenter = user.id == widget.presenterId;
    final isMe = user.id == 'me';

    return Padding(
      padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 6),
      child: Row(
        children: [
          Avatar(
            userId: user.id,
            name: user.username,
            online: user.online || isMe,
            size: 36,
          ),
          const SizedBox(width: 10),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Row(
                  children: [
                    Text(user.username,
                      style: const TextStyle(
                        fontSize: 14, fontWeight: FontWeight.w500, color: AppColors.text1,
                      ),
                    ),
                    if (isMe) ...[
                      const SizedBox(width: 4),
                      const Text('(나)',
                        style: TextStyle(fontSize: 11, color: AppColors.text3),
                      ),
                    ],
                    if (isPresenter) ...[
                      const SizedBox(width: 6),
                      Container(
                        padding: const EdgeInsets.symmetric(horizontal: 5, vertical: 1.5),
                        decoration: BoxDecoration(
                          color: AppColors.accent,
                          borderRadius: BorderRadius.circular(3),
                        ),
                        child: const Text('발표자',
                          style: TextStyle(
                            fontSize: 9, fontWeight: FontWeight.w500, color: AppColors.primary,
                          ),
                        ),
                      ),
                    ],
                  ],
                ),
                const SizedBox(height: 1),
                Text(
                  isPresenter ? '발표 중'
                    : (user.online || isMe ? '접속 중' : '미접속'),
                  style: TextStyle(
                    fontSize: 11,
                    color: isPresenter ? AppColors.success : AppColors.text3,
                  ),
                ),
              ],
            ),
          ),
          // 발표자에게 손들기 표시 (mock)
          if (isMe) const Icon(Icons.mic_off, size: 14, color: AppColors.text3),
        ],
      ),
    );
  }

  // ── 대화 탭 ──
  Widget _buildChat() {
    return Column(
      children: [
        Expanded(
          child: _chatLog.isEmpty
            ? const Center(
                child: Text('대화가 없습니다',
                  style: TextStyle(color: AppColors.text3, fontSize: 12),
                ),
              )
            : ListView.builder(
                padding: const EdgeInsets.all(12),
                itemCount: _chatLog.length,
                itemBuilder: (_, i) {
                  final c = _chatLog[i];
                  return Padding(
                    padding: const EdgeInsets.only(bottom: 8),
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Row(
                          children: [
                            Text(c.sender,
                              style: const TextStyle(
                                fontSize: 11, fontWeight: FontWeight.w500, color: AppColors.primary,
                              ),
                            ),
                            const SizedBox(width: 6),
                            Text(AppDate.messageTime(c.t),
                              style: const TextStyle(fontSize: 9, color: AppColors.text3),
                            ),
                          ],
                        ),
                        const SizedBox(height: 2),
                        Text(c.text,
                          style: const TextStyle(fontSize: 12.5, color: AppColors.text1),
                        ),
                      ],
                    ),
                  );
                },
              ),
        ),
        Container(
          decoration: const BoxDecoration(
            color: AppColors.bgSecondary,
            border: Border(top: BorderSide(color: AppColors.divider, width: 0.5)),
          ),
          padding: EdgeInsets.fromLTRB(8, 6, 8, MediaQuery.of(context).padding.bottom + 6),
          child: Row(
            children: [
              Expanded(
                child: TextField(
                  controller: _chatInput,
                  style: const TextStyle(fontSize: 13, color: AppColors.text1),
                  decoration: const InputDecoration(
                    hintText: '메시지 입력',
                    hintStyle: TextStyle(color: AppColors.text3, fontSize: 13),
                    isDense: true,
                    contentPadding: EdgeInsets.symmetric(horizontal: 12, vertical: 8),
                    fillColor: Colors.white, filled: true,
                    border: OutlineInputBorder(
                      borderSide: BorderSide(color: AppColors.border1),
                      borderRadius: BorderRadius.all(Radius.circular(18)),
                    ),
                    enabledBorder: OutlineInputBorder(
                      borderSide: BorderSide(color: AppColors.border1),
                      borderRadius: BorderRadius.all(Radius.circular(18)),
                    ),
                    focusedBorder: OutlineInputBorder(
                      borderSide: BorderSide(color: AppColors.primary, width: 1.5),
                      borderRadius: BorderRadius.all(Radius.circular(18)),
                    ),
                  ),
                  onSubmitted: (_) => _sendChat(),
                ),
              ),
              const SizedBox(width: 6),
              GestureDetector(
                onTap: _sendChat,
                child: Container(
                  width: 34, height: 34,
                  decoration: const BoxDecoration(
                    color: AppColors.primary, shape: BoxShape.circle,
                  ),
                  child: const Icon(Icons.send, color: Colors.white, size: 16),
                ),
              ),
            ],
          ),
        ),
      ],
    );
  }

  void _sendChat() {
    final t = _chatInput.text.trim();
    if (t.isEmpty) return;
    setState(() {
      _chatLog.add((sender: '나', text: t, t: DateTime.now()));
      _chatInput.clear();
    });
  }

  // ── 녹취 탭 ──
  Widget _buildRecordings() {
    // mock 녹취 리스트
    final mockRecords = [
      ('2026.04.29 14:00', '주간 회의', '52:14'),
      ('2026.04.22 14:00', '주간 회의', '48:31'),
      ('2026.04.15 10:30', 'Q2 매출 리뷰', '1:15:22'),
    ];

    return ListView(
      controller: widget.scroll,
      children: [
        Padding(
          padding: const EdgeInsets.fromLTRB(16, 16, 16, 8),
          child: Row(
            children: [
              Container(
                width: 6, height: 6,
                decoration: const BoxDecoration(
                  color: AppColors.danger, shape: BoxShape.circle,
                ),
              ),
              const SizedBox(width: 6),
              const Text('이번 강의 녹화 중',
                style: TextStyle(
                  fontSize: 12, fontWeight: FontWeight.w500, color: AppColors.danger,
                ),
              ),
            ],
          ),
        ),
        const Padding(
          padding: EdgeInsets.fromLTRB(16, 4, 16, 12),
          child: Text(
            '강의 종료 시 자동으로 저장됩니다',
            style: TextStyle(fontSize: 11, color: AppColors.text3),
          ),
        ),
        const Divider(height: 0.5, thickness: 0.5, color: AppColors.divider),
        const Padding(
          padding: EdgeInsets.fromLTRB(16, 14, 16, 8),
          child: Text(
            '지난 녹화',
            style: TextStyle(
              fontSize: 11, color: AppColors.text2,
              fontWeight: FontWeight.w500, letterSpacing: 0.3,
            ),
          ),
        ),
        for (final r in mockRecords)
          ListTile(
            contentPadding: const EdgeInsets.symmetric(horizontal: 16, vertical: 0),
            leading: Container(
              width: 36, height: 36,
              decoration: BoxDecoration(
                color: AppColors.bgTertiary,
                borderRadius: BorderRadius.circular(8),
              ),
              child: const Icon(
                Icons.play_circle_outline,
                color: AppColors.primary,
                size: 20,
              ),
            ),
            title: Text(
              r.$2,
              style: const TextStyle(
                fontSize: 13, fontWeight: FontWeight.w500, color: AppColors.text1,
              ),
            ),
            subtitle: Text(
              '${r.$1} · ${r.$3}',
              style: const TextStyle(fontSize: 11, color: AppColors.text3),
            ),
            trailing: const Icon(
              Icons.download_outlined,
              size: 18,
              color: AppColors.text3,
            ),
            onTap: () {},
          ),
      ],
    );
  }
}
