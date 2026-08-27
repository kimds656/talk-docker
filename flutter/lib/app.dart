// 경로: lib/app.dart
// 기능: MaterialApp + go_router + 인증 redirect
//   - Riverpod 의 ref.listen 은 build 안에서만 가능 → ref.listenManual 사용
//   - _AuthListenable 은 initState 에서 1회 생성, dispose 에서 해제

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import 'theme/app_theme.dart';
import 'theme/app_colors.dart';
import 'models/message.dart';
import 'providers/auth_provider.dart';
import 'providers/chat_provider.dart';
import 'features/auth/login_screen.dart';
import 'features/shell/main_shell.dart';
import 'features/chat/chat_room_screen.dart';
import 'features/chat/voice_call_screen.dart';
import 'features/chat/video_call_screen.dart';
import 'features/chat/forward_screen.dart';
import 'features/chat/user_picker_screen.dart';
import 'features/chat/public_channels_screen.dart';
import 'features/more/settings_screen.dart';
import 'features/more/notice_screen.dart';
import 'features/more/blocked_list_screen.dart';
import 'features/more/memo_screen.dart';
import 'features/more/profile_edit_screen.dart';
import 'features/note/note_compose_screen.dart';
import 'features/note/note_list_screen.dart';
import 'features/notifications/notifications_screen.dart';
import 'features/search/search_screen.dart';

class AssetTalkApp extends ConsumerStatefulWidget {
  const AssetTalkApp({super.key});

  @override
  ConsumerState<AssetTalkApp> createState() => _AssetTalkAppState();
}

class _AssetTalkAppState extends ConsumerState<AssetTalkApp> {
  late final _AuthListenable _authListenable;
  late final GoRouter _router;

  @override
  void initState() {
    super.initState();
    // build 외부에서 listen 하려면 listenManual 을 사용해야 함 → _AuthListenable 내부에서 처리
    _authListenable = _AuthListenable(ref);
    _router = _buildRouter();
  }

  @override
  void dispose() {
    _authListenable.dispose();
    _router.dispose();
    super.dispose();
  }

  GoRouter _buildRouter() {
    return GoRouter(
      initialLocation: '/',
      refreshListenable: _authListenable,
      redirect: (context, state) {
        final auth = ref.read(authProvider);
        final loc = state.matchedLocation;

        if (!auth.initialized) {
          return loc == '/' ? null : '/';
        }
        if (loc == '/') {
          return auth.isAuthenticated ? '/chats' : '/login';
        }
        if (!auth.isAuthenticated && loc != '/login') {
          return '/login';
        }
        if (auth.isAuthenticated && loc == '/login') {
          return '/chats';
        }
        return null;
      },
      routes: [
        GoRoute(path: '/', builder: (_, __) => const _SplashScreen()),
        GoRoute(path: '/login', builder: (_, __) => const LoginScreen()),
        ShellRoute(
          builder: (context, state, child) => MainShell(child: child),
          routes: [
            GoRoute(path: '/friends', builder: (_, __) => const SizedBox()),
            GoRoute(
              path: '/chats',
              builder: (_, __) {
                Future.microtask(() => ref.read(roomsProvider.notifier).loadRooms());
                return const SizedBox();
              },
            ),
            GoRoute(path: '/notes',   builder: (_, __) => const NoteListScreen()),
            GoRoute(path: '/more',    builder: (_, __) => const SizedBox()),
          ],
        ),
        GoRoute(
          path: '/chat/:roomId',
          builder: (_, state) => ChatRoomScreen(roomId: state.pathParameters['roomId']!),
        ),
        GoRoute(
          path: '/call/voice/:roomId',
          builder: (_, state) => VoiceCallScreen(roomId: state.pathParameters['roomId']!),
        ),
        GoRoute(
          path: '/call/video/:roomId',
          builder: (_, state) => VideoCallScreen(roomId: state.pathParameters['roomId']!),
        ),
        GoRoute(
          path: '/search/:mode',
          builder: (_, state) => SearchScreen(
            mode: switch (state.pathParameters['mode']) {
              'chats' => SearchMode.chats,
              'friends' => SearchMode.friends,
              _ => SearchMode.all,
            },
          ),
        ),
        GoRoute(
          path: '/forward',
          builder: (_, state) => ForwardScreen(message: state.extra as Message),
        ),
        GoRoute(
          path: '/new-chat/users/:mode',
          builder: (_, state) {
            final mode = switch (state.pathParameters['mode']) {
              'group'      => UserPickerMode.group,
              'addMembers' => UserPickerMode.addMembers,
              _            => UserPickerMode.single,
            };
            return UserPickerScreen(
              mode: mode,
              fromRoomId: state.uri.queryParameters['from'],
              targetRoomId: state.uri.queryParameters['roomId'],
            );
          },
        ),
        GoRoute(
          path: '/new-chat/public-channels',
          builder: (_, __) => const PublicChannelsScreen(),
        ),
        GoRoute(path: '/profile/edit', builder: (_, __) => const ProfileEditScreen()),
        GoRoute(path: '/settings', builder: (_, __) => const SettingsScreen()),
        GoRoute(path: '/notice',   builder: (_, __) => const NoticeScreen()),
        GoRoute(path: '/blocked',  builder: (_, __) => const BlockedListScreen()),
        GoRoute(path: '/memo',     builder: (_, __) => const MemoScreen()),
        GoRoute(path: '/note/compose', builder: (_, __) => const NoteComposeScreen()),
        GoRoute(path: '/notifications', builder: (_, __) => const NotificationsScreen()),
      ],
    );
  }

  @override
  Widget build(BuildContext context) {
    return MaterialApp.router(
      title: 'assetTalk',
      debugShowCheckedModeBanner: false,
      theme: AppTheme.light,
      darkTheme: AppTheme.dark,
      themeMode: ThemeMode.system,
      routerConfig: _router,
    );
  }
}

/// authProvider 변경 → go_router 재평가
///   ref.listen 은 build 안에서만 호출 가능하므로 listenManual 사용
///   ProviderSubscription 은 dispose 에서 close 해야 메모리 누수 방지
class _AuthListenable extends ChangeNotifier {
  _AuthListenable(WidgetRef ref) {
    _subscription = ref.listenManual<AuthState>(
      authProvider,
      (previous, next) {
        // 인증 상태 변화 (initialized / authenticated 변화) → 라우터 재평가
        notifyListeners();
      },
      fireImmediately: false,
    );
  }

  late final ProviderSubscription<AuthState> _subscription;

  @override
  void dispose() {
    _subscription.close();
    super.dispose();
  }
}

class _SplashScreen extends StatelessWidget {
  const _SplashScreen();

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      backgroundColor: Colors.white,
      body: Center(
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            Container(
              width: 64, height: 64,
              decoration: BoxDecoration(
                color: AppColors.primary,
                borderRadius: BorderRadius.circular(20),
              ),
              alignment: Alignment.center,
              child: const Icon(Icons.chat_bubble, color: Colors.white, size: 32),
            ),
            const SizedBox(height: 16),
            const Text('assetTalk',
              style: TextStyle(
                fontSize: 22, fontWeight: FontWeight.w600,
                color: AppColors.text1,
              ),
            ),
            const SizedBox(height: 24),
            const SizedBox(
              width: 22, height: 22,
              child: CircularProgressIndicator(
                strokeWidth: 2.5,
                color: AppColors.primary,
              ),
            ),
          ],
        ),
      ),
    );
  }
}
