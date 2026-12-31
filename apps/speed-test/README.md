# Speed Test

Shows how fast the connections and disks of your Pi are, and which one is slow. Click "Start". It tests one thing after the other, with a gauge that moves while it measures, and about half a minute later you know if it is the Wi-Fi, the internet or the memory card.

It never starts by itself, and nothing runs while the window is closed.

## What it tests

| | How | What it takes |
|---|---|---|
| Internet | The Pi loads from a server and sends to it, over three connections, for at most 6 seconds each way | At most 60 MB down and 24 MB up |
| Home network | The Pi sends 2 MB to your computer or phone, three times | About 6 MB, which count as mobile data if you are not at home |
| Memory card and disks | Writes a file, reads it, and does the same with small pieces | Writes at most 42 MB, needs 100 MB of room |

Leave out what you don't want to test. Click it before you start. If you hide the window or the connection breaks, the step that runs ends, and it does not start again by itself.

The file of the disk test has no name, so it is gone when the test ends, even if the Pi loses its power.

## The server

The internet test needs a server to talk to. "Nearest" is the default: when you click "Start", the Pi greets all servers of the list, and takes the one that answers first. If several are as near, it is the first of them in the list. If you choose one yourself, it uses only that one, also the next time.

| Server | Run by |
|---|---|
| Cloudflare, in many cities | Cloudflare |
| Amsterdam, Atlanta, Frankfurt, London, Los Angeles, New York | Clouvider |
| Belgrade | Serbian Open eXchange |
| Chicago | Sharktech |
| Prague | CESNET |
| Rome | GARR |
| Tokyo | A573 |

All but Cloudflare are on the public list of [LibreSpeed](https://librespeed.org). A result says which server it is from, and is compared only with an earlier one from the same server.

## Privacy

The server sees your IP address, as each website does. With "Nearest", all of the list see it. The window says so before you start. Without the internet test, nothing leaves your home.

## What the words mean

| Download or home network | |
|---|---|
| Under 2 Mbit/s | Slow, even for websites |
| From 2 | Good for websites and music |
| From 8 | Good for video |
| From 25 | Good for video in 4K |
| From 100 | Good for large files too |

A memory card is good for a Pi if it writes at least 10 MB in a second, and 500 small pieces, and reads 1,500 small pieces. That is what a card with the sign A1 promises. The processor of a small Pi needs part of that time for itself, so it is not counted against the card. A Pi reads and writes small files all the time, so a card can be slow although the number on it is high.

## What it can't see

- The home network is tested through SSH, the way Pi Remote is connected. SSH encrypts everything, and a small Pi is slow at that. So the network can be faster than the number. If the processor was the limit, the window says so.
- An internet test is encrypted too. If the processor of the Pi was the limit, the window says so and does not call the internet slow. A Pi Zero W reaches about 20 to 25 Mbit/s.
- It tests the home network from the Pi to your computer, not back.
- Other devices that use the internet at the same time make the number smaller.

## Earlier tests

The gauges don't rise evenly: each mark is several times as fast as the one before, or slow ones would all look the same.

Earlier tests are in `Speed Tests.json` in your home folder on the Pi. Give each one a note, such as "Next to the router", and compare. The small line on a gauge is the test before. If you delete the app, the file stays.

## What it needs

| | |
|---|---|
| Memory | None while nothing is tested. During a test at most 1.5 MB for the internet, 1 MB for the home network and 2.1 MB for the disks, measured on a Raspberry Pi Zero W |
| On the card | 1.3 MB |
