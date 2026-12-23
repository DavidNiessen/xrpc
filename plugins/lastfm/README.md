# Last.fm

Shows the song you are scrobbling, with cover, play count and a heart for songs you love. It works
for everything that scrobbles to Last.fm: your phone, a smart speaker, a record player with a
scrobbling app, or another computer.

## Setup

1. Make sure your player scrobbles to [Last.fm](https://www.last.fm). Your profile page has to say
   "Scrobbling now" while you listen.
2. Create a free API key at
   [last.fm/api/account/create](https://www.last.fm/api/account/create). Any name will do, and the
   callback URL can stay empty. If you have a key already, it is listed at
   [last.fm/api/accounts](https://www.last.fm/api/accounts).
3. Enter your username and the **API key** in the settings of this plugin. The shared secret is not
   needed.

If the plugin says that your profile hides what you listen to, open the
[privacy settings](https://www.last.fm/settings/privacy) of Last.fm and turn off **Hide recent
listening information**.

## Privacy

- Your username and API key go to Last.fm every 10 seconds to ask for the current song. The key is
  stored in the keychain of your system.
- If Last.fm has no cover, title and artist go to the public searches of Apple and Deezer. Turn off
  **Look up missing covers** to prevent that.

## Good to know

- Last.fm does not tell the position in the song. The timer starts when xrpc first sees the song,
  and there is no progress bar.
- Last.fm does not know about pausing. Some players keep the song on "Scrobbling now" for a few
  minutes.
- If you also use Spotify or Apple Music on this computer, put their plugins above this one. They
  react faster and show progress.
