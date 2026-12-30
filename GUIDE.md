# Make an app for Pi Remote

[Pi Remote](https://github.com/ElmanAASTANOV/pi-remote) shows a Raspberry Pi as a desktop on a computer, and as a phone on a phone, over SSH. An app from you adds one more thing people can do with their Pi. They get it from the Store with one click.

You write a window in HTML, CSS and JavaScript. The Store installs, updates and deletes it.

1. [Choose a type](#1-choose-a-type)
2. [Copy the starter app](#2-start)
3. [Fill in `app.toml`](#3-describe-it-in-apptoml)
4. [Build the window](#4-build-the-window)
5. [Try it](#5-try-it)
6. [Open a pull request](#6-bring-it-to-the-store)

## 1. Choose a type

Ask what has to run on the Pi.

| Type | What runs on the Pi | Example | Can you make one today? |
|---|---|---|---|
| `window` | Nothing. The app reads and saves files through Pi Remote | [Tasks](apps/tasks) | **Yes** |
| `tool` | A program, only while somebody looks at the window | A check of the disk | Not yet |
| `service` | A program all the time, also when Pi Remote is closed | A bot | Not yet |
| `system` | A program that other apps build on | [Stoker](apps/stoker), [Flue](apps/flue) | No, only these two |

- **`window` is the lightest.** It uses no memory on the Pi. If your idea works with files alone, take it.
- **`tool` and `service` are planned.** `./check` refuses them for now. If your idea needs one, open an issue and tell us about it.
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
  window/index.html  the window
```

The name of the folder is also the `id` of the app. It has 1 to 40 small letters, digits and dashes, and never changes.

The starter app is a small note that saves itself. It already does the hard part right: it never writes over the changes of somebody else.

## 3. Describe it in app.toml

```toml
id = "shopping-list"
name = "Shopping List"
about = "What to buy, for everybody at home"   # one sentence, up to 60 letters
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

### Show it at its best

The page of your app in the Store shows its colour, its icon, your `points` and one picture.

- Take a colour from your icon. White text has to be easy to read on it.
- Take the picture of the whole window with sample data, about 1100 points wide. Up to 90 kB.
- On a Mac: ⇧⌘4, then the space bar, then click the window. Then `cwebp -q 80 -resize 1100 0 window.png -o picture.webp`.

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
| `pi.files.pick({ title, path, ending })` | Lets somebody choose a file, or a name for a new one. Gives `{ path, exists }` or `null` |
| `pi.files.use(path)`, `pi.files.used()` | Remembers the picked file, also after somebody moved or renamed it |
| `pi.files.open(path)` | Shows it in the Text Editor |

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
| `pi.question(title, text, answers)` | Asks with up to three answers. Gives the number of the answer, or `null` |
| `pi.keep(key, value)`, `pi.kept(key)` | Remembers a choice on this computer or phone |
| `pi.unsaved(true)` | Pi Remote waits with closing the window. Say `false` once all is saved |
| `pi.onFront(run)` | Runs when the window comes to the front. Read your files again here |
| `pi.onBack(run)` | Runs when somebody goes back on a phone. Use it to close what lies over your page |
| `pi.buzz()` | A short tap to feel, on a phone |

Each error has a `message` that you can show as it is, and a `kind`: `missing`, `exists`, `changed`, `denied`, `invalid`, `stopped` or `other`. All calls and their types are in [kit/kit.ts](kit/kit.ts).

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
- **The top left corner on a phone** belongs to the button that leads home. A header with the class `bar` keeps clear of it.
- **Keyboard:** everything works without a mouse, and you can see where you are.
- **Colour is never the only sign.** Add a word or a shape.
- **Three states:** show something while it loads, when there is nothing yet, and when it fails.
- **Words:** short and plain. "The disk is not plugged in", not "Error: ENODEV".

## 5. Try it

```sh
./try shopping-list      # with a pretend Pi. It builds again each time you load the page
./check shopping-list    # the same checks as on GitHub
```

The page of `./try` has links for the size of a phone, for a Pi without your files, and for a file that may only be read. "Somebody else saves" changes the file behind your back.

Before you send it, go through this list:

- [ ] Light and dark, computer and phone
- [ ] Only the keyboard
- [ ] The file is missing, empty, very large, or may not be changed
- [ ] Somebody else saves while the window is open
- [ ] An update from the last version, with old data

## 6. Bring it to the Store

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

Raise `version` in `app.toml`, write in `CHANGES.md` what is new, and open a pull request. A version that is out never changes.

| Change | Example |
|---|---|
| A repair | 0.1.0 → 0.1.1 |
| Something new | 0.1.1 → 0.2.0 |
| Old data or habits no longer fit | 0.2.0 → 1.0.0 |

A new version has to read what every older one wrote.

### Report a hole

Report it privately, not in a public issue. [SECURITY.md](SECURITY.md) says how.
