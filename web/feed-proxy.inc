# Shared by the /feeds/ locations in default.conf.template.
# nginx speaks HTTP/1.0 upstream by default, which CDNs may refuse (426).
proxy_http_version 1.1;
proxy_set_header Connection "";
proxy_ssl_server_name on;
proxy_ssl_verify on;
proxy_ssl_trusted_certificate /etc/ssl/certs/ca-certificates.crt;
proxy_ssl_verify_depth 4;
proxy_connect_timeout 5s;
proxy_read_timeout 30s;
proxy_set_header Cookie "";
proxy_set_header Referer "";
proxy_set_header Authorization "";
proxy_hide_header Set-Cookie;
proxy_cache feeds;
proxy_cache_valid 200 60s;
proxy_cache_use_stale error timeout updating http_500 http_502 http_503 http_504;
proxy_cache_lock on;
add_header X-Feed-Cache $upstream_cache_status always;
