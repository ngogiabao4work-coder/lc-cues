<?php
declare(strict_types=1);

// Chỉ chuyển các thao tác của khách. Radar kết nối trực tiếp tới Hộp thư.
ini_set('display_errors', '0');
header('Content-Type: application/json; charset=utf-8');
header('Cache-Control: private, no-store, max-age=0');
header('X-LiteSpeed-Cache-Control: no-cache');
header('X-Content-Type-Options: nosniff');
header('Referrer-Policy: no-referrer');
header('X-Robots-Tag: noindex');

function failRequest(int $status, string $message): never
{
    http_response_code($status);
    echo json_encode(['error' => $message], JSON_UNESCAPED_UNICODE);
    exit;
}

const SHOWROOM = 'https://showroom.lccues.com/api/showroom/';
const MAX_BODY = 6 * 1024 * 1024;
const METHODS = [
    'status' => 'GET',
    'history' => 'GET',
    'requests' => 'POST',
    'track' => 'GET',
    'cancel' => 'POST',
];

$path = explode('?', $_SERVER['REQUEST_URI'], 2)[0];
if (!preg_match('~^/api/showroom/([a-z]+)$~D', $path, $parts) || !isset(METHODS[$parts[1]])) {
    failRequest(404, 'Không có đường dẫn này.');
}
$route = $parts[1];
if ($_SERVER['REQUEST_METHOD'] !== METHODS[$route]) {
    failRequest(405, 'Thao tác không hợp lệ.');
}
if (isset($_SERVER['HTTP_ORIGIN']) && !in_array($_SERVER['HTTP_ORIGIN'], ['https://lccues.com', 'https://www.lccues.com'], true)) {
    failRequest(403, 'Hãy gửi yêu cầu từ trang LC Cues.');
}

$url = SHOWROOM . $route;
$headers = ['Accept: application/json', 'Cache-Control: no-store'];
if ($route === 'history') {
    $code = $_GET['code'] ?? '';
    $unit = $_GET['unit'] ?? null;
    if (!is_string($code) || !preg_match('/^K?[0-9]{1,9}$/D', $code)
        || ($unit !== null && (!is_string($unit) || !preg_match('/^[a-f0-9]{32}$/D', $unit)))) {
        failRequest(400, 'Kiểm tra lại mã cây.');
    }
    $url .= '?' . http_build_query(['code' => $code, 'unit' => $unit]);
}
if ($route === 'track' || $route === 'cancel') {
    $auth = $_SERVER['HTTP_AUTHORIZATION'] ?? $_SERVER['REDIRECT_HTTP_AUTHORIZATION'] ?? '';
    if (!preg_match('/^Bearer [a-zA-Z0-9_-]{43}$/D', $auth)) {
        failRequest(401, 'Kiểm tra lại mã tra cứu.');
    }
    $headers[] = 'Authorization: ' . $auth;
}

$body = '';
if ($route === 'requests') {
    if (!preg_match('~^application/json(?:\s*;|$)~i', $_SERVER['CONTENT_TYPE'] ?? '') || isset($_SERVER['HTTP_CONTENT_ENCODING'])) {
        failRequest(415, 'Cần gửi yêu cầu dạng JSON.');
    }
    if ((int)($_SERVER['CONTENT_LENGTH'] ?? 0) > MAX_BODY) {
        failRequest(413, 'Hãy chọn ít ảnh hơn.');
    }
    $body = file_get_contents('php://input', false, null, 0, MAX_BODY + 1);
    if ($body === false || $body === '') {
        failRequest(400, 'Chưa nhận được nội dung yêu cầu.');
    }
    if (strlen($body) > MAX_BODY) {
        failRequest(413, 'Hãy chọn ít ảnh hơn.');
    }
    $payload = json_decode($body);
    if (in_array($payload->kind ?? null, ['visit', 'hold'], true) || !empty($payload->appointment)) {
        failRequest(410, 'LC Cues đã ngừng nhận lịch hẹn và giữ cây trên web. Bạn có thể nhắn Long trực tiếp.');
    }
    unset($payload);
    $headers[] = 'Content-Type: application/json';
}

$request = curl_init($url);
curl_setopt_array($request, [
    CURLOPT_HTTPHEADER => $headers,
    CURLOPT_RETURNTRANSFER => true,
    CURLOPT_FOLLOWLOCATION => false,
    CURLOPT_CONNECTTIMEOUT => 4,
    CURLOPT_TIMEOUT => METHODS[$route] === 'POST' ? 30 : 8,
]);
if (METHODS[$route] === 'POST') {
    curl_setopt($request, CURLOPT_POSTFIELDS, $body);
}
$result = curl_exec($request);
$status = curl_getinfo($request, CURLINFO_RESPONSE_CODE);
$type = curl_getinfo($request, CURLINFO_CONTENT_TYPE);
if (!is_string($result) || !$type || !str_starts_with($type, 'application/json')
    || !json_validate($result) || $status < 200 || ($status >= 300 && $status < 400)) {
    failRequest(503, 'Chưa kết nối được showroom. Hãy thử lại sau ít phút.');
}
http_response_code($status);
echo $result;
