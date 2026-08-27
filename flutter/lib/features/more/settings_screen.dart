// 경로: lib/features/more/settings_screen.dart
// 기능: 환경설정 — 프로필/보안/알림/화면/채팅 섹션

import 'package:flutter/material.dart';
import 'package:go_router/go_router.dart';
import '../../theme/app_colors.dart';
import '../../theme/app_text.dart';

class SettingsScreen extends StatefulWidget {
  const SettingsScreen({super.key});

  @override
  State<SettingsScreen> createState() => _SettingsScreenState();
}

class _SettingsScreenState extends State<SettingsScreen> {
  // 알림
  bool _notifyAll = true;
  bool _notifyChat = true;
  bool _notifyNote = true;
  bool _notifyMention = true;

  // 화면
  bool _darkMode = false;
  String _fontSize = 'medium';

  // 채팅
  bool _enterToSend = false;
  bool _previewLink = true;
  bool _autoDownload = true;

  // 보안
  bool _bioLock = false;

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      backgroundColor: AppColors.bgSecondary,
      appBar: AppBar(
        leading: IconButton(
          icon: const Icon(Icons.arrow_back_ios_new, size: 20),
          onPressed: () => context.pop(),
        ),
        title: const Text('환경설정', style: AppText.headerTitle),
      ),
      body: ListView(
        padding: const EdgeInsets.only(bottom: 24),
        children: [
          // ── 프로필 ──
          const _SectionHeader('프로필'),
          _Group([
            _NavRow(label: '내 프로필 편집', onTap: () {}),
            _NavRow(label: '상태 메시지', sub: '오늘도 화이팅', onTap: () {}),
          ]),

          // ── 보안 ──
          const _SectionHeader('보안'),
          _Group([
            _SwitchRow(
              label: '생체인증 잠금', sub: 'Face ID / 지문',
              value: _bioLock, onChanged: (v) => setState(() => _bioLock = v),
            ),
            _NavRow(label: '비밀번호 변경', onTap: () {}),
            _NavRow(label: '로그인 기기 관리', sub: '3개 기기', onTap: () {}),
          ]),

          // ── 알림 ──
          const _SectionHeader('알림'),
          _Group([
            _SwitchRow(
              label: '전체 알림', value: _notifyAll,
              onChanged: (v) => setState(() => _notifyAll = v),
            ),
            _SwitchRow(
              label: '채팅 메시지', value: _notifyChat && _notifyAll,
              onChanged: _notifyAll ? (v) => setState(() => _notifyChat = v) : null,
            ),
            _SwitchRow(
              label: '쪽지', value: _notifyNote && _notifyAll,
              onChanged: _notifyAll ? (v) => setState(() => _notifyNote = v) : null,
            ),
            _SwitchRow(
              label: '@ 멘션', value: _notifyMention && _notifyAll,
              onChanged: _notifyAll ? (v) => setState(() => _notifyMention = v) : null,
            ),
            _NavRow(
              label: '방해 금지 시간',
              sub: '22:00 ~ 07:00', onTap: () {},
            ),
          ]),

          // ── 화면 ──
          const _SectionHeader('화면'),
          _Group([
            _SwitchRow(
              label: '다크 모드', value: _darkMode,
              onChanged: (v) => setState(() => _darkMode = v),
            ),
            _NavRow(
              label: '글자 크기',
              sub: switch (_fontSize) {
                'small' => '작게', 'large' => '크게', _ => '보통',
              },
              onTap: () => _showFontPicker(),
            ),
          ]),

          // ── 채팅 ──
          const _SectionHeader('채팅'),
          _Group([
            _SwitchRow(
              label: '엔터키로 전송', value: _enterToSend,
              onChanged: (v) => setState(() => _enterToSend = v),
            ),
            _SwitchRow(
              label: '링크 미리보기', value: _previewLink,
              onChanged: (v) => setState(() => _previewLink = v),
            ),
            _SwitchRow(
              label: '미디어 자동 다운로드', sub: 'Wi-Fi 연결 시',
              value: _autoDownload, onChanged: (v) => setState(() => _autoDownload = v),
            ),
            _NavRow(label: '채팅 백업', onTap: () {}),
          ]),

          // ── 계정 ──
          const _SectionHeader('계정'),
          _Group([
            _NavRow(label: '이용약관', onTap: () {}),
            _NavRow(label: '개인정보 처리방침', onTap: () {}),
            _NavRow(label: '오픈소스 라이선스', onTap: () {}),
            _NavRow(label: '계정 탈퇴', danger: true, onTap: () {}),
          ]),
        ],
      ),
    );
  }

  void _showFontPicker() {
    showModalBottomSheet(
      context: context,
      builder: (_) => SafeArea(
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            const ListTile(title: Text('글자 크기', style: TextStyle(fontWeight: FontWeight.w500))),
            for (final v in ['small', 'medium', 'large'])
              RadioListTile<String>(
                value: v, groupValue: _fontSize,
                title: Text(
                  switch (v) {
                    'small' => '작게',
                    'large' => '크게',
                    _ => '보통',
                  },
                ),
                activeColor: AppColors.primary,
                onChanged: (val) {
                  setState(() => _fontSize = val!);
                  Navigator.pop(context);
                },
              ),
          ],
        ),
      ),
    );
  }
}

