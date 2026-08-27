// 경로: lib/features/chat/voice_call_screen.dart
// 기능: 음성통화 풀스크린 — LiveKit 연동 자리 (현재는 UI mock)
//   실제 구현: livekit_client 패키지 + JoinResponse · Room.connect()

import 'dart:async';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../theme/app_colors.dart';

import '../../providers/chat_provider.dart';
import '../../utils/avatar_gradient.dart';
import '../../utils/date_format.dart';

class VoiceCallScreen extends ConsumerStatefulWidget {
  final String roomId;
  const VoiceCallScreen({super.key, required this.roomId});

  @override
  ConsumerState<VoiceCallScreen> createState() => _VoiceCallScreenState();
}

class _VoiceCallScreenState extends ConsumerState<VoiceCallScreen> {
  Timer? _timer;
  int _seconds = 0;
  bool _muted = false;
  bool _speakerOn = false;

  @override
  void initState() {
    super.initState();
    _timer = Timer.periodic(const Duration(seconds: 1), (_) {
      if (mounted) setState(() => _seconds++);
    });
  }

  @override
  void dispose() {
    _timer?.cancel();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final room = ref.watch(roomByIdProvider(widget.roomId));
    final peer = room?.peer;
    final id = peer?.id ?? widget.roomId;
    final name = peer?.username ?? room?.name ?? '통화';

    return Scaffold(
      backgroundColor: const Color(0xFF0A1530),
      body: SafeArea(
        child: Column(
          children: [
            const SizedBox(height: 20),
            const Text('음성통화',
              style: TextStyle(color: Colors.white60, fontSize: 11),
            ),
            const SizedBox(height: 36),
            // 아바타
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
                  color: Colors.white, fontSize: 36, fontWeight: FontWeight.w500,
                ),
              ),
            ),
            const SizedBox(height: 24),
            Text(name,
              style: const TextStyle(
                color: Colors.white, fontSize: 18, fontWeight: FontWeight.w500,
              ),
            ),
            if (peer?.tenantName != null) ...[
              const SizedBox(height: 4),
              Text(peer!.tenantName!,
                style: const TextStyle(color: Colors.white60, fontSize: 12),
              ),
            ],
            const SizedBox(height: 24),
            Text('통화 중 · ${AppDate.callDuration(_seconds)}',
              style: const TextStyle(color: Colors.white70, fontSize: 14),
            ),
            const Spacer(),
            // 컨트롤
            Padding(
              padding: const EdgeInsets.all(20),
              child: Row(
                mainAxisAlignment: MainAxisAlignment.spaceEvenly,
                children: [
                  _CallBtn(
                    icon: _muted ? Icons.mic_off : Icons.mic,
                    onTap: () => setState(() => _muted = !_muted),
                  ),
                  _CallBtn(
                    icon: _speakerOn ? Icons.volume_up : Icons.volume_down,
                    onTap: () => setState(() => _speakerOn = !_speakerOn),
                  ),
                  _CallBtn(
                    icon: Icons.videocam_outlined,
                    onTap: () {
                      context.pushReplacement('/call/video/${widget.roomId}');
                    },
                  ),
                  _CallBtn(
                    icon: Icons.call_end,
                    isEnd: true,
                    onTap: () {
                      // TODO: room.disconnect()
                      context.pop();
                    },
                  ),
                ],
              ),
            ),
          ],
        ),
      ),
    );
  }
}

class _CallBtn extends StatelessWidget {
  final IconData icon;
  final VoidCallback onTap;
  final bool isEnd;
  const _CallBtn({required this.icon, required this.onTap, this.isEnd = false});

  @override
  Widget build(BuildContext context) {
    return GestureDetector(
      onTap: onTap,
      child: Container(
        width: 56, height: 56,
        decoration: BoxDecoration(
          color: isEnd ? AppColors.danger : Colors.white.withValues(alpha: 0.15),
          shape: BoxShape.circle,
        ),
        child: Icon(icon, color: Colors.white, size: 22),
      ),
    );
  }
}
