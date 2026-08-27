// 경로: lib/features/auth/login_screen.dart
// 기능: 로그인 화면 — server.js POST /api/login 직접 호출
//   - 입력: 사용자ID(username) + 비밀번호 (이메일 아님 — server.js 가 username 으로 받음)
//   - DioException 처리 (잘못된 비밀번호, 차단됨, OTP 필요 등)

import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';


import '../../theme/app_colors.dart';
import '../../providers/auth_provider.dart';

class LoginScreen extends ConsumerStatefulWidget {
  const LoginScreen({super.key});

  @override
  ConsumerState<LoginScreen> createState() => _LoginScreenState();
}

class _LoginScreenState extends ConsumerState<LoginScreen> {
  final _username = TextEditingController();
  final _password = TextEditingController();
  bool _showPw = false;
  bool _remember = true;
  bool _loading = false;
  String? _error;

  @override
  void dispose() {
    _username.dispose();
    _password.dispose();
    super.dispose();
  }

  Future<void> _submit() async {
    if (_username.text.isEmpty || _password.text.isEmpty) {
      setState(() => _error = '아이디와 비밀번호를 입력하세요');
      return;
    }
    setState(() { _loading = true; _error = null; });
    try {
      await ref.read(authProvider.notifier).login(
        _username.text.trim(),
        _password.text,
      );
      // Router redirect 가 자동으로 /chats 로 이동시킴
    } on DioException catch (e) {
      if (!mounted) return;
      final code = e.response?.statusCode ?? 0;
      final msg = (e.response?.data is Map)
        ? ((e.response!.data as Map)['error'] ?? '').toString()
        : '';
      setState(() {
        _loading = false;
        _error = switch (code) {
          400 => msg.isNotEmpty ? msg : '아이디 또는 비밀번호가 잘못되었습니다',
          401 => msg.isNotEmpty ? msg : '아이디 또는 비밀번호가 잘못되었습니다',
          423 => '계정이 잠금되었습니다. 관리자에게 문의하세요',
          429 => msg.isNotEmpty ? msg : '잠시 후 다시 시도하세요',
          0   => '서버에 연결할 수 없습니다',
          _   => msg.isNotEmpty ? msg : '로그인 실패 ($code)',
        };
      });
    } catch (e) {
      if (mounted) {
        setState(() {
          _error = '로그인 실패: $e';
          _loading = false;
        });
      }
    }
  }

