# Apps for Pi Remote

All apps in the Store of [Pi Remote](https://github.com/ElmanAASTANOV/pi-remote), the app that shows a Raspberry Pi as a desktop on your computer and phone.

| App | Category | What it does | What runs on the Pi |
|---|---|---|---|
| [Tasks](apps/tasks) | Productivity | A board for what there is to do, kept in one text file | Nothing |
| [Stoker](apps/stoker) | Services | Keeps your own apps running, also after a restart | A small program |
| [Flue](apps/flue) | Services | Gives your apps web addresses and https | A small program |
| [Database Viewer](apps/database-viewer) | Developer tools | Looks into SQLite files, without copying them | A small program, only while it answers |
| [Webhook Catcher](apps/webhook-catcher) | Developer tools | Shows what other services send to you, as it arrives | A small program, only while it catches |
| [Uptime](apps/uptime) | Services | Watches your services, and tells you when one stops | A small program |
| [Karvan](apps/karvan) | Developer tools | Sends requests from your Pi and shows the answer | A small program, only while it sends |
| [Ulduz](apps/ulduz) | Services | Your films, for everybody at home, on every screen | A small program |
| [Picraft](apps/picraft) | Games | A block world to build and explore together | A small program |
| [Bulud](apps/bulud) | Services | Your own cloud drive, for everybody at home. With an [app for Android](apps/bulud/android) | A small program |
| [Speed Test](apps/speed-test) | Services | Finds what is slow: internet, Wi-Fi or memory card | A small program, only while it tests |

You get them in Pi Remote, with one click in the Store. There is nothing to download here, besides [Bulud for Android](https://github.com/ElmanAASTANOV/pi-remote-apps/releases/tag/bulud-android).

## Make an app of your own

[GUIDE.md](GUIDE.md) shows the way from an idea to the Store: which types of apps there are, how to build the window, and what an app may do.

```sh
pnpm install
./new shopping-list
./try shopping-list
```

## Languages

The apps speak English, German and Azerbaijani. They take the language that you chose in Pi Remote, from version 0.26.0 of it.

## What is where

| Folder | What is in it |
|---|---|
| `apps/` | One folder for each app |
| `starter/` | What `./new` copies |
| `kit/` | What an app talks to Pi Remote with, and the look |
| `trying/` | The pretend Pi of `./try` |
| `scripts/` | The build, the rules, the tests on Linux and the signing |

| Command | What it does |
|---|---|
| `./check` | Checks all apps, or those you name |
| `node scripts/build.mjs` | Builds the Store into `dist` |
| `scripts/build-pi stoker` | Builds a program for each processor: `arm`, `arm64`, and `amd64` for Intel and AMD. All but Stoker also need zig, and most need cargo-zigbuild |
| `scripts/test-pi stoker` | Runs all its tests in a container. Needs Docker. On ARM, it runs a few of them as on the first Pi Zero, or with `CHIP=amd64` before it as on Intel or AMD |

## How an app gets to your Pi

After each merge, GitHub builds the apps whose version is new, runs their tests, and signs one list of all apps. Both go into the release [`store`](https://github.com/ElmanAASTANOV/pi-remote-apps/releases/tag/store). Pi Remote reads that list, checks the signature, downloads what you want and sends it to the Pi over SSH. The Pi itself needs no internet. More in [SECURITY.md](SECURITY.md).

[MIT](LICENSE)
