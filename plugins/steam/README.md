# Steam

Shows the Steam game you are playing with its artwork, your playtime and a timer. The information
comes from your Steam profile, so it also works for games on a Steam Deck or another computer.

## Setup

1. Create a free key at
   [steamcommunity.com/dev/apikey](https://steamcommunity.com/dev/apikey). Steam asks for a domain
   name, `localhost` is fine. Accounts that never bought anything cannot create a key.
2. Find your SteamID64: open Steam, click your name in the top right corner and choose **Account
   details**. The 17-digit number under your name is your Steam ID.
3. Make your game visible: in Steam, open your profile, then **Edit Profile > Privacy Settings**. Set
   **My profile** and **Game details** to **Public**.
4. Enter key and ID in the settings of this plugin.

Discord detects many games on its own. If a game shows up twice, add it to **Never show these
games** or turn off the detection in the settings of Discord.

## Privacy

- Your key and your SteamID64 go to Steam every 20 seconds. The key is stored in the keychain of
  your system.
- People who see your presence load the artwork from Steam's servers through Discord.
- Turn off **Show playtime** if you do not want others to see your hours.

## Good to know

- Nothing is shown if you are set to **Invisible** or **Offline** in Steam.
- Steam takes a moment to report a game that you start or close.
- The timer starts when xrpc first sees the game. It goes on after a restart of xrpc if that takes
  less than ten minutes.
- Steam updates the playtime when you close a game, so the current session is not included.
- Games you added as a shortcut have a name, but no artwork and no playtime.
