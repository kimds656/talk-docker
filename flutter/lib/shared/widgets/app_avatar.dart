// lib/shared/widgets/app_avatar.dart
// 공통 아바타 위젯 — 이니셜 + 카테고리 컬러 + 온라인 인디케이터.
// 카톡 스타일: 둥근 사각형 (border-radius ~25%).
// 그룹방은 사람 그룹 아이콘 표시.

import 'package:flutter/material.dart';

import '../../core/theme/app_colors.dart';

class AppAvatar extends StatelessWidget {
  const AppAvatar({
    super.key,
    required this.name,
    this.userId,
    this.imageUrl,
    this.size = 44,
    this.online = false,
    this.isGroup = false,
  });

  final String name;
  final String? userId;
  final String? imageUrl;
  final double size;
  final bool online;
  final bool isGroup;

  @override
  Widget build(BuildContext context) {
    final key = userId ?? name;
    final bg = AppColors.avatarColorFor(key);
    final fg = AppColors.avatarTextColorFor(key);
    final radius = size * 0.30; // 25~30% — 카톡 둥근 사각형 비율

    return Stack(
      clipBehavior: Clip.none,
      children: [
        Container(
          width: size,
          height: size,
          decoration: BoxDecoration(
            color: imageUrl == null ? bg : null,
            borderRadius: BorderRadius.circular(radius),
            image: imageUrl != null
                ? DecorationImage(
                    image: NetworkImage(imageUrl!),
                    fit: BoxFit.cover,
                  )
                : null,
          ),
          alignment: Alignment.center,
          child: imageUrl != null
              ? null
              : isGroup
                  ? Icon(
                      Icons.groups_rounded,
                      color: fg,
                      size: size * 0.55,
                    )
                  : Text(
                      _initial(name),
                      style: TextStyle(
                        color: fg,
                        fontSize: size * 0.40,
                        fontWeight: FontWeight.w600,
                        letterSpacing: -0.3,
                      ),
                    ),
        ),
        if (online)
          Positioned(
            right: -2,
            bottom: -2,
            child: Container(
              width: size * 0.26,
              height: size * 0.26,
              decoration: BoxDecoration(
                color: AppColors.success,
                shape: BoxShape.circle,
                border: Border.all(
                  color: Colors.white,
                  width: 2,
                ),
              ),
            ),
          ),
      ],
    );
  }

  String _initial(String name) {
    if (name.isEmpty) return '?';
    // "김득수/그룹방" 같은 경우 "/" 앞 문자만
    final first = name.characters.first;
    return first;
  }
}
