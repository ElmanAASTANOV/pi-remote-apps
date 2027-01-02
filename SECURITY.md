# Security

This page says how to report a problem, how an app gets into the Store, and what Flue protects and what it does not.

## Report a problem

Report it privately on GitHub: [open a private report](https://github.com/ElmanAASTANOV/pi-remote-apps/security/advisories/new). You need a GitHub account. Please don't put the details of a weakness in a public issue.

Say which app and version you use, what somebody could do with the problem, and how to make it happen. Leave out real keys and addresses.

We can take an app out of the Store at once. Those who have it then see a warning.

## How an app gets into the Store

- **Source only:** GitHub builds each app from the source in this repository. Nobody can hand in a finished program.
- **Read first:** nothing gets in without a review and all checks.
- **Signed list:** the list of the Store names each file with its version and checksum, and has a signature. Pi Remote knows only our key, and takes no list that is older than one it has seen.
- **The key** is a secret of the environment `store` on GitHub, which only the branch `main` may use.
- **Windows of apps** run in a closed box. They have no network, and Pi Remote does for them only what `app.toml` lists. You see that list before you get an app.
- **Programs of apps** are not in that box. A `tool` runs with the rights of whoever uses it, only while it answers. A `service` runs as a user of its own, never as root, and only while you let it. So we read their source with more care, and their page in the Store says that there is a program.

## Database Viewer

- **It only reads.** It opens a file as read-only, and SQLite itself refuses every statement that could change something, load code or reach another file.
- **Limits:** a question ends after 10 seconds, and an answer has at most 1,000 rows. An export ends after 20 minutes.
- **Rights:** it opens only files that you may read, and that you chose, dropped or opened with it.

## Webhook Catcher

- **The address holds a secret** that nobody can guess. Whoever sends to another one gets the answer 404, and nothing of it is kept.
- **Everybody who knows the address can send to it.** Make a new one when you are done with a service you no longer trust.
- **What it caught** is only in memory and is gone when it stops. Only the one who got the app and root can read it.
- **It sends a request on** only when you press Send, and only to the address you typed. All headers go along, also those with keys. The window says so before you send. With https it trusts the certificates that the device trusts.
- **It stops by itself** after 8 hours.
- **Without https,** others in the network can read what comes in. Give it a web address through Flue for that.

## Uptime

- **It asks only what you add.** It sends nothing along but the name and version of the app, and takes no address with a password in it.
- **Messages** go only to the address you put in. They hold the name of the service and what is wrong. On a public server such as ntfy.sh, whoever knows the name you chose can read them.
- **What it watches** can be read and changed only by the one who got the app and by root. The address for messages lies in a file that only the app can read.
- **The status page** is off until you turn it on. Then everybody who reaches the port sees the names, their state and how often they were up, but no address and no reason. It takes nothing in.
- **"Take any certificate"** is for devices at home. The app then no longer notices if somebody else answers in place of the service.

## Ulduz

- **Everybody who reaches it can watch.** It is made for a network at home, not for the internet.
- **The password** protects adding, changing and deleting films. Only the one who got the app and root can choose it, in Pi Remote. The page in the browser can't, and until somebody has chosen, nobody can upload.
- **It keeps only a salted hash** of the password (PBKDF2), in a file that only the app can read. It takes one guess at a time, and a wrong one costs more than a second. A new password ends all logins.
- **The folder of the films:** Ulduz runs as a user of its own. When you choose a folder, the window gives this user access to it with an access list, and lets it pass through your home without seeing what is there. It refuses folders of the system, hidden ones and your whole home. This access stays on the folder after you choose another one or remove the app. `setfacl -R -b` takes it away.
- **Without https,** others in the network can read the password on its way to the upload page. Give it a web address through Flue for that.

## Bulud for Android

- **Only from us:** GitHub builds the app from the source here and signs it with a key of its own, a secret of the environment `store`. Android takes an update only with the same signature.
- **It talks to your Bulud** and, once a day, asks GitHub for a new version. Nobody else hears from it.
- **The password** goes to Bulud once and is kept nowhere. The app keeps a ticket, in a place that other apps can't read and that goes into no backup. End it in Bulud under Devices if you lose the phone.
- **Another address:** the app shows its ticket to a new address only after that one proved that it knows the ticket. A link that opens the app can only fill in the address. Nothing changes until you press the button.
- **Access to all files** is for the folder `Bulud`, and only if you turn on the sync or the photos. The app reads there and in `DCIM`, nowhere else.
- **Without https,** others in the network can read along. Give Bulud a web address through Flue before you use it from outside. The app also trusts certificates that you put on the phone yourself.

## Flue

- **Rights:** Flue needs no root. It needs the permission `CAP_NET_BIND_SERVICE` for ports below 1024. Pi Remote runs it as a user of its own, `flue`.
- **Certificates:** the key that signs the certificates for names at home is in Flue's state folder, readable only by the user it runs as. The certificate counts only for names that end in `.local`, `.lan`, `.home`, `.internal` or `.home.arpa`, and for no bare addresses.
- **The guide at `/.flue/trust`:** it hands out the certificate, never the key, and only to private addresses. It comes over plain http, so somebody who controls your network could swap it. Use it at home, not in a café.
- **API keys:** Flue keeps only a hash of each. Without https, others in the network can read a key on its way.
- **Forwards:** a `[[forward]]` passes on the whole port. It checks no keys and has no limits.
- **Files:** Flue never shows hidden files or anything outside the folder of a site.
- **It is no firewall.** An app that listens on all network cards can still be reached past Flue.
