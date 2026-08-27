// 경로: lib/widgets/filter_chips.dart
// 기능: 수평 스크롤 카테고리 필터 칩

import 'package:flutter/material.dart';
import '../theme/app_colors.dart';

class FilterChipsBar extends StatelessWidget {
  final List<({String key, String label, int? count})> items;
  final String activeKey;
  final ValueChanged<String> onSelect;

  const FilterChipsBar({
    super.key,
    required this.items,
    required this.activeKey,
    required this.onSelect,
  });

  @override
  Widget build(BuildContext context) {
    return Container(
      decoration: const BoxDecoration(
        color: Colors.white,
        border: Border(bottom: BorderSide(color: AppColors.border2, width: 0.5)),
      ),
      padding: const EdgeInsets.fromLTRB(12, 8, 12, 6),
      height: 40,
      child: ListView.separated(
        scrollDirection: Axis.horizontal,
        itemCount: items.length,
        separatorBuilder: (_, __) => const SizedBox(width: 6),
        itemBuilder: (_, i) {
          final it = items[i];
          final active = it.key == activeKey;
          return GestureDetector(
            onTap: () => onSelect(it.key),
            behavior: HitTestBehavior.opaque,
            child: Container(
              padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 4),
              decoration: BoxDecoration(
                color: active ? AppColors.primary : Colors.transparent,
                borderRadius: BorderRadius.circular(14),
              ),
              child: Row(
                mainAxisSize: MainAxisSize.min,
                children: [
                  Text(
                    it.label,
                    style: TextStyle(
                      fontSize: 12,
                      fontWeight: active ? FontWeight.w500 : FontWeight.normal,
                      color: active ? Colors.white : AppColors.text2,
                    ),
                  ),
                  if (it.count != null) ...[
                    const SizedBox(width: 4),
                    Text(
                      '${it.count}',
                      style: TextStyle(
                        fontSize: 10,
                        color: (active ? Colors.white : AppColors.text2).withValues(alpha: 0.7),
                      ),
                    ),
                  ],
                ],
              ),
            ),
          );
        },
      ),
    );
  }
}