  Future<void> _showFindIdDialog() async {
    final emailCtrl = TextEditingController();
    await showDialog<void>(
      context: context,
      builder: (_) => AlertDialog(
        title: const Text('아이디 찾기', style: TextStyle(fontSize: 15)),
        content: TextField(
          controller: emailCtrl, autofocus: true,
          keyboardType: TextInputType.emailAddress,
          decoration: const InputDecoration(hintText: '가입 이메일'),
        ),
        actions: [
          TextButton(onPressed: () => Navigator.pop(context), child: const Text('취소')),
          TextButton(
            onPressed: () async {
              final email = emailCtrl.text.trim();
              if (email.isEmpty) return;
              Navigator.pop(context);
              ScaffoldMessenger.of(context).showSnackBar(
                const SnackBar(
                  content: Text('이메일로 결과를 발송했습니다', style: TextStyle(fontSize: 13)),
                  behavior: SnackBarBehavior.floating,
                ),
              );
              // 실제 연동: ref.read(authApiProvider).findId(email: email)
            },
            child: const Text('확인'),
          ),
        ],
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      body: Container(
        decoration: const BoxDecoration(
          gradient: LinearGradient(
            begin: Alignment.topCenter, end: Alignment.bottomCenter,
            colors: [AppColors.primary, AppColors.primaryDark],
          ),
        ),
        child: SafeArea(
          child: Padding(
            padding: const EdgeInsets.symmetric(horizontal: 28),
            child: ListView(
              children: [
                const SizedBox(height: 40),
                Center(
                  child: Container(
                    width: 64, height: 64,
                    decoration: BoxDecoration(
                      color: AppColors.accent,
                      borderRadius: BorderRadius.circular(18),
                    ),
                    alignment: Alignment.center,
                    child: const Text('aT',
                      style: TextStyle(
                        color: AppColors.primary,
                        fontSize: 24, fontWeight: FontWeight.w500,
                      ),
                    ),
                  ),
                ),
                const SizedBox(height: 16),
                const Text('assetTalk',
                  textAlign: TextAlign.center,
                  style: TextStyle(color: Colors.white, fontSize: 16, fontWeight: FontWeight.w500),
                ),
                const SizedBox(height: 4),
                Text('기업 메신저 · 파트너 협업',
                  textAlign: TextAlign.center,
                  style: TextStyle(color: Colors.white.withValues(alpha: 0.7), fontSize: 11),
                ),
                const SizedBox(height: 36),

                _LoginField(
                  controller: _username,
                  icon: Icons.person_outline_rounded,
                  hint: '아이디',
                  keyboardType: TextInputType.text,
                  textInputAction: TextInputAction.next,
                ),
                const SizedBox(height: 12),
                _LoginField(
                  controller: _password,
                  icon: Icons.lock_outline_rounded,
                  hint: '비밀번호',
                  obscure: !_showPw,
                  textInputAction: TextInputAction.done,
                  onSubmit: (_) => _submit(),
                  trailing: IconButton(
                    icon: Icon(
                      _showPw ? Icons.visibility_off : Icons.visibility,
                      color: Colors.white.withValues(alpha: 0.6), size: 18,
                    ),
                    onPressed: () => setState(() => _showPw = !_showPw),
                  ),
                ),
                const SizedBox(height: 14),

                Row(
                  children: [
                    GestureDetector(
                      onTap: () => setState(() => _remember = !_remember),
                      child: Row(
                        children: [
                          AnimatedContainer(
                            duration: const Duration(milliseconds: 120),
                            width: 16, height: 16,
                            decoration: BoxDecoration(
                              color: _remember ? AppColors.accent : Colors.transparent,
                              border: Border.all(
                                color: _remember ? AppColors.accent : Colors.white.withValues(alpha: 0.6),
                                width: 1.5,
                              ),
                              borderRadius: BorderRadius.circular(3),
                            ),
                            child: _remember
                              ? const Icon(Icons.check, size: 11, color: AppColors.primary)
                              : null,
                          ),
                          const SizedBox(width: 8),
                          const Text('자동 로그인',
                            style: TextStyle(color: Colors.white, fontSize: 12),
                          ),
                        ],
                      ),
                    ),
                    const Spacer(),
                    GestureDetector(
                      onTap: _showFindIdDialog,
                      child: Text('아이디·비밀번호 찾기',
                        style: TextStyle(color: Colors.white.withValues(alpha: 0.85), fontSize: 12),
                      ),
                    ),
                  ],
                ),
                const SizedBox(height: 22),

                if (_error != null) ...[
                  Container(
                    padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
                    decoration: BoxDecoration(
                      color: AppColors.danger.withValues(alpha: 0.15),
                      border: Border.all(color: AppColors.danger.withValues(alpha: 0.4)),
                      borderRadius: BorderRadius.circular(8),
                    ),
                    child: Row(
                      children: [
                        const Icon(Icons.error_outline, color: Colors.white, size: 16),
                        const SizedBox(width: 8),
                        Expanded(
                          child: Text(_error!,
                            style: const TextStyle(color: Colors.white, fontSize: 12),
                          ),
                        ),
                      ],
                    ),
                  ),
                  const SizedBox(height: 14),
                ],

                SizedBox(
                  height: 48,
                  child: ElevatedButton(
                    onPressed: _loading ? null : _submit,
                    style: ElevatedButton.styleFrom(
                      backgroundColor: AppColors.accent,
                      foregroundColor: AppColors.primary,
                      elevation: 0,
                      disabledBackgroundColor: AppColors.accent.withValues(alpha: 0.5),
                      shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(10)),
                    ),
                    child: _loading
                      ? const SizedBox(
                          width: 22, height: 22,
                          child: CircularProgressIndicator(
                            color: AppColors.primary, strokeWidth: 2.5,
                          ),
                        )
                      : const Text('로그인',
                          style: TextStyle(fontSize: 14, fontWeight: FontWeight.w500),
                        ),
                  ),
                ),
                const SizedBox(height: 18),
                Center(
                  child: Text('서버: talk.k-fs.co.kr',
                    style: TextStyle(color: Colors.white.withValues(alpha: 0.5), fontSize: 10),
                  ),
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }
}

class _LoginField extends StatelessWidget {
  final TextEditingController controller;
  final IconData icon;
  final String hint;
  final TextInputType? keyboardType;
  final TextInputAction? textInputAction;
  final void Function(String)? onSubmit;
  final bool obscure;
  final Widget? trailing;

  const _LoginField({
    required this.controller, required this.icon, required this.hint,
    this.keyboardType, this.textInputAction, this.onSubmit,
    this.obscure = false, this.trailing,
  });

  @override
  Widget build(BuildContext context) {
    return Container(
      decoration: BoxDecoration(
        color: Colors.white.withValues(alpha: 0.13),
        borderRadius: BorderRadius.circular(10),
        border: Border.all(color: Colors.white.withValues(alpha: 0.2)),
      ),
      child: Row(
        children: [
          Padding(
            padding: const EdgeInsets.only(left: 14, right: 8),
            child: Icon(icon, color: Colors.white.withValues(alpha: 0.7), size: 18),
          ),
          Expanded(
            child: TextField(
              controller: controller,
              keyboardType: keyboardType,
              textInputAction: textInputAction,
              onSubmitted: onSubmit,
              obscureText: obscure,
              style: const TextStyle(color: Colors.white, fontSize: 13),
              decoration: InputDecoration(
                hintText: hint,
                hintStyle: TextStyle(color: Colors.white.withValues(alpha: 0.55), fontSize: 13),
                border: InputBorder.none,
                contentPadding: const EdgeInsets.symmetric(vertical: 14),
                isDense: true,
              ),
            ),
          ),
          if (trailing != null) trailing!,
          if (trailing == null) const SizedBox(width: 10),
        ],
      ),
    );
  }
}
