# Jellyfin

Shows what you play from your own [Jellyfin](https://jellyfin.org) server: films, series, music and
live TV, with progress. It asks the server, so it does not matter on which device you watch.

## Setup

1. **Server address**: enter it as you type it into your browser, for example
   `http://192.168.1.10:8096`. If your server has a path, add it: `https://example.com/jellyfin`.
2. **API key**: sign in to Jellyfin as an administrator, open **Dashboard > API Keys** and create a
   key. Call it "xrpc", for example.
3. **Your Jellyfin username**: the name you sign in with. What other users play is never shown.

By default, home videos are left out. Choose under **What to show** what others may see.

## Covers

Discord loads pictures from the internet, so it cannot reach a server at home.

- **Songs** get their cover from the public searches of Apple and Deezer.
- **Films and series** have no cover, unless your server is open to the internet over https. If it
  is, turn on **Use covers from my server**, and enter the **Public address** if it differs from the
  one you use at home. Try the address on your phone without Wi-Fi first.

Keep in mind that the address of your server is then part of your presence. Everyone who sees your
profile can find it.

## Privacy

- The API key only goes to your server. It is stored in the keychain of your system and is never
  part of a picture address.
- An API key of Jellyfin has full access to the server. Do not share it.
- For songs, title and artist go to Apple, and to Deezer if Apple has no cover. Turn off **Look up
  covers of songs** to prevent that. Films and series are never sent anywhere.

## Good to know

- If your server is away for a while, the presence disappears and comes back on its own.
- Films and episodes link to IMDb if your server knows the page.
- If nothing shows up, check the spelling of the username and whether the film is listed in Jellyfin
  under **Dashboard > Active Devices**.
