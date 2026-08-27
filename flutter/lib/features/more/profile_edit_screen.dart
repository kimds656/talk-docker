// 경로: lib/features/more/profile_edit_screen.dart
// 기능: 내 프로필 편집
//   - 프로필 이미지 변경 (image_picker — 현재는 mock 그라디언트 컬러 선택)
//   - 이름 / 상태 이모지 / 상태 메시지
//   - 저장 시 AuthNotifier.updateProfile / updateAvatar 호출
//   - 변경된 프로필 이미지는 Avatar 위젯이 base64 를 읽어 모든 화면에 즉시 반영

import 'dart:convert';
import 'dart:typed_data';
import 'dart:ui' as ui;
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../theme/app_colors.dart';
import '../../theme/app_text.dart';
import '../../providers/auth_provider.dart';
import '../../utils/avatar_gradient.dart';
import '../../widgets/avatar.dart';

class ProfileEditScreen extends ConsumerStatefulWidget {
  const ProfileEditScreen({super.key});

  @override
  ConsumerState<ProfileEditScreen> createState() => _ProfileEditScreenState();
}

class _ProfileEditScreenState extends ConsumerState<ProfileEditScreen> {
  late final TextEditingController _nameCtrl;
  late final TextEditingController _statusCtrl;
  String _statusEmoji = '';
  String? _newAvatarBase64;
  bool _avatarRemoved = false;

  static const _statusEmojis = ['😊','💪','📚','🎉','😎','💻','☕','🚀','🌱','🔥'];

  @override
  void initState() {
    super.initState();
    final u = ref.read(authProvider).user;
    _nameCtrl = TextEditingController(text: u?.username ?? '');
    _statusCtrl = TextEditingController(text: u?.statusMessage ?? '');
    _statusEmoji = u?.statusEmoji ?? '';
  }

  @override
  void dispose() {
    _nameCtrl.dispose();
    _statusCtrl.dispose();
    super.dispose();
  }

