// 경로: lib/features/shell/main_shell.dart
// 기능: 4탭 BottomNavigation + IndexedStack (각 탭 상태 보존)

import 'package:flutter/material.dart';
import 'package:go_router/go_router.dart';

import '../../theme/app_colors.dart';
import '../../theme/app_text.dart';
import '../friends/friends_screen.dart';
import '../chat/chat_list_screen.dart';
import '../note/note_list_screen.dart';
import '../more/more_screen.dart';

class MainShell extends StatefulWidget {
  final Widget child;
  const MainShell({super.key, required this.child});

  @override
  State<MainShell> createState() => _MainShellState();
}

class _MainShellState extends State<MainShell> {
  int _index = 1; // 채팅 탭이 기본

  static const _tabs = [
    _TabConfig('friends', '친구',  Icons.people_outline,        Icons.people),
    _TabConfig('chats',   '채팅',  Icons.chat_bubble_outline,   Icons.chat_bubble),
    _TabConfig('notes',   '쪽지',  Icons.mail_outline,          Icons.mail),
    _TabConfig('more',    '더보기', Icons.menu_open_outlined,    Icons.menu_open),
  ];

  static const _routes = ['/friends', '/chats', '/notes', '/more'];

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    final state = GoRouterState.of(context);
    final loc = state.matchedLocation;
    final newIdx = _routes.indexWhere((r) => loc.startsWith(r));
    if (newIdx >= 0 && newIdx != _index) {
      _index = newIdx;
    }
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      body: SafeArea(
        bottom: false,
        child: IndexedStack(
          index: _index,
          children: const [
            FriendsScreen(),
            ChatListScreen(),
            NoteListScreen(),
            MoreScreen(),
          ],
        ),
      ),
      bottomNavigationBar: _buildTabBar(context),
    );
  }

  Widget _buildTabBar(BuildContext ctx) {
    return Container(
      decoration: const BoxDecoration(
        color: Colors.white,
        border: Border(top: BorderSide(color: AppColors.border2, width: 0.5)),
      ),
      padding: EdgeInsets.only(bottom: MediaQuery.of(ctx).padding.bottom),
      child: SizedBox(
        height: 56,
        child: Row(
          children: List.generate(_tabs.length, (i) {
            final t = _tabs[i];
            final active = i == _index;
            // mock 배지값 (실제는 provider에서 가져옴)
            final badge = i == 1 ? 5 : (i == 2 ? 2 : 0);
            return Expanded(
              child: GestureDetector(
                behavior: HitTestBehavior.opaque,
                onTap: () {
                  setState(() => _index = i);
                  ctx.go(_routes[i]);
                },
                child: Stack(
                  alignment: Alignment.center,
                  children: [
                    Column(
                      mainAxisAlignment: MainAxisAlignment.center,
                      children: [
                        Icon(
                          active ? t.activeIcon : t.icon,
                          size: 22,
                          color: active ? AppColors.text1 : AppColors.text3,
                        ),
                        const SizedBox(height: 2),
                        Text(t.label, style: active ? AppText.tabbarLabelActive : AppText.tabbarLabel,
                          textAlign: TextAlign.center,
                          // override color
                        ),
                      ],
                    ),
                    if (badge > 0)
                      Positioned(
                        top: 6, left: MediaQuery.of(ctx).size.width / _tabs.length / 2 + 6,
                        child: Container(
                          constraints: const BoxConstraints(minWidth: 16, minHeight: 16),
                          padding: const EdgeInsets.symmetric(horizontal: 4),
                          decoration: BoxDecoration(
                            color: AppColors.danger,
                            borderRadius: BorderRadius.circular(8),
                            border: Border.all(color: Colors.white, width: 1.5),
                          ),
                          alignment: Alignment.center,
                          child: Text(
                            badge > 99 ? '99+' : '$badge',
                            style: const TextStyle(
                              color: Colors.white, fontSize: 9, fontWeight: FontWeight.w500,
                            ),
                          ),
                        ),
                      ),
                  ],
                ),
              ),
            );
          }),
        ),
      ),
    );
  }
}

class _TabConfig {
  final String key;
  final String label;
  final IconData icon;
  final IconData activeIcon;
  const _TabConfig(this.key, this.label, this.icon, this.activeIcon);
}
