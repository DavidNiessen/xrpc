# Now Playing

Shows what any player on your computer is playing: Tidal, Deezer, foobar2000, Media Player, VLC,
browser tabs and everything else that reacts to the media keys.

## Setup

1. Turn the plugin on and play something.
2. To show music or videos from browser tabs, turn off **Ignore browsers**. This is on by default
   because the title of every tab that plays something would be visible to others.
3. To limit the plugin to some players, add them to **Only these players**. Part of the name is
   enough, for example `tidal`.

## Together with Spotify, Apple Music and other plugins

This plugin also sees players that have their own plugin. Discord shows one presence at a time, and
the order of your sources in xrpc decides which one. Put the specific plugin above Now Playing, or
add the player to **Never these players**.

If several players run at once, one that plays wins over a paused one. After that comes the order of
**Only these players**, then the player that your media keys control.

## Privacy

What is playing is read from your system. To find the cover and the link of a song, the plugin sends
title and artist to Apple's public iTunes search, and to Deezer's if Apple has no cover. It does so
only if the player reports an artist and no cover. Turn off **Look up covers and links** to keep everything on your computer.

## Good to know

- On macOS, only Apple Music and Spotify share what they play with other apps.
- On Linux, the player needs MPRIS support. Most have it.
- Videos have no cover, because browsers do not share the address of the picture.
- Some players do not report the position, so there is no progress bar for them.