  // 실제 구현: image_picker.pickImage 후 base64 인코딩
  // 현재는 mock — 미리 정의된 그라디언트 색상으로 PNG 생성
  Future<void> _pickImageMock() async {
    await showModalBottomSheet(
      context: context,
      backgroundColor: Colors.transparent,
      builder: (_) => Container(
        decoration: const BoxDecoration(
          color: Colors.white,
          borderRadius: BorderRadius.vertical(top: Radius.circular(18)),
        ),
        padding: EdgeInsets.only(
          top: 12, bottom: MediaQuery.of(context).padding.bottom + 16,
        ),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            Container(
              width: 36, height: 4,
              decoration: BoxDecoration(
                color: AppColors.border1, borderRadius: BorderRadius.circular(2),
              ),
            ),
            const SizedBox(height: 14),
            ListTile(
              leading: const Icon(Icons.photo_library_outlined, color: AppColors.primary),
              title: const Text('갤러리에서 선택', style: TextStyle(fontSize: 14)),
              onTap: () async {
                Navigator.pop(context);
                // TODO: image_picker.pickImage(source: ImageSource.gallery)
                final png = await _generateColorPng(
                  Color(0xFF3D6ECC + (DateTime.now().millisecondsSinceEpoch % 4) * 0x10),
                );
                setState(() {
                  _newAvatarBase64 = base64Encode(png);
                  _avatarRemoved = false;
                });
              },
            ),
            ListTile(
              leading: const Icon(Icons.camera_alt_outlined, color: AppColors.primary),
              title: const Text('카메라로 촬영', style: TextStyle(fontSize: 14)),
              onTap: () {
                Navigator.pop(context);
                ScaffoldMessenger.of(context).showSnackBar(
                  const SnackBar(
                    content: Text('카메라 — 실제 구현 시 image_picker 연결', style: TextStyle(fontSize: 13)),
                    behavior: SnackBarBehavior.floating,
                    duration: Duration(seconds: 2),
                  ),
                );
              },
            ),
            if (ref.read(authProvider).user?.avatarBase64 != null || _newAvatarBase64 != null)
              ListTile(
                leading: const Icon(Icons.delete_outline, color: AppColors.danger),
                title: const Text('기본 이미지로 변경', style: TextStyle(fontSize: 14, color: AppColors.danger)),
                onTap: () {
                  Navigator.pop(context);
                  setState(() {
                    _newAvatarBase64 = null;
                    _avatarRemoved = true;
                  });
                },
              ),
          ],
        ),
      ),
    );
  }

  /// mock — 단색 PNG 바이트 생성 (200x200)
  Future<Uint8List> _generateColorPng(Color color) async {
    final recorder = ui.PictureRecorder();
    final canvas = Canvas(recorder);
    final paint = Paint()..color = color;
    canvas.drawRect(const Rect.fromLTWH(0, 0, 200, 200), paint);
    final picture = recorder.endRecording();
    final image = await picture.toImage(200, 200);
    final data = await image.toByteData(format: ui.ImageByteFormat.png);
    return data!.buffer.asUint8List();
  }

  void _save() {
    final notifier = ref.read(authProvider.notifier);
    notifier.updateProfile(
      username: _nameCtrl.text.trim().isEmpty ? null : _nameCtrl.text.trim(),
      statusEmoji: _statusEmoji,
      statusMessage: _statusCtrl.text.trim(),
    );
    if (_avatarRemoved) {
      notifier.clearAvatar();
    } else if (_newAvatarBase64 != null) {
      notifier.updateAvatar(_newAvatarBase64!);
    }
    if (mounted) {
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(
          content: Text('프로필이 저장되었습니다', style: TextStyle(fontSize: 13)),
          behavior: SnackBarBehavior.floating,
          duration: Duration(seconds: 2),
        ),
      );
      context.pop();
    }
  }

  @override
  Widget build(BuildContext context) {
    final user = ref.watch(authProvider).user;
    if (user == null) return const Scaffold(body: SizedBox.shrink());

    final effectiveAvatar = _avatarRemoved
      ? null
      : (_newAvatarBase64 ?? user.avatarBase64);

    return Scaffold(
      backgroundColor: Colors.white,
      appBar: AppBar(
        leading: IconButton(
          icon: const Icon(Icons.close, size: 22),
          onPressed: () => context.pop(),
        ),
        title: const Text('프로필 편집', style: AppText.headerTitle),
        actions: [
          TextButton(
            onPressed: _save,
            child: const Text('저장',
              style: TextStyle(color: AppColors.primary, fontSize: 14, fontWeight: FontWeight.w500),
            ),
          ),
        ],
      ),
      body: ListView(
        padding: const EdgeInsets.symmetric(vertical: 16),
        children: [
          // ── 큰 프로필 이미지 ──
          Center(
            child: Stack(
              children: [
                Container(
                  width: 110, height: 110,
                  decoration: BoxDecoration(
                    gradient: effectiveAvatar == null ? avatarGradientFor(user.id) : null,
                    borderRadius: BorderRadius.circular(36),
                  ),
                  clipBehavior: Clip.antiAlias,
                  alignment: Alignment.center,
                  child: effectiveAvatar != null
                    ? Image.memory(
                        base64Decode(
                          effectiveAvatar.contains(',')
                            ? effectiveAvatar.split(',').last
                            : effectiveAvatar,
                        ),
                        width: 110, height: 110, fit: BoxFit.cover,
                      )
                    : Text(
                        initialOf(user.username),
                        style: const TextStyle(
                          color: Colors.white, fontSize: 38, fontWeight: FontWeight.w500,
                        ),
                      ),
                ),
                Positioned(
                  right: 0, bottom: 0,
                  child: GestureDetector(
                    onTap: _pickImageMock,
                    child: Container(
                      width: 32, height: 32,
                      decoration: BoxDecoration(
                        color: AppColors.primary,
                        shape: BoxShape.circle,
                        border: Border.all(color: Colors.white, width: 2.5),
                      ),
                      child: const Icon(Icons.camera_alt, color: Colors.white, size: 14),
                    ),
                  ),
                ),
              ],
            ),
          ),
          const SizedBox(height: 28),

          // ── 이름 ──
          _Section(
            label: '이름',
            child: TextField(
              controller: _nameCtrl,
              decoration: const InputDecoration(
                hintText: '이름 입력',
                border: UnderlineInputBorder(borderSide: BorderSide(color: AppColors.border1)),
                focusedBorder: UnderlineInputBorder(borderSide: BorderSide(color: AppColors.primary, width: 1.5)),
                isDense: true,
              ),
              style: const TextStyle(fontSize: 14, color: AppColors.text1),
            ),
          ),
          const SizedBox(height: 20),

          // ── 상태 이모지 ──
          _Section(
            label: '상태 이모지',
            child: SizedBox(
              height: 44,
              child: ListView(
                scrollDirection: Axis.horizontal,
                children: [
                  _emojiChip(''),
                  for (final e in _statusEmojis) _emojiChip(e),
                ],
              ),
            ),
          ),
          const SizedBox(height: 12),

          // ── 상태 메시지 ──
          _Section(
            label: '상태 메시지',
            child: TextField(
              controller: _statusCtrl,
              maxLength: 30,
              decoration: const InputDecoration(
                hintText: '오늘은 어떠신가요?',
                border: UnderlineInputBorder(borderSide: BorderSide(color: AppColors.border1)),
                focusedBorder: UnderlineInputBorder(borderSide: BorderSide(color: AppColors.primary, width: 1.5)),
                isDense: true,
                counterText: '',
              ),
              style: const TextStyle(fontSize: 13, color: AppColors.text1),
            ),
          ),
          const SizedBox(height: 20),

          // ── 미리보기 ──
          Container(
            margin: const EdgeInsets.symmetric(horizontal: 16),
            padding: const EdgeInsets.all(12),
            decoration: BoxDecoration(
              color: AppColors.bgTertiary,
              borderRadius: BorderRadius.circular(10),
            ),
            child: Row(
              children: [
                Avatar(
                  userId: user.id,
                  name: _nameCtrl.text.isEmpty ? user.username : _nameCtrl.text,
                  avatarBase64: effectiveAvatar,
                  statusEmoji: _statusEmoji,
                  size: 40,
                ),
                const SizedBox(width: 10),
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(_nameCtrl.text.isEmpty ? user.username : _nameCtrl.text,
                        style: AppText.itemTitle,
                      ),
                      const SizedBox(height: 2),
                      Text(
                        _statusCtrl.text.isEmpty ? '상태 메시지 미리보기' : '$_statusEmoji ${_statusCtrl.text}'.trim(),
                        style: AppText.itemSub,
                      ),
                    ],
                  ),
                ),
              ],
            ),
          ),
          const SizedBox(height: 24),
        ],
      ),
    );
  }

  Widget _emojiChip(String emoji) {
    final selected = emoji == _statusEmoji;
    return Padding(
      padding: const EdgeInsets.only(right: 6),
      child: GestureDetector(
        onTap: () => setState(() => _statusEmoji = emoji),
        child: Container(
          width: 38, height: 38,
          decoration: BoxDecoration(
            color: selected ? AppColors.primary.withValues(alpha: 0.1) : AppColors.bgTertiary,
            borderRadius: BorderRadius.circular(19),
            border: Border.all(
              color: selected ? AppColors.primary : Colors.transparent, width: 1.5,
            ),
          ),
          alignment: Alignment.center,
          child: emoji.isEmpty
            ? const Icon(Icons.do_disturb_alt_outlined, size: 16, color: AppColors.text3)
            : Text(emoji, style: const TextStyle(fontSize: 18)),
        ),
      ),
    );
  }
}

class _Section extends StatelessWidget {
  final String label;
  final Widget child;
  const _Section({required this.label, required this.child});

  @override
  Widget build(BuildContext context) {
    return Padding(
      padding: const EdgeInsets.symmetric(horizontal: 16),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(label,
            style: const TextStyle(
              fontSize: 11, fontWeight: FontWeight.w500,
              color: AppColors.text2, letterSpacing: 0.3,
            ),
          ),
          const SizedBox(height: 6),
          child,
        ],
      ),
    );
  }
}
