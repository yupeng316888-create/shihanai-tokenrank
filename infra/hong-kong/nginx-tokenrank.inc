# Drop-in snippet included inside shihanai.com's HTTPS server {} block.
# Completely isolates /tokenrank traffic to 127.0.0.1:3100 without touching /assets/ or /api/ of shihanai-api.service.

location = /tokenrank {
    return 301 /tokenrank/;
}

location ^~ /tokenrank/assets/ {
    alias /srv/tokenrank/current/dist/assets/;
    try_files $uri =404;
    add_header Cache-Control "public, max-age=31536000, immutable";
    add_header X-Content-Type-Options nosniff always;
    add_header Referrer-Policy strict-origin-when-cross-origin always;
}

location ^~ /tokenrank/bin/ {
    alias /srv/tokenrank/current/dist/bin/;
    try_files $uri =404;
    add_header Cache-Control "public, max-age=86400";
    add_header X-Content-Type-Options nosniff always;
}

location ^~ /tokenrank/ {
    proxy_pass http://127.0.0.1:3100;
    proxy_http_version 1.1;
    proxy_set_header Host $host;
    proxy_set_header X-Real-IP $remote_addr;
    proxy_set_header X-Forwarded-For $remote_addr;
    proxy_set_header X-Forwarded-Proto $scheme;
    proxy_read_timeout 30s;
    proxy_send_timeout 30s;
}
