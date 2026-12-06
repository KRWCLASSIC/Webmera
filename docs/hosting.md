# Hosting the API

The API (`Webmera.Api`) is one executable plus its `wwwroot` folder. It is configured by one optional file and nothing
else: no command-line arguments, no environment variables.

## Run

```sh
./Webmera.Api.elf        # Linux      (Webmera.Api.exe on Windows)
```

With no configuration it listens on `http://127.0.0.1:5080`, which is meant for a reverse proxy on the same machine.
It serves the web client from the `wwwroot` folder next to the executable.

## webmera.json

Put `webmera.json` in the same folder as the executable (the folder of the exe, not the folder you start it from).
Both keys are optional, comments and trailing commas are allowed.

```json
{
  "listen": "http://127.0.0.1:5080",
  "trustedProxies": []
}
```

| Key | Default | Meaning |
|---|---|---|
| `listen` | `http://127.0.0.1:5080` | Address and port to listen on. Only `http` (TLS is the proxy's job), host is an IP or `localhost`. Use `http://0.0.0.0:5080` to listen on every IPv4 interface, for example when hosting on a LAN without a proxy. |
| `trustedProxies` | `[]` | IPs or CIDR ranges (`172.17.0.0/16`) of reverse proxies on other machines or containers. A proxy on the same machine is always trusted. |

No file means the defaults. A file that is present but wrong (bad JSON, unknown key, bad value) stops the server with a
message and exit code 1 instead of being half applied.

`--urls` and `ASPNETCORE_URLS` have no effect.

## Behind a reverse proxy

The API tells clients apart by IP address: the per-IP rate limits and the "phone is on a different network" warning
depend on it. Behind a proxy every connection comes from the proxy, so the API reads the real address from the
`X-Forwarded-For` header, but only when the connection comes from a trusted proxy. A direct client can not fake it.

- Proxy on the same machine (the usual case): nothing to configure. [nginx.md](nginx.md) has an example that sets
  `X-Forwarded-For` to the client address and proxies the pairing WebSocket.
- Proxy on another machine or in another container: add its address to `trustedProxies`.
  Symptom of forgetting it: all clients share one rate limit, because they all look like the proxy.

## Check what is active

The first log line says which file was read and what is in effect:

```
Webmera API settings: /root/linux-x64/webmera.json | listen http://127.0.0.1:5080 | trusted proxies: this machine only
```

## Not configurable

Request size, session count, rate limits and timeouts are built in. (Subject to change)
