# Changes

## 0.7.0

- Added: the chart goes back a year. Until now, each day was gone after 90 days

## 0.6.0

- Added: a report of how all services did, every day, week or month. It goes where your messages go, and you turn it on where you set those up
- Added: colors show how fast each answer was: fast, slow or very slow. The chart says where each begins
- Changed: a missing answer has a darker red, so that it differs from a very slow one

## 0.5.1

- Changed: built with the newest kit for apps. Nothing looks or works differently

## 0.5.0

- Added: runs on PCs and servers with an Intel or AMD processor too. This needs Pi Remote 0.30.0

## 0.4.1

- Fixed: a better word for settings in Azerbaijani

## 0.4.0

- Added: German and Azerbaijani. Uptime speaks the language that you chose in Pi Remote. This needs Pi Remote 0.26.0
- Added: the messages of Uptime and its status page are in that language too

## 0.3.0

- Added: Uptime says "The clock of your Pi is wrong" when that is so, by how much, and how to set it right
- Added: one message about a wrong clock, instead of one for each service
- Changed: when a certificate has another fault besides its date, such as a wrong name, Uptime names that one
- Fixed: a website or mail server no longer counts as down only because the clock of the Pi is behind

## 0.2.0

- New: "Mail" watches a mail server by its name alone. It sees if the server takes mail from others, lets your mail app send, and lets it read, and tells you before the certificate ends. It needs no password
- New: each service can send its messages to an address of its own, or to nobody. Those you have already go on as before
- New: each website and mail server has a "Certificate" section. It shows how long the certificate is valid, who issued it, for which names, and what is wrong with it
- An address that takes no messages at the moment no longer holds up those for the others

## 0.1.0

- The first version. It watches websites, ports and devices, sends messages, and shows how each one did