class _SectionHeader extends StatelessWidget {
  final String label;
  const _SectionHeader(this.label);

  @override
  Widget build(BuildContext context) => Padding(
    padding: const EdgeInsets.fromLTRB(16, 18, 16, 6),
    child: Text(label,
      style: const TextStyle(
        fontSize: 11, color: AppColors.text3,
        fontWeight: FontWeight.w500, letterSpacing: 0.4,
      ),
    ),
  );
}

class _Group extends StatelessWidget {
  final List<Widget> children;
  const _Group(this.children);

  @override
  Widget build(BuildContext context) => Container(
    color: Colors.white,
    child: Column(
      children: [
        for (int i = 0; i < children.length; i++) ...[
          children[i],
          if (i < children.length - 1)
            const Divider(
              height: 0.5, thickness: 0.5,
              color: AppColors.divider, indent: 16, endIndent: 16,
            ),
        ],
      ],
    ),
  );
}

class _NavRow extends StatelessWidget {
  final String label;
  final String? sub;
  final bool danger;
  final VoidCallback onTap;

  const _NavRow({
    required this.label, required this.onTap,
    this.sub, this.danger = false,
  });

  @override
  Widget build(BuildContext context) => InkWell(
    onTap: onTap,
    child: Padding(
      padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 13),
      child: Row(
        children: [
          Expanded(
            child: Text(
              label,
              style: TextStyle(
                fontSize: 14,
                color: danger ? AppColors.danger : AppColors.text1,
              ),
            ),
          ),
          if (sub != null) Padding(
            padding: const EdgeInsets.only(right: 4),
            child: Text(
              sub!,
              style: const TextStyle(fontSize: 12, color: AppColors.text3),
            ),
          ),
          const Icon(Icons.chevron_right, size: 18, color: AppColors.text3),
        ],
      ),
    ),
  );
}

class _SwitchRow extends StatelessWidget {
  final String label;
  final String? sub;
  final bool value;
  final ValueChanged<bool>? onChanged;

  const _SwitchRow({
    required this.label, required this.value, required this.onChanged, this.sub,
  });

  @override
  Widget build(BuildContext context) => InkWell(
    onTap: onChanged == null ? null : () => onChanged!(!value),
    child: Padding(
      padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 8),
      child: Row(
        children: [
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(label,
                  style: TextStyle(
                    fontSize: 14,
                    color: onChanged == null ? AppColors.text3 : AppColors.text1,
                  ),
                ),
                if (sub != null) ...[
                  const SizedBox(height: 2),
                  Text(sub!,
                    style: const TextStyle(fontSize: 11, color: AppColors.text3),
                  ),
                ],
              ],
            ),
          ),
          Switch.adaptive(
            value: value, onChanged: onChanged,
            activeColor: AppColors.primary,
          ),
        ],
      ),
    ),
  );
}
