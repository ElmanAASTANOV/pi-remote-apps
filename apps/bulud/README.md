# Bulud

Bulud is your own cloud drive. *Bulud* is Azerbaijani for cloud.

- **Files in any browser.** Upload, sort, search, star and share them. A broken upload goes on where it stopped.
- **Word, Excel, PDF, pictures and text** open and change right in the browser. The device only hands out and takes back the file, so this works on the first Pi Zero W too.
- **CSV as a table and JSON as a tree.** Sort, find and change them. What you don't touch stays in the file as it was.
- **Large, medium or small icons, or a list**, and a filter by type, time and size, or for what is starred or shared. It looks into all folders below, up to 20,000 files.
- **Your own background** on the first page, from your computer or from your photos in Bulud.
- **Activity.** Each person sees who added, changed, moved, shared or deleted something in their files and in those shared with them. It goes back 180 days. What somebody does directly on the disk of the device is not in it.
- **A drive on your computer.** Finder, Explorer and the file managers of Linux show Bulud like a disk (WebDAV).
- **An account for each person**, with as much space as you give them.
- **Plain files with real names**, in a folder that you choose.
- **An app for Android** that keeps your files on the phone and saves your photos. See below.

## The first start

Open Bulud in Pi Remote and choose the folder. Then create an account: a username, and how much space it gets. The slider ends at what the disk still has to give. Afterwards the window shows a link and its QR code. The new person opens it and chooses a password. You can give them a first password instead.

Only this window makes accounts. It shows usernames and sizes, never the files, names or photos of people.

| | |
|---|---|
| Deactivate | Nobody can sign in with the account, and its links stop. The files stay |
| Remove | Deletes the account and all its files, after a question |
| A smaller limit | Files that are there stay. New ones don't fit until there is room |

## The folder

Each account has a folder with its username, and the files lie in it as they are called in Bulud. You may add files there with Files, and Bulud finds them. `.bulud` holds the trash, earlier versions and small pictures. Trash and versions count into the space of a person. The trash empties itself after 30 days, and Bulud keeps up to ten earlier versions of a file.

Bulud does not move files when you choose another folder. Move them first, then choose it.

## What opens in the browser

| | |
|---|---|
| Word (`.docx`) | Read and edit |
| Excel (`.xlsx`) | Read and edit cells and formulas. Saving changes only these cells, so charts, colours and the rest stay. It can't change the look of cells or add rows yet |
| PDF | Read. **Edit** lets you fill in, write, draw, mark, and turn, move, remove or add pages |
| Pictures | Crop, size, turn, light, draw, and save as JPG, PNG or WebP |
| CSV, up to 25 MB | A table to sort and search. **Edit** changes cells, rows and columns |
| JSON, up to 8 MB | A tree or its text, with the line of a mistake. **Edit** changes, adds, renames and deletes |
| Text, Markdown, code | Read and edit |
| Films and music | Play, if the browser knows the format |
| `.doc`, `.xls`, PowerPoint | Only download |

Two people can't type in the same file at once. Whoever saves second gets asked which one to keep.

## On an Android phone

[Bulud for Android](android) keeps the folder `Bulud` on the phone the same as your files here, sends new photos and videos, and plays films. Open your profile in Bulud and choose "Bulud for Android": a computer shows a code to scan, and a phone shows the two steps. The app knows the address then.

The app comes [from GitHub](https://github.com/ElmanAASTANOV/pi-remote-apps/releases/tag/bulud-android) and is not in the Play Store. It needs Android 10 or newer, and this Bulud 0.4.0 or newer.

## What it needs

| | |
|---|---|
| Memory | About 4 MB, also after thousands of visits. Measured on a virtual Pi Zero W, not yet on a real one |
| Small pictures | The browser draws them during the upload: photos, films, and the first page of PDF, Word, Excel, PowerPoint and text files. Of files that came another way the device shrinks the photos, one after the other, with up to 100 MB for a moment. The browser draws the others when somebody first sees them |
| Disk | 200 MB always stay free |

## Several at once

"Change" beside the instances opens Service Manager, where Bulud can run up to 20 times. Flue then shares the visitors between them. What for? If one restarts or fails, the others go on. Each needs its own memory, and on a Pi with one core they are not faster.

All of them know the same: settings, sign-ins and files. A change in the window counts for all at once, without a restart. An upload in the browser goes on at another one if its own stops. A copy to the drive starts again.

## Keep it safe

At home the address begins with `http`, so whoever is in your network could read along. Give Bulud an address with `https` through Flue before you use it from outside. Each person can also turn on a code from the phone for signing in.

Bulud uses pdf.js, docx-editor, IronCalc, pdf-lib and the font Geist. Their licences are in `pi/web/vendor` and `pi/web/fonts`.
