# rekordbox

Shows the track you are mixing in rekordbox: title, artist, cover, tempo, key and deck.

## Setup

On Windows, nothing. Load a track, press play and it appears on your profile.

On macOS, the system has to allow it once. Press **Open the settings** on the page of the plugin and
switch on xrpc under **Privacy & Security**, **Accessibility**.

## Which track is shown

The plugin looks at the channel faders and at the crossfader. The loudest playing deck counts, and it
changes once another one has been clearly louder for three seconds. A track that you only hear in
your headphones, with its fader down, stays private.

Do you mix on a separate mixer? Then the faders in rekordbox do not move. Set **Which deck counts**
to **The one started last**.

## Tracks without a cover

Your own edits and unreleased tracks have no cover, because no public search knows them. The icon of
rekordbox stands in for it, straight from Apple's App Store. For a picture of your own, open **Looks** and
replace the address behind `default:` in **Large image**.

## Next to your name

The small line in the member list says **Listening to rekordbox**. Under **Next to your name** you can
change it to the title of the track, or to **Playing rekordbox**. Discord draws no progress bar for
**Playing**. There the card counts up from the start of the track, and tempo, key and deck stand behind
the artist.

## Ideas for your own lines

| Line                                  | Looks like                                             |
| ------------------------------------- | ------------------------------------------------------ |
| `{artist} · {bpm\|round} BPM · {key}` | Frank Ocean · 126 BPM · 8A                             |
| `[[Mixing into {otherTitle}]]`        | Mixing into Midnight City, only while two decks are up |
| `[[Next: {nextArtist}]]`              | Next: M83                                              |
| `Track {trackNumber} of the set`      | Track 12 of the set                                    |

For a timer that shows how long you have been playing, set its start to `{setStartedAt}` and leave the
end empty.

## How it works

rekordbox tells other programs nothing about its decks. So the plugin reads its window through the
interface that screen readers use. It never presses anything, and it does not open your library, your
database or your account. It works while the window is minimised.

The whole window is read when you start and every two minutes, in small steps. In between, the plugin
only asks for the few texts and faders it needs.

## Privacy

To find covers and links, the plugin sends title and artist to Apple's public iTunes search, and to
Deezer's if Apple has no cover. Turn off **Look up covers and links** to keep everything on your
computer. Put unreleased tracks on the list **Never show these**.

## Good to know

- Made for rekordbox 7 and tested with 7.3 on Windows in the layouts with two and four decks side by
  side. Other layouts and rekordbox 6 are built alike and should work. If they do not, the plugin says
  that it finds no decks. Please open an issue then.
- The macOS version of rekordbox has not been tested yet.
- There is no rekordbox for Linux.
- The layout **Browse** has no decks, so there is nothing to show.
