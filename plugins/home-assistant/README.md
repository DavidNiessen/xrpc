# Home Assistant

Shows one or two things from your smart home: the temperature of the room, the state of the coffee
machine, the power your solar panels make, or anything else that Home Assistant knows.

## Setup

1. **Address**: what you type into your browser to open Home Assistant, for example
   `http://homeassistant.local:8123`. A remote address such as `https://home.example.com` works too.
2. **Token**: in Home Assistant, click your name at the bottom left, open **Security** and scroll to
   **Long-lived access tokens**. Create one, name it "xrpc" and copy it. It is shown only once.
   More about this in the
   [documentation of Home Assistant](https://www.home-assistant.io/docs/authentication/).
3. **Entity ID**: in Home Assistant, open **Settings**, **Devices & services**, **Entities**, pick
   one and copy its ID, for example `sensor.living_room_temperature`.

### Ideas

- `media_player.tv`, attribute `media_title`, only while the state is `playing`
- `sensor.desk_power` and `sensor.solar_power` together
- `binary_sensor.coffee_machine`, only while the state is `on`, with the timer turned on

## Privacy

The plugin talks to your own server only. Home Assistant's tokens can control everything your account
can, so consider a separate user without administrator rights for xrpc. The token is kept in the
keychain of your system.

Think about what you show. Whether somebody is home, or whether a door is open, is not something for
strangers. The state is visible to everyone who can see your profile.

## Good to know

- The state is read every 15 seconds.
- While an entity is unavailable, or your server is out of reach, the presence disappears and comes
  back by itself.
- Pictures from Home Assistant, such as covers, cannot be shown: Discord has no access to your
  server. The plugin uses a symbol for the kind of entity instead.
