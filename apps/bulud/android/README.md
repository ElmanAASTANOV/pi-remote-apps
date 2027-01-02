# Bulud for Android

The app of [Bulud](..) for phones with Android 10 or newer.

- **Your files on the phone.** The folder `Bulud` in the phone's storage and your files in Bulud stay the same. Both ways, or only one.
- **Photos and videos** go to Bulud soon after you take them, with their date. What you crop or edit there comes back to the gallery.
- **Everything else too:** search, share, links, stars, trash, earlier versions, films and music, uploads from other apps.
- **Word, Excel, PDF, tables, text and pictures** open and change with the page of Bulud, right in the app.
- **A lock** with your finger, face or PIN, a light and a dark look, and English, German and Azerbaijani.

## Install it

In Bulud, open your profile and choose "Bulud for Android". Or take [`Bulud.apk`](https://github.com/ElmanAASTANOV/pi-remote-apps/releases/download/bulud-android/Bulud.apk) on the phone and open it. Android asks if your browser may install apps: allow it.

Then "Open in the app" on the same page fills in the address. The app also finds Bulud in your Wi-Fi by itself, or you type the address. It looks at each IP for port 8099, so it can't find a Bulud that you reach only by a web address: type that one.

## The address and the account

Change both at any time under Settings, "Server and account".

| You type | The app tries |
|---|---|
| `192.168.1.20` | port 8099 first, then 80 |
| `192.168.1.20:8100`, `raspberrypi.local` | what you typed |
| `cloud.example.com` | `https` first, then `http` |
| `https://cloud.example.com` | only `https` |

- **The same Bulud at another address:** you stay signed in, and the sync goes on. Before the app shows its ticket to the new address, that one has to prove that it knows the ticket already.
- **Another Bulud, or another person:** it asks for the password. The sync stops until you turn it on again, so that no file gets to the wrong place.
- **Something typed wrong** changes nothing. What worked goes on.

## Good to know

- **How often:** what you do in the app syncs at once. Besides, it looks for changes each minute, or as often as you choose. For less than 15 minutes, Android shows a small notice all the time. While the phone sleeps, it waits longer.
- **While nothing changes,** Bulud answers with a few bytes. Files that somebody puts on the disk of the device without Bulud show up within an hour, or when you press "Sync now".
- **Xiaomi, Huawei and some others** stop apps in the background. Allow autostart in the settings of the phone, and press "Allow sync in the background" on the page Sync.
- **Deleting on the phone** leaves the file in Bulud, unless you turn on "Delete in Bulud too". Before more than 20 files go at once, and more than half of them, the app asks.
- **Changed on both sides:** both files stay. The one from the phone gets "(from the phone)" in its name.
- **A broken upload** goes on where it stopped.
- **New versions:** once a day, when you open it, the app asks GitHub for one. It installs nothing without you.
- **What it keeps:** the ticket that Bulud gave it, never the password. You can end it in Bulud under Devices.

## Build it

It needs JDK 21 and the Android SDK.

| Command | What it does |
|---|---|
| `./gradlew assembleDebug` | Builds the app to try it out |
| `./gradlew testDebugUnitTest lintRelease` | Runs the tests and the checks that GitHub does too |
| `scripts/new-key` | Makes the key that signs the app, once, and gives it to GitHub |

A new version needs a higher `appVersion` in `app/build.gradle.kts` and a part in `CHANGES.md`. After the merge, GitHub signs it and puts it into the release [`bulud-android`](https://github.com/ElmanAASTANOV/pi-remote-apps/releases/tag/bulud-android). The key lies in `~/.tauri/bulud-android.p12`, with its password beside it. Keep a copy of both: phones take an update only if the same key signed it.

| Where | What |
|---|---|
| `data/` | The server, the account, files, and small pictures of what the phone sends |
| `sync/Plan.kt` | Compares Bulud, the phone and the last sync, and says what to do. It has most of the tests |
| `sync/` | The rest of the sync, photos, uploads and downloads |
| `ui/` | The screens. `WebScreen.kt` shows pages of Bulud, which know by the name of the browser that they are in the app |

The font is [Geist](https://github.com/vercel/geist-font), under the SIL Open Font License, see `../pi/web/fonts/LICENSE`. The libraries are AndroidX, Media3, OkHttp, Coil and kotlinx, all under the Apache License 2.0.
