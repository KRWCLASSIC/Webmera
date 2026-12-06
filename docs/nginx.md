# nginx

Config for running the API behind nginx on the same machine. The API listens on `127.0.0.1:5080` by default, so nothing else is needed on its side (see [hosting](hosting.md)).

It is meant to be used with certbot. The config only listens on port 80, and certbot adds the HTTPS server block and the redirect when you run:

```sh
sudo certbot --nginx -d webmera.krwclassic.com
```

Phones only allow the camera on HTTPS pages, so this step is needed.

```nginx
server {
    listen 80;
    server_name webmera.krwclassic.com;
    client_max_body_size 16k;

    # Pairing WebSocket of the desktop app
    location = /api/pair/host {
        proxy_pass http://127.0.0.1:5080;
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection "upgrade";
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-For $remote_addr;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_read_timeout 120s;
    }

    # Everything else
    location / {
        proxy_pass http://127.0.0.1:5080;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-For $remote_addr;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_read_timeout 15s;
    }
}
```

Reload with `sudo nginx -t && sudo systemctl reload nginx`, then run certbot.
