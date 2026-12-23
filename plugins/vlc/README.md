# VLC

Shows what you play in [VLC](https://www.videolan.org/vlc/). File names turn into clean titles:
`The.Expanse.S02E05.Home.1080p.BluRay.x265.mkv` becomes "The Expanse" and "S02E05 · Home".

## Setup

The plugin reads the state of VLC through its web interface, which is off by default.

**Windows and Linux**

1. In VLC, open **Tools > Preferences** and choose **All** under **Show settings** at the bottom.
2. Select **Interface > Main interfaces** and check **Web**.
3. Open **Main interfaces > Lua** and enter a password under **Lua HTTP**. Without a password, VLC
   keeps the web interface closed.
4. Save and restart VLC.

**macOS**

1. In VLC, open **Settings > Interface** and check **Enable HTTP web interface**.
2. Enter a password in the field below, save and restart VLC.

Then enter the same password in the settings of this plugin and play a file. To test the web
interface, open [localhost:8080](http://localhost:8080) in a browser. Leave the username empty.

## If nothing shows up

- Another program may use port 8080 already. Choose a different one in VLC under **Input / Codecs >
  Network settings > HTTP server port** (with **All** settings shown), or start VLC with
  `--http-port 9090`. Then change the address in the settings of this plugin.
- On Windows, the firewall may ask once whether VLC may accept connections. The plugin works either
  way, because it runs on the same computer.

## Privacy

- The password only goes to VLC. It is stored in the keychain of your system.
- For songs, title and artist go to the public searches of Apple and Deezer to find the cover. Turn
  off **Look up covers of songs** to prevent that. Videos are never sent.
- Everyone who sees your presence can read the titles of your files. Add words to **Never show** for
  files that should stay private.

## Good to know

- Videos have no cover, because Discord cannot load pictures from your computer.
- Titles come from the file name. Names without a clear structure are shown as they are, only
  without the ending.
- If you prefer no setup, the **Now Playing** plugin also sees VLC on Linux, but without clean
  titles.
