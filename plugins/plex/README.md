# Plex

Shows what you play from your own [Plex](https://www.plex.tv) Media Server: films, series, music and
live TV, with progress. It asks the server, so it does not matter on which device you watch.

## Setup

You need to own the server. Plex does not tell guests what is playing.

1. **Server address**: the address of your server in your network with its port, for example
   `http://192.168.1.10:32400`.
2. **Plex token**: open [app.plex.tv](https://app.plex.tv) in a browser, go to any film on your
   server, open the menu with the three dots and choose **Get Info > View XML**. A new tab opens. The
   token is at the end of its address, after `X-Plex-Token=`. Plex describes this in
   [its own guide](https://support.plex.tv/articles/204059436-finding-an-authentication-token-x-plex-token/).
3. **Your Plex username**: the name of your account, or the name of your profile if you use Plex
   Home. What other people play is never shown.

If the address with `http` does not work, look in Plex under **Settings > Network**. With **Secure
connections** set to **Required**, change it to **Preferred**.

By default, home videos are left out. Choose under **What to show** what others may see, and add
libraries that should stay private to **Private libraries**.

## Covers

- **Songs** get their cover from the public searches of Apple and Deezer.
- **Films and series** have no cover. Plex only hands out pictures together with your token, and
  everyone who sees your presence could read it there. With the token, a stranger could control your
  server, so this plugin never sends such an address to Discord.

You can enter a picture of your own in the layout of this source.

## Privacy

- The token only goes to your server. It is stored in the keychain of your system.
- For songs, title and artist go to Apple, and to Deezer if Apple has no cover. Turn off **Look up
  covers of songs** to prevent that. Films and series are never sent anywhere.

## Good to know

- If your server is away for a while, the presence disappears and comes back on its own.
- Players report their position every few seconds. After a jump, the progress bar can take a moment
  to follow.
- Plex may replace your token, for example when you change your password and sign out all devices.
  Then you need to copy the new one.
