# Spotify

Shows the song you are playing in the Spotify desktop app: title, artist, album, cover and
progress. Click the song or the artist to open it on Spotify.

## Setup

1. Install the Spotify desktop app and play a song.
2. That is all. There is no login and no key.

On macOS, the system asks once whether xrpc may control Spotify. xrpc needs this to read the
current song.

If you have two presences for the same song, turn off the one of Spotify itself in Discord under
**Settings > Connections > Spotify > Display Spotify as your status**.

## Privacy

The plugin reads the current song from your system. It does not talk to Spotify.

macOS and Linux pass the cover on. Windows does not, so there the plugin sends title and artist to
Apple's public iTunes search, and to Deezer's if Apple has no cover. Turn off **Look up missing
covers** to keep everything on your computer.

## Good to know

- Nothing is shown during ads.
- Windows does not tell the address of the song, so the link opens a Spotify search for it.
- Songs played on another device, such as a phone or a speaker, only show up while the desktop app
  displays them.
- Spotify in a browser is not recognised. Use the **Now Playing** plugin for that.
