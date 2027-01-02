# Uptime

Asks your services again and again if they are still there, and tells you when one is not.

- **Website:** does the page come, with the right status, and does it contain what it should?
- **Port:** does something take connections there? For shared files, a database, SSH or a printer.
- **Ping:** is the device there at all?
- **Mail:** does the mail server do its work? Write only its name, such as `mail.example.org`.

Type or paste an address, and the app sees by itself which of the four you mean. "Try it" asks once, before you add it.

## Mail servers

"Mail" connects to the usual ports and waits until the server greets as a mail server does. Then it says goodbye. It never signs in and sends no mail, so it needs no password.

| | Ports | What has to work |
|---|---|---|
| Receiving | 25 | It greets |
| Sending | 465 or 587 | It greets, and its certificate is right |
| Reading | 993 or 143 | It greets, and its certificate is right |

One of the two ports is enough, but each one that is open has to work. Turn off what your server does not do. Many internet providers block port 25 on the way out. Then "Receiving" fails from home, although others reach the server. For a server without a real certificate, turn on "Take any certificate" under "More". For another port, such as 995, use "Port".

It can't see if mail gets lost further on, or if others take yours for spam.

## Certificates

A website with https and a mail server have a certificate, and the page of each one shows it: from when to when it is valid, who issued it, for which names, and what is wrong with it. You also see that of a service that is down because of it. A message comes 14 days before it ends.

## A wrong clock

A certificate is only valid between two dates, so a Pi with a wrong clock refuses good ones. When the clock is behind the date on a certificate that is right in every other way, Uptime says that the clock is wrong. The service does not count as down for it, and you get one message about the clock. Uptime asks again every minute, and goes on as before once the clock is right. The certificate stays refused until then.

The window also compares the clock of the Pi with that of your computer or phone, and says so if they are more than five minutes apart. If the clock of the Pi is ahead, good certificates can look too old, and then a service still counts as down.

To set the clock from the internet, run `sudo timedatectl set-ntp true` on the Pi.

## Messages

Under "Get messages", put in an address. A message goes there when a service goes down, when it is back, and before a certificate ends.

| | |
|---|---|
| [ntfy](https://ntfy.sh) | Get its app, follow a name that nobody guesses, and put in `https://ntfy.sh/` with that name |
| Discord, Slack, Mattermost | Paste the address of an incoming webhook |
| Anything else | It gets a POST with the message as plain text |

This address is for all services. When you add or change one, you can choose another address under "Messages", or none.

One missing answer is no outage yet. The app asks again after 20 seconds, and tells you after the second one. You can change how many it takes. If the Pi itself has no network, others don't count as down, and messages wait until it is back.

## Report

Where you set up messages, you can also get a report every day, every Monday or on the first of each month. It comes at 8 in the morning, by the clock of the Pi, and is about the day, week or month before. For each service it says how much of the time it was up, how often and for how long it was down, and how fast it answered on average. "Send one now" sends one about the time until now.

It goes where the messages go. A service with an address of its own is in the report for that address, and one that sends no messages is in none. If the Pi was off at 8, the report comes once it is back.

Of each service, Uptime keeps the last 30 outages. If there were more in one month, the report counts only these.

## How fast it answers

| | Fast | Slow | Very slow |
|---|---|---|---|
| Website, mail | Up to 800 ms | Up to 1.8 s | Above |
| Port, ping | Up to 100 ms | Up to 300 ms | Above |

Each has a color and a shape of its own, in the list and in the chart. The numbers for websites are those of [web.dev](https://web.dev/articles/ttfb) for the time until a page begins to come. A slow service still counts as up, so no message comes for it.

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

It runs all the time instead of being started by cron. Started each minute, it would need 1.5 to 3 MB less memory between the checks, but would write all it saw to the card each time, or lose it with a restart. Cron also can't ask every 20 seconds, show the status page or answer the window.
