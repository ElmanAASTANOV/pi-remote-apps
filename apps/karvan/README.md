# Karvan

Sends web requests and shows what comes back. The requests start on your Pi, not on your computer. So they reach what only the Pi can reach: an app on `localhost`, or a device in its network.

- **Pick an app or type an address.** Karvan lists the services on your Pi with their ports. If one moved to another port, the request finds it.
- **See the way it takes:** from your computer to the Pi, on to the app, and back, with the time of each part. If something breaks, you see where.
- **Keep requests in collections.** Drag them into order, or move them to another collection.
- **Read the answer:** JSON to unfold, pictures, text and headers. Save it as a file, however large it is.
- **Bring requests along:** paste a line for `curl` into the address, or copy a request as one.

## What it can't do

- Send several requests at the same time. One runs after the other.
- Speak WebSocket or HTTP/2, or send a form with files in it. A file alone can be the body.
- Fill in variables, or run scripts before or after a request.

## Where things are kept

| | |
|---|---|
| Collections | In `~/Requests.json` on the Pi, in a form that you can read and change by hand |
| Changes you did not save, and the last 30 requests | On this computer or phone |
| Answers | Nowhere. They are gone when you close the window |

**There may be keys in your requests,** for example in the header `Authorization`. They are kept as they are, without a lock. Karvan makes the file so that no other user of the Pi can read it, but root can, and so can a backup.

## How it sends

| | |
|---|---|
| Time | 10 seconds to connect, then 30 seconds for the answer. Large files may take longer |
| A body that you type | Up to 63 kB. Put a longer one into a file |
| An answer in the window | The first 1 MB |
| Redirects | It stops and shows where the answer leads. If you follow it to another server, headers with keys stay behind |
| Certificates | It checks them. For a server of your own with one that nobody signed, you can choose “Send anyway”, and Karvan remembers that for this request |
| Added by itself | `Host`, `User-Agent`, `Accept`, the length and the type of the body. A header of yours takes their place, except for the length |
| Memory | 1 to 2 MB while it sends, measured on 64-bit Linux and not yet on a Pi Zero. Nothing runs in between |

`DELETE` asks before it goes out. “Save” sends the request once more, so it is there only for `GET`.

*Karvan* is the word for a caravan in Azerbaijani and Turkish.
