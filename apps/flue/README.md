# Flue

A small web server and proxy for the Raspberry Pi Zero W. It stands in front of your apps and gives them web addresses, https and load balancing.

A flue is the pipe that leads smoke away from a fire. [Pi Remote](https://github.com/ElmanAASTANOV/pi-remote) puts Flue on a Pi from its Store and has screens for everything below. Its service runner is called Stoker. Flue also works without both.

## What it does

- **Web addresses:** passes requests on by host name and path. WebSockets and live streams work.
- **Names at home:** a site called `weather.local` works on every computer and phone at home, without a domain or a change to the router.
- **https:** with your own certificates, or with ones that Flue makes for names at home. It speaks TLS 1.2 and 1.3.
- **Load balancing:** between several copies of an app, by turns, by the least work, or so that each visitor stays with one copy. A copy that is down gets no visitors until it is back.
- **Forwards:** passes on any port, also for databases and other things that are not web pages.
- **Files:** serves a folder, with ranges for video, and takes ready-made `.br` and `.gz` files.
- **Speed:** makes text smaller with gzip, and keeps answers in memory if the app allows it.
- **Guard:** asks for API keys, and limits how often a visitor may ask and how much they may send.

It leaves out HTTP/2, HTTP/3, scripts and nginx's settings.

## How small it is

| | Memory |
|---|---|
| Idle, with two https sites | 2.8 MB |
| 128 https downloads at once, no cache | 10.5 MB |
| The same with a full cache of 6 MB | about 17 MB |

Measured with the 64-bit program in a container. When idle it uses no processor time at all. Nobody has measured it on a real Zero W yet.

## Settings

`/etc/flue/flue.toml`. `flue check` names the line with a mistake, and `flue reload` takes new settings without cutting anybody off.

```toml
threads = 1            # "auto" takes one for each core
max_connections = 128
cache_mb = 6

[[site]]
host = "weather.local"
certificate = "home"   # Flue makes it. Or the name of one in /etc/flue/certificates
[[site.route]]
path = "/"
to = ["127.0.0.1:3000", "127.0.0.1:3001"]
balance = "turns"      # or "fewest", or "visitor"
health = "/health"     # without it, a copy is down when it takes no connection
cache = true
[[site.route]]
path = "/api"
to = ["127.0.0.1:4000"]
api_key = true
requests_per_minute = 60
max_body_mb = 10

[[site]]
host = "photos.local"
files = "/srv/www"

[[forward]]
port = 5433
to = ["127.0.0.1:5432"]
```

| Setting | Without it | |
|---|---|---|
| `http`, `https` | 80, 443 | The ports. 0 turns one off |
| `names` | true | Answers for names that end in `.local` |
| `log_requests` | false | A line for each request. It wears out the memory card |
| `site.http_too` | false | Serves a site with a certificate over http too |
| `site.compress` | true | gzip for text above 1 KB |
| `site.single_page` | false | Unknown pages get `index.html` |
| `route.strip` | false | The app gets the path without the route's own |
| `route.timeout_seconds` | 60 | How long the app may take to answer |

A `host` can also be `*.example.com`, or `*` for all names that no other site has.

Apps get the visitor's address in `X-Forwarded-For` and `X-Real-IP`, and the name of the API key in `X-API-Client`. What visitors write into these headers themselves never arrives.

## Certificates that Flue makes

Browsers warn about them until you trust the one that signs them. `sudo flue home-certificate` prints it. Add it once to each computer or phone. At home, `http://<device>/.flue/trust` hands it out and shows the steps for the device that opens it. It only counts for names that end in `.local`, `.lan`, `.home`, `.internal` or `.home.arpa`, so nobody could use it to pretend to be your bank. Its key never leaves the device.

## Build and test

Needs Rust, zig and cargo-zigbuild. The tests on Linux need Docker and an ARM computer.

| Command | |
|---|---|
| `scripts/build-pi flue` | Finished programs for the Pi, in `apps/flue/pi/dist` |
| `cd apps/flue/pi && cargo test` | All tests on this computer |
| `scripts/test-pi flue` | All tests on Linux, and some with the chip of the Zero W |

Run it by hand: `sudo flue serve`. Ports below 1024 need root or the permission `CAP_NET_BIND_SERVICE`.
