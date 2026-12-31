# Webhook Catcher

A webhook is a message that another service sends by itself when something happens, for example GitHub after a push. This app gives you an address for such messages and shows each one as it arrives.

- **See all of it:** method, path, headers and body, with JSON to unfold. Headers that look like keys stay hidden until you click.
- **Send it again** to any address, such as `http://localhost:3000/hook` for an app of yours on the Pi, or a server elsewhere. So you can repair the app without waiting for the next real message. It goes out from the Pi with the same method, headers and body, and follows no redirect.
- **Choose the answer:** 200 "OK", or an error, to see what the service does when your app fails.

## From the internet

At home the address works right away. GitHub and others can't reach a Pi at home by itself. For them, give the app a real domain on the page Web of the Service Manager. That needs Flue.

## What it keeps

| | |
|---|---|
| Requests | The last 100, up to 2 MB together, only in memory. They are gone when it stops |
| A body | The first 256 kB |
| On the card | Only its address, so that it stays the same the next time |
| Memory | 2 to 3 MB, measured on 64-bit Linux and not yet on a Pi Zero |

## Safe to leave open

- The address has a long random part. Whoever doesn't know it gets "not found", and nothing of that is kept. You can make a new one at any time.
- It takes up to 120 requests a minute, and stops by itself after 8 hours.
- It runs as a user of its own, never as root. Only you, who added it, and root see what it caught.
