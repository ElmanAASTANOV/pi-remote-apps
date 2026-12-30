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

## Flue

- **Rights:** Flue needs no root. It needs the permission `CAP_NET_BIND_SERVICE` for ports below 1024. Pi Remote runs it as a user of its own, `flue`.
- **Certificates:** the key that signs the certificates for names at home is in Flue's state folder, readable only by the user it runs as. The certificate counts only for names that end in `.local`, `.lan`, `.home`, `.internal` or `.home.arpa`, and for no bare addresses.
- **The guide at `/.flue/trust`:** it hands out the certificate, never the key, and only to private addresses. It comes over plain http, so somebody who controls your network could swap it. Use it at home, not in a café.
- **API keys:** Flue keeps only a hash of each. Without https, others in the network can read a key on its way.
- **Forwards:** a `[[forward]]` passes on the whole port. It checks no keys and has no limits.
- **Files:** Flue never shows hidden files or anything outside the folder of a site.
- **It is no firewall.** An app that listens on all network cards can still be reached past Flue.
