<?php
/**
 * AFT Click API v3 client for PHP 7.4+ (curl extension). docs/build/04 §11 "Server client".
 *
 *   require 'AftClient.php';
 *   $aft = new AftClient('https://track.example.com', '<campaign API token>');
 *   $click = $aft->click();            // asks AFT where this visitor goes
 *   if (!$aft->execute($click)) {      // redirect or page sent: stop here
 *       include 'my-page.php';         // otherwise show your own page
 *   }
 *
 * The token is on the campaign's Integration tab. Keep it on the server.
 */
final class AftClient
{
    private string $base;
    private string $token;
    private int $timeoutMs;
    private bool $trustProxy;

    public function __construct(string $trackerUrl, string $token, int $timeoutMs = 5000, bool $trustProxy = false)
    {
        $this->base = rtrim($trackerUrl, '/');
        $this->token = $token;
        $this->timeoutMs = $timeoutMs;
        $this->trustProxy = $trustProxy;
    }

    /** Visitor details of the current request. */
    public function visitor(): array
    {
        $ip = $_SERVER['REMOTE_ADDR'] ?? '';
        if ($this->trustProxy && !empty($_SERVER['HTTP_X_FORWARDED_FOR'])) {
            $ip = trim(explode(',', $_SERVER['HTTP_X_FORWARDED_FOR'])[0]);
        }
        return [
            'ip' => $ip,
            'user_agent' => $_SERVER['HTTP_USER_AGENT'] ?? '',
            'referrer' => $_SERVER['HTTP_REFERER'] ?? '',
            'language' => $_SERVER['HTTP_ACCEPT_LANGUAGE'] ?? '',
            'x_requested_with' => $_SERVER['HTTP_X_REQUESTED_WITH'] ?? '',
            'visitor_code' => $_COOKIE['_aftv'] ?? '',
            'query' => $_GET,
        ];
    }

    /**
     * Asks AFT for this click. Returns the Click API v3 answer as an array, or null when AFT
     * could not be reached in time (show your own page then).
     */
    public function click(?array $visitor = null, array $extraParams = []): ?array
    {
        $v = $visitor ?? $this->visitor();
        $params = array_merge(is_array($v['query'] ?? null) ? $v['query'] : [], $extraParams);
        $params['token'] = $this->token;
        foreach (['ip', 'user_agent', 'referrer', 'language', 'x_requested_with', 'visitor_code'] as $k) {
            if (!empty($v[$k])) {
                $params[$k] = $v[$k];
            }
        }
        $ch = curl_init($this->base . '/click_api/v3?' . http_build_query($params));
        curl_setopt_array($ch, [
            CURLOPT_RETURNTRANSFER => true,
            CURLOPT_TIMEOUT_MS => $this->timeoutMs,
            CURLOPT_CONNECTTIMEOUT_MS => min($this->timeoutMs, 3000),
            CURLOPT_FOLLOWLOCATION => false,
        ]);
        $body = curl_exec($ch);
        $status = (int) curl_getinfo($ch, CURLINFO_HTTP_CODE);
        curl_close($ch);
        if ($body === false || $status !== 200) {
            return null;
        }
        $data = json_decode($body, true);
        return is_array($data) ? $data : null;
    }

    /**
     * Applies the answer: sets the visitor cookie, then redirects or prints the page. Returns
     * false when there is nothing to do (no answer or the "none" action).
     */
    public function execute(?array $click): bool
    {
        if (!$click) {
            return false;
        }
        if (!empty($click['visitor_code']) && !headers_sent()) {
            setcookie('_aftv', $click['visitor_code'], [
                'expires' => time() + 31536000,
                'path' => '/',
                'samesite' => 'Lax',
                'httponly' => true,
            ]);
        }
        $a = $click['action'] ?? [];
        $type = $a['type'] ?? 'none';
        if ($type === 'redirect' && !empty($a['url'])) {
            header('Location: ' . $a['url'], true, ($a['redirect_type'] ?? '') === 'http301' ? 301 : 302);
            return true;
        }
        if (($type === 'html' || $type === 'text') && isset($a['body'])) {
            header('Content-Type: ' . ($type === 'html' ? 'text/html' : 'text/plain') . '; charset=utf-8');
            echo $a['body'];
            return true;
        }
        return false;
    }
}
