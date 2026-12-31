# Uptime

Asks your services again and again if they are still there, and tells you when one is not.

- **Website:** does the page come, with the right status, and does it contain what it should? It also tells you 14 days before the certificate ends.
- **Port:** does something take connections there? For shared files, a database, SSH or a printer.
- **Ping:** is the device there at all?

Type or paste an address, and the app sees by itself which of the three you mean. "Try it" asks once, before you add it.

## Messages

Under "Get messages", put in one address. A message goes there when a service goes down, when it is back, and before a certificate ends.

| | |
|---|---|
| [ntfy](https://ntfy.sh) | Get its app, follow a name that nobody guesses, and put in `https://ntfy.sh/` with that name |
| Discord, Slack, Mattermost | Paste the address of an incoming webhook |
| Anything else | It gets a POST with the message as plain text |

One missing answer is no outage yet. The app asks again after 20 seconds, and tells you after the second one. You can change how many it takes. If the Pi itself has no network, others don't count as down, and messages wait until it is back.

## Status page

You can show a page to others in your network, with the names and which ones are up. It never shows an address. It is off until you turn it on. To show it on the internet, give the app a web address in the same window. That needs Flue.

## Day and night

It goes on when you close the window, until you stop it. So that it also watches after a restart of the Pi, turn on "Start with the device" for Uptime in the Service Manager.

A Pi can't tell you that it is down itself. For that, let a second one watch it.

## What it needs

| | |
|---|---|
| Services | Up to 50, each asked every 20 seconds to once a day |
| Memory | 2 to 3 MB with 50 services, measured on 64-bit Linux and not yet on a Pi Zero |
| On the card | 1.5 MB for the program, and less than 1 MB for what it saw. It writes when something changes, else every 30 minutes |
| What it keeps | The last 60 answers, each hour of a week, each day of 90 days, and the last 30 outages |
