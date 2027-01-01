# Ulduz

Ulduz shows your films in every browser at home. *Ulduz* is Azerbaijani for star.

- **Watch** on a TV, computer or phone. It remembers where you stopped, shows subtitles, and offers the next part of a series.
- **Upload in the browser**, with cover, director, genres and story. A broken upload goes on where it stopped.
- **No accounts.** Everybody in your network can watch. One password protects adding, changing and deleting films.
- **Your films stay yours.** They are plain files in a folder that you choose, with `.nfo` files as Kodi writes them.

## The first start

Open Ulduz in Pi Remote. It asks for two things:

1. **A password** for adding, changing and deleting films. There is no default one. Until you choose it, nobody can upload.
2. **The folder for the films.** It offers `~/Films`, and the folder `Films` on each disk. For any other, click your way through your folders, or make a new one there.

Then the window shows the address, and a code for the camera of a phone. **Give it an easy address** opens the form for a name such as `ulduz.local`. That needs Flue, and without it you get to Flue in the Store. Forgot the password? Choose a new one in the same window.

Shall Ulduz start with the device? Turn that on in the Service Manager.

## The folder

| | |
|---|---|
| Copy films yourself | Put them into the folder with Files. Ulduz finds them, also in folders below |
| Remove Ulduz | The films, covers and `.nfo` files stay. Only the settings, the list and small pictures go |
| Choose another folder | The old films stay where they are. Ulduz shows only those in the new one |
| Sticks with exFAT, FAT or NTFS | Ulduz shows the films there but can't add any, since such a disk knows no users. Copy them there with Files, or format the disk as ext4 |

Ulduz runs as a user of its own. So the window gives this user access to the folder you choose, with an access list (ACL). On the way there it may only pass through, and can't see what else is in your home.

| File | What it does |
|---|---|
| `Sintel (2010).mp4` | The film. Title and year come from the name |
| `Sintel (2010).jpg` | The cover. JPG, PNG or WebP |
| `Sintel (2010)-fanart.jpg` | A wide picture for the top of the page |
| `Sintel (2010).en.srt` | Subtitles, with the language in the name. SRT or VTT |
| `Sintel (2010).nfo` | Title, year, story, genres, director and series |

## What plays

Ulduz never converts a film on the device, because a small Pi is too slow for that. **MP4 with H.264 and AAC plays everywhere.** An MKV becomes an MP4 in your browser during the upload, without a loss of quality. Browsers can't play AC-3 or DTS sound. The page then shows the command that converts the film on your computer.

## What it needs

| | |
|---|---|
| Memory | About 3 MB with 400 films, also after thousands of visits. Measured on 64-bit Linux and not yet on a Pi |
| Making small covers | Up to 100 MB for a moment, one after the other |
| Disk | 200 MB always stay free |

## Several at once

"Change" beside the instances opens Service Manager, where Ulduz can run up to 20 times. Flue then shares the visitors between them. What for? If one restarts or fails, the others go on. Each needs its own memory, and on a Pi with one core they are not faster.

All of them know the same: settings, sign-ins and files. A change in the window counts for all at once, without a restart. An upload goes on at another one if its own stops.

## Keep it at home

Everybody who reaches the address can watch, without a password. So don't give Ulduz an address that is open to the internet.

The film page uses the font Geologica (OFL) and [Mediabunny](https://mediabunny.dev) (MPL-2.0), see `pi/web`.
