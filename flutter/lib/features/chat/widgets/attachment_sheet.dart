// 경로: lib/features/chat/widgets/attachment_sheet.dart
// 기능: 채팅방 첨부 시트 — 2페이지 슬라이드 + 페이지 인디케이터
//   페이지 1 (기본): 사진/카메라/파일/위치/연락처/일정/쪽지/투표
//   페이지 2 (부가): 음성메모/동영상/예약전송/공지등록/이모티콘/링크/송금/명함

import 'package:flutter/material.dart';
import '../../../theme/app_colors.dart';

enum AttachmentAction {
  // 기본
  photo, camera, file, location, contact, schedule, note, poll,
  // 부가
  voiceMemo, videoRecord, scheduledSend, notice, emoji, link, transfer, businessCard,
}

class AttachmentSheet extends StatefulWidget {
  final ValueChanged<AttachmentAction> onAction;
  const AttachmentSheet({super.key, required this.onAction});

  @override
  State<AttachmentSheet> createState() => _AttachmentSheetState();
}

class _AttachmentSheetState extends State<AttachmentSheet> {
  final _pageController = PageController();
  int _page = 0;

  static const List<_Item> _page1 = [
    _Item(AttachmentAction.photo,    Icons.photo_outlined,         '사진/동영상'),
    _Item(AttachmentAction.camera,   Icons.camera_alt_outlined,    '카메라'),
    _Item(AttachmentAction.file,     Icons.attach_file_outlined,   '파일'),
    _Item(AttachmentAction.location, Icons.location_on_outlined,   '위치'),
    _Item(AttachmentAction.contact,  Icons.contact_page_outlined,  '연락처'),
    _Item(AttachmentAction.schedule, Icons.event_outlined,         '일정'),
    _Item(AttachmentAction.note,     Icons.note_alt_outlined,      '쪽지'),
    _Item(AttachmentAction.poll,     Icons.poll_outlined,          '투표'),
  ];

  static const List<_Item> _page2 = [
    _Item(AttachmentAction.voiceMemo,    Icons.mic_none_outlined,           '음성메모'),
    _Item(AttachmentAction.videoRecord,  Icons.videocam_outlined,           '동영상촬영'),
    _Item(AttachmentAction.scheduledSend, Icons.schedule_send_outlined,     '예약전송'),
    _Item(AttachmentAction.notice,       Icons.campaign_outlined,           '공지등록'),
    _Item(AttachmentAction.emoji,        Icons.emoji_emotions_outlined,     '이모티콘'),
    _Item(AttachmentAction.link,         Icons.link,                        '링크공유'),
    _Item(AttachmentAction.transfer,     Icons.account_balance_wallet_outlined, '송금'),
    _Item(AttachmentAction.businessCard, Icons.badge_outlined,              '명함'),
  ];

  @override
  void dispose() {
    _pageController.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    return Container(
      decoration: const BoxDecoration(
        color: Colors.white,
        borderRadius: BorderRadius.vertical(top: Radius.circular(18)),
      ),
      padding: EdgeInsets.only(
        top: 10, bottom: MediaQuery.of(context).padding.bottom + 14,
      ),
      child: Column(
        mainAxisSize: MainAxisSize.min,
        children: [
          // 핸들
          Container(
            width: 36, height: 4,
            decoration: BoxDecoration(
              color: AppColors.border1,
              borderRadius: BorderRadius.circular(2),
            ),
          ),
          const SizedBox(height: 14),

          // 2페이지 슬라이드
          SizedBox(
            height: 200,
            child: PageView(
              controller: _pageController,
              onPageChanged: (i) => setState(() => _page = i),
              children: [
                _buildGrid(_page1),
                _buildGrid(_page2),
              ],
            ),
          ),
          const SizedBox(height: 14),

          // 인디케이터
          Row(
            mainAxisAlignment: MainAxisAlignment.center,
            children: List.generate(2, (i) {
              final active = i == _page;
              return AnimatedContainer(
                duration: const Duration(milliseconds: 180),
                margin: const EdgeInsets.symmetric(horizontal: 3),
                width: active ? 16 : 6, height: 6,
                decoration: BoxDecoration(
                  color: active ? AppColors.primary : AppColors.border1,
                  borderRadius: BorderRadius.circular(3),
                ),
              );
            }),
          ),
        ],
      ),
    );
  }

  Widget _buildGrid(List<_Item> items) {
    return Padding(
      padding: const EdgeInsets.symmetric(horizontal: 8),
      child: GridView.count(
        physics: const NeverScrollableScrollPhysics(),
        crossAxisCount: 4,
        mainAxisSpacing: 8,
        crossAxisSpacing: 4,
        childAspectRatio: 0.9,
        children: items.map(
          (it) => _AttachOption(
            icon: it.icon,
            label: it.label,
            onTap: () {
              Navigator.pop(context);
              widget.onAction(it.action);
            },
          ),
        ).toList(),
      ),
    );
  }
}

class _Item {
  final AttachmentAction action;
  final IconData icon;
  final String label;
  const _Item(this.action, this.icon, this.label);
}

class _AttachOption extends StatelessWidget {
  final IconData icon;
  final String label;
  final VoidCallback onTap;

  const _AttachOption({required this.icon, required this.label, required this.onTap});

  @override
  Widget build(BuildContext context) {
    return InkWell(
      onTap: onTap,
      borderRadius: BorderRadius.circular(12),
      child: Column(
        mainAxisAlignment: MainAxisAlignment.center,
        mainAxisSize: MainAxisSize.min,
        children: [
          Container(
            width: 48, height: 48,
            decoration: BoxDecoration(
              color: AppColors.bgTertiary,
              borderRadius: BorderRadius.circular(12),
            ),
            child: Icon(icon, size: 22, color: AppColors.primary),
          ),
          const SizedBox(height: 6),
          Text(label,
            style: const TextStyle(fontSize: 11, color: AppColors.text2),
            maxLines: 1, overflow: TextOverflow.ellipsis,
          ),
        ],
      ),
    );
  }
}
