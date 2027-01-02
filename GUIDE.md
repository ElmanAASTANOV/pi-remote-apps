# Make an app for Pi Remote

[Pi Remote](https://github.com/ElmanAASTANOV/pi-remote) shows a Raspberry Pi as a desktop on a computer, and as a phone on a phone, over SSH. An app from you adds one more thing people can do with their Pi. They get it from the Store with one click.

You write a window in HTML, CSS and JavaScript, and a small program for the Pi if you need one. The Store installs, updates and deletes both.

1. [Choose a type](#1-choose-a-type)
2. [Copy the starter app](#2-start)
3. [Fill in `app.toml`](#3-describe-it-in-apptoml)
4. [Build the window](#4-build-the-window), also [in other languages](#speak-the-language-of-the-user)
5. [Add a program, if you need one](#5-add-a-program)
6. [Try it](#6-try-it)
7. [Open a pull request](#7-bring-it-to-the-store)

## 1. Choose a type

Ask what has to run on the Pi.

| Type | What runs on the Pi | Example | Can you make one today? |
|---|---|---|---|
| `window` | Nothing. The app reads and saves files through Pi Remote | [Tasks](apps/tasks) | **Yes** |
| `tool` | A program, only while it answers the window | [Database Viewer](apps/database-viewer) | **Yes**, since Pi Remote 0.21.0 |
| `service` | A program that goes on when Pi Remote is closed | [Webhook Catcher](apps/webhook-catcher) | **Yes**, since Pi Remote 0.21.0 |
| `system` | A program that other apps build on | [Stoker](apps/stoker), [Flue](apps/flue) | No, only these two |

- **`window` is the lightest.** It uses no memory on the Pi. If your idea works with files alone, take it.
- **`tool` comes next.** Take it if you have to look into something that is not plain text, or that is too large to send. Nothing runs between two answers.
- **`service` costs the most,** since it takes memory as long as it runs. The user starts and stops it.
- **A program of your own** can already run on a Pi all the time without the Store: add it under Services in Pi Remote.
- **A website is not an app.** Publish it in Pi Remote, under Web.

## 2. Start

You need Git, [Node](https://nodejs.org) 22 or newer, and pnpm. Fork this repository, then:

```sh
pnpm install
./new shopping-list      # makes apps/shopping-list from the starter app
./try shopping-list      # opens it in your browser, with a pretend Pi
```

```
apps/shopping-list/
  app.toml           what the app is and what it may do
  icon.svg           64 × 64, no text, nothing from outside
  picture.webp       the app at work, for its page in the Store
  picture-dark.webp  the same on a dark screen. You may leave it out
  README.md          what it does, and what it can't do
  CHANGES.md         one part for each version
  texts.toml         what the Store says about it in other languages. You may leave it out
  window/index.html  the window
  pi/                the program, if it has one
```

The name of the folder is also the `id` of the app. It has 1 to 40 small letters, digits and dashes, and never changes.

The starter app is a small note that saves itself. It already does the hard part right: it never writes over the changes of somebody else.

## 3. Describe it in app.toml

```toml
id = "shopping-list"
name = "Shopping List"
about = "What to buy, for everybody at home"   # one sentence, up to 60 letters
category = "productivity"             # where the Store lists it, see below
color = "#3a8f5c"                     # its page in the Store has this colour
points = [                            # what it is good for: 1 to 4 lines of up to 90 letters
  "Everybody at home adds to the same list",
  "Works in the shop, on the phone",
]
version = "0.1.0"
type = "window"
pi-remote = "0.20.0"                  # the oldest version of Pi Remote it works with
needs = []                            # "stoker" or "flue", if it is of no use without them
may = ["change:~/shopping.txt"]       # what it may do

[window]
size = [560, 420]                     # on a computer. A phone gives it the full screen
```

The category says what your app is for, not how it runs:

| `category` | In the Store | For apps that |
|---|---|---|
| `services` | Services | run services on the Pi, reach them or watch them, such as Stoker, Flue and Uptime |
| `productivity` | Productivity | help people to get things done, such as Tasks |
| `developer` | Developer tools | help to build and test software, such as Database Viewer, Karvan and Webhook Catcher |
| `games` | Games | are for fun, such as Picraft. A Pi Remote that does not know this category yet shows them under all apps |

If you change only the category, the version stays as it is.

Two more keys are there if you need them:

```toml
opens = ["db", "sqlite"]              # Files opens files with these endings in your app

[service]                             # only for the type service, which also needs "stoker"
port = 8095                           # Pi Remote takes another one if this one is in use
memory_limit_mb = 24                  # Stoker starts it again if it uses more
copies = true                         # only if it can run several times at once, see part 5
```

### Show it at its best

The page of your app in the Store shows its colour, its icon, your `points` and one picture.

- Take a colour from your icon. White text has to be easy to read on it.
- Take the picture of the whole window with sample data, about 1100 points wide. Up to 90 kB.
- On a Mac: ⇧⌘4, then the space bar, then click the window. Then `cwebp -q 80 -resize 1100 0 window.png -o picture.webp`.

### Say it in other languages

Pi Remote speaks English, German (`de`) and Azerbaijani (`az`). `texts.toml` holds what the Store says about your app in the other two. A language that you leave out shows in English.

```toml
version = "0.1.0"                     # the version these texts belong to, the same as in app.toml

[de]
about = "Was zu kaufen ist, für alle zu Hause"
points = [                            # as many as in app.toml, in the same order
  "Alle zu Hause schreiben auf dieselbe Liste",
  "Geht auch im Laden, am Telefon",
]
changes = ["Die erste Version"]       # as many lines as CHANGES.md has for this version
```

The limits are those of `app.toml`. If you change only `texts.toml`, the version of your app stays as it is. The name of the app is the same everywhere.

### The picture

The picture is not on the Pi. Pi Remote gets it from GitHub once, when somebody opens the page of your app.

### What it may do

People see this list before they click "Get". Ask for as little as you can. If an update asks for more, they are asked again.

| In `may` | What it allows |
|---|---|
| `read:~/Music` | Read this file or folder |
| `change:~/shopping.txt` | Read, make, change and trash this file, or files in this folder |
| `people` | See who can sign in to the Pi |
| `status` | Follow the load, memory, temperature and disks of the Pi |

`~` is the home folder of whoever uses the app. A file that somebody picks in your window needs no entry.

## 4. Build the window

The window is a web page in a **closed box**. It has no network, and it can't reach Pi Remote or the Pi by itself. It asks the kit, and Pi Remote checks each request against `app.toml`.

There are two ways:

- **Plain files:** write `index.html`, `app.js` and `style.css`. `kit.js` and `kit.css` are put beside them, and the kit is `pi`. See [starter/window](starter/window).
- **With TypeScript or Preact:** write `main.ts` or `main.tsx`. It gets bundled into `main.js` and `main.css`, and you write `import { pi } from 'kit'`. See [apps/tasks/window](apps/tasks/window).

```html
<!doctype html>
<meta charset="utf-8">
<title>Shopping List</title>
<link rel="stylesheet" href="kit.css">
<body>
<pre id="list">Reading…</pre>
<script src="kit.js"></script>
<script src="app.js"></script>
```

```js
const list = document.querySelector('#list')

async function show() {
  try {
    const file = await pi.files.read('~/shopping.txt')
    list.textContent = file.text
  } catch (error) {
    list.textContent = error.kind === 'missing' ? 'Nothing to buy' : error.message
  }
}

pi.onFront(show)
show()
```

### What the kit can do

**Files**

| Call | What it does |
|---|---|
| `pi.files.read(path)` | Gives `{ text, version, writable }` |
| `pi.files.write(path, text, version)` | Saves, and gives `{ version }`. Fails with `changed` if somebody else saved in the meantime |
| `pi.files.create(path, text)` | Makes a new file. Fails with `exists` if there is one |
| `pi.files.trash(path)` | Puts it into the Trash |
| `pi.files.pick({ title, path, ending })` | Lets somebody choose a file, or a name for a new one. Gives `{ path, exists }` or `null`. With several endings in a list, only a file that is there |
| `pi.files.use(path)`, `pi.files.used()` | Remembers the picked file, also after somebody moved or renamed it |
| `pi.files.open(path)` | Shows it in the Text Editor |
| `pi.opened`, `pi.onFile(run)` | The file that Files opened your app with, and each later one, also one that somebody drops on the window. Needs `opens` |
| `pi.onHover(run)` | Somebody holds such a file over the window |

**The Pi**

| Call | What it does |
|---|---|
| `pi.device` | `name`, `model`, `chip`, `memory`, `user`, `home`, and `phone`, which is `true` on a phone |
| `pi.people()` | Who can sign in. Needs `people` |
| `pi.status(run)` | Follows the load of the Pi. Needs `status`. Gives a way to stop |
| `pi.every(seconds, read)` | Reads now and then again, every 10 seconds or more, while somebody looks. Gives a way to stop |

**The screen**

| Call | What it does |
|---|---|
| `pi.tell(text, { bad, button, run })` | Shows a short message, with a button if you like, such as "Undo" |
| `pi.menu(items, { x, y, title })` | Opens a menu, or a sheet on a phone. Gives the number of the choice, or `null` |
| `pi.question(title, text, answers, safe)` | Asks with up to three answers. `safe` is the number of the one that changes nothing, such as "Cancel", counted from 0. Gives the number of the answer, or `null` |
| `pi.language` | `en`, `de` or `az`, as chosen in Pi Remote |
| `pi.speak(en, { de, az })` | Gives `say`, for texts in that language. See [below](#speak-the-language-of-the-user) |
| `pi.keep(key, value)`, `pi.kept(key)` | Remembers a choice on this computer or phone |
| `pi.unsaved(true)` | Pi Remote waits with closing the window. Say `false` once all is saved |
| `pi.onFront(run)` | Runs when the window comes to the front. Read your files again here |
| `pi.onBack(run)` | Runs when somebody goes back on a phone. Use it to close what lies over your page |
| `pi.buzz()` | A short tap to feel, on a phone |

Each error has a `message` that you can show as it is, and a `kind`: `missing`, `exists`, `changed`, `denied`, `invalid`, `stopped` or `other`. All calls and their types are in [kit/kit.ts](kit/kit.ts).

**The program**, for the types `tool` and `service`. See [part 5](#5-add-a-program).

| Call | What it does |
|---|---|
| `pi.ask(name, data, file)` | Asks it once, and gives its answer |
| `pi.follow(name, data, onPart, onError)` | Hears each line it says, while somebody looks. Gives a way to stop |
| `pi.save(title, name, data, file)` | Saves what it writes as a file on the computer or phone |
| `pi.service.state()`, `start()`, `stop()` | How the service is: `{ running, problem, addresses, instances }` |
| `pi.service.address()` | Opens the form for its web address |
| `pi.service.instances()` | Opens its settings in Service Manager, at the number of copies. Only where `state` tells `instances` |

### Speak the language of the user

The user chooses the language in Pi Remote, and your app takes the same one. **So don't add a setting for it.** When it changes, Pi Remote loads your window again. A Pi Remote before 0.26.0 does not tell the language, and then your app is in English.

Give each text a name, and write it down once for each language:

```js
const { say } = pi.speak(
  { empty: 'Nothing to buy', things: { one: '{n} thing', other: '{n} things' }, from: '{name} wrote this' },
  {
    de: { empty: 'Nichts zu kaufen', things: { one: '{n} Ding', other: '{n} Dinge' }, from: '{name} hat das geschrieben' },
    az: { empty: 'Alınası heç nə yoxdur', things: '{n} şey', from: 'Yazan: {name}' },
  },
)
list.textContent = say('things', { n: 3 })
```

- **Always a whole sentence.** Never put one together from parts, since the order of words differs.
- **`{n}` picks the form** for one or many, and is written as a number of that language.
- **Leave room.** German is often a third longer than English.
- **Errors from Pi Remote** come in the right language already.
- **What people wrote stays as it is,** and so do the names of files and what the Pi itself says.

With TypeScript, keep one file for each language and take `speak` from `kit/language`. It tells you about a missing text or value before anybody sees it. There are also `count`, `bytes`, `list` and `dates` for numbers, sizes, lists and dates, and `kit/rich` for texts with elements in them. [apps/karvan/window/texts](apps/karvan/window/texts) shows all of it.

If you leave out a language, put the English texts in its place: `pi.speak(en, { de: en, az: en })`.

### Go easy on the Pi

A small Pi has one slow core. Pi Remote keeps a few connections for everything, and all apps share them. **An app never gets a connection of its own.** Pi Remote does this for you, and `./try` does the same:

- One request of an app runs at a time. The others wait.
- An app gets 30 requests a minute. More have to wait.
- Nothing is read while the window is closed or minimized. Saving always goes through.
- If two apps ask for the same file at the same moment, it is read once.

So read when the window comes to the front, not on a timer. If you do need a timer, use `pi.every`.

### What the box does not allow

- **Nothing from the internet:** no `fetch`, no web fonts, no pictures from elsewhere. Put all of it into `window/`.
- **No HTML from text:** `innerHTML` and the like fail. Make elements with `document.createElement`, or use Preact.
- **Links only to stylesheets,** written exactly as `<link rel="stylesheet" href="style.css">`.
- **No inline scripts, no `eval`, no `localStorage`.** Use `pi.keep` to remember something.
- **`autofocus` does nothing.** Call `focus()` yourself.
- **Size:** up to 3 MB in 60 files. A small app has less than 100 kB.

### Save with care

People open the same Pi from a computer and a phone, and also change files by hand.

- Always give `write` the `version` you read. On `changed`, read again and put your change on top. [board.ts](apps/tasks/window/board.ts) shows how.
- Keep data in a form people can read, such as Markdown, JSON or CSV. It belongs to them, not to your app.
- Keep the parts of a file that you don't understand.

### Make it look right

- **Colours:** use those of the kit, such as `--text`, `--dim`, `--window`, `--card`, `--accent`, `--good` and `--bad`. They follow light and dark by themselves. For colours of your own, write a block `@media (prefers-color-scheme: dark) { … }`. The build puts it into `dark.css`, and the kit uses that file also when the user chose dark only in Pi Remote.
- **Sizes on a computer:** write `calc(13 * var(--px))` instead of `13px`, since people can choose larger text.
- **Phone:** `<html>` has the class `phone` there, and `desk` on a computer. It must work at 360 pixels wide, and all you tap is at least 48 pixels high.
- **The top left corner on a phone** belongs to the button that leads home. A header with the class `bar` keeps clear of it. Once you use `pi.onBack`, that button makes room, so put your own way back there.
- **Keyboard:** everything works without a mouse, and you can see where you are.
- **Colour is never the only sign.** Add a word or a shape.
- **Three states:** show something while it loads, when there is nothing yet, and when it fails.
- **Words:** short and plain. "The disk is not plugged in", not "Error: ENODEV".

## 5. Add a program

The program is written in Rust and lies in `apps/<id>/pi`. Its name is the id of the app. GitHub builds it for every Pi, down to the first Zero, and for PCs and servers with an Intel or AMD processor. The Store sends the one that fits. `./new` makes an app of the type `window`, so take `pi/` from [Database Viewer](apps/database-viewer/pi) or [Webhook Catcher](apps/webhook-catcher/pi) and change `type` in `app.toml`.

### How the window and the program talk

Pi Remote starts the program and passes on one line of JSON. It answers with one line and ends:

```
in    {"do":"rows","table":"orders","page":2}
out   {"ok":{"rows":[…]}}
or    {"error":{"kind":"missing","message":"The file is gone"}}
```

`do` is the name in `pi.ask(name, data)`, and `data` is beside it. The kinds are those of the kit, and people see the message as it is.

- **A `tool`** gets the file as its only argument, if there is one: `program /home/pi/shop.db`. It has to be a file that somebody chose, dropped or opened with your app.
- **A `service`** is started twice. Stoker runs `program` without arguments, with `PORT`, `DATA` and `OWNER` in its environment. The window asks `program window`, with `DATA` only. How these two meet is up to you. Webhook Catcher uses a socket in `DATA`.
- **`program version`** prints the version and ends. Pi Remote runs it once to see if the program works on this Pi.
- **`pi.follow`** keeps the input open. When it ends, nobody looks any more, and your program has to end too.
- **`pi.save`** takes all that the program writes as the file. If something goes wrong, write the error to stderr and end with 1. Then nothing is saved.

An answer has up to 2 MB. Send only what shows.

### What the program says

**The program speaks English, and the window translates.** So its logs stay easy to search, and it needs no memory for languages.

Put the sentences of its errors into a table, just as they stand in the source, with the values in braces:

```json
{ "{host} has no name": { "de": "{host} hat keinen Namen", "az": "{host} üçün ad yoxdur" } }
```

`pi.learn(table)` teaches them to the window. From then on, errors arrive in the language of the user, and a sentence that nobody taught stays in English. If another field of an answer holds a sentence, show it with `pi.said(text)`.

Each question also has a `language`, beside `do`. You need it only if your program reaches people without the window. Uptime keeps the last one for its [messages](apps/uptime/pi/src/said.rs), and Ulduz for its page in the browser. Only the user who got the app chooses it.

### Who it runs as

- A `tool` runs as whoever uses the window, so it can do all that they can. It has no other limit, and we read it with care for that reason.
- A `service` runs as a user of its own, `app-<id>`. `DATA` is its only folder. It never runs as root, and does not start with the Pi unless somebody turns that on. `OWNER` is the number of the user who got the app. Answer only them and root.
- When somebody removes the app, the program, its user and `DATA` go.

### Run it several times

Service Manager can run up to 20 copies of a service, and Flue shares the visitors between them. For an app from the Store that is off, and the user can't turn it on. Set `copies = true` under `[service]` only if all of this is true:

- **Each instance has the same answer.** They share `DATA`, but not their memory. Settings, logins and uploads have to be in `DATA`, and a change has to count for all at once, without a new start.
- **Two never change the same thing at the same moment.** A lock inside the program does not stop the others. Use one of the system, such as `File::lock`, which ends by itself if an instance dies.
- **What happens by itself happens once.** That goes for messages, clean-ups and looks at the disk.
- **The window gets an answer as long as one of them runs.** So each one needs a socket of its own.
- **An instance may end at any time.** Stoker restarts them one by one, and during an update the old version runs beside the new one.

[Bulud](apps/bulud/pi/src/turns.rs) and [Ulduz](apps/ulduz/pi/src/turns.rs) do it with a small file that you can copy. Test it with three of them, as their `several_…` tests do.

### Keep it small

The first Zero has one slow core and 512 MB for everything.

- Aim for a few MB of memory, also for large files. Read piece by piece.
- Give each question a limit in time.
- Write tests that run the finished program, in `pi/tests/live.rs`. `scripts/test-pi` runs them on Linux, on ARM and on Intel or AMD, and a few of them on the chip of the Zero.

## 6. Try it

```sh
./try shopping-list      # with a pretend Pi. It builds again each time you load the page
./check shopping-list    # the same checks as on GitHub
```

An app with a program needs Rust. `./try` builds the program for your computer and runs the real one. A `sample.mjs` in the folder of the app can make files to try it with.

The page of `./try` has links for the size of a phone, for German and Azerbaijani, for a Pi without your files, and for a file that may only be read. "Somebody else saves" changes the file behind your back.

Before you send it, go through this list:

- [ ] Light and dark, computer and phone
- [ ] German and Azerbaijani, above all on the phone, where long words may not fit
- [ ] Only the keyboard
- [ ] The file is missing, empty, very large, or may not be changed
- [ ] Somebody else saves while the window is open
- [ ] An update from the last version, with old data

## 7. Bring it to the Store

1. Open a pull request with one app in it.
2. GitHub runs the checks.
3. One of us reads the source, tries the app and answers in the pull request.
4. After the merge, GitHub builds the app, signs the list and publishes both. People see it the next time they open the Store.

We take only source, never finished programs. Your app gets the [license](LICENSE) of this repository.

**We say no to** an app that

- does what Pi Remote or another app does already, without a good reason
- asks for more than it needs, or hides what it does
- collects data, shows ads or needs an account without a good reason
- uses the name or the icon of somebody else

### Send an update

Raise `version` in `app.toml`, write in `CHANGES.md` what is new, translate that in `texts.toml` if you have one, and open a pull request. A version that is out never changes.

| Change | Example |
|---|---|
| A repair | 0.1.0 → 0.1.1 |
| Something new | 0.1.1 → 0.2.0 |
| Old data or habits no longer fit | 0.2.0 → 1.0.0 |

A new version has to read what every older one wrote.

### Report a hole

Report it privately, not in a public issue. [SECURITY.md](SECURITY.md) says how.
