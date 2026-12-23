# Code Editor

Shows what you are working on: the file, the project, the language and how long you have been at it.

Works with Visual Studio Code, VS Code Insiders, VSCodium, Cursor, Windsurf, Zed, Sublime Text,
Visual Studio, Neovide, Xcode, Android Studio and the JetBrains IDEs (IntelliJ IDEA, PyCharm,
WebStorm, PhpStorm, CLion, GoLand, Rider, RubyMine, DataGrip, DataSpell and RustRover).

## Setup

1. Turn the plugin on.
2. Click into your editor. After a few seconds it appears on your profile.

You need no extension inside the editor. The plugin reads the title of the window in front and
understands the format each editor uses by default.

On macOS, the system asks whether xrpc may use the accessibility features. Without that, xrpc cannot
read window titles, and only the name of the editor is shown.

## Settings worth knowing

- **Secret projects**: names that must never show up. `client-*` covers every project that starts
  with "client-". Add them before you turn the plugin on.
- **Hide file names** and **Hide project names**: keep the language and the timer, drop the names.
- **Stay visible after switching away**: keeps the presence while you read documentation in the
  browser. It ends at once when you close the editor.

## Privacy

The plugin sends nothing to any server. File and project names go to Discord and are visible to
everyone who can see your profile, unless you hide them.

Secret projects are recognised by the names in the window title. If your editor does not show the
project there, the plugin cannot know which one is open.

## Good to know

- If you changed the title format of your editor, the plugin may mix up file and project. The
  default formats and most small changes to them work.
- Neovide and Sublime Text show a path rather than a project. The plugin then takes the nearest
  folder that is not called "src", "lib" or similar.
- Neovim, Vim or Emacs inside a terminal are not recognised.
- The language comes from the file extension. There are pictures for all of them: a logo where a
  free one exists as PNG, otherwise a symbol.
- Pictures are loaded by Discord from jsDelivr: logos from
  [programming-languages-logos](https://github.com/abranhe/programming-languages-logos), symbols
  from Microsoft's [Fluent Emoji](https://github.com/microsoft/fluentui-emoji), both MIT licensed.
