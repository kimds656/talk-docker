// 경로: lib/features/chat/data/upload_api.dart
// 기능: 파일 업로드 — server.js POST /api/upload (multipart)
//   응답: { fileUrl, fileName, fileSize, mime }
//   업로드 후 응답의 fileUrl 을 ws_client.sendChatMessage 의 fileUrl 인자로 전달

import 'package:dio/dio.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../core/network/dio_client.dart';

class UploadResult {
  const UploadResult({
    required this.fileUrl,
    required this.fileName,
    required this.fileSize,
    this.mime,
  });
  final String fileUrl;
  final String fileName;
  final int fileSize;
  final String? mime;

  factory UploadResult.fromMap(Map<String, dynamic> m) => UploadResult(
    fileUrl: '${m['fileUrl'] ?? m['file_url'] ?? ''}',
    fileName: '${m['fileName'] ?? m['file_name'] ?? ''}',
    fileSize: m['fileSize'] is int
        ? m['fileSize'] as int
        : int.tryParse('${m['file_size'] ?? 0}') ?? 0,
    mime: m['mime']?.toString(),
  );
}

class UploadApi {
  UploadApi(this._dio);

  final Dio _dio;

  Future<UploadResult> uploadFile({
    required List<int> bytes,
    required String fileName,
    required String contentType,
    String? roomId,
    void Function(int sent, int total)? onProgress,
  }) async {
    final formData = FormData.fromMap({
      'file': MultipartFile.fromBytes(
        bytes,
        filename: fileName,
        contentType: DioMediaType.parse(contentType),
      ),
      if (roomId != null) 'roomId': roomId,
    });

    final response = await _dio.post<Map<String, dynamic>>(
      '/upload',
      data: formData,
      onSendProgress: onProgress,
      options: Options(contentType: 'multipart/form-data'),
    );
    return UploadResult.fromMap(response.data ?? const {});
  }
}

final uploadApiProvider = Provider<UploadApi>((ref) {
  return UploadApi(ref.watch(dioProvider));
});
