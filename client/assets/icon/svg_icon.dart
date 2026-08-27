// 경로: lib/widgets/svg_icon.dart
import 'package:flutter/material.dart';
import 'package:flutter_svg/flutter_svg.dart';
import '../theme/app_colors.dart';

class SvgIcon extends StatelessWidget {
  final String name;
  final double size;
  final Color? color;

  const SvgIcon(this.name, {super.key, this.size = 22, this.color});

  @override
  Widget build(BuildContext context) {
    final c = color ?? AppColors.text2;
    return SvgPicture.asset(
      'assets/icon/$name.svg',
      width: size,
      height: size,
      // srcATop: fill/stroke 모두 적용 (stroke 기반 SVG 호환)
      colorFilter: ColorFilter.mode(c, BlendMode.srcATop),
    );
  }
}

abstract class SvgIcons {
  static const search      = 'ic_search';
  static const menu        = 'ic_menu';
  static const send        = 'ic_send';
  static const attach      = 'ic_attach';
  static const link        = 'ic_link';
  static const linkOnce    = 'ic_link_once';
  static const star        = 'ic_star';
  static const exit        = 'ic_exit';
  static const info        = 'ic_info';
  static const block       = 'ic_block';
  static const friendAdd   = 'ic_friend_add';
  static const memberAdd   = 'ic_member_add';
  static const chatNew     = 'ic_chat_new';
  static const callVoice   = 'ic_call_voice';
  static const lecture     = 'ic_lecture';
  static const settings    = 'ic_settings';
  static const notice      = 'ic_notice';
  static const logout      = 'ic_logout';
  static const tabContact  = 'ic_tab_contact';
  static const tabChat     = 'ic_tab_chat';
  static const tabNote     = 'ic_tab_note';
  static const tabAlarm    = 'ic_tab_alarm';
  static const tabMore     = 'ic_tab_more';
}
