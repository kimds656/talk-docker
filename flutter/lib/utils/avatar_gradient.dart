// 경로: lib/utils/avatar_gradient.dart
// 기능: 사용자 ID로부터 안정적인 아바타 그라디언트 선택

import 'package:flutter/material.dart';

const List<List<Color>> _gradients = [
  [Color(0xFF3D6ECC), Color(0xFF1A4A8A)],  // 파랑
  [Color(0xFFC06030), Color(0xFF993C1D)],  // 주황
  [Color(0xFF5A7A9A), Color(0xFF2C4A6A)],  // 슬레이트
  [Color(0xFF0F6E56), Color(0xFF06483A)],  // 청록
  [Color(0xFF7A4AAA), Color(0xFF4D2C70)],  // 보라
  [Color(0xFF1A6A9A), Color(0xFF0E4A70)],  // 시안
];

LinearGradient avatarGradientFor(String id) {
  if (id.isEmpty) {
    return LinearGradient(
      begin: Alignment.topLeft, end: Alignment.bottomRight,
      colors: _gradients.first,
    );
  }
  final n = id.codeUnitAt(0) + id.codeUnitAt(id.length - 1);
  return LinearGradient(
    begin: Alignment.topLeft, end: Alignment.bottomRight,
    colors: _gradients[n % _gradients.length],
  );
}

String initialOf(String name) =>
    name.isEmpty ? '?' : name.characters.first.toUpperCase();
