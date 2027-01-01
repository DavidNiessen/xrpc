# djay Pro

Shows the track you are playing in djay Pro: title, artist, cover, tempo, key and deck.

## Setup

None. Play a track in djay Pro and it appears on your profile.

It works with the desktop versions of djay Pro for Windows and macOS, on the same computer as xrpc. An
iPad or a phone keeps its play history to itself.

## Which track is shown

The one the audience heard last. djay Pro writes a track into its play history as soon as it plays with
its channel fader up, and xrpc sees it there within seconds. A track that you only hear in your
headphones, with its fader down, stays private.

While another track is still on, a new one waits for ten seconds, so that your profile changes in the
middle of a transition rather than at its start. Under **Wait before changing the track** you can make
that longer or shorter.

All deck modes work: one, two and four decks, and Automix. Under **Which deck counts** you can also
follow a single deck. With only one deck open, djay keeps the number of the deck you used last, so leave
the setting on **The one started last** there.

## When you pause

On Windows, the track disappears from your profile when you pause djay and comes back when you go on.
**Show the last track while djay is paused** keeps it there. This is about djay as a whole: pausing one
deck while another one plays changes nothing.

On macOS, the system does not tell when djay is paused. So a track stays on your profile until its length
has passed. Closing djay ends it at once.

## Tracks without a cover

Your own edits and unreleased tracks have no cover, because no public search knows them. The icon of
djay stands in for it, straight from Apple's App Store. For a picture of your own, open **Looks** and
replace the address behind `default:` in **Large image**.

## Next to your name

The small line in the member list says **Listening to djay Pro**. Under **Next to your name** you can
change it to the title of the track, or to **Playing djay Pro**. Discord draws no progress bar for
**Playing**. There the card counts up from the start of the track, and tempo, key and deck stand behind
the artist.

## Ideas for your own lines

| Line                              | Looks like                 |
| --------------------------------- | -------------------------- |
| `{artist} · {bpm\|round} · {key}` | Frank Ocean · 124 · 8A     |
| `[[Before that: {lastTitle}]]`    | Before that: Midnight City |
| `Track {trackNumber} of the set`  | Track 12 of the set        |

For a timer that shows how long you have been playing, set its start to `{setStartedAt}` and leave the
end empty.

Tempo and key are those of the track itself. What you change with the tempo slider is not in the history.

## How it works

djay Pro tells other programs nothing about its decks. But it keeps a play history in its library, the
file `djay/djay Media Library/MediaLibrary.db` in your Music folder. xrpc looks into it every few
seconds while djay Pro is open, and hands the tracks of the last twelve hours to this plugin. It never
writes to the library and needs no account.

## Good to know

- Tested with djay Pro 6.0 on Windows. The macOS version has not been tested yet.
- A track that stays loaded and is played again later does not get a new entry, so it does not show up
  a second time.
- Automix sometimes leaves a track out of the history. Then the one before stays until its length has
  passed.
- If you bring a track in later than you start it, its progress bar begins where the fader went up.

## Privacy

To find covers and links, the plugin sends title and artist to Apple's public iTunes search, and to
Deezer's if Apple has no cover. Turn off **Look up covers and links** to keep everything on your
computer. Put unreleased tracks on the list **Never show these**.
