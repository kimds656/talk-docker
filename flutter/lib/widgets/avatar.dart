// 경로: lib/widgets/avatar.dart
// 기능: 카톡식 둥근사각형 아바타
//   - avatarBase64 가 있으면 이미지 표시 (환경설정의 프로필 이미지 동기화)
//   - 없으면 그라디언트 + 이니셜 fallback

import 'dart:convert';
import 'dart:typed_data';
import 'package:flutter/material.dart';
import '../utils/avatar_gradient.dart';
import '../theme/app_colors.dart';

class Avatar extends StatelessWidget {
  final String userId;
  final String name;
  final double size;
  final bool online;
  final bool isGroup;
  final String? statusEmoji;
  final String? avatarBase64;

  const Avatar({
    super.key,
    required this.userId,
    required this.name,
    this.size = 44,
    this.online = false,
    this.isGroup = false,
    this.statusEmoji,
    this.avatarBase64,
  });

  /// "data:image/png;base64,..." 또는 raw base64 모두 처리
  Uint8List? _decodeAvatar() {
    final raw = avatarBase64;
    if (raw == null || raw.isEmpty) return null;
    final cleaned = raw.contains(',') ? raw.split(',').last : raw;
    try {
      return base64Decode(cleaned);
    } catch (_) {
      return null;
    }
  }

  @override
  Widget build(BuildContext context) {
    final radius = size * 0.32;
    final bytes = _decodeAvatar();

    return SizedBox(
      width: size + 4, height: size + 4,
      child: Stack(
        clipBehavior: Clip.none,
        children: [
          Container(
            width: size, height: size,
            margin: const EdgeInsets.all(2),
            decoration: BoxDecoration(
              gradient: (bytes == null && !isGroup) ? avatarGradientFor(userId) : null,
              color: (bytes == null && isGroup) ? AppColors.bgTertiary : null,
              borderRadius: BorderRadius.circular(radius),
            ),
            clipBehavior: Clip.antiAlias,
            alignment: Alignment.center,
            child: bytes != null
              ? Image.memory(bytes, fit: BoxFit.cover, gaplessPlayback: true,
                  errorBuilder: (_, __, ___) => _fallback(),
                )
              : _fallback(),
          ),
          if (online)
            Positioned(
              right: 0, bottom: 0,
              child: Container(
                width: 12, height: 12,
                decoration: BoxDecoration(
                  color: AppColors.success,
                  shape: BoxShape.circle,
                  border: Border.all(color: Colors.white, width: 2),
                ),
              ),
            ),
          if (statusEmoji != null && statusEmoji!.isNotEmpty)
            Positioned(
              right: -3, bottom: -3,
              child: Container(
                width: 20, height: 20,
                decoration: BoxDecoration(
                  color: Colors.white,
                  shape: BoxShape.circle,
                  border: Border.all(color: AppColors.text1, width: 1.5),
                ),
                alignment: Alignment.center,
                child: Text(statusEmoji!, style: const TextStyle(fontSize: 11)),
              ),
            ),
        ],
      ),
    );
  }

  Widget _fallback() => isGroup
    ? Icon(Icons.groups_rounded, size: size * 0.5, color: AppColors.primary)
    : Text(
        initialOf(name),
        style: TextStyle(
          color: Colors.white,
          fontSize: size * 0.34,
          fontWeight: FontWeight.w500,
        ),
      );
}
